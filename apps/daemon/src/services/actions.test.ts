import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import {
	actionRequests,
	agentClients,
	agentGrants,
	auditEvents,
	contextPacks,
	ownerBindings,
	runtimeLeases,
	skillPacks,
	toolGrants,
} from "../db/schema";
import { type ActionInput, ActionService } from "./actions";
import { type GrantDTO, GrantService } from "./grants";
import { RegistryService } from "./registry";

const owner = "synthetic-owner";
const ceiling: Scope[] = [
	{
		resourceType: "document",
		resourceIds: ["a", "b"],
		actions: ["read", "draft", "request", "write", "delete", "send"],
		from: 0,
		to: 40_000,
	},
];
const read: Scope[] = [
	{
		resourceType: "document",
		resourceIds: ["a", "b"],
		actions: ["read"],
		from: 100,
		to: 900,
	},
];
const toolRead: Scope[] = [
	{
		resourceType: "document",
		resourceIds: ["a"],
		actions: ["read"],
		from: 200,
		to: 800,
	},
];
const dependencies = { toolRequired: false, credentialRequired: false };
let db: DaemonDatabase;
let service: ActionService;
let grants: GrantService;
let registry: RegistryService;
let clock: number;
let skillId: string;

function input(extra: Partial<ActionInput> = {}): ActionInput {
	return {
		agentId: "agent-a",
		capabilityType: "skill",
		capabilityId: skillId,
		mode: "readonly",
		scopes: read,
		expiresAt: 70_000,
		...extra,
	};
}
function hash(value: unknown): string {
	return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function state() {
	return {
		actions: db.select().from(actionRequests).all(),
		grants: db.select().from(agentGrants).all(),
		tools: db.select().from(toolGrants).all(),
		leases: db.select().from(runtimeLeases).all(),
		audits: db.select().from(auditEvents).all(),
	};
}
function row(id: string) {
	return db
		.select()
		.from(actionRequests)
		.where(eq(actionRequests.id, id))
		.get()!;
}
function server() {
	const registered = registry.registerMcp(
		{
			name: "Synthetic MCP",
			version: "1",
			transport: "stdio",
			command: { command: "never-executed", args: [] },
			tools: [
				{ name: "documents", scopes: ceiling, dependencies },
				{ name: "read-a", scopes: toolRead, dependencies },
				{
					name: "write-a",
					scopes: [{ ...toolRead[0]!, actions: ["write"], from: 300, to: 600 }],
					dependencies,
				},
				{
					name: "outside",
					scopes: [{ ...read[0]!, resourceIds: ["c"] }],
					dependencies,
				},
			],
		},
		owner,
	);
	expect(registry.evaluate("mcp", registered.id, owner).evalStatus).toBe(
		"passed",
	);
	return registered.id;
}
function lease(
	id: string,
	grant: GrantDTO,
	status: "issued" | "active" = "active",
) {
	db.insert(runtimeLeases)
		.values({
			id,
			agentId: grant.agentId,
			packId: "pack",
			packRevision: 1,
			grantIdsJson: [grant.id],
			toolGrantIdsJson: grant.toolGrants
				.filter((tool) => tool.status === "active")
				.map((tool) => tool.id),
			credentialRefsJson: [],
			dependencyVersionsJson: {
				[`grant:${grant.id}`]: grant.version,
				...Object.fromEntries(
					grant.toolGrants.map((tool) => [`tool:${tool.id}`, tool.version]),
				),
			},
			scopesJson: grant.scopes,
			tokenHash: hash(id),
			expiresAt: grant.expiresAt,
			status,
			createdAt: clock,
			updatedAt: clock,
		})
		.run();
}
function leaseStatus(id: string) {
	return db.select().from(runtimeLeases).where(eq(runtimeLeases.id, id)).get()
		?.status;
}
function failDecisionAudit() {
	db.$client.exec(`CREATE TRIGGER synthetic_decide_failure BEFORE INSERT ON audit_events
		WHEN json_extract(NEW.policy_json, '$.operation') = 'action.decide'
		AND EXISTS (SELECT 1 FROM audit_events WHERE json_extract(policy_json, '$.action') = 'grant.upsert'
			AND json_extract(authorization_snapshot_json, '$.new.id') = json_extract(NEW.policy_json, '$.grantId')
			AND json_extract(authorization_snapshot_json, '$.new.version') = json_extract(NEW.policy_json, '$.version'))
		BEGIN SELECT RAISE(ABORT, 'synthetic-action-decide-failure'); END`);
}

beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	clock = 10_000;
	service = new ActionService(db, { now: () => clock });
	grants = new GrantService(db, { now: () => clock });
	registry = new RegistryService(db, { now: () => clock });
	db.insert(ownerBindings)
		.values({ id: "owner", userId: owner, createdAt: clock, updatedAt: clock })
		.run();
	db.insert(agentClients)
		.values(
			["agent-a", "agent-b"].map((id) => ({
				id,
				kind: "qoder" as const,
				name: id,
				createdAt: clock,
				updatedAt: clock,
			})),
		)
		.run();
	db.insert(contextPacks)
		.values({
			id: "pack",
			taskId: "task",
			task: "Synthetic task",
			persona: "Assistant",
			createdAt: clock,
			updatedAt: clock,
		})
		.run();
	const registered = registry.registerSkill(
		{
			name: "Synthetic skill",
			version: "1",
			sourcePath: "/synthetic/never-read",
			compatibleAgents: ["qoder"],
			manifest: { scopes: ceiling, dependencies },
		},
		owner,
	);
	skillId = registered.id;
	expect(registry.evaluate("skill", skillId, owner).evalStatus).toBe("passed");
});
afterEach(() => db.$client.close());

