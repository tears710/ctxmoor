import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	effectiveGrant,
	type GrantMode,
	type Scope,
	type ScopeAction,
} from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import {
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
import { GrantService, type UpsertInput } from "./grants";
import { RegistryService } from "./registry";

const owner = "synthetic-owner";
const ceiling: Scope[] = [
	{
		resourceType: "document",
		resourceIds: ["a", "b"],
		actions: ["read", "draft", "request", "write", "delete", "send"],
		from: 1000,
		to: 9000,
	},
];
const read: Scope[] = [
	{
		resourceType: "document",
		resourceIds: ["a"],
		actions: ["read"],
		from: 2000,
		to: 7000,
	},
];
let db: DaemonDatabase;
let service: GrantService;
let now: number;

function skill(
	id = "skill",
	evalStatus: "passed" | "untested" | "failed" = "passed",
	status: "registered" | "deprecated" = "registered",
	scopes = ceiling,
) {
	db.insert(skillPacks)
		.values({
			id,
			name: id,
			version: "1",
			sourcePath: "/synthetic/skill",
			compatibleAgentsJson: ["qoder"],
			manifestJson: {
				scopes,
				dependencies: { toolRequired: false, credentialRequired: false },
			},
			status,
			evalStatus,
			evalReportJson:
				evalStatus === "passed"
					? { passed: true, capabilityId: id, type: "skill", version: "1" }
					: null,
		})
		.run();
}
function mcp(id = "server", credentialId?: string) {
	db.insert(mcpServers)
		.values({
			id,
			name: id,
			version: "1",
			transport: "http",
			endpoint: "https://synthetic.invalid/mcp",
			credentialId,
			toolsJson: [
				{
					name: "read",
					scopes: read,
					dependencies: { toolRequired: true, credentialRequired: false },
				},
				{
					name: "edit",
					scopes: ceiling,
					dependencies: {
						toolRequired: true,
						credentialRequired: !!credentialId,
					},
				},
			],
			evalStatus: "passed",
			status: "registered",
			evalReportJson: {
				passed: true,
				capabilityId: id,
				type: "mcp",
				version: "1",
			},
		})
		.run();
}
function credential(
	id = "credential",
	expiry = 8000,
	status: "active" | "expired" | "revoked" = "active",
) {
	db.insert(credentialBindings)
		.values({
			id,
			provider: "cookie-http:synthetic.invalid",
			keychainService: "synthetic-only",
			keychainAccount: id,
			handlePrefix: "cred_fixture",
			scopesJson: ceiling,
			ttlSeconds: 10,
			rotationDueAt: expiry,
			status,
		})
		.run();
}
function input(overrides: Partial<UpsertInput> = {}): UpsertInput {
	return {
		agentId: "agent-a",
		capabilityType: "skill",
		capabilityId: "skill",
		mode: "readonly",
		scopes: read,
		expiresAt: 6000,
		...overrides,
	};
}
function lease(
	id: string,
	grantId: string,
	options: {
		agentId?: string;
		tools?: string[];
		dependencies?: Record<string, number>;
		status?: "active" | "issued";
	} = {},
) {
	db.insert(runtimeLeases)
		.values({
			id,
			agentId: options.agentId ?? "agent-a",
			packId: "pack",
			packRevision: 1,
			grantIdsJson: [grantId],
			toolGrantIdsJson: options.tools ?? [],
			credentialRefsJson: [],
			dependencyVersionsJson: options.dependencies ?? { [grantId]: 1 },
			scopesJson: read,
			tokenHash: id
				.charCodeAt(id.length - 1)
				.toString(16)
				.padStart(64, "0"),
			expiresAt: 6000,
			status: options.status ?? "active",
		})
		.run();
}
function status(id: string) {
	return db.select().from(runtimeLeases).where(eq(runtimeLeases.id, id)).get()
		?.status;
}
function failAudit() {
	db.$client.exec(
		"CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic-sensitive-failure'); END",
	);
}

beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	now = 2000;
	service = new GrantService(db, { now: () => now });
	db.insert(ownerBindings).values({ id: "owner", userId: owner }).run();
	db.insert(agentClients)
		.values([
			{ id: "agent-a", kind: "qoder", name: "A", apiKeyHash: "a".repeat(64) },
			{ id: "agent-b", kind: "codex", name: "B" },
		])
		.run();
	db.insert(contextPacks)
		.values({
			id: "pack",
			taskId: "task",
			task: "Synthetic task",
			persona: "fixture",
		})
		.run();
	skill();
});
afterEach(() => db.$client.close());

