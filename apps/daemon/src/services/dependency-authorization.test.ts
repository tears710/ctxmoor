import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
	CapabilityDependencies,
	CredentialBinding,
	Scope,
} from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { SecretStore } from "../broker/secret-store";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import { credentialBindings, ownerBindings, skillPacks } from "../db/schema";
import { AgentService } from "./agents";
import { CredentialService } from "./credentials";
import { GrantService } from "./grants";
import { LeaseService } from "./leases";
import { PackService } from "./packs";
import { type CapabilityRecord, RegistryService } from "./registry";

const owner = "dependency-test-owner";
const docScope: Scope = {
	resourceType: "doc",
	resourceIds: ["a"],
	actions: ["read"],
	from: 10,
	to: 20,
};
const scopes: Scope[] = [docScope];
const toolNames = ["read_docs", "read_metadata"];

// No Keychain, filesystem-backed secrets, executable MCP or network calls.
class FakeSecretStore implements SecretStore {
	values = new Map<string, string>();
	reads = 0;
	async set(service: string, account: string, value: string): Promise<void> {
		this.values.set(`${service}\0${account}`, value);
	}
	async get(service: string, account: string): Promise<string> {
		this.reads++;
		const value = this.values.get(`${service}\0${account}`);
		if (value === undefined) throw new Error("Missing in-memory secret");
		return value;
	}
	async remove(service: string, account: string): Promise<void> {
		this.values.delete(`${service}\0${account}`);
	}
}

let db: DaemonDatabase;
let clock: number;
let store: FakeSecretStore;
let credentials: CredentialService;
let registry: RegistryService;
let grants: GrantService;
let packs: PackService;
let leases: LeaseService;
let agentId: string;
let otherAgentId: string;

beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	clock = 1000;
	db.insert(ownerBindings).values({ id: "owner", userId: owner }).run();
	const options = { now: () => clock };
	store = new FakeSecretStore();
	credentials = new CredentialService(db, store, options);
	registry = new RegistryService(db, options);
	grants = new GrantService(db, options);
	packs = new PackService(db, options);
	leases = new LeaseService(db, options);
	const agents = new AgentService(db, options);
	agentId = agents.register(
		{ kind: "qoder", name: "Selected Agent" },
		owner,
	).id;
	otherAgentId = agents.register(
		{ kind: "qoder", name: "Other Agent" },
		owner,
	).id;
});
afterEach(() => {
	try {
		expect(store.reads).toBe(0);
	} finally {
		db.$client.close();
	}
});