describe("ActionService create contract and per-Agent idempotency", () => {
	test("persists a canonical SHA-256 without idempotencyKey and waits for approval", () => {
		const request = input({
			reason: "  Read synthetic documents  ",
			idempotencyKey: "canonical",
		});
		const action = service.create(request, "agent-a");
		const expectedHash = hash({
			agentId: "agent-a",
			capabilityId: skillId,
			capabilityType: "skill",
			expiresAt: 70_000,
			mode: "readonly",
			reason: "Read synthetic documents",
			scopes: [
				{
					actions: ["read"],
					from: 100,
					resourceIds: ["a", "b"],
					resourceType: "document",
					to: 900,
				},
			],
		});
		expect(action.payloadHash).toBe(expectedHash);
		expect(action).toMatchObject({
			agentId: "agent-a",
			capabilityType: "skill",
			capabilityId: skillId,
			mode: "readonly",
			scopes: read,
			expiresAt: 70_000,
			reason: "Read synthetic documents",
			status: "awaiting_approval",
			decidedBy: null,
			decidedAt: null,
			result: null,
		});
		expect(row(action.id)).toMatchObject({
			payloadHash: expectedHash,
			idempotencyKey: "agent-a:canonical",
			createdAt: clock,
			updatedAt: clock,
		});
		expect(grants.list()).toEqual([]);
		const before = state();
		const reordered = {
			idempotencyKey: "canonical",
			scopes: [
				{
					to: 900,
					actions: ["read"],
					resourceIds: ["a", "b"],
					from: 100,
					resourceType: "document",
				},
			],
			reason: "Read synthetic documents",
			expiresAt: 70_000,
			mode: "readonly",
			capabilityId: skillId,
			capabilityType: "skill",
			agentId: "agent-a",
		} as ActionInput;
		expect(service.create(reordered, "agent-a")).toEqual(action);
		expect(state()).toEqual(before);
		expect(service.get(action.id)).toEqual(action);
		expect(service.list()).toEqual([action]);
		expect(
			before.audits.filter((event) => event.requestId === action.id),
		).toEqual([
			expect.objectContaining({
				actor: "agent-a",
				occurredAt: clock,
				result: "succeeded",
				policyJson: expect.objectContaining({ operation: "action.create" }),
			}),
		]);
	});

	test.each([
		"agentId",
		"capabilityType",
		"capabilityId",
		"mode",
		"scopes",
		"expiresAt",
	] as const)("requires %s", (field) => {
		const invalid: Record<string, unknown> = { ...input() };
		delete invalid[field];
		const before = state();
		expect(() => service.create(invalid as ActionInput, "agent-a")).toThrow();
		expect(state()).toEqual(before);
	});

	test("rejects unknown fields, invalid identifiers/enums, legacy scopes, reason and key", () => {
		for (const extra of [
			{ agentId: "" },
			{ capabilityId: "" },
			{ capabilityType: "tool" },
			{ mode: "execute" },
			{ decidedBy: owner },
			{ status: "succeeded" },
			{ result: { grantId: "injected" } },
			{ payloadHash: "a".repeat(64) },
			{ confirmExpansion: true },
			{ scopes: [] },
			{ scopes: ["document:read"] },
			{ scopes: [{ ...read[0]!, actions: [] }] },
			{ scopes: [{ ...read[0]!, from: 900, to: 100 }] },
			{ scopes: [{ ...read[0]!, expiresAt: 70_000 }] },
			{ reason: " " },
			{ reason: "x".repeat(1001) },
			{ reason: "Bearer synthetic-private-token" },
			{ idempotencyKey: "" },
			{ idempotencyKey: "x".repeat(129) },
		]) {
			const before = state();
			expect(() =>
				service.create({ ...input(), ...extra } as ActionInput, "agent-a"),
			).toThrow();
			expect(state()).toEqual(before);
		}
	});

	test("requires future expiry within 24 hours, independently of Scope.to", () => {
		for (const expiresAt of [
			clock,
			clock - 1,
			clock + 86_400_001,
			0,
			-1,
			1.5,
			Number.NaN,
			Number.POSITIVE_INFINITY,
		]) {
			const before = state();
			expect(() => service.create(input({ expiresAt }), "agent-a")).toThrow();
			expect(state()).toEqual(before);
		}
		expect(
			service.create(input({ expiresAt: clock + 86_400_000 }), "agent-a")
				.expiresAt,
		).toBe(clock + 86_400_000);
	});

	test("rejects inactive/missing Agents, missing capabilities and Scope widening", () => {
		db.update(agentClients)
			.set({ status: "paused" })
			.where(eq(agentClients.id, "agent-b"))
			.run();
		for (const extra of [
			{ agentId: "agent-b" },
			{ agentId: "missing" },
			{ capabilityId: "missing" },
			...[
				{ resourceType: "other" },
				{ resourceIds: ["outside"] },
				{ resourceIds: ["*"] },
				{ to: 40_001 },
				{ actions: ["execute"] },
			].map((scope) => ({ scopes: [{ ...read[0]!, ...scope }] })),
		]) {
			const before = state();
			expect(() =>
				service.create(input(extra as Partial<ActionInput>), "agent-a"),
			).toThrow();
			expect(state()).toEqual(before);
		}
	});

	test("same key is isolated across Agents; changed content on one Agent is refused", () => {
		const first = service.create(
			input({ idempotencyKey: "shared" }),
			"agent-a",
		);
		const second = service.create(
			input({ agentId: "agent-b", idempotencyKey: "shared" }),
			"agent-b",
		);
		expect(second.id).not.toBe(first.id);
		expect(second.agentId).toBe("agent-b");
		expect(second.payloadHash).not.toBe(first.payloadHash);
		const before = state();
		for (const extra of [
			{ mode: "allow" },
			{ scopes: toolRead },
			{ expiresAt: 70_001 },
			{ reason: "Different request" },
		]) {
			expect(() =>
				service.create(
					input({ idempotencyKey: "shared", ...extra } as Partial<ActionInput>),
					"agent-a",
				),
			).toThrow("different content");
			expect(state()).toEqual(before);
		}
		expect(
			service.create(
				input({ agentId: "agent-b", idempotencyKey: "shared" }),
				"agent-b",
			),
		).toEqual(second);
		expect(state()).toEqual(before);
	});

	test("omitting the key creates independent requests with the same payload hash", () => {
		const first = service.create(input(), "agent-a");
		const second = service.create(input(), "agent-a");
		expect(second.id).not.toBe(first.id);
		expect(second.payloadHash).toBe(first.payloadHash);
		expect(service.list()).toHaveLength(2);
	});

	test("create audit failure rolls back the action and permits retry with the key", () => {
		const before = state();
		db.$client.exec(
			"CREATE TRIGGER synthetic_create_failure BEFORE INSERT ON audit_events WHEN json_extract(NEW.policy_json, '$.operation') = 'action.create' BEGIN SELECT RAISE(ABORT, 'synthetic-create-failure'); END",
		);
		expect(() =>
			service.create(input({ idempotencyKey: "retry" }), "agent-a"),
		).toThrow("Audit write failed");
		expect(state()).toEqual(before);
		db.$client.exec("DROP TRIGGER synthetic_create_failure");
		expect(
			service.create(input({ idempotencyKey: "retry" }), "agent-a").status,
		).toBe("awaiting_approval");
	});
});

