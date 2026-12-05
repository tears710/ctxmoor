import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { GrantMode, Scope } from "@ctxmoor/core";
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
	skillPacks,
	toolGrants,
} from "../db/schema";
import { type PackInput, PackService } from "./packs";

let db: DaemonDatabase;
let service: PackService;
let clock: number;
const scopes: Scope[] = [
	{ resourceType: "docs", resourceIds: ["a", "b"], actions: ["read", "write"] },
];
const deps = { toolRequired: false, credentialRequired: false };
const actor = "owner-fixture";
beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	clock = 1000;
	service = new PackService(db, { now: () => clock });
	for (const id of ["agent-a", "agent-b"])
		db.insert(agentClients).values({ id, kind: "qoder", name: id }).run();
	db.insert(skillPacks)
		.values({
			id: "skill",
			name: "Synthetic",
			version: "1",
			sourcePath: "/synthetic/skill",
			manifestJson: { scopes, dependencies: deps },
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
	grant("grant-a", "agent-a", "skill", "skill");
});
afterEach(() => db.$client.close());
function grant(
	id: string,
	agentId: string,
	capabilityType: "skill" | "mcp",
	capabilityId: string,
	mode: GrantMode = "allow",
	grantScopes = scopes,
) {
	db.insert(agentGrants)
		.values({
			id,
			agentId,
			capabilityType,
			capabilityId,
			mode,
			scopesJson: grantScopes,
			expiresAt: 100_000,
		})
		.run();
}
function input(extra: Partial<PackInput> = {}): PackInput {
	return {
		task: "Summarize synthetic documents",
		persona: "Assistant",
		scopes,
		capabilityRefs: [{ type: "skill", id: "skill", version: "1" }],
		grantIds: ["grant-a"],
		allowedActions: ["read", "write"],
		...extra,
	};
}
function server(credentialId?: string) {
	db.insert(mcpServers)
		.values({
			id: "server",
			name: "Synthetic MCP",
			version: "1",
			transport: "stdio",
			commandJson: { command: "never-executed", args: [] },
			toolsJson: [
				{
					name: "documents",
					scopes,
					dependencies: { ...deps, credentialRequired: !!credentialId },
				},
			],
			credentialId,
			evalStatus: "passed",
			evalReportJson: {
				passed: true,
				type: "mcp",
				capabilityId: "server",
				version: "1",
			},
		})
		.run();
	grant("server-grant", "agent-a", "mcp", "server");
}
function tool() {
	db.insert(toolGrants)
		.values({
			id: "tool",
			grantId: "server-grant",
			serverId: "server",
			toolName: "documents",
			mode: "allow",
			scopesJson: scopes,
			expiresAt: 90_000,
		})
		.run();
}
function credential() {
	db.insert(credentialBindings)
		.values({
			id: "credential",
			provider: "synthetic",
			keychainService: "never-read",
			keychainAccount: "never-read",
			handlePrefix: "synthetic",
			scopesJson: scopes,
			rotationDueAt: 80_000,
		})
		.run();
}
function rejectAudits() {
	db.$client.exec(
		"CREATE TRIGGER synthetic_fail BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
	);
}

