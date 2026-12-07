import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentialHandleSchema } from "@ctxmoor/core";
import {
	type CredentialBroker,
	createCredentialBroker,
} from "../src/broker/credential-broker";
import { createFileSecretStore } from "../src/broker/secret-store";
import { type DbHandle, openDatabase } from "../src/db/client";
import { migrateDatabase } from "../src/db/migrate";
import {
	agentClients,
	mcpServers,
	skillPacks,
	sourceConnections,
} from "../src/db/schema";
import { appRouter } from "../src/routers";
import {
	registerMcp,
	registerSkill,
} from "../src/services/capability-registry";
import { SourceService } from "../src/services/source-service";

const QODER = "agent_qoder";
const CLAUDE = "agent_claude";
const CODEX = "agent_codex";

function seedAgents(handle: DbHandle): void {
	const timestamp = Date.now();
	for (const [id, kind, name] of [
		[QODER, "qoder", "Qoder"],
		[CLAUDE, "claude_code", "Claude Code"],
		[CODEX, "codex", "Codex"],
	] as const) {
		handle.db
			.insert(agentClients)
			.values({
				id,
				kind,
				name,
				version: null,
				configPath: null,
				apiKeyHash: null,
				status: "active",
				lastSeenAt: timestamp,
				createdAt: timestamp,
				updatedAt: timestamp,
			})
			.run();
	}
}