describe("Owner decisions, integrity and approval-time validation", () => {
	test("approval returns the persisted Grant result and linked decision trace", () => {
		const action = service.create(input(), "agent-a");
		const approved = service.decide(
			action.id,
			"approved",
			action.payloadHash,
			owner,
		);
		const grant = grants.list()[0]!;
		expect(grant).toMatchObject({
			agentId: "agent-a",
			capabilityType: "skill",
			capabilityId: skillId,
			mode: "readonly",
			scopes: read,
			expiresAt: 70_000,
			status: "active",
			version: 1,
			toolGrants: [],
		});
		expect(approved).toMatchObject({
			status: "succeeded",
			decidedBy: owner,
			decidedAt: clock,
		});
		expect(approved.result?.traceId).toMatch(/^trace_/);
		expect(approved.result).toEqual({
			grantId: grant.id,
			version: 1,
			traceId: approved.result?.traceId,
		});
		expect(row(action.id).resultJson).toEqual(approved.result);
		expect(service.get(action.id)).toEqual(approved);
		const events = db.select().from(auditEvents).all();
		expect(
			events.filter((event) => event.policyJson.action === "grant.upsert"),
		).toHaveLength(1);
		expect(
			events.find((event) => event.traceId === approved.result?.traceId),
		).toMatchObject({
			requestId: action.id,
			actor: owner,
			result: "succeeded",
			occurredAt: clock,
			policyJson: {
				operation: "action.decide",
				status: "approved",
				grantId: grant.id,
				version: 1,
			},
		});
	});

	test("MCP ToolGrants intersect resources, actions and data windows without widening", () => {
		const capabilityId = server();
		const action = service.create(
			input({ capabilityType: "mcp", capabilityId }),
			"agent-a",
		);
		const approved = service.decide(
			action.id,
			"approved",
			action.payloadHash,
			owner,
		);
		const grant = grants.get(approved.result!.grantId as string);
		expect(grant.scopes).toEqual(read);
		expect(grant.expiresAt).toBe(70_000);
		expect(grant.toolGrants).toHaveLength(2);
		expect(
			grant.toolGrants.find((tool) => tool.toolName === "documents"),
		).toMatchObject({
			grantId: grant.id,
			serverId: capabilityId,
			mode: "readonly",
			scopes: read,
			expiresAt: 70_000,
			version: 1,
			status: "active",
		});
		expect(
			grant.toolGrants.find((tool) => tool.toolName === "read-a"),
		).toMatchObject({
			grantId: grant.id,
			serverId: capabilityId,
			mode: "readonly",
			scopes: toolRead,
			expiresAt: 70_000,
			version: 1,
			status: "active",
		});
		expect(db.select().from(toolGrants).all()).toHaveLength(2);
	});

	test.each(["approved", "rejected"] as const)(
		"repeating %s is idempotent and its opposite is refused",
		(decision) => {
			const action = service.create(
				input({ idempotencyKey: "decided" }),
				"agent-a",
			);
			const decided = service.decide(
				action.id,
				decision,
				action.payloadHash,
				owner,
			);
			if (decision === "rejected") {
				expect(decided).toMatchObject({
					status: "rejected",
					decidedBy: owner,
					decidedAt: clock,
					result: null,
				});
				expect(grants.list()).toEqual([]);
				expect(db.select().from(toolGrants).all()).toEqual([]);
				expect(
					db
						.select()
						.from(auditEvents)
						.all()
						.find((event) => event.policyJson.operation === "action.decide"),
				).toMatchObject({
					actor: owner,
					requestId: action.id,
					result: "denied",
					policyJson: { status: "rejected" },
				});
			}
			const before = state();
			clock += 1;
			expect(
				service.decide(action.id, decision, action.payloadHash, owner),
			).toEqual(decided);
			expect(state()).toEqual(before);
			expect(() =>
				service.decide(
					action.id,
					decision === "approved" ? "rejected" : "approved",
					action.payloadHash,
					owner,
				),
			).toThrow("no longer awaiting approval");
			expect(state()).toEqual(before);
			expect(
				service.create(input({ idempotencyKey: "decided" }), "agent-a"),
			).toEqual(decided);
			expect(state()).toEqual(before);
		},
	);

	test("unbound/non-Owner decisions and revocation do not mutate state", () => {
		const action = service.create(input(), "agent-a");
		for (const userId of ["other-owner", "agent-a", "", ` ${owner} `]) {
			const before = state();
			for (const decision of ["approved", "rejected"] as const)
				expect(() =>
					service.decide(action.id, decision, action.payloadHash, userId),
				).toThrow("Owner");
			expect(() => service.revoke(action.id, userId)).toThrow("Owner");
			expect(state()).toEqual(before);
		}
		db.delete(ownerBindings).run();
		const before = state();
		expect(() =>
			service.decide(action.id, "approved", action.payloadHash, owner),
		).toThrow("Owner");
		expect(() => service.revoke(action.id, owner)).toThrow("Owner");
		expect(state()).toEqual(before);
	});

	test.each(["approved", "rejected"] as const)(
		"wrong expectedHash refuses %s even on an idempotent retry",
		(decision) => {
			const action = service.create(input(), "agent-a");
			let before = state();
			expect(() =>
				service.decide(action.id, decision, "0".repeat(64), owner),
			).toThrow("content changed");
			expect(state()).toEqual(before);
			service.decide(action.id, decision, action.payloadHash, owner);
			before = state();
			expect(() =>
				service.decide(action.id, decision, "0".repeat(64), owner),
			).toThrow("content changed");
			expect(state()).toEqual(before);
		},
	);

	test.each([
		["mode", { payloadJson: { capabilityType: "skill", mode: "allow" } }],
		[
			"reason",
			{
				payloadJson: {
					capabilityType: "skill",
					mode: "readonly",
					reason: "Tampered reason",
				},
			},
		],
		[
			"capabilityType",
			{ payloadJson: { capabilityType: "mcp", mode: "readonly" } },
		],
		["target", { target: "other-capability" }],
		["agentId", { agentId: "agent-b" }],
		["expiry", { expiresAt: 70_001 }],
		["scope resources", { scopesJson: [{ ...read[0]!, resourceIds: ["a"] }] }],
		[
			"scope actions",
			{ scopesJson: [{ ...read[0]!, actions: ["read", "write"] }] },
		],
		["scope from", { scopesJson: [{ ...read[0]!, from: 101 }] }],
		["scope to", { scopesJson: [{ ...read[0]!, to: 901 }] }],
	] as [string, Partial<typeof actionRequests.$inferInsert>][])(
		"recomputes the hash after stored %s tampering",
		(_name, mutation) => {
			const action = service.create(input(), "agent-a");
			db.update(actionRequests)
				.set(mutation)
				.where(eq(actionRequests.id, action.id))
				.run();
			const before = state();
			for (const decision of ["approved", "rejected"] as const)
				expect(() =>
					service.decide(action.id, decision, action.payloadHash, owner),
				).toThrow("content changed");
			expect(state()).toEqual(before);
		},
	);

	test("changing both the stored and supplied hash still requires the actual canonical payload", () => {
		const action = service.create(input(), "agent-a");
		const forgedHash = "f".repeat(64);
		db.update(actionRequests)
			.set({ payloadHash: forgedHash })
			.where(eq(actionRequests.id, action.id))
			.run();
		const before = state();
		expect(() =>
			service.decide(action.id, "approved", forgedHash, owner),
		).toThrow("content changed");
		expect(state()).toEqual(before);
	});

	test("the same decision cannot bypass integrity checks after success", () => {
		const action = service.create(input(), "agent-a");
		service.decide(action.id, "approved", action.payloadHash, owner);
		db.update(actionRequests)
			.set({ scopesJson: toolRead })
			.where(eq(actionRequests.id, action.id))
			.run();
		const before = state();
		expect(() =>
			service.decide(action.id, "approved", action.payloadHash, owner),
		).toThrow("content changed");
		expect(state()).toEqual(before);
	});

	test("an Agent paused after create cannot receive approval", () => {
		const action = service.create(input(), "agent-a");
		db.update(agentClients)
			.set({ status: "paused" })
			.where(eq(agentClients.id, "agent-a"))
			.run();
		const before = state();
		expect(() =>
			service.decide(action.id, "approved", action.payloadHash, owner),
		).toThrow();
		expect(state()).toEqual(before);
	});

	test.each([
		"deprecated",
		"untested",
		"failed",
		"reportless",
		"report-failed",
		"wrong-version",
		"wrong-capability",
		"wrong-type",
	])("approval refuses capability state %s", (mutation) => {
		const action = service.create(input(), "agent-a");
		const report = db
			.select()
			.from(skillPacks)
			.where(eq(skillPacks.id, skillId))
			.get()!.evalReportJson!;
		const changes: Record<string, Partial<typeof skillPacks.$inferInsert>> = {
			deprecated: { status: "deprecated" },
			untested: { evalStatus: "untested" },
			failed: { evalStatus: "failed" },
			reportless: { evalReportJson: null },
			"report-failed": { evalReportJson: { ...report, passed: false } },
			"wrong-version": { evalReportJson: { ...report, version: "2" } },
			"wrong-capability": {
				evalReportJson: { ...report, capabilityId: "other" },
			},
			"wrong-type": { evalReportJson: { ...report, type: "mcp" } },
		};
		db.update(skillPacks)
			.set(changes[mutation]!)
			.where(eq(skillPacks.id, skillId))
			.run();
		const before = state();
		expect(() =>
			service.decide(action.id, "approved", action.payloadHash, owner),
		).toThrow();
		expect(state()).toEqual(before);
	});

	test.each([
		"requested",
		"editing",
		"ready",
		"executing",
		"failed",
		"unknown",
		"expired",
		"revoked",
	] as const)("status %s cannot be decided", (status) => {
		const action = service.create(input(), "agent-a");
		db.update(actionRequests)
			.set({ status })
			.where(eq(actionRequests.id, action.id))
			.run();
		const before = state();
		for (const decision of ["approved", "rejected"] as const)
			expect(() =>
				service.decide(action.id, decision, action.payloadHash, owner),
			).toThrow("no longer awaiting approval");
		expect(state()).toEqual(before);
	});

	test.each([0, 1])(
		"expiry at/past its exact boundary refuses decisions (%s ms past)",
		(elapsed) => {
			const action = service.create(input(), "agent-a");
			clock = action.expiresAt + elapsed;
			expect(service.get(action.id).status).toBe("expired");
			expect(service.list()[0]?.status).toBe("expired");
			const before = state();
			for (const decision of ["approved", "rejected"] as const)
				expect(() =>
					service.decide(action.id, decision, action.payloadHash, owner),
				).toThrow("no longer awaiting approval");
			expect(state()).toEqual(before);
		},
	);

	test.each(["past", "future"])(
		"Scope %s data windows are not permission expiry",
		(window) => {
			const scopes: Scope[] = [
				{
					...read[0]!,
					from: window === "past" ? 100 : clock + 100,
					to: window === "past" ? 900 : clock + 900,
				},
			];
			const action = service.create(input({ scopes }), "agent-a");
			clock += 1;
			const approved = service.decide(
				action.id,
				"approved",
				action.payloadHash,
				owner,
			);
			expect(grants.get(approved.result!.grantId as string)).toMatchObject({
				scopes,
				expiresAt: action.expiresAt,
				status: "active",
			});
		},
	);
});