describe("GrantService registration and DTO contract", () => {
	test("matrix has three sections, denies missing cells and accepts no Agents", () => {
		const matrix = service.matrix();
		expect(Object.keys(matrix)).toEqual(["agents", "capabilities", "cells"]);
		expect(matrix.cells).toHaveLength(2);
		expect(
			matrix.cells.every(
				(cell) => cell.mode === "deny" && cell.grantId === null,
			),
		).toBe(true);
		expect(JSON.stringify(matrix)).not.toContain("apiKeyHash");
		db.delete(agentClients).run();
		expect(service.matrix()).toMatchObject({ agents: [], cells: [] });
		expect(service.matrix().capabilities).toHaveLength(1);
	});

	test("registry registration requires evaluation before a production grant", () => {
		const registry = new RegistryService(db, { now: () => now });
		const registered = registry.registerSkill(
			{
				name: "Registered fixture",
				version: "1",
				sourcePath: "/synthetic/reference",
				compatibleAgents: ["qoder"],
				manifest: {
					scopes: ceiling,
					dependencies: { toolRequired: false, credentialRequired: false },
				},
			},
			owner,
		);
		expect(() =>
			service.upsert(input({ capabilityId: registered.id }), owner),
		).toThrow("evaluated");
		expect(registry.evaluate("skill", registered.id, owner).evalStatus).toBe(
			"passed",
		);
		expect(
			service.upsert(input({ capabilityId: registered.id }), owner).mode,
		).toBe("readonly");
	});

	test("missing, failed, deprecated, reportless and foreign Agents are rejected", () => {
		skill("untested", "untested");
		skill("failed", "failed");
		skill("deprecated", "passed", "deprecated");
		for (const capabilityId of ["missing", "untested", "failed", "deprecated"])
			expect(() => service.upsert(input({ capabilityId }), owner)).toThrow();
		expect(() => service.upsert(input({ agentId: "missing" }), owner)).toThrow(
			"Agent not found",
		);
		db.update(skillPacks)
			.set({ evalReportJson: null })
			.where(eq(skillPacks.id, "skill"))
			.run();
		expect(() => service.upsert(input(), owner)).toThrow("evaluated");
		expect(db.select().from(agentGrants).all()).toHaveLength(0);
	});

	test("only the bound owner writes; frontend decidedBy is rejected", () => {
		expect(() => service.upsert(input(), "other-owner")).toThrow("Owner");
		expect(() =>
			service.upsert(
				{ ...input(), decidedBy: "other-owner" } as UpsertInput,
				owner,
			),
		).toThrow("Invalid grant input");
		const grant = service.upsert(input(), owner);
		expect(() => service.revoke(grant.id, "other-owner")).toThrow("Owner");
		expect(db.select().from(auditEvents).all()).toHaveLength(1);
		expect(db.select().from(auditEvents).get()?.actor).toBe(owner);
	});

	test("new grants default deny; explicit owner input supports all four modes", () => {
		const { mode: _mode, ...withoutMode } = input();
		expect(service.upsert(withoutMode as UpsertInput, owner).mode).toBe("deny");
		for (const mode of ["allow", "readonly", "draft", "deny"] as GrantMode[]) {
			skill(`skill-${mode}`);
			const grant = service.upsert(
				input({ capabilityId: `skill-${mode}`, mode, scopes: ceiling }),
				owner,
			);
			const { toolGrants: _tools, ...coreGrant } = grant;
			const effective = effectiveGrant({
				now,
				packScopes: ceiling,
				capabilityGrant: coreGrant,
				toolRequired: false,
				credentialRequired: false,
				actionPolicy: { allowedActions: ceiling[0]!.actions },
			});
			expect(effective.allowed).toBe(mode !== "deny");
			const permissions: Record<GrantMode, ScopeAction[]> = {
				allow: ceiling[0]!.actions,
				readonly: ["read"],
				draft: ["read", "draft", "request"],
				deny: [],
			};
			const permitted = permissions[mode];
			expect(effective.scopes.flatMap((scope) => scope.actions)).toEqual(
				permitted,
			);
			expect(grant.version).toBe(1);
		}
	});

	test("DTOs expose tool grants and matrix grantId but never Lease hashes", () => {
		mcp();
		const grant = service.upsert(
			input({
				capabilityType: "mcp",
				capabilityId: "server",
				toolGrants: [
					{
						serverId: "server",
						toolName: "read",
						mode: "readonly",
						scopes: read,
						expiresAt: 5000,
					},
				],
			}),
			owner,
		);
		lease("lease-a", grant.id, { tools: [grant.toolGrants[0]!.id] });
		expect(service.get(grant.id)).toEqual(grant);
		expect(service.list("agent-b")).toEqual([]);
		expect(
			service.matrix().cells.find((cell) => cell.grantId === grant.id)
				?.toolGrants,
		).toEqual(grant.toolGrants);
		for (const result of [
			service.get(grant.id),
			service.list(),
			service.matrix(),
		])
			expect(JSON.stringify(result)).not.toContain("tokenHash");
	});
});

