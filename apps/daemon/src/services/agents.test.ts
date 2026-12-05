import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { Scope } from "@ctxmoor/core";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import {
	agentClients,
	agentGrants,
	auditEvents,
	skillPacks,
} from "../db/schema";
import { AgentService } from "./agents";
import { LeaseService } from "./leases";
import { PackService } from "./packs";

let db: DaemonDatabase;
let service: AgentService;
let clock: number;
const actor = "owner-fixture";
beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	clock = 1000;
	service = new AgentService(db, { now: () => clock });
});
afterEach(() => db.$client.close());
function rejectAudits() {
	db.$client.exec(
		"CREATE TRIGGER synthetic_fail BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
	);
}
function withLeases() {
	const a = service.register({ kind: "qoder", name: "a" }, actor);
	const b = service.register({ kind: "codex", name: "b" }, actor);
	const aKey = service.issueKey(a.id, actor);
	const bKey = service.issueKey(b.id, actor);
	const scopes: Scope[] = [
		{ resourceType: "docs", resourceIds: ["a"], actions: ["read"] },
	];
	db.insert(skillPacks)
		.values({
			id: "skill",
			name: "Synthetic",
			version: "1",
			sourcePath: "/synthetic",
			manifestJson: {
				scopes,
				dependencies: { toolRequired: false, credentialRequired: false },
			},
			compatibleAgentsJson: ["qoder", "codex"],
			evalStatus: "passed",
			evalReportJson: {
				passed: true,
				type: "skill",
				capabilityId: "skill",
				version: "1",
			},
		})
		.run();
	for (const agent of [a, b])
		db.insert(agentGrants)
			.values({
				id: `grant-${agent.id}`,
				agentId: agent.id,
				capabilityType: "skill",
				capabilityId: "skill",
				mode: "allow",
				scopesJson: scopes,
				expiresAt: 100_000,
			})
			.run();
	const packs = new PackService(db, { now: () => clock });
	const leases = new LeaseService(db, { now: () => clock });
	const pack = packs.create(
		{
			task: "Synthetic",
			persona: "Assistant",
			scopes,
			capabilityRefs: [{ type: "skill", id: "skill", version: "1" }],
			grantIds: [`grant-${a.id}`, `grant-${b.id}`],
			allowedActions: ["read"],
		},
		actor,
	);
	packs.activate(pack.id, packs.preview(pack.id).previewFingerprint, actor);
	return {
		a,
		b,
		aKey,
		bKey,
		pack,
		leases,
		aLease: leases.issue({ packId: pack.id, agentId: a.id }, actor),
		bLease: leases.issue({ packId: pack.id, agentId: b.id }, actor),
	};
}