describe("authorization routers (integration)", () => {
	let dir: string;
	let handle: DbHandle;
	let caller: ReturnType<typeof appRouter.createCaller>;
	let broker: CredentialBroker;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-authz-"));
		handle = openDatabase(join(dir, "ctxmoor.db"));
		migrateDatabase(handle.db);
		seedAgents(handle);
		const store = createFileSecretStore(join(dir, "test-vault"));
		caller = appRouter.createCaller({
			db: handle.db,
			sqlite: handle.sqlite,
			secrets: store,
		});
		broker = createCredentialBroker({ db: handle.db, store });
	});

	afterAll(() => {
		handle.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("unregistered capability cannot be granted", async () => {
		await expect(
			caller.grants.upsert({
				agentId: QODER,
				capabilityType: "skill",
				capabilityId: "skill_missing",
				mode: "allow",
				scopes: ["skill:missing"],
			}),
		).rejects.toThrow("CAPABILITY_NOT_REGISTERED");
	});

	test("untested skill cannot be granted until evaluated", async () => {
		const skill = await caller.capabilities.register({
			type: "skill",
			name: "brief",
			version: "1.0.0",
			sourcePath: "/fixtures/brief",
			manifest: { scopes: ["skill:brief"] },
			compatibleAgents: ["qoder"],
		});
		expect(skill.evalStatus).toBe("untested");

		await expect(
			caller.grants.upsert({
				agentId: QODER,
				capabilityType: "skill",
				capabilityId: skill.id,
				mode: "allow",
				scopes: ["skill:brief"],
			}),
		).rejects.toThrow("CAPABILITY_NOT_EVALUATED");

		await caller.capabilities.evaluate({
			capabilityType: "skill",
			capabilityId: skill.id,
			passed: true,
		});
		const grant = await caller.grants.upsert({
			agentId: QODER,
			capabilityType: "skill",
			capabilityId: skill.id,
			mode: "allow",
			scopes: ["skill:brief"],
		});
		expect(grant.status).toBe("active");
		expect(grant.version).toBe(1);
	});

	test("widening an existing grant scope is rejected", async () => {
		const skill = await caller.capabilities.register({
			type: "skill",
			name: "notes",
			version: "1.0.0",
			sourcePath: "/fixtures/notes",
			manifest: { scopes: ["skill:notes"] },
			compatibleAgents: ["qoder"],
			evalStatus: "passed",
		});
		await caller.grants.upsert({
			agentId: QODER,
			capabilityType: "skill",
			capabilityId: skill.id,
			mode: "allow",
			scopes: ["skill:notes:read"],
		});
		await expect(
			caller.grants.upsert({
				agentId: QODER,
				capabilityType: "skill",
				capabilityId: skill.id,
				mode: "allow",
				scopes: ["skill:notes"],
			}),
		).rejects.toThrow("SCOPE_WIDENED");
	});

	test("tool grants and initial grants cannot exceed the capability ceiling", async () => {
		const server = await caller.capabilities.register({
			type: "mcp",
			name: "github",
			version: "1.0.0",
			transport: "http",
			endpoint: "http://127.0.0.1:9999/mcp",
			tools: [{ name: "list_issues", scopes: ["mcp:github:read"] }],
		});
		await caller.capabilities.evaluate({
			capabilityType: "mcp",
			capabilityId: server.id,
			passed: true,
		});

		await expect(
			caller.grants.upsert({
				agentId: CODEX,
				capabilityType: "mcp",
				capabilityId: server.id,
				mode: "readonly",
				scopes: ["mcp:github"],
			}),
		).rejects.toThrow("SCOPE_WIDENED");

		await caller.grants.upsert({
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: server.id,
			mode: "readonly",
			scopes: ["mcp:github:read"],
			toolGrants: [
				{
					serverId: server.id,
					toolName: "list_issues",
					mode: "readonly",
					scopes: ["mcp:github:read"],
				},
			],
		});
		await expect(
			caller.grants.upsert({
				agentId: QODER,
				capabilityType: "mcp",
				capabilityId: server.id,
				mode: "readonly",
				scopes: ["mcp:github:read"],
				toolGrants: [
					{
						serverId: server.id,
						toolName: "list_issues",
						mode: "readonly",
						scopes: ["mcp:github"],
					},
				],
			}),
		).rejects.toThrow("TOOL_GRANT_WIDENED");
	});

	test("matrix exposes allow / readonly / draft / none", async () => {
		const skill = await caller.capabilities.register({
			type: "skill",
			name: "pack",
			version: "1.0.0",
			sourcePath: "/fixtures/pack",
			manifest: { scopes: ["skill:pack"] },
			compatibleAgents: ["qoder", "claude_code", "codex"],
			evalStatus: "passed",
		});
		await caller.grants.upsert({
			agentId: CLAUDE,
			capabilityType: "skill",
			capabilityId: skill.id,
			mode: "readonly",
			scopes: ["skill:pack"],
		});
		await caller.grants.upsert({
			agentId: CODEX,
			capabilityType: "skill",
			capabilityId: skill.id,
			mode: "draft",
			scopes: ["skill:pack"],
		});

		const matrix = await caller.grants.matrix({ capabilityType: "skill" });
		const cell = (agentId: string, capabilityId: string) =>
			matrix.cells.find(
				(entry) =>
					entry.agentId === agentId && entry.capabilityId === capabilityId,
			)?.state;
		expect(cell(CLAUDE, skill.id)).toBe("readonly");
		expect(cell(CODEX, skill.id)).toBe("draft");
		expect(cell(QODER, skill.id)).toBe("none");
	});

	test("revocation immediately clears the matrix cell", async () => {
		const matrix = await caller.grants.matrix({ capabilityType: "skill" });
		const readonlyCell = matrix.cells.find(
			(entry) => entry.agentId === CLAUDE && entry.state === "readonly",
		);
		expect(readonlyCell?.grantId).toBeTruthy();
		if (!readonlyCell?.grantId) {
			throw new Error("missing readonly grant");
		}
		const revoked = await caller.grants.revoke({ id: readonlyCell.grantId });
		expect(revoked.status).toBe("revoked");

		const after = await caller.grants.matrix({ capabilityType: "skill" });
		expect(
			after.cells.find((entry) => entry.grantId === readonlyCell.grantId),
		).toBeUndefined();
	});

	test("credentials create/rotate/revoke never expose plaintext", async () => {
		const secret = "router-secret-value-xyz";
		const created = await caller.credentials.create({
			provider: "github",
			secret,
			scopes: ["mcp:github:read"],
			ttlSeconds: 3600,
		});
		expect(created.handle.startsWith("ctx_test_")).toBe(true);
		expect(credentialHandleSchema.safeParse(created.handle).success).toBe(true);
		expect(JSON.stringify(created)).not.toContain(secret);
		expect(broker.resolve(created.handle)?.secret).toBe(secret);

		const rotated = await caller.credentials.rotate({
			id: created.id,
			secret: "router-secret-rotated",
		});
		expect(rotated.handle).not.toBe(created.handle);
		expect(broker.resolve(created.handle)).toBeNull();
		expect(broker.resolve(rotated.handle)?.secret).toBe(
			"router-secret-rotated",
		);

		await caller.credentials.revoke({ id: created.id });
		const listed = await caller.credentials.list();
		expect(listed.find((item) => item.id === created.id)?.status).toBe(
			"revoked",
		);
		expect(broker.resolve(rotated.handle)).toBeNull();
		expect(JSON.stringify(listed)).not.toContain("router-secret-rotated");
	});

	test("diff flags proposed widening and removals", async () => {
		const skill = await caller.capabilities.register({
			type: "skill",
			name: "diffable",
			version: "1.0.0",
			sourcePath: "/fixtures/diffable",
			manifest: { scopes: ["skill:diffable"] },
			compatibleAgents: ["qoder"],
			evalStatus: "passed",
		});
		await caller.grants.upsert({
			agentId: QODER,
			capabilityType: "skill",
			capabilityId: skill.id,
			mode: "allow",
			scopes: ["skill:diffable:read"],
		});
		const diff = await caller.grants.diff({
			agentId: QODER,
			capabilityType: "skill",
			capabilityId: skill.id,
			scopes: ["skill:diffable"],
		});
		expect(diff.grantId).toBeTruthy();
		expect(diff.widened).toEqual(["skill:diffable"]);
		expect(diff.removed).toEqual(["skill:diffable:read"]);
	});
});