describe("Scope, mode, TTL and tool ceilings", () => {
	test("resource, action, wildcard and time widening cannot exceed evaluated declarations", () => {
		const invalid: Scope[] = [
			{ ...read[0]!, resourceType: "other" },
			{ ...read[0]!, resourceIds: ["outside"] },
			{ ...read[0]!, resourceIds: ["*"] },
			{ ...read[0]!, from: 999 },
			{ ...read[0]!, to: 9001 },
		];
		for (const scope of invalid)
			expect(() =>
				service.upsert(
					input({ scopes: [scope], confirmExpansion: true }),
					owner,
				),
			).toThrow("ceiling");
		skill("read-only", "passed", "registered", read);
		expect(() =>
			service.upsert(
				input({
					capabilityId: "read-only",
					mode: "allow",
					scopes: [{ ...read[0]!, actions: ["write"] }],
				}),
				owner,
			),
		).toThrow("ceiling");
		expect(() =>
			service.upsert(
				input({ scopes: ["document:read"] as unknown as Scope[] }),
				owner,
			),
		).toThrow("Invalid");
		for (const expiresAt of [
			now,
			now - 1,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			2.5,
		])
			expect(() => service.upsert(input({ expiresAt }), owner)).toThrow();
	});

	test("scope Cartesian products remain forbidden", () => {
		skill("separate", "passed", "registered", [
			{ ...read[0]!, resourceIds: ["a"], actions: ["read"] },
			{ ...read[0]!, resourceIds: ["b"], actions: ["write"] },
		]);
		expect(() =>
			service.upsert(
				input({
					capabilityId: "separate",
					mode: "allow",
					scopes: [
						{
							...read[0]!,
							resourceIds: ["a", "b"],
							actions: ["read", "write"],
						},
					],
				}),
				owner,
			),
		).toThrow("ceiling");
	});

	test("narrowing works normally; mode, scope and TTL expansion need confirmation", () => {
		const old = service.upsert(
			input({ mode: "allow", scopes: ceiling, expiresAt: 7000 }),
			owner,
		);
		const narrow = service.upsert(input(), owner);
		expect(narrow.id).toBe(old.id);
		expect(narrow.version).toBe(2);
		const variations: Partial<UpsertInput>[] = [
			{ mode: "draft" },
			{ scopes: [{ ...read[0]!, resourceIds: ["a", "b"] }] },
			{ scopes: [{ ...read[0]!, from: 1000 }] },
			{ expiresAt: 6500 },
		];
		for (const variation of variations) {
			expect(service.diff(input(variation)).requiresConfirmation).toBe(true);
			expect(() => service.upsert(input(variation), owner)).toThrow(
				"confirmation",
			);
		}
		expect(service.get(old.id).version).toBe(2);
		expect(
			service.upsert(input({ mode: "draft", confirmExpansion: true }), owner)
				.version,
		).toBe(3);
		service.revoke(old.id, owner);
		expect(() => service.upsert(input(), owner)).toThrow("confirmation");
		expect(
			service.upsert(input({ confirmExpansion: true }), owner).status,
		).toBe("active");
	});

	test("tool server, declaration, mode, scope and TTL must stay inside the parent", () => {
		mcp();
		mcp("other-server");
		const base = {
			serverId: "server",
			toolName: "read",
			mode: "readonly" as const,
			scopes: read,
			expiresAt: 5000,
		};
		const parent = input({ capabilityType: "mcp", capabilityId: "server" });
		for (const tool of [
			{ ...base, serverId: "other-server" },
			{ ...base, toolName: "missing" },
			{ ...base, mode: "allow" as const },
			{ ...base, scopes: ceiling },
			{ ...base, expiresAt: 6001 },
			{ ...base, expiresAt: now },
		])
			expect(() =>
				service.upsert(
					{ ...parent, toolGrants: [tool], confirmExpansion: true },
					owner,
				),
			).toThrow();
		expect(() =>
			service.upsert({ ...parent, toolGrants: [base, base] }, owner),
		).toThrow("duplicate");
		expect(() => service.upsert(input({ toolGrants: [base] }), owner)).toThrow(
			"MCP parent",
		);
		expect(() =>
			service.upsert(
				{
					...parent,
					scopes: ceiling,
					mode: "allow",
					toolGrants: [{ ...base, scopes: ceiling, mode: "allow" }],
				},
				owner,
			),
		).toThrow("declaration");
		const grant = service.upsert({ ...parent, toolGrants: [base] }, owner);
		expect(grant.toolGrants[0]?.version).toBe(1);
		expect(() =>
			service.upsert(
				{ ...parent, toolGrants: [{ ...base, expiresAt: 5500 }] },
				owner,
			),
		).toThrow("confirmation");
		expect(
			service.upsert(
				{
					...parent,
					toolGrants: [{ ...base, expiresAt: 5500 }],
					confirmExpansion: true,
				},
				owner,
			).toolGrants[0]?.version,
		).toBe(2);
	});

	test("credential grants and required credential dependencies are active, scope and expiry bound", () => {
		credential();
		credential("expired", now);
		credential("revoked", 8000, "revoked");
		for (const capabilityId of ["expired", "revoked"])
			expect(() =>
				service.upsert(
					input({ capabilityType: "credential", capabilityId }),
					owner,
				),
			).toThrow("Credential");
		expect(() =>
			service.upsert(
				input({
					capabilityType: "credential",
					capabilityId: "credential",
					expiresAt: 8001,
				}),
				owner,
			),
		).toThrow("expiry");
		expect(
			service.upsert(
				input({ capabilityType: "credential", capabilityId: "credential" }),
				owner,
			).mode,
		).toBe("readonly");
		mcp("with-credential", "credential");
		expect(
			service.upsert(
				input({ capabilityType: "mcp", capabilityId: "with-credential" }),
				owner,
			).status,
		).toBe("active");
		db.update(credentialBindings)
			.set({ status: "revoked" })
			.where(eq(credentialBindings.id, "credential"))
			.run();
		expect(() =>
			service.upsert(
				input({ capabilityType: "mcp", capabilityId: "with-credential" }),
				owner,
			),
		).toThrow("Credential");
	});
});