describe("Agent key lifecycle", () => {
	test("registers Core Agent fields and only metadata, never accesses configPath", () => {
		const agent = service.register(
			{
				kind: "claude_code",
				name: "Synthetic",
				version: "1",
				configPath: "/synthetic/never-read",
			},
			actor,
		);
		expect(agent.hasKey).toBe(false);
		expect(agent.maskedKey).toBeNull();
		expect(service.get(agent.id)).toEqual(agent);
		expect(service.list()).toEqual([agent]);
		expect(
			service.register(
				{ kind: "claude_code", name: "Synthetic", version: "2" },
				actor,
			).id,
		).toBe(agent.id);
		expect(service.list()).toHaveLength(1);
		expect(() =>
			service.register({ kind: "qoder", name: " " }, actor),
		).toThrow();
	});
	test("one-time key response stores bare SHA-256 and never returns it from DTOs or audits", () => {
		const agent = service.register({ kind: "qoder", name: "Synthetic" }, actor);
		const issued = service.issueKey(agent.id, actor);
		expect(issued.key).toMatch(/^ctx_agent_[a-f0-9]{64}$/);
		const row = db.select().from(agentClients).get()!;
		expect(row.apiKeyHash).toBe(
			createHash("sha256").update(issued.key).digest("hex"),
		);
		expect(issued.agent.maskedKey).toBe("ctx_agent_***");
		for (const data of [
			service.get(agent.id),
			service.list(),
			db.select().from(auditEvents).all(),
		]) {
			expect(JSON.stringify(data)).not.toContain(issued.key);
			expect(JSON.stringify(data)).not.toContain(row.apiKeyHash!);
		}
		clock++;
		expect(service.authenticate(issued.key).lastSeenAt).toBe(clock);
		expect(() => service.authenticate("Bearer " + issued.key)).toThrow();
	});
	test("pause invalidates only own leases, preserves key and resume does not revive old leases", () => {
		const f = withLeases();
		service.pause(f.a.id, actor);
		expect(f.leases.get(f.aLease.lease.id).status).toBe("revoked");
		expect(f.leases.get(f.bLease.lease.id).status).toBe("issued");
		expect(() => service.authenticate(f.aKey.key)).toThrow();
		expect(service.authenticate(f.bKey.key).id).toBe(f.b.id);
		service.resume(f.a.id, actor);
		expect(service.authenticate(f.aKey.key).id).toBe(f.a.id);
		expect(() => f.leases.validate(f.aLease.token, f.a.id)).toThrow();
		expect(f.leases.validate(f.bLease.token, f.b.id).lease.status).toBe(
			"active",
		);
		expect(
			f.leases.issue({ packId: f.pack.id, agentId: f.a.id }, actor).lease
				.agentId,
		).toBe(f.a.id);
	});
	test("key revoke cannot be undone by resume and affects no other Agent", () => {
		const f = withLeases();
		service.revokeKey(f.a.id, actor);
		service.resume(f.a.id, actor);
		expect(service.get(f.a.id).hasKey).toBe(false);
		expect(() => service.authenticate(f.aKey.key)).toThrow();
		expect(f.leases.get(f.aLease.lease.id).status).toBe("revoked");
		expect(f.leases.validate(f.bLease.token, f.b.id).lease.status).toBe(
			"active",
		);
	});
	test("rotation rejects the old key and only invalidates the rotating Agent's leases", () => {
		const f = withLeases();
		const rotated = service.issueKey(f.a.id, actor);
		expect(rotated.key).not.toBe(f.aKey.key);
		expect(() => service.authenticate(f.aKey.key)).toThrow();
		expect(service.authenticate(rotated.key).id).toBe(f.a.id);
		expect(service.authenticate(f.bKey.key).id).toBe(f.b.id);
		expect(f.leases.get(f.aLease.lease.id).status).toBe("revoked");
		expect(f.leases.validate(f.bLease.token, f.b.id).lease.status).toBe(
			"active",
		);
	});
	test("failed resume remains paused and cannot revive a revoked key or lease", () => {
		const f = withLeases();
		service.pause(f.a.id, actor);
		service.revokeKey(f.a.id, actor);
		rejectAudits();
		expect(() => service.resume(f.a.id, actor)).toThrow();
		expect(service.get(f.a.id).status).toBe("paused");
		expect(service.get(f.a.id).hasKey).toBe(false);
		expect(f.leases.get(f.aLease.lease.id).status).toBe("revoked");
	});
	test("audit failure rolls back registration, key rotation, status, revoke and related leases", () => {
		const f = withLeases();
		const row = db
			.select()
			.from(agentClients)
			.all()
			.find((agent) => agent.id === f.a.id)!;
		rejectAudits();
		expect(() =>
			service.register({ kind: "qoder", name: "other" }, actor),
		).toThrow();
		expect(service.list()).toHaveLength(2);
		for (const operation of [
			() => service.issueKey(f.a.id, actor),
			() => service.pause(f.a.id, actor),
			() => service.revokeKey(f.a.id, actor),
		]) {
			expect(operation).toThrow();
			expect(service.get(f.a.id).status).toBe("active");
			expect(service.get(f.a.id).hasKey).toBe(true);
			expect(f.leases.get(f.aLease.lease.id).status).toBe("issued");
		}
		expect(
			db
				.select()
				.from(agentClients)
				.all()
				.find((agent) => agent.id === f.a.id)?.apiKeyHash,
		).toBe(row.apiKeyHash);
		expect(() => service.authenticate(f.aKey.key)).toThrow();
		expect(service.get(f.a.id).lastSeenAt).toBeNull();
	});
});
