import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import { activationEvidence, auditEvents } from "../db/schema";
import { AuditService } from "./audit";

let db: DaemonDatabase;
let service: AuditService;
let clock: number;
beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	clock = 1000;
	service = new AuditService(db, { now: () => clock });
});
afterEach(() => db.$client.close());

describe("append-only privacy-safe audit", () => {
	test("bare result and actual kind; activation evidence requires both taskId and packId", () => {
		const first = service.record({
			actor: "owner",
			kind: "call",
			result: "succeeded",
			policy: { kind: "deny", operation: "fixture.call" },
		});
		expect(first.traceId).toMatch(/^trace_/);
		expect(first.eventId).toMatch(/^audit_/);
		expect(first.evidenceId).toBeUndefined();
		service.record({
			actor: "owner",
			kind: "load",
			result: "allowed",
			taskId: "task",
		});
		service.record({
			actor: "owner",
			kind: "load",
			result: "allowed",
			packId: "pack",
		});
		expect(db.select().from(activationEvidence).all()).toEqual([]);
		const evidence = service.record({
			actor: "owner",
			kind: "deny",
			result: "denied",
			taskId: "task",
			packId: "pack",
			ref: "grant-fixture",
			traceId: first.traceId,
		});
		expect(evidence.evidenceId).toBeDefined();
		const rows = db.select().from(auditEvents).all();
		expect(rows[0]?.result).toBe("succeeded");
		expect(rows[0]?.policyJson.kind).toBe("call");
		expect(rows[3]?.evidenceRef).toBe(evidence.evidenceId);
	});
	test("drops secret keys and free bodies recursively, including personal and agent tokens", () => {
		const secret = "ctxmcp_live_" + "a".repeat(64);
		service.record({
			actor: "owner",
			kind: "writeback",
			result: "succeeded",
			taskId: "task",
			packId: "pack",
			ref: secret,
			policy: {
				operation: "fixture",
				token: secret,
				nested: { Cookie: "synthetic-secret" },
				body: "free document body",
				message: "free message",
				old: {
					password: "synthetic-secret",
					status: "active",
					apiKey: "synthetic-secret",
				},
				reasons: ["safe_code", "ctx_agent_" + "b".repeat(64), secret],
				tools: [
					{
						toolGrantId: "tool",
						secret: "synthetic-secret",
						body: "free body",
					},
				],
			},
			authorization: {
				grantId: "grant",
				Authorization: "Bearer synthetic-secret",
				Cookie: "synthetic-secret",
				scopes: [
					{ resourceType: "docs", resourceIds: ["a"], actions: ["read"] },
				],
			},
		});
		const persisted = JSON.stringify({
			audits: db.select().from(auditEvents).all(),
			evidence: db.select().from(activationEvidence).all(),
		});
		for (const forbidden of [
			secret,
			"synthetic-secret",
			"free document",
			"free message",
			"free body",
			"Cookie",
			"password",
			"apiKey",
			"Authorization",
			"ctx_agent_",
		])
			expect(persisted).not.toContain(forbidden);
		expect(service.query()[0]?.authorization.grantId).toBe("grant");
	});
	test("query/replay/stats are strictly read-only and chronological, with no duplicated kind counts", () => {
		for (const kind of ["load", "cite", "call", "deny", "writeback"] as const) {
			service.record({
				actor: "owner",
				kind,
				result: kind === "deny" ? "denied" : "succeeded",
				traceId: "trace",
				taskId: "same-task",
				packId: "pack",
			});
			clock++;
		}
		const before = db.$client
			.query<{ n: number }, []>("SELECT total_changes() AS n")
			.get()!.n;
		for (let i = 0; i < 3; i++) {
			expect(service.query({ traceId: "trace", kind: "deny" })).toHaveLength(1);
			expect(
				service.query({ taskId: "same-task", packId: "pack", limit: 2 }),
			).toHaveLength(2);
			const replay = service.replay("trace");
			expect(replay).toHaveLength(10);
			expect(replay[0]?.source).toBe("evidence");
			expect(replay[9]?.kind).toBe("writeback");
			expect(service.stats()).toEqual({
				taskCount: 1,
				byKind: { load: 1, cite: 1, call: 1, deny: 1, writeback: 1 },
				tasksByKind: { load: 1, cite: 1, call: 1, deny: 1, writeback: 1 },
			});
		}
		expect(
			db.$client.query<{ n: number }, []>("SELECT total_changes() AS n").get()!
				.n,
		).toBe(before);
	});
	test("per-kind task metrics deduplicate repeated events for the same task", () => {
		for (let i = 0; i < 3; i++)
			service.record({
				actor: "owner",
				kind: "cite",
				result: "succeeded",
				taskId: "task",
				packId: "pack",
			});
		service.record({
			actor: "owner",
			kind: "cite",
			result: "succeeded",
			taskId: "other-task",
			packId: "pack",
		});
		expect(service.stats().byKind.cite).toBe(4);
		expect(service.stats().tasksByKind.cite).toBe(2);
		expect(service.stats().taskCount).toBe(2);
	});
	test("unlinked historical evidence counts actual kind, not storage sizes or result prefixes", () => {
		db.insert(activationEvidence)
			.values({
				id: "legacy",
				taskId: "task",
				traceId: "trace",
				packId: "pack",
				kind: "cite",
				result: "succeeded",
				occurredAt: clock,
			})
			.run();
		db.insert(auditEvents)
			.values({
				id: "legacy-audit",
				actor: "owner",
				traceId: "trace",
				result: "load:succeeded",
				occurredAt: clock,
			})
			.run();
		expect(service.stats()).toEqual({
			taskCount: 1,
			byKind: { load: 0, cite: 1, call: 0, deny: 0, writeback: 0 },
			tasksByKind: { load: 0, cite: 1, call: 0, deny: 0, writeback: 0 },
		});
	});
	test("audit failure rolls back the already inserted evidence and throws without sensitive error content", () => {
		db.$client.exec(
			"CREATE TRIGGER synthetic_fail BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'token=fixture-secret'); END",
		);
		expect(() =>
			service.record({
				actor: "owner",
				kind: "deny",
				result: "denied",
				taskId: "task",
				packId: "pack",
			}),
		).toThrow("Audit write failed; operation refused");
		expect(db.select().from(activationEvidence).all()).toEqual([]);
		expect(db.select().from(auditEvents).all()).toEqual([]);
	});
});