describe("transactional versions, targeted invalidation and audit", () => {
	test("upsert and revoke only invalidate related leases, including tool-only dependencies", () => {
		mcp();
		const one = service.upsert(
			input({
				capabilityType: "mcp",
				capabilityId: "server",
				toolGrants: [
					{
						serverId: "server",
						toolName: "read",
						mode: "readonly",
						scopes: read,
						expiresAt: 5000,
					},
				],
			}),
			owner,
		);
		const two = service.upsert(
			input({
				agentId: "agent-b",
				capabilityType: "mcp",
				capabilityId: "server",
			}),
			owner,
		);
		lease("lease-a", one.id);
		lease("lease-b", two.id, { agentId: "agent-b" });
		lease("lease-c", two.id, {
			tools: [one.toolGrants[0]!.id],
			dependencies: { unrelated: 1 },
			status: "issued",
		});
		lease("lease-d", two.id, { dependencies: { [`grant:${one.id}`]: 1 } });
		const updated = service.upsert(
			input({ capabilityType: "mcp", capabilityId: "server", toolGrants: [] }),
			owner,
		);
		expect(updated.version).toBe(2);
		expect(updated.toolGrants[0]).toMatchObject({
			id: one.toolGrants[0]!.id,
			status: "revoked",
			version: 2,
		});
		for (const id of ["lease-a", "lease-c", "lease-d"])
			expect(status(id)).toBe("revoked");
		expect(status("lease-b")).toBe("active");
		expect(service.get(two.id).version).toBe(1);
		const revoked = service.revoke(one.id, owner);
		expect(revoked.status).toBe("revoked");
		expect(revoked.version).toBe(3);
		expect(status("lease-b")).toBe("active");
		expect(db.select().from(toolGrants).all()).toHaveLength(1);
	});

	test("omitted tools are retained when safe and revoked when the parent narrows", () => {
		mcp();
		const parent = input({
			capabilityType: "mcp",
			capabilityId: "server",
			mode: "allow",
			scopes: ceiling,
		});
		const old = service.upsert(
			{
				...parent,
				toolGrants: [
					{
						serverId: "server",
						toolName: "edit",
						mode: "allow",
						scopes: ceiling,
						expiresAt: 5000,
					},
				],
			},
			owner,
		);
		expect(service.upsert(parent, owner).toolGrants[0]).toMatchObject({
			id: old.toolGrants[0]!.id,
			status: "active",
			version: 2,
		});
		expect(
			service.upsert(
				input({ capabilityType: "mcp", capabilityId: "server" }),
				owner,
			).toolGrants[0],
		).toMatchObject({
			id: old.toolGrants[0]!.id,
			status: "revoked",
			version: 3,
		});
	});

	test("audit failure rolls back parent, tools, lease invalidation and new grants", () => {
		mcp();
		const parent = input({
			capabilityType: "mcp",
			capabilityId: "server",
			toolGrants: [
				{
					serverId: "server",
					toolName: "read",
					mode: "readonly",
					scopes: read,
					expiresAt: 5000,
				},
			],
		});
		const old = service.upsert(parent, owner);
		lease("lease-a", old.id);
		failAudit();
		expect(() => service.upsert({ ...parent, toolGrants: [] }, owner)).toThrow(
			"Grant update failed",
		);
		expect(service.get(old.id)).toEqual(old);
		expect(status("lease-a")).toBe("active");
		expect(() => service.revoke(old.id, owner)).toThrow(
			"Grant revocation failed",
		);
		expect(service.get(old.id)).toEqual(old);
		expect(status("lease-a")).toBe("active");
		expect(() => service.upsert(input({ agentId: "agent-b" }), owner)).toThrow(
			"Grant update failed",
		);
		expect(service.list()).toHaveLength(1);
		expect(db.select().from(auditEvents).all()).toHaveLength(1);
	});

	test("audit records contain actual actor, trace and old/new safe diff metadata", () => {
		const grant = service.upsert(input(), owner);
		service.upsert(input({ mode: "draft", confirmExpansion: true }), owner);
		service.revoke(grant.id, owner);
		const events = db.select().from(auditEvents).all();
		expect(events).toHaveLength(3);
		expect(new Set(events.map((event) => event.id)).size).toBe(3);
		for (const event of events) {
			expect(event.actor).toBe(owner);
			expect(event.traceId).toStartWith("trace_");
			expect(event.authorizationSnapshotJson).toHaveProperty("old");
			expect(event.authorizationSnapshotJson).toHaveProperty("new");
			expect(JSON.stringify(event)).not.toContain("tokenHash");
		}
		expect(events[1]?.authorizationSnapshotJson.expansion).toMatchObject({
			mode: true,
		});
	});
});