function credentialRef(binding: CredentialBinding) {
	return { type: "credential", id: binding.id, version: binding.version };
}
function authorizeServer(server: CapabilityRecord, selectedAgent = agentId) {
	return grants.upsert(
		{
			agentId: selectedAgent,
			capabilityType: "mcp",
			capabilityId: server.id,
			mode: "allow",
			scopes,
			expiresAt: 101_000,
			toolGrants: toolNames.map((toolName) => ({
				serverId: server.id,
				toolName,
				mode: "allow",
				scopes,
				expiresAt: 91_000,
			})),
		},
		owner,
	);
}
async function fixture(toolRequired = false, credentialRequired = true) {
	// A is inserted first: the real Skill evaluator selects A, not the MCP's B.
	const a = await credentials.create(
		{
			provider: "fixture-a",
			scopes,
			ttlSeconds: 60,
			secret: "private-a-value",
		},
		owner,
	);
	// Credential enumeration can use the primary-key index, not insertion order.
	// Distinct fixed timestamps make A's ULID sort before B deterministically.
	clock += 1;
	const b = await credentials.create(
		{
			provider: "fixture-b",
			scopes,
			ttlSeconds: 120,
			secret: "private-b-value",
		},
		owner,
	);
	expect(a.rotationDueAt).toBe(61_000);
	expect(b.rotationDueAt).toBe(121_001);
	if (
		typeof a.rotationDueAt !== "number" ||
		typeof b.rotationDueAt !== "number"
	)
		throw new Error("Fixture credentials require finite expiry");
	let server: CapabilityRecord | undefined;
	let mcpGrant: ReturnType<typeof authorizeServer> | undefined;
	if (toolRequired) {
		server = registry.registerMcp(
			{
				name: "Memory-only MCP bound to B",
				version: "1",
				transport: "stdio",
				command: { command: "never-executed", args: [] },
				credentialId: b.id,
				tools: toolNames.map((name) => ({
					name,
					scopes,
					dependencies: { toolRequired: false, credentialRequired: true },
				})),
			},
			owner,
		);
		expect(server.evalStatus).toBe("untested");
		const untestedServer = server;
		expect(() => authorizeServer(untestedServer)).toThrow("evaluated");
		server = registry.evaluate("mcp", server.id, owner);
		expect(server.evalStatus).toBe("passed");
		expect(server.evalReport?.dependencyVersions).toEqual([credentialRef(b)]);
		mcpGrant = authorizeServer(server);
	}
	const dependencies: CapabilityDependencies = {
		toolRequired,
		credentialRequired,
	};
	let skill = registry.registerSkill(
		{
			name: "Explicit dependency Skill",
			version: "1",
			sourcePath: "/synthetic/not-read/dependency-skill",
			compatibleAgents: ["qoder"],
			manifest: { scopes, dependencies },
		},
		owner,
	);
	const grantInput = {
		agentId,
		capabilityType: "skill" as const,
		capabilityId: skill.id,
		mode: "allow" as const,
		scopes,
		// GrantService correctly caps a credential-dependent Grant at A's expiry.
		expiresAt: credentialRequired ? a.rotationDueAt : 201_000,
	};
	expect(skill.evalStatus).toBe("untested");
	expect(() => grants.upsert(grantInput, owner)).toThrow("evaluated");
	skill = registry.evaluate("skill", skill.id, owner);
	expect(skill.evalStatus).toBe("passed");
	expect(skill.evalReport?.dependencyVersions).toEqual([
		...(credentialRequired ? [credentialRef(a)] : []),
		...(server
			? [{ type: "mcp", id: server.id, version: server.version }]
			: []),
	]);
	const skillGrant = grants.upsert(grantInput, owner);
	return {
		a: { ...a, rotationDueAt: a.rotationDueAt },
		b: { ...b, rotationDueAt: b.rotationDueAt },
		skill,
		skillGrant,
		server,
		mcpGrant,
	};
}
async function toolFixture() {
	const base = await fixture(true);
	if (!base.server || !base.mcpGrant)
		throw new Error(
			"Fixture requires an evaluated MCP and explicit parent Grant",
		);
	return { ...base, server: base.server, mcpGrant: base.mcpGrant };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function createPack(
	f: Fixture,
	grantIds = [f.skillGrant.id, ...(f.mcpGrant ? [f.mcpGrant.id] : [])],
) {
	// Do not select a separate credential Grant: that would mask missing Skill refs
	// by invalidating the Lease through an unrelated direct-credential Grant.
	return packs.create(
		{
			task: "Read document a in its historical data window",
			persona: "Read-only assistant",
			scopes,
			capabilityRefs: [
				{ type: "skill", id: f.skill.id, version: f.skill.version },
			],
			grantIds,
			allowedActions: ["read"],
			ttlSeconds: 1800,
		},
		owner,
	);
}
function issue(f: Fixture) {
	const pack = createPack(f);
	const preview = packs.preview(pack.id);
	expect(preview.allowed).toBe(true);
	expect(
		packs.activate(pack.id, preview.previewFingerprint, owner).pack.status,
	).toBe("active");
	const issued = leases.issue(
		{ packId: pack.id, agentId, ttlSeconds: 1800 },
		owner,
	);
	expect(leases.validate(issued.token, agentId).lease.status).toBe("active");
	return { pack, preview, ...issued };
}
function replaceRefs(f: Fixture, refs: unknown[]) {
	// Corrupt only dependency metadata AFTER real register/evaluate/GrantService.
	// Used for historical missing/stale reports and the multi-credential contract.
	db.update(skillPacks)
		.set({
			evalReportJson: { ...f.skill.evalReport, dependencyVersions: refs },
		})
		.where(eq(skillPacks.id, f.skill.id))
		.run();
}
function patchCredential(
	id: string,
	patch: Partial<typeof credentialBindings.$inferInsert>,
) {
	db.update(credentialBindings)
		.set(patch)
		.where(eq(credentialBindings.id, id))
		.run();
}

describe("evaluated Skill dependency authorization", () => {
	test("credential-only Skill previews, activates and issues with exact A version/expiry, without MCP", async () => {
		const f = await fixture();
		expect(f.server).toBeUndefined();
		const issued = issue(f);
		expect(issued.preview.deniedReasons).toEqual([]);
		expect(issued.preview.effectiveScopes).toEqual(scopes);
		expect(issued.preview.credentialRefs).toEqual([f.a.id]);
		expect(issued.preview.dependencyVersions[`credential:${f.a.id}`]).toBe(1);
		expect(
			issued.preview.dependencyVersions[`credential:${f.b.id}`],
		).toBeUndefined();
		expect(issued.preview.minExpiresAt).toBe(f.a.rotationDueAt);
		expect(issued.lease.credentialRefs).toEqual([f.a.id]);
		expect(issued.lease.dependencyVersions).toEqual(
			issued.preview.dependencyVersions,
		);
		expect(issued.lease.toolGrantIds).toEqual([]);
		expect(issued.lease.expiresAt).toBe(f.a.rotationDueAt);
	});

	test("Skill declares A while its evaluated MCP binds B: both credentials and all ToolGrants are bound", async () => {
		const f = await toolFixture();
		expect(f.a.id).not.toBe(f.b.id);
		const issued = issue(f);
		expect(issued.preview.credentialRefs.slice().sort()).toEqual(
			[f.a.id, f.b.id].sort(),
		);
		expect(issued.lease.credentialRefs.slice().sort()).toEqual(
			[f.a.id, f.b.id].sort(),
		);
		for (const binding of [f.a, f.b])
			expect(issued.lease.dependencyVersions[`credential:${binding.id}`]).toBe(
				binding.version,
			);
		expect(issued.lease.grantIds.slice().sort()).toEqual(
			[f.skillGrant.id, f.mcpGrant.id].sort(),
		);
		expect(issued.lease.toolGrantIds.slice().sort()).toEqual(
			f.mcpGrant.toolGrants.map((tool) => tool.id).sort(),
		);
		for (const tool of f.mcpGrant.toolGrants)
			expect(issued.lease.dependencyVersions[`tool:${tool.id}`]).toBe(
				tool.version,
			);
		expect(issued.preview.minExpiresAt).toBe(f.a.rotationDueAt);
		expect(issued.lease.expiresAt).toBe(f.a.rotationDueAt);
	});

	for (const toolRequired of [false, true]) {
		for (const mutation of ["revoke", "rotate", "expiry"] as const) {
			test(`${toolRequired ? "tool+credential" : "credential-only"}: A ${mutation} denies old Lease and stale activation`, async () => {
				const f = await fixture(toolRequired);
				const issued = issue(f);
				const draft = createPack(f);
				const stale = packs.preview(draft.id);
				expect(stale.allowed).toBe(true);
				if (mutation === "revoke") await credentials.revoke(f.a.id, owner);
				else if (mutation === "rotate") {
					clock += 100;
					expect(
						(await credentials.rotate(f.a.id, "private-a-rotated", owner))
							.version,
					).toBe(2);
				} else clock = f.a.rotationDueAt;
				expect(credentials.get(f.b.id).status).toBe("active");
				if (mutation !== "expiry") {
					// Assert targeted eager invalidation BEFORE validate's fail-closed backstop.
					expect(leases.get(issued.lease.id).status).toBe("revoked");
				}
				expect(() => leases.validate(issued.token, agentId)).toThrow("denied");
				expect(leases.get(issued.lease.id).status).toBe(
					mutation === "expiry" ? "expired" : "revoked",
				);
				expect(() =>
					leases.issue({ packId: issued.pack.id, agentId }, owner),
				).toThrow();
				const fresh = packs.preview(draft.id);
				expect(fresh.allowed).toBe(false);
				expect(fresh.deniedReasons).toContain(
					mutation === "rotate"
						? "credential_version_changed"
						: "credential_inactive_or_expired",
				);
				expect(fresh.previewFingerprint).not.toBe(stale.previewFingerprint);
				expect(() =>
					packs.activate(draft.id, stale.previewFingerprint, owner),
				).toThrow();
			});
		}
	}

	test("data from/to windows do not expire as the fixed permission clock advances", async () => {
		const f = await fixture();
		const pack = createPack(f);
		const preview = packs.preview(pack.id);
		expect(preview.allowed).toBe(true);
		clock = 2000; // Both clocks are already beyond the data window's to=20.
		expect(packs.preview(pack.id).previewFingerprint).toBe(
			preview.previewFingerprint,
		);
		packs.activate(pack.id, preview.previewFingerprint, owner);
		const issued = leases.issue({ packId: pack.id, agentId }, owner);
		clock = 3000;
		expect(leases.validate(issued.token, agentId).scopes).toEqual(scopes);
	});

	test("an old evaluated A version is rejected even after rotation extends A and B remains valid", async () => {
		const f = await toolFixture();
		const pack = createPack(f);
		clock += 500;
		const rotated = await credentials.rotate(
			f.a.id,
			"private-a-rotated",
			owner,
		);
		expect(rotated.rotationDueAt).toBeGreaterThan(f.a.rotationDueAt);
		const preview = packs.preview(pack.id);
		expect(preview.allowed).toBe(false);
		expect(preview.deniedReasons).toContain("credential_version_changed");
		expect(() =>
			packs.activate(pack.id, preview.previewFingerprint, owner),
		).toThrow();
	});

	for (const missing of [
		"omitted",
		"unknown-id",
		"missing-version",
		"string-version",
	] as const) {
		test(`required credential ref ${missing} cannot be repaired by arbitrary MCP B`, async () => {
			const f = await toolFixture();
			const refs: unknown[] = [
				{ type: "mcp", id: f.server.id, version: f.server.version },
			];
			if (missing === "unknown-id")
				refs.push({ type: "credential", id: "absent-credential", version: 1 });
			if (missing === "missing-version")
				refs.push({ type: "credential", id: f.a.id });
			if (missing === "string-version")
				refs.push({ type: "credential", id: f.a.id, version: "1" });
			replaceRefs(f, refs);
			const pack = createPack(f);
			const preview = packs.preview(pack.id);
			expect(preview.allowed).toBe(false);
			expect(preview.effectiveScopes).toEqual([]);
			expect(preview.capabilities[0]?.allowed).toBe(false);
			expect(() =>
				packs.activate(pack.id, preview.previewFingerprint, owner),
			).toThrow();
		});
	}

	for (const state of [
		"empty-scopes",
		"malformed-scopes",
		"expired-status",
		"null-expiry",
		"expiry-boundary",
	] as const) {
		test(`A ${state} fails independent credential validation while MCP B is usable`, async () => {
			const f = await toolFixture();
			const pack = createPack(f);
			const stale = packs.preview(pack.id);
			expect(stale.allowed).toBe(true);
			if (state === "empty-scopes") patchCredential(f.a.id, { scopesJson: [] });
			if (state === "malformed-scopes")
				patchCredential(f.a.id, {
					scopesJson: ["read:doc"] as unknown as Scope[],
				});
			if (state === "expired-status")
				patchCredential(f.a.id, { status: "expired" });
			if (state === "null-expiry")
				patchCredential(f.a.id, { rotationDueAt: null });
			if (state === "expiry-boundary")
				patchCredential(f.a.id, { rotationDueAt: clock });
			expect(credentials.get(f.b.id).status).toBe("active");
			const fresh = packs.preview(pack.id);
			expect(fresh.allowed).toBe(false);
			expect(fresh.effectiveScopes).toEqual([]);
			expect(fresh.previewFingerprint).not.toBe(stale.previewFingerprint);
			expect(() =>
				packs.activate(pack.id, stale.previewFingerprint, owner),
			).toThrow();
		});
	}

	test("credential scope and expiry are snapshot-bound even if their version is unchanged", async () => {
		const f = await fixture();
		const pack = createPack(f);
		const stale = packs.preview(pack.id);
		expect(stale.allowed).toBe(true);
		const narrowed: Scope[] = [{ ...docScope, from: 12, to: 18 }];
		patchCredential(f.a.id, { scopesJson: narrowed, rotationDueAt: 51_000 });
		expect(credentials.get(f.a.id).version).toBe(1);
		const fresh = packs.preview(pack.id);
		expect(fresh.allowed).toBe(true);
		expect(fresh.effectiveScopes).toEqual(narrowed);
		expect(fresh.minExpiresAt).toBe(51_000);
		expect(fresh.previewFingerprint).not.toBe(stale.previewFingerprint);
		expect(() =>
			packs.activate(pack.id, stale.previewFingerprint, owner),
		).toThrow();
		packs.activate(pack.id, fresh.previewFingerprint, owner);
		const issued = leases.issue({ packId: pack.id, agentId }, owner);
		expect(issued.lease.scopes).toEqual(narrowed);
		expect(issued.lease.expiresAt).toBe(51_000);
	});

	for (const overlap of [true, false]) {
		test(`multiple exact credential scopes use intersection, ${overlap ? "preserving only overlap" : "denying disjoint windows"}`, async () => {
			const f = await fixture();
			// The evaluator currently emits one credential; preserve its genuine report
			// and simulate a historical report with a second exact evaluated dependency.
			replaceRefs(f, [credentialRef(f.a), credentialRef(f.b)]);
			patchCredential(f.a.id, { scopesJson: [{ ...docScope, to: 17 }] });
			patchCredential(f.b.id, {
				scopesJson: [{ ...docScope, from: overlap ? 15 : 18 }],
			});
			const pack = createPack(f);
			const preview = packs.preview(pack.id);
			expect(preview.credentialRefs.slice().sort()).toEqual(
				[f.a.id, f.b.id].sort(),
			);
			for (const binding of [f.a, f.b])
				expect(preview.dependencyVersions[`credential:${binding.id}`]).toBe(1);
			expect(preview.allowed).toBe(overlap);
			expect(preview.effectiveScopes).toEqual(
				overlap ? [{ ...docScope, from: 15, to: 17 }] : [],
			);
			if (overlap) {
				packs.activate(pack.id, preview.previewFingerprint, owner);
				const issued = leases.issue({ packId: pack.id, agentId }, owner);
				expect(leases.validate(issued.token, agentId).scopes).toEqual(
					preview.effectiveScopes,
				);
			} else
				expect(() =>
					packs.activate(pack.id, preview.previewFingerprint, owner),
				).toThrow();
		});
	}

	for (const parent of ["unselected", "other-agent", "revoked"] as const) {
		test(`tool-required Skill rejects ${parent} MCP parent despite valid A`, async () => {
			const f = await toolFixture();
			let selected = [f.skillGrant.id, f.mcpGrant.id];
			if (parent === "unselected") selected = [f.skillGrant.id];
			if (parent === "other-agent")
				selected = [
					f.skillGrant.id,
					authorizeServer(f.server, otherAgentId).id,
				];
			if (parent === "revoked") grants.revoke(f.mcpGrant.id, owner);
			const pack = createPack(f, selected);
			const preview = packs.preview(pack.id);
			expect(preview.allowed).toBe(false);
			expect(preview.deniedReasons).toContain(
				parent === "revoked"
					? "required_tool_dependency_denied"
					: "missing_dependency_parent_grant",
			);
			expect(() =>
				packs.activate(pack.id, preview.previewFingerprint, owner),
			).toThrow();
		});
	}

	for (const toolName of toolNames) {
		test(`all declared tools must be authorized: revoked ${toolName} cannot hide behind another allowed tool`, async () => {
			const f = await toolFixture();
			grants.upsert(
				{
					agentId,
					capabilityType: "mcp",
					capabilityId: f.server.id,
					mode: "allow",
					scopes,
					expiresAt: f.mcpGrant.expiresAt,
					toolGrants: f.mcpGrant.toolGrants
						.filter((tool) => tool.toolName !== toolName)
						.map(({ serverId, toolName, mode, scopes, expiresAt }) => ({
							serverId,
							toolName,
							mode,
							scopes,
							expiresAt,
						})),
				},
				owner,
			);
			const preview = packs.preview(createPack(f).id);
			expect(preview.allowed).toBe(false);
			expect(preview.deniedReasons).toContain(
				"required_tool_dependency_denied",
			);
		});
	}

	test("credential-only Skill ignores incidental evaluated MCP refs and never demands a parent/ToolGrant", async () => {
		const f = await toolFixture();
		const independent = registry.registerSkill(
			{
				name: "Credential-only with incidental MCP metadata",
				version: "1",
				sourcePath: "/synthetic/not-read/independent",
				compatibleAgents: ["qoder"],
				manifest: {
					scopes,
					dependencies: { toolRequired: false, credentialRequired: true },
				},
			},
			owner,
		);
		const skill = registry.evaluate("skill", independent.id, owner);
		expect(skill.evalStatus).toBe("passed");
		const skillGrant = grants.upsert(
			{
				agentId,
				capabilityType: "skill",
				capabilityId: skill.id,
				mode: "allow",
				scopes,
				expiresAt: 61_000,
			},
			owner,
		);
		const onlyCredential = { ...f, skill, skillGrant, mcpGrant: undefined };
		replaceRefs(onlyCredential, [
			credentialRef(f.a),
			{ type: "mcp", id: f.server.id, version: f.server.version },
		]);
		grants.revoke(f.mcpGrant.id, owner);
		const issued = issue(onlyCredential);
		expect(issued.lease.credentialRefs).toEqual([f.a.id]);
		expect(issued.lease.grantIds).toEqual([skillGrant.id]);
		expect(issued.lease.toolGrantIds).toEqual([]);
	});

	for (const toolRequired of [false, true]) {
		test(`${toolRequired ? "tool-only" : "dependency-free"} Skill ignores unrelated credential A scopes, expiry and revocation`, async () => {
			const f = await fixture(toolRequired, false);
			replaceRefs(f, [
				...((f.skill.evalReport?.dependencyVersions ?? []) as unknown[]),
				credentialRef(f.a),
			]);
			patchCredential(f.a.id, {
				scopesJson: [{ ...docScope, from: 12, to: 18 }],
				rotationDueAt: clock,
			});
			const issued = issue(f);
			expect(issued.preview.effectiveScopes).toEqual(scopes);
			expect(issued.preview.minExpiresAt).toBe(
				toolRequired ? 91_000 : f.skillGrant.expiresAt,
			);
			expect(issued.lease.credentialRefs).toEqual(toolRequired ? [f.b.id] : []);
			expect(
				issued.lease.dependencyVersions[`credential:${f.a.id}`],
			).toBeUndefined();
			await credentials.revoke(f.a.id, owner);
			expect(leases.get(issued.lease.id).status).toBe("active");
			expect(leases.validate(issued.token, agentId).scopes).toEqual(scopes);
		});
	}
});