describe("normalized pack authorization", () => {
	test("rejects empty tasks, legacy scopes and invalid Core budgets/TTLs", () => {
		for (const extra of [
			{ task: " " },
			{ persona: "" },
			{ scopes: ["read:docs"] },
			{ ttlSeconds: 0 },
			{ ttlSeconds: 86401 },
			{ tokenBudget: 0 },
			{ allowedActions: ["execute"] },
		]) {
			expect(() =>
				service.create(input(extra as Partial<PackInput>), actor),
			).toThrow();
		}
		expect(service.list()).toEqual([]);
	});
	test("creates JSON objects, previews estimated tokens and activates without fictional evidence", () => {
		const pack = service.create(input(), actor);
		expect(db.select().from(contextPacks).get()?.scopesJson).toEqual(scopes);
		expect(pack.status).toBe("draft");
		const preview = service.preview(pack.id);
		expect(preview.allowed).toBe(true);
		expect(preview.estimatedTokens).toBeGreaterThan(0);
		expect(preview.previewFingerprint).toMatch(/^[a-f0-9]{64}$/);
		expect(
			service.activate(pack.id, preview.previewFingerprint, actor).pack.status,
		).toBe("active");
		expect(db.select().from(activationEvidence).all()).toEqual([]);
		expect(service.get(pack.id).policy).toEqual({
			allowedActions: ["read", "write"],
		});
	});
	test("a capability-only draft is possible without a business source but missing grants cannot activate", () => {
		const pack = service.create(input({ grantIds: [] }), actor);
		const preview = service.preview(pack.id);
		expect(preview.deniedReasons).toContain("missing_capability_grant");
		expect(() =>
			service.activate(pack.id, preview.previewFingerprint, actor),
		).toThrow();
	});
	test("unregistered, untested and missing capabilities fail closed", () => {
		const pack = service.create(input(), actor);
		for (const state of [
			{ status: "deprecated" as const },
			{ status: "registered" as const, evalStatus: "untested" as const },
			{ evalStatus: "failed" as const },
		]) {
			db.update(skillPacks).set(state).where(eq(skillPacks.id, "skill")).run();
			expect(service.preview(pack.id).deniedReasons).toContain(
				"capability_unregistered_or_untested",
			);
		}
		const absent = service.create(
			input({
				capabilityRefs: [{ type: "skill", id: "absent", version: "1" }],
			}),
			actor,
		);
		expect(service.preview(absent.id).allowed).toBe(false);
	});
	test("malformed declarations do not recover as legacy scopes", () => {
		db.insert(skillPacks)
			.values({
				id: "malformed",
				name: "Malformed",
				version: "1",
				sourcePath: "/synthetic",
				manifestJson: { scopes: ["read:docs"] },
				compatibleAgentsJson: ["qoder"],
				evalStatus: "passed",
			})
			.run();
		grant("malformed-grant", "agent-a", "skill", "malformed");
		const pack = service.create(
			input({
				capabilityRefs: [{ type: "skill", id: "malformed", version: "1" }],
				grantIds: ["malformed-grant"],
			}),
			actor,
		);
		expect(service.preview(pack.id).deniedReasons).toContain(
			"invalid_or_unavailable_declaration",
		);
	});
	test("Grant four modes, policy and resource/action Cartesian boundaries use Core intersection", () => {
		const limited: Scope[] = [
			{ resourceType: "docs", resourceIds: ["a"], actions: ["read"] },
			{ resourceType: "docs", resourceIds: ["b"], actions: ["write"] },
		];
		db.update(agentGrants)
			.set({ scopesJson: limited, mode: "draft" })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		const pack = service.create(input(), actor);
		expect(service.preview(pack.id).effectiveScopes).toEqual([limited[0]!]);
		db.update(agentGrants)
			.set({ mode: "deny" })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		expect(service.preview(pack.id).deniedReasons).toContain(
			"capability_denied",
		);
		db.update(agentGrants)
			.set({ mode: "readonly" })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		expect(service.preview(pack.id).effectiveScopes).toEqual([limited[0]!]);
	});
	test("revoked and expired Grants and exhausted budgets cannot activate", () => {
		const pack = service.create(input(), actor);
		for (const state of [
			{ status: "revoked" as const },
			{ status: "active" as const, expiresAt: clock },
		]) {
			db.update(agentGrants)
				.set(state)
				.where(eq(agentGrants.id, "grant-a"))
				.run();
			const preview = service.preview(pack.id);
			expect(preview.allowed).toBe(false);
			expect(() =>
				service.activate(pack.id, preview.previewFingerprint, actor),
			).toThrow();
		}
		db.update(agentGrants)
			.set({ expiresAt: 100_000 })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		const future = service.create(
			input({ scopes: [{ ...scopes[0]!, from: clock + 1 }] }),
			actor,
		);
		expect(service.preview(future.id).allowed).toBe(true);
		const budget = service.create(input({ tokenBudget: 1 }), actor);
		expect(service.preview(budget.id).deniedReasons).toContain(
			"token_budget_exceeded",
		);
	});
	test("shared Pack filters every returned grant and permission to the requesting Agent", () => {
		const ownScopes: Scope[] = [
			{ resourceType: "docs", resourceIds: ["a"], actions: ["read"] },
		];
		db.update(agentGrants)
			.set({ scopesJson: ownScopes })
			.where(eq(agentGrants.id, "grant-a"))
			.run();
		grant("grant-b", "agent-b", "skill", "skill", "allow", [
			{ resourceType: "docs", resourceIds: ["b"], actions: ["write"] },
		]);
		const pack = service.create(
			input({ grantIds: ["grant-a", "grant-b"] }),
			actor,
		);
		const own = service.preview(pack.id, "agent-a");
		expect(own.effectiveScopes).toEqual(ownScopes);
		expect(own.pack.grantIds).toEqual(["grant-a"]);
		expect(JSON.stringify(own)).not.toContain("grant-b");
		expect(JSON.stringify(own)).not.toContain("agent-b");
		expect(service.preview(pack.id, "unknown").allowed).toBe(false);
	});
	test("preview binds grant version, input changes and Pack revision", () => {
		for (const mutation of [
			() =>
				db
					.update(agentGrants)
					.set({ version: 2 })
					.where(eq(agentGrants.id, "grant-a"))
					.run(),
			() =>
				db.update(contextPacks).set({ task: "Changed synthetic task" }).run(),
			() => db.update(contextPacks).set({ revision: 2 }).run(),
		]) {
			const pack = service.create(input(), actor);
			const preview = service.preview(pack.id);
			mutation();
			expect(() =>
				service.activate(pack.id, preview.previewFingerprint, actor),
			).toThrow();
		}
	});
	test("data windows remain valid independently of the permission clock", () => {
		const window = [{ ...scopes[0]!, from: 0, to: clock - 1 }];
		const pack = service.create(input({ scopes: window }), actor);
		const preview = service.preview(pack.id);
		expect(preview.allowed).toBe(true);
		expect(preview.effectiveScopes).toEqual(window);
		clock += 10;
		expect(
			service.activate(pack.id, preview.previewFingerprint, actor).pack.status,
		).toBe("active");
	});
	test("new capability versions require new refs and invalidate old preview confirmation", () => {
		const pack = service.create(input(), actor);
		const preview = service.preview(pack.id);
		db.insert(skillPacks)
			.values({
				id: "skill-v2",
				name: "Synthetic",
				version: "2",
				sourcePath: "/synthetic/v2",
				manifestJson: { scopes, dependencies: deps },
				compatibleAgentsJson: ["qoder"],
				evalStatus: "passed",
				evalReportJson: {
					passed: true,
					type: "skill",
					capabilityId: "skill-v2",
					version: "2",
				},
			})
			.run();
		grant("v2-grant", "agent-a", "skill", "skill-v2");
		db.update(contextPacks)
			.set({
				capabilityRefsJson: [{ type: "skill", id: "skill-v2", version: "2" }],
				grantIdsJson: ["v2-grant"],
			})
			.where(eq(contextPacks.id, pack.id))
			.run();
		expect(() =>
			service.activate(pack.id, preview.previewFingerprint, actor),
		).toThrow();
		expect(service.preview(pack.id).previewFingerprint).not.toBe(
			preview.previewFingerprint,
		);
	});
	test("MCP requires a declared tool under the exact parent/server Grant", () => {
		server();
		const pack = service.create(
			input({
				capabilityRefs: [{ type: "mcp", id: "server", version: "1" }],
				grantIds: ["server-grant"],
			}),
			actor,
		);
		expect(service.preview(pack.id).deniedReasons).toContain(
			"missing_tool_grant",
		);
		tool();
		expect(service.preview(pack.id).allowed).toBe(true);
		db.update(toolGrants)
			.set({ status: "revoked" })
			.where(eq(toolGrants.id, "tool"))
			.run();
		expect(service.preview(pack.id).deniedReasons).toContain("tool_revoked");
	});
	test("credential dependency follows MCP binding, expiry and versions", () => {
		credential();
		server("credential");
		tool();
		const pack = service.create(
			input({
				capabilityRefs: [{ type: "mcp", id: "server", version: "1" }],
				grantIds: ["server-grant"],
			}),
			actor,
		);
		const preview = service.preview(pack.id);
		expect(preview.allowed).toBe(true);
		expect(preview.credentialRefs).toEqual(["credential"]);
		expect(preview.minExpiresAt).toBe(80_000);
		db.update(credentialBindings)
			.set({ version: 2 })
			.where(eq(credentialBindings.id, "credential"))
			.run();
		expect(() =>
			service.activate(pack.id, preview.previewFingerprint, actor),
		).toThrow();
		db.update(credentialBindings)
			.set({ rotationDueAt: clock })
			.where(eq(credentialBindings.id, "credential"))
			.run();
		expect(service.preview(pack.id).deniedReasons).toContain(
			"credential_inactive_or_expired",
		);
	});
	test("missing required credential is denied even when ToolGrant exists", () => {
		db.insert(mcpServers)
			.values({
				id: "server",
				name: "Synthetic",
				version: "1",
				transport: "stdio",
				commandJson: { command: "never-executed" },
				toolsJson: [
					{
						name: "documents",
						scopes,
						dependencies: { ...deps, credentialRequired: true },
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
		grant("server-grant", "agent-a", "mcp", "server");
		tool();
		const pack = service.create(
			input({
				capabilityRefs: [{ type: "mcp", id: "server", version: "1" }],
				grantIds: ["server-grant"],
			}),
			actor,
		);
		expect(service.preview(pack.id).deniedReasons).toContain(
			"missing_credential_dependency",
		);
	});
	test("Skill cannot use arbitrary ToolGrants; explicit evaluated MCP dependency is required", () => {
		server();
		tool();
		db.insert(skillPacks)
			.values({
				id: "dependent",
				name: "Dependent",
				version: "1",
				sourcePath: "/synthetic",
				manifestJson: { scopes, dependencies: { ...deps, toolRequired: true } },
				compatibleAgentsJson: ["qoder"],
				evalStatus: "passed",
				evalReportJson: {
					passed: true,
					type: "skill",
					capabilityId: "dependent",
					version: "1",
				},
			})
			.run();
		grant("dependent-grant", "agent-a", "skill", "dependent");
		const pack = service.create(
			input({
				capabilityRefs: [{ type: "skill", id: "dependent", version: "1" }],
				grantIds: ["dependent-grant", "server-grant"],
			}),
			actor,
		);
		expect(service.preview(pack.id).deniedReasons).toContain(
			"unresolved_skill_dependency",
		);
		db.update(skillPacks)
			.set({
				evalReportJson: {
					passed: true,
					type: "skill",
					capabilityId: "dependent",
					version: "1",
					dependencyVersions: [{ type: "mcp", id: "server", version: "1" }],
				},
			})
			.where(eq(skillPacks.id, "dependent"))
			.run();
		expect(service.preview(pack.id).allowed).toBe(true);
		db.update(agentGrants)
			.set({ status: "revoked" })
			.where(eq(agentGrants.id, "server-grant"))
			.run();
		expect(service.preview(pack.id).deniedReasons).toContain(
			"required_tool_dependency_denied",
		);
	});
	test("audit failure rolls back create, activation and revocation", () => {
		const pack = service.create(input(), actor);
		const preview = service.preview(pack.id);
		const before = db.select().from(auditEvents).all().length;
		rejectAudits();
		expect(() => service.create(input(), actor)).toThrow();
		expect(service.list()).toHaveLength(1);
		expect(() =>
			service.activate(pack.id, preview.previewFingerprint, actor),
		).toThrow();
		expect(service.get(pack.id).status).toBe("preview");
		expect(() => service.revoke(pack.id, actor)).toThrow();
		expect(service.get(pack.id).status).toBe("preview");
		expect(db.select().from(auditEvents).all()).toHaveLength(before);
	});
});
