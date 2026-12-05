import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import {
	activationEvidence,
	agentClients,
	agentGrants,
	auditEvents,
	contextPacks,
	credentialBindings,
	mcpServers,
	ownerBindings,
	runtimeLeases,
	skillPacks,
	toolGrants,
} from "../db/schema";
import { AgentService } from "./agents";
import { GrantService } from "./grants";
import { LeaseService } from "./leases";
import { PackService } from "./packs";
import { RegistryService } from "./registry";

let db: DaemonDatabase;
let leases: LeaseService;
let packs: PackService;
let agents: AgentService;
let clock: number;
const scopes: Scope[] = [
	{ resourceType: "docs", resourceIds: ["a"], actions: ["read"] },
];
const actor = "owner-fixture";
beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	clock = 1000;
	leases = new LeaseService(db, { now: () => clock });
	packs = new PackService(db, { now: () => clock });
	agents = new AgentService(db, { now: () => clock });
	for (const id of ["a", "b"]) {
		db.insert(agentClients).values({ id, kind: "qoder", name: id }).run();
		db.insert(agentGrants)
			.values({
				id: `grant-${id}`,
				agentId: id,
				capabilityType: "skill",
				capabilityId: "skill",
				mode: "allow",
				scopesJson: scopes,
				expiresAt: 80_000,
			})
			.run();
	}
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
			compatibleAgentsJson: ["qoder"],
			evalStatus: "passed",
			evalReportJson: {
				passed: true,
				type: "skill",
				capabilityId: "skill",
				version: "1",
			},
		})
		.run();
});
afterEach(() => db.$client.close());
function active(ttlSeconds = 1800, grantIds = ["grant-a", "grant-b"]) {
	const pack = packs.create(
		{
			task: "Synthetic task",
			persona: "Assistant",
			scopes,
			capabilityRefs: [{ type: "skill", id: "skill", version: "1" }],
			grantIds,
			allowedActions: ["read"],
			ttlSeconds,
		},
		actor,
	);
	const preview = packs.preview(pack.id);
	return packs.activate(pack.id, preview.previewFingerprint, actor).pack;
}
function rejectAudits() {
	db.$client.exec(
		"CREATE TRIGGER synthetic_fail BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
	);
}