describe("same-name auto merge", () => {
	let dir: string;
	let handle: DbHandle;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-merge-"));
		handle = openDatabase(join(dir, "ctxmoor.db"));
		migrateDatabase(handle.db);
	});

	afterAll(() => {
		handle.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("same name and content hash merge provenance into one skill", () => {
		const first = registerSkill(handle.db, {
			name: "deal-room",
			version: "1.0.0",
			sourcePath: "/claude/skills/deal-room",
			manifest: { configHash: "a".repeat(64) },
			compatibleAgents: ["claude_code"],
		});
		const merged = registerSkill(handle.db, {
			name: "deal-room",
			version: "1.0.0",
			sourcePath: "/qoder/skills/deal-room",
			manifest: { configHash: "a".repeat(64) },
			compatibleAgents: ["qoder"],
		});
		expect(merged.id).toBe(first.id);
		const rows = handle.db.select().from(skillPacks).all();
		expect(rows.length).toBe(1);
		const skillRow = rows[0];
		if (!skillRow) throw new Error("skill row missing");
		expect(JSON.parse(skillRow.compatibleAgentsJson).sort()).toEqual([
			"claude_code",
			"qoder",
		]);
		expect(JSON.parse(skillRow.originsJson).length).toBe(2);
	});

	test("same name with different content stays a conflict", () => {
		registerSkill(handle.db, {
			name: "divergent",
			version: "1.0.0",
			sourcePath: "/claude/skills/divergent",
			manifest: { configHash: "b".repeat(64) },
			compatibleAgents: ["claude_code"],
		});
		expect(() =>
			registerSkill(handle.db, {
				name: "divergent",
				version: "1.0.0",
				sourcePath: "/qoder/skills/divergent",
				manifest: { configHash: "c".repeat(64) },
				compatibleAgents: ["qoder"],
			}),
		).toThrow("CAPABILITY_EXISTS");
	});

	test("same name and definition merge MCP provenance", () => {
		const first = registerMcp(handle.db, {
			name: "github",
			version: "scan",
			transport: "stdio",
			command: { command: "npx", args: ["-y", "gh-mcp"], envKeys: [] },
			tools: [],
			ownerAgentId: null,
		});
		const merged = registerMcp(handle.db, {
			name: "github",
			version: "scan",
			transport: "stdio",
			command: { command: "npx", args: ["-y", "gh-mcp"], envKeys: [] },
			tools: [],
			ownerAgentId: null,
		});
		expect(merged.id).toBe(first.id);
		const mcpRows = handle.db.select().from(mcpServers).all();
		expect(mcpRows.length).toBe(1);
		const mcpRow = mcpRows[0];
		if (!mcpRow) throw new Error("mcp row missing");
		expect(JSON.parse(mcpRow.originsJson).length).toBe(1);
	});

	test("same root under another client name merges into one source", () => {
		const sources = new SourceService({ db: handle.db });
		const config = {
			root: "/shared/memory",
			scope: "user" as const,
			client: "qoder",
			entryCount: 1,
			totalBytes: 10,
			entries: [],
			contentIngested: false as const,
		};
		const first = sources.createManifest({
			kind: "agent_memory",
			name: "qoder:user-memory",
			config,
			scopes: ["memory:read"],
		});
		const merged = sources.createManifest({
			kind: "agent_memory",
			name: "claude_code:user-memory",
			config: { ...config, client: "claude_code" },
			scopes: ["memory:read"],
		});
		expect(merged.id).toBe(first.id);
		const rows = handle.db.select().from(sourceConnections).all();
		expect(rows.length).toBe(1);
		const sourceRow = rows[0];
		if (!sourceRow) throw new Error("source row missing");
		expect(JSON.parse(sourceRow.configJson).clients.sort()).toEqual([
			"claude_code",
			"qoder",
		]);
	});
});