describe("external action transaction and version-safe revocation", () => {
	test("approved expansion increments existing Grant/ToolGrant versions and revokes only old dependent leases", () => {
		const capabilityId = server();
		const request = input({ capabilityType: "mcp", capabilityId });
		const first = service.create(request, "agent-a");
		const approved = service.decide(
			first.id,
			"approved",
			first.payloadHash,
			owner,
		);
		const old = grants.get(approved.result!.grantId as string);
		const unrelated = grants.upsert(input({ agentId: "agent-b" }), owner);
		lease("old-active", old);
		lease("old-issued", old, "issued");
		lease("unrelated", unrelated);
		const expansion = service.create(
			{ ...request, mode: "allow", scopes: ceiling, expiresAt: 80_000 },
			"agent-a",
		);
		const expanded = service.decide(
			expansion.id,
			"approved",
			expansion.payloadHash,
			owner,
		);
		const next = grants.get(old.id);
		expect(expanded.result).toEqual({
			grantId: old.id,
			version: 2,
			traceId: expect.stringMatching(/^trace_/),
		});
		expect(next).toMatchObject({
			id: old.id,
			version: 2,
			mode: "allow",
			scopes: ceiling,
			expiresAt: 80_000,
			status: "active",
		});
		expect(next.toolGrants).toHaveLength(3);
		for (const tool of old.toolGrants)
			expect(next.toolGrants.find((item) => item.id === tool.id)).toMatchObject(
				{ version: tool.version + 1, status: "active" },
			);
		expect(
			next.toolGrants.find((tool) => tool.toolName === "write-a"),
		).toMatchObject({
			version: 1,
			mode: "allow",
			scopes: [{ ...toolRead[0]!, actions: ["write"], from: 300, to: 600 }],
			expiresAt: 80_000,
		});
		expect(leaseStatus("old-active")).toBe("revoked");
		expect(leaseStatus("old-issued")).toBe("revoked");
		expect(leaseStatus("unrelated")).toBe("active");
		expect(grants.get(unrelated.id)).toEqual(unrelated);
		expect(
			db
				.select()
				.from(auditEvents)
				.all()
				.find(
					(event) =>
						event.policyJson.action === "grant.upsert" &&
						event.authorizationSnapshotJson.new &&
						(
							event.authorizationSnapshotJson.new as {
								id: string;
								version: number;
							}
						).id === old.id &&
						(event.authorizationSnapshotJson.new as { version: number })
							.version === 2,
				)?.authorizationSnapshotJson.expansion,
		).toMatchObject({ mode: true, scopes: true, expiresAt: true, tools: true });
	});

	test.each(["new", "existing"])(
		"decision audit failure rolls back %s Grant, tools, action and lease mutations after Grant audit succeeds",
		(scenario) => {
			const capabilityId = server();
			const request = input({ capabilityType: "mcp", capabilityId });
			let old: GrantDTO | undefined;
			if (scenario === "existing") {
				const first = service.create(request, "agent-a");
				const approved = service.decide(
					first.id,
					"approved",
					first.payloadHash,
					owner,
				);
				old = grants.get(approved.result!.grantId as string);
				lease("old-active", old);
				lease("old-issued", old, "issued");
			}
			const action = service.create(
				{ ...request, mode: "allow", scopes: ceiling, expiresAt: 80_000 },
				"agent-a",
			);
			const before = state();
			failDecisionAudit();
			expect(() =>
				service.decide(action.id, "approved", action.payloadHash, owner),
			).toThrow("Audit write failed");
			expect(state()).toEqual(before);
			expect(row(action.id)).toMatchObject({
				status: "awaiting_approval",
				decidedBy: null,
				decidedAt: null,
				resultJson: null,
			});
			if (old) {
				expect(grants.get(old.id)).toEqual(old);
				expect(leaseStatus("old-active")).toBe("active");
				expect(leaseStatus("old-issued")).toBe("issued");
			} else {
				expect(grants.list()).toEqual([]);
				expect(db.select().from(toolGrants).all()).toEqual([]);
			}
			db.$client.exec("DROP TRIGGER synthetic_decide_failure");
			const approved = service.decide(
				action.id,
				"approved",
				action.payloadHash,
				owner,
			);
			expect(approved.result).toEqual({
				grantId: old?.id ?? expect.any(String),
				version: old ? 2 : 1,
				traceId: expect.stringMatching(/^trace_/),
			});
			expect(
				grants.get(approved.result!.grantId as string).toolGrants,
			).toHaveLength(3);
			if (old) {
				expect(leaseStatus("old-active")).toBe("revoked");
				expect(leaseStatus("old-issued")).toBe("revoked");
			}
		},
	);

	test("revoke withdraws matching versions, ToolGrants and leases with audit", () => {
		const action = service.create(
			input({ capabilityType: "mcp", capabilityId: server() }),
			"agent-a",
		);
		const approved = service.decide(
			action.id,
			"approved",
			action.payloadHash,
			owner,
		);
		const grant = grants.get(approved.result!.grantId as string);
		lease("current", grant);
		const revoked = service.revoke(action.id, owner);
		expect(revoked.status).toBe("revoked");
		expect(revoked.result).toEqual(approved.result);
		expect(grants.get(grant.id)).toMatchObject({
			version: 2,
			status: "revoked",
		});
		expect(
			grants
				.get(grant.id)
				.toolGrants.every(
					(tool) => tool.status === "revoked" && tool.version === 2,
				),
		).toBe(true);
		expect(leaseStatus("current")).toBe("revoked");
		const before = grants.get(grant.id);
		service.revoke(action.id, owner);
		expect(grants.get(grant.id)).toEqual(before);
		expect(
			db
				.select()
				.from(auditEvents)
				.all()
				.filter((event) => event.policyJson.operation === "action.revoke"),
		).toHaveLength(2);
	});

	test("revoking an old action preserves a later Grant version, its tools and live leases", () => {
		const request = input({ capabilityType: "mcp", capabilityId: server() });
		const first = service.create(request, "agent-a");
		const approved = service.decide(
			first.id,
			"approved",
			first.payloadHash,
			owner,
		);
		const old = grants.get(approved.result!.grantId as string);
		lease("old", old);
		const later = service.create(
			{ ...request, mode: "allow", scopes: ceiling },
			"agent-a",
		);
		const result = service.decide(
			later.id,
			"approved",
			later.payloadHash,
			owner,
		);
		const current = grants.get(old.id);
		lease("current", current);
		expect(result.result?.version).toBe(2);
		expect(leaseStatus("old")).toBe("revoked");
		const before = state();
		expect(service.revoke(first.id, owner).status).toBe("revoked");
		expect(grants.get(old.id)).toEqual(current);
		expect(leaseStatus("current")).toBe("active");
		expect(db.select().from(toolGrants).all()).toEqual(before.tools);
		expect(
			db
				.select()
				.from(auditEvents)
				.all()
				.filter((event) => event.policyJson.action === "grant.revoke"),
		).toEqual([]);
		expect(service.get(later.id)).toEqual(result);
	});

	test("action revoke audit failure rolls back Grant/ToolGrant revocation and lease invalidation", () => {
		const action = service.create(
			input({ capabilityType: "mcp", capabilityId: server() }),
			"agent-a",
		);
		const approved = service.decide(
			action.id,
			"approved",
			action.payloadHash,
			owner,
		);
		lease("current", grants.get(approved.result!.grantId as string));
		const before = state();
		db.$client.exec(
			"CREATE TRIGGER synthetic_revoke_failure BEFORE INSERT ON audit_events WHEN json_extract(NEW.policy_json, '$.operation') = 'action.revoke' BEGIN SELECT RAISE(ABORT, 'synthetic-revoke-failure'); END",
		);
		expect(() => service.revoke(action.id, owner)).toThrow(
			"Audit write failed",
		);
		expect(state()).toEqual(before);
	});
});