describe("live nontransferable leases", () => {
	test("real Registry evaluation and Owner Grant services close the synthetic runtime workflow", () => {
		db.insert(ownerBindings).values({ id: "owner", userId: actor }).run();
		const registry = new RegistryService(db, { now: () => clock });
		const grants = new GrantService(db, { now: () => clock });
		const capability = registry.registerSkill(
			{
				name: "Integration",
				version: "1",
				sourcePath: "/synthetic/never-read",
				compatibleAgents: ["qoder"],
				manifest: {
					scopes,
					dependencies: { toolRequired: false, credentialRequired: false },
				},
			},
			actor,
		);
		expect(registry.evaluate("skill", capability.id, actor).evalStatus).toBe(
			"passed",
		);
		const grant = grants.upsert(
			{
				agentId: "a",
				capabilityType: "skill",
				capabilityId: capability.id,
				mode: "readonly",
				scopes,
				expiresAt: 60_000,
			},
			actor,
		);
		const pack = packs.create(
			{
				task: "Synthetic integration",
				persona: "Assistant",
				scopes,
				capabilityRefs: [
					{ type: "skill", id: capability.id, version: capability.version },
				],
				grantIds: [grant.id],
				allowedActions: ["read"],
			},
			actor,
		);
		packs.activate(pack.id, packs.preview(pack.id).previewFingerprint, actor);
		const issued = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		expect(leases.validate(issued.token, "a").scopes).toEqual(scopes);
		grants.revoke(grant.id, actor);
		expect(leases.get(issued.lease.id).status).toBe("revoked");
		expect(() => leases.validate(issued.token, "a")).toThrow();
	});
	test("only active matching previews and active Agents can issue, without a prior lease", () => {
		const draft = packs.create(
			{
				task: "Synthetic",
				persona: "Assistant",
				scopes,
				capabilityRefs: [{ type: "skill", id: "skill", version: "1" }],
				grantIds: ["grant-a"],
				allowedActions: ["read"],
			},
			actor,
		);
		expect(() =>
			leases.issue({ packId: draft.id, agentId: "a" }, actor),
		).toThrow();
		const pack = active();
		expect(
			leases.issue({ packId: pack.id, agentId: "a" }, actor).token,
		).toMatch(/^ctx_lease_[a-f0-9]{64}$/);
		agents.pause("b", actor);
		expect(() =>
			leases.issue({ packId: pack.id, agentId: "b" }, actor),
		).toThrow();
	});
	test("hash-only storage, safe DTOs and cross-Agent rejection do not revoke the victim", () => {
		const pack = active();
		const issued = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		expect(issued.lease.grantIds).toEqual(["grant-a"]);
		const stored = db.select().from(runtimeLeases).get()!;
		expect(stored.tokenHash).toBe(
			createHash("sha256").update(issued.token).digest("hex"),
		);
		for (const data of [
			issued.lease,
			leases.get(issued.lease.id),
			leases.list(),
		]) {
			expect(JSON.stringify(data)).not.toContain("tokenHash");
			expect(JSON.stringify(data)).not.toContain(issued.token);
		}
		expect(() => leases.validate(issued.token, "b")).toThrow();
		expect(leases.get(issued.lease.id).status).toBe("issued");
		expect(leases.validate(issued.token, "a").scopes).toEqual(scopes);
		expect(
			db
				.select()
				.from(auditEvents)
				.all()
				.some((event) => event.policyJson.code === "lease_agent_mismatch"),
		).toBe(true);
	});
	test("TTL clamps to activation deadline and grant expiry; boundaries deny with evidence", () => {
		const pack = active(10);
		clock += 3000;
		const issued = leases.issue(
			{ packId: pack.id, agentId: "a", ttlSeconds: 86400 },
			actor,
		);
		expect(issued.lease.expiresAt).toBe(11_000);
		clock = 11_000;
		expect(() => leases.validate(issued.token, "a")).toThrow();
		expect(leases.get(issued.lease.id).status).toBe("expired");
		expect(
			db
				.select()
				.from(activationEvidence)
				.all()
				.some(
					(event) => event.kind === "deny" && event.leaseId === issued.lease.id,
				),
		).toBe(true);
		clock = 1000;
		const longer = active();
		const grantBound = leases.issue({ packId: longer.id, agentId: "a" }, actor);
		expect(grantBound.lease.expiresAt).toBe(80_000);
		for (const ttlSeconds of [0, -1, 86401, 1.5])
			expect(() =>
				leases.issue({ packId: longer.id, agentId: "a", ttlSeconds }, actor),
			).toThrow();
	});
	test("default TTL is thirty minutes and max is twenty-four hours", () => {
		db.update(agentGrants)
			.set({ expiresAt: clock + 2 * 86400_000 })
			.run();
		const pack = active(86400);
		expect(
			leases.issue({ packId: pack.id, agentId: "a" }, actor).lease.expiresAt,
		).toBe(clock + 1800_000);
		expect(
			leases.issue({ packId: pack.id, agentId: "a", ttlSeconds: 86400 }, actor)
				.lease.expiresAt,
		).toBe(clock + 86400_000);
	});
	test("grant version changes reject only the affected Agent and prevent stale-preview issue", () => {
		const pack = active();
		const a = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		const b = leases.issue({ packId: pack.id, agentId: "b" }, actor);
		db.update(agentGrants)
			.set({ version: 2 })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		expect(() => leases.validate(a.token, "a")).toThrow();
		expect(leases.get(a.lease.id).status).toBe("revoked");
		expect(leases.validate(b.token, "b").lease.status).toBe("active");
		expect(() =>
			leases.issue({ packId: pack.id, agentId: "a" }, actor),
		).toThrow();
		expect(
			leases.issue({ packId: pack.id, agentId: "b" }, actor).lease.agentId,
		).toBe("b");
		expect(
			db
				.select()
				.from(activationEvidence)
				.all()
				.some((event) => event.kind === "deny" && event.leaseId === a.lease.id),
		).toBe(true);
	});
	test("current scopes, revocation and Pack revision are checked on every use", () => {
		const pack = active();
		const issued = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		leases.validate(issued.token, "a");
		db.update(agentGrants)
			.set({ scopesJson: [{ ...scopes[0]!, resourceIds: ["other"] }] })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		expect(() => leases.validate(issued.token, "a")).toThrow();
		db.update(agentGrants)
			.set({ scopesJson: scopes })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		const second = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		db.update(contextPacks)
			.set({ revision: 2 })
			.where(eq(contextPacks.id, pack.id))
			.run();
		expect(() => leases.validate(second.token, "a")).toThrow();
	});
	test("MCP tool and credential versions are bound; TTL observes both expiries", () => {
		db.insert(credentialBindings)
			.values({
				id: "credential",
				provider: "synthetic",
				keychainService: "never-used",
				keychainAccount: "never-used",
				handlePrefix: "synthetic",
				scopesJson: scopes,
				rotationDueAt: 50_000,
			})
			.run();
		db.insert(mcpServers)
			.values({
				id: "server",
				name: "Synthetic",
				version: "1",
				transport: "stdio",
				commandJson: { command: "never-executed" },
				credentialId: "credential",
				toolsJson: [
					{
						name: "read",
						scopes,
						dependencies: { toolRequired: false, credentialRequired: true },
					},
				],
				evalStatus: "passed",
				evalReportJson: {
					passed: true,
					type: "mcp",
					capabilityId: "server",
					version: "1",
				},
			})
			.run();
		db.insert(agentGrants)
			.values({
				id: "mcp-grant",
				agentId: "a",
				capabilityType: "mcp",
				capabilityId: "server",
				mode: "allow",
				scopesJson: scopes,
				expiresAt: 70_000,
			})
			.run();
		db.insert(toolGrants)
			.values({
				id: "tool",
				grantId: "mcp-grant",
				serverId: "server",
				toolName: "read",
				mode: "allow",
				scopesJson: scopes,
				expiresAt: 60_000,
			})
			.run();
		const pack = packs.create(
			{
				task: "Synthetic MCP",
				persona: "Assistant",
				scopes,
				capabilityRefs: [{ type: "mcp", id: "server", version: "1" }],
				grantIds: ["mcp-grant"],
				allowedActions: ["read"],
			},
			actor,
		);
		packs.activate(pack.id, packs.preview(pack.id).previewFingerprint, actor);
		const first = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		expect(first.lease.expiresAt).toBe(50_000);
		expect(first.lease.dependencyVersions).toEqual({
			"grant:mcp-grant": 1,
			"tool:tool": 1,
			"credential:credential": 1,
		});
		db.update(toolGrants)
			.set({ version: 2 })
			.where(eq(toolGrants.id, "tool"))
			.run();
		expect(() => leases.validate(first.token, "a")).toThrow();
		db.update(toolGrants)
			.set({ version: 1 })
			.where(eq(toolGrants.id, "tool"))
			.run();
		const second = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		db.update(credentialBindings)
			.set({ version: 2 })
			.where(eq(credentialBindings.id, "credential"))
			.run();
		expect(() => leases.validate(second.token, "a")).toThrow();
	});
	test("tampering with active preview confirmation or widening stored scopes denies with evidence", () => {
		const pack = active();
		const issued = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		db.update(contextPacks)
			.set({ previewFingerprint: "a".repeat(64) })
			.where(eq(contextPacks.id, pack.id))
			.run();
		expect(() => leases.validate(issued.token, "a")).toThrow();
		const secondPack = active();
		const second = leases.issue({ packId: secondPack.id, agentId: "a" }, actor);
		db.update(runtimeLeases)
			.set({
				scopesJson: [{ ...scopes[0]!, resourceIds: ["ungranted-resource"] }],
			})
			.where(eq(runtimeLeases.id, second.lease.id))
			.run();
		expect(() => leases.validate(second.token, "a")).toThrow();
		expect(
			db
				.select()
				.from(activationEvidence)
				.all()
				.some(
					(event) => event.kind === "deny" && event.leaseId === second.lease.id,
				),
		).toBe(true);
	});
	test("Pack revoke atomically revokes its leases; unrelated Packs remain usable", () => {
		const pack = active();
		const other = active();
		const first = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		const second = leases.issue({ packId: other.id, agentId: "a" }, actor);
		packs.revoke(pack.id, actor);
		expect(leases.get(first.lease.id).status).toBe("revoked");
		expect(leases.validate(second.token, "a").lease.status).toBe("active");
	});
	test("audit failure rolls back issue, revoke, use and denial invalidation", () => {
		const pack = active();
		const first = leases.issue({ packId: pack.id, agentId: "a" }, actor);
		rejectAudits();
		expect(() =>
			leases.issue({ packId: pack.id, agentId: "a" }, actor),
		).toThrow();
		expect(leases.list()).toHaveLength(1);
		expect(() => leases.revoke(first.lease.id, actor)).toThrow();
		expect(leases.get(first.lease.id).status).toBe("issued");
		expect(() => leases.validate(first.token, "a")).toThrow();
		expect(leases.get(first.lease.id).usedAt).toBeNull();
		db.update(agentGrants)
			.set({ version: 2 })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		expect(() => leases.validate(first.token, "a")).toThrow();
		expect(leases.get(first.lease.id).status).toBe("issued");
		expect(() => packs.revoke(pack.id, actor)).toThrow();
		expect(packs.get(pack.id).status).toBe("active");
		expect(leases.get(first.lease.id).status).toBe("issued");
	});
});
