import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PRODUCT_VERSION, type Scope } from "@ctxmoor/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import {
	actionRequests,
	activationEvidence,
	agentGrants,
	auditEvents,
	contextPacks,
	credentialBindings,
	mcpServers,
	ownerBindings,
	runtimeLeases,
	toolGrants,
} from "../db/schema";
import { createServices, type Services } from "../services";
import type { CapabilityRecord } from "../services/registry";
import { createMcpGateway, ensurePlatformCapability } from "./gateway";

const endpoint = "http://127.0.0.1:43199/mcp";
const actor = "synthetic-owner";
const ceiling: Scope[] = [
	{ resourceType: "context", resourceIds: ["*"], actions: ["read", "request"] },
];
// Deliberately historical data windows: these MUST NOT be mistaken for grant expiry.
const docs: Scope[] = [
	{
		resourceType: "docs",
		resourceIds: ["a", "b"],
		actions: ["read"],
		from: 10,
		to: 20,
	},
];
let db: DaemonDatabase;
let services: Services;
let gateway: ReturnType<typeof createMcpGateway>;
let clock: number;
let platform: CapabilityRecord;
let skill: CapabilityRecord;
let server: CapabilityRecord;
let ungranted: CapabilityRecord;
let a: string;
let b: string;
let keyA: string;
let keyB: string;
let packId: string;
let grantA: string;
let grantB: string;
let platformA: string;
let clients: Client[];
let secretAccesses: number;

beforeEach(async () => {
	clock = 1_000_000;
	clients = [];
	secretAccesses = 0;
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	services = createServices(db, {
		now: () => clock,
		secretStore: {
			async set() {
				secretAccesses++;
				throw new Error("No secret access");
			},
			async get() {
				secretAccesses++;
				throw new Error("No secret access");
			},
			async remove() {
				secretAccesses++;
				throw new Error("No secret access");
			},
		},
		scan: {
			homeDirectory: "/synthetic-never-read",
			readFile: async () => {
				throw new Error("No filesystem access");
			},
			readDirectory: async () => [],
		},
	});
	db.insert(ownerBindings)
		.values({ id: "owner", userId: actor, createdAt: clock, updatedAt: clock })
		.run();
	platform = ensurePlatformCapability(db, services, actor, endpoint);
	skill = services.registry.registerSkill(
		{
			name: "Synthetic Skill",
			version: "1",
			sourcePath: "/synthetic-never-read/skill",
			compatibleAgents: ["qoder"],
			manifest: {
				scopes: docs,
				dependencies: { toolRequired: false, credentialRequired: false },
			},
		},
		actor,
	);
	skill = services.registry.evaluate("skill", skill.id, actor);
	server = services.registry.registerMcp(
		{
			name: "Synthetic MCP",
			version: "1",
			transport: "http",
			endpoint: "http://127.0.0.1:43200/never-contacted",
			tools: ["docs.read", "docs.search"].map((name) => ({
				name,
				scopes: docs,
				dependencies: { toolRequired: true, credentialRequired: false },
			})),
		},
		actor,
	);
	server = services.registry.evaluate("mcp", server.id, actor);
	ungranted = services.registry.registerSkill(
		{
			name: "Not Granted",
			version: "1",
			sourcePath: "/synthetic-never-read/ungranted",
			compatibleAgents: ["qoder"],
			manifest: {
				scopes: docs,
				dependencies: { toolRequired: false, credentialRequired: false },
			},
		},
		actor,
	);
	ungranted = services.registry.evaluate("skill", ungranted.id, actor);
	a = services.agents.register(
		{ kind: "qoder", name: "Synthetic A" },
		actor,
	).id;
	b = services.agents.register(
		{ kind: "qoder", name: "Synthetic B" },
		actor,
	).id;
	platformA = allowPlatform(a).id;
	allowPlatform(b);
	grantA = services.grants.upsert(
		{
			agentId: a,
			capabilityType: "skill",
			capabilityId: skill.id,
			mode: "readonly",
			scopes: docs,
			expiresAt: clock + 600000,
		},
		actor,
	).id;
	grantB = services.grants.upsert(
		{
			agentId: b,
			capabilityType: "skill",
			capabilityId: skill.id,
			mode: "readonly",
			scopes: docs,
			expiresAt: clock + 600000,
		},
		actor,
	).id;
	services.grants.upsert(
		{
			agentId: a,
			capabilityType: "mcp",
			capabilityId: server.id,
			mode: "readonly",
			scopes: docs,
			expiresAt: clock + 600000,
			toolGrants: server.tools.map((tool) => ({
				serverId: server.id,
				toolName: tool.name,
				mode: "readonly",
				scopes: docs,
				expiresAt: clock + 600000,
			})),
		},
		actor,
	);
	const created = services.packs.create(
		{
			task: "Synthetic shared task",
			persona: "Assistant",
			scopes: docs,
			capabilityRefs: [{ type: "skill", id: skill.id, version: skill.version }],
			grantIds: [grantA, grantB],
			allowedActions: ["read"],
		},
		actor,
	);
	packId = created.id;
	services.packs.activate(
		packId,
		services.packs.preview(packId).previewFingerprint,
		actor,
	);
	keyA = services.agents.issueKey(a, actor).key;
	keyB = services.agents.issueKey(b, actor).key;
	gateway = createMcpGateway(db, services, { now: () => clock });
});
afterEach(async () => {
	await Promise.all(clients.map((client) => client.close()));
	expect(secretAccesses).toBe(0);
	db.$client.close();
});
function allowPlatform(
	agentId: string,
	scopes = ceiling,
	names = platform.tools.map((tool) => tool.name),
) {
	return services.grants.upsert(
		{
			agentId,
			capabilityType: "mcp",
			capabilityId: platform.id,
			mode: "allow",
			scopes,
			expiresAt: clock + 3600000,
			toolGrants: names.map((toolName) => ({
				serverId: platform.id,
				toolName,
				mode: "allow",
				scopes,
				expiresAt: clock + 3600000,
			})),
			confirmExpansion: true,
		},
		actor,
	);
}
async function sdk(token = keyA, selected = gateway) {
	const client = new Client({ name: "synthetic-sdk-client", version: "1" });
	clients.push(client);
	const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
		requestInit: { headers: { Authorization: `Bearer ${token}` } },
		fetch: async (input, init) =>
			selected.handle(new Request(input.toString(), init)),
	});
	await client.connect(transport);
	return client;
}
async function call(
	client: Client,
	name: string,
	args: Record<string, unknown> = {},
) {
	const response = await client.callTool({ name, arguments: args });
	const content = response.content as { type: string; text: string }[];
	return {
		failed: response.isError === true,
		data: JSON.parse(content[0]!.text) as Record<string, any>,
		text: JSON.stringify(response),
	};
}
function actionInput(capability = ungranted) {
	return {
		capabilityType: capability.type,
		capabilityId: capability.id,
		mode: "readonly" as const,
		scopes: docs,
		expiresAt: clock + 120000,
	};
}
async function raw(
	body: unknown,
	authorization = `Bearer ${keyA}`,
	headers: Record<string, string> = {},
	selected = gateway,
) {
	return selected.handle(
		new Request(endpoint, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				Authorization: authorization,
				...headers,
			},
			body: typeof body === "string" ? body : JSON.stringify(body),
		}),
	);
}
function evidence(traceId: string) {
	return db
		.select()
		.from(activationEvidence)
		.where(eq(activationEvidence.traceId, traceId))
		.all();
}
function auditFailure(
	condition = "json_extract(NEW.policy_json, '$.operation') LIKE 'mcp.%'",
) {
	db.$client.exec(
		`CREATE TRIGGER synthetic_gateway_fail BEFORE INSERT ON audit_events WHEN ${condition} BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`,
	);
}

describe("M1 real SDK stateless gateway", () => {
	test("Owner-only platform registration is evaluated, idempotent, immutable and does not grant Agents", () => {
		expect(platform.name).toBe("ctxmoor-platform");
		expect(platform.version).toBe(PRODUCT_VERSION);
		expect(platform.evalStatus).toBe("passed");
		expect(platform.evalReport?.passed).toBe(true);
		expect(platform.tools.map((tool) => tool.name)).toEqual([
			"capability.search",
			"capability.request",
			"context.pack",
			"action.request",
			"action.status",
		]);
		for (const tool of platform.tools) {
			expect(tool.scopes).toEqual(ceiling);
			expect(tool.dependencies).toEqual({
				toolRequired: true,
				credentialRequired: false,
			});
		}
		const grants = db.select().from(agentGrants).all().length;
		expect(
			ensurePlatformCapability(
				db,
				services,
				actor,
				"http://127.0.0.1:9999/different",
			),
		).toEqual(platform);
		expect(
			db.select().from(mcpServers).where(eq(mcpServers.id, platform.id)).get()
				?.endpoint,
		).toBe(endpoint);
		expect(db.select().from(agentGrants).all()).toHaveLength(grants);
		expect(() =>
			ensurePlatformCapability(db, services, "not-owner", endpoint),
		).toThrow();
	});
	test("five tools close the real Registry/Eval/OwnerGrant/activePack/key workflow", async () => {
		const client = await sdk();
		expect((await client.listTools()).tools).toHaveLength(5);
		const found = await call(client, "capability.search");
		expect(found.failed).toBe(false);
		expect(
			found.data.capabilities.some((cap: any) => cap.id === skill.id),
		).toBe(true);
		expect(
			found.data.capabilities
				.find((cap: any) => cap.id === server.id)
				.tools.map((tool: any) => tool.name),
		).toEqual(["docs.read", "docs.search"]);
		expect(found.text).not.toContain(ungranted.id);
		const requested = await call(client, "capability.request", actionInput());
		expect(requested.failed).toBe(false);
		expect(services.actions.get(requested.data.action.id).agentId).toBe(a);
		const read = await call(client, "context.pack", { packId });
		expect(read.failed).toBe(false);
		expect(read.data.leaseToken).toMatch(/^ctx_lease_[a-f0-9]{64}$/);
		expect(read.data.pack.grantIds).toEqual([grantA]);
		expect(read.text).not.toContain(grantB);
		expect(services.leases.validate(read.data.leaseToken, a).scopes).toEqual(
			docs,
		);
		const managed = await call(client, "action.request", {
			actionType: "capability.request",
			...actionInput(),
			idempotencyKey: "management-1",
		});
		expect(managed.failed).toBe(false);
		const status = await call(client, "action.status", {
			requestId: requested.data.action.id,
		});
		expect(status.data.action.status).toBe("awaiting_approval");
		for (const output of [found, requested, read, managed, status]) {
			const linked = evidence(output.data.traceId);
			expect(linked.length).toBeGreaterThanOrEqual(2);
			expect(linked.some((event) => event.result === "succeeded")).toBe(true);
			expect(output.text).not.toContain(keyA);
			expect(output.text).not.toMatch(
				/payloadHash|tokenHash|keychain|previewFingerprint|apiKeyHash/,
			);
		}
		const linked = evidence(read.data.traceId);
		expect(
			linked.every(
				(event) =>
					event.packId === packId &&
					event.taskId === services.packs.get(packId).taskId,
			),
		).toBe(true);
		expect(linked.some((event) => event.leaseId === read.data.lease.id)).toBe(
			true,
		);
		expect(
			linked.some(
				(event) => event.kind === "call" && event.result === "succeeded",
			),
		).toBe(true);
		const approved = services.actions.decide(
			requested.data.action.id,
			"approved",
			services.actions.get(requested.data.action.id).payloadHash,
			actor,
		);
		const receipt = await call(client, "action.status", {
			requestId: approved.id,
		});
		expect(receipt.data.action.result).toEqual(approved.result);
		expect(
			(await call(client, "action.status", { actionId: approved.id })).failed,
		).toBe(true);
	});
	test("initialization and repeated/concurrent requests use distinct transports", async () => {
		const [first, second] = await Promise.all([sdk(), sdk(keyB)]);
		for (let i = 0; i < 3; i++) {
			const [aTools, bTools] = await Promise.all([
				first.listTools(),
				second.listTools(),
			]);
			expect(aTools.tools).toHaveLength(5);
			expect(bTools.tools).toHaveLength(5);
		}
		const response = await raw({
			jsonrpc: "2.0",
			id: 500,
			method: "tools/list",
		});
		expect(response.headers.get("mcp-session-id")).toBeNull();
		// Consume after handle has returned: closing in finally would truncate a streaming Response.
		expect(((await response.json()) as any).result.tools).toHaveLength(5);
		const another = await raw({
			jsonrpc: "2.0",
			id: 500,
			method: "tools/list",
		});
		await another.body?.cancel();
		expect((await first.listTools()).tools).toHaveLength(5);
	});
	test("key alone, absent platform, missing ToolGrant and expired platform all deny", async () => {
		const client = await sdk();
		services.grants.revoke(platformA, actor);
		for (const [name, input] of [
			["capability.search", {}],
			["capability.request", actionInput()],
			["context.pack", { packId }],
			[
				"action.request",
				{ actionType: "capability.request", ...actionInput() },
			],
			["action.status", { requestId: "missing" }],
		] as const) {
			expect((await call(client, name, input)).data.code).toBe("forbidden");
		}
		allowPlatform(a, ceiling, ["capability.request"]);
		expect((await call(client, "capability.search")).failed).toBe(true);
		expect(
			(await call(client, "capability.request", actionInput())).failed,
		).toBe(false);
		db.update(agentGrants)
			.set({ expiresAt: clock })
			.where(eq(agentGrants.id, platformA))
			.run();
		expect(
			(await call(client, "capability.request", actionInput())).failed,
		).toBe(true);
		const empty = createDatabase(":memory:");
		try {
			await migrateDatabase(empty);
			empty
				.insert(ownerBindings)
				.values({ id: "owner", userId: actor, createdAt: clock })
				.run();
			const local = createServices(empty, {
				now: () => clock,
				secretStore: {
					async set() {
						throw new Error("Unused");
					},
					async get() {
						throw new Error("Unused");
					},
					async remove() {
						throw new Error("Unused");
					},
				},
			});
			const agent = local.agents.register(
				{ kind: "qoder", name: "No platform" },
				actor,
			);
			const key = local.agents.issueKey(agent.id, actor).key;
			const response = await raw(
				{
					jsonrpc: "2.0",
					id: 1,
					method: "tools/call",
					params: { name: "capability.search", arguments: {} },
				},
				`Bearer ${key}`,
				{},
				createMcpGateway(empty, local, { now: () => clock }),
			);
			expect(((await response.json()) as any).result.isError).toBe(true);
		} finally {
			empty.$client.close();
		}
	});
	test("new Agents default to no tool authority and ungranted credential metadata remains hidden", async () => {
		const agent = services.agents.register(
			{ kind: "qoder", name: "Synthetic new Agent" },
			actor,
		);
		const key = services.agents.issueKey(agent.id, actor).key;
		const unprivileged = await sdk(key);
		expect((await unprivileged.listTools()).tools).toHaveLength(5);
		expect((await call(unprivileged, "capability.search")).data.code).toBe(
			"forbidden",
		);
		db.insert(credentialBindings)
			.values({
				id: "ungranted-credential",
				provider: "synthetic-provider",
				keychainService: "synthetic-never-used",
				keychainAccount: "synthetic-never-used",
				handlePrefix: "synthetic-handle",
				scopesJson: docs,
				rotationDueAt: clock + 600000,
			})
			.run();
		const client = await sdk();
		const found = await call(client, "capability.search");
		expect(found.text).not.toMatch(
			/ungranted-credential|synthetic-provider|keychain|synthetic-handle/,
		);
	});
	test("platform tool scopes filter search targets and gate Pack/Capability/Action IDs", async () => {
		allowPlatform(a, [
			{
				resourceType: "context",
				resourceIds: [skill.id],
				actions: ["read", "request"],
				from: 1,
				to: 2,
			},
		]);
		const client = await sdk();
		const found = await call(client, "capability.search");
		expect(found.data.capabilities.map((cap: any) => cap.id)).toEqual([
			skill.id,
		]);
		expect((await call(client, "context.pack", { packId })).data.code).toBe(
			"forbidden",
		);
		expect(
			(await call(client, "capability.request", actionInput())).data.code,
		).toBe("forbidden");
		expect(
			(await call(client, "capability.request", actionInput(skill))).failed,
		).toBe(false);
	});
	test("target consumption requires a current evaluated Grant and matching ToolGrant", async () => {
		const client = await sdk();
		services.grants.revoke(grantA, actor);
		const denied = await call(client, "context.pack", { packId });
		expect(denied.failed).toBe(true);
		expect((await call(client, "capability.search")).text).not.toContain(
			skill.id,
		);
		const ownMcp = services.grants
			.list(a)
			.find((grant) => grant.capabilityId === server.id)!;
		db.update(toolGrants)
			.set({ status: "revoked" })
			.where(eq(toolGrants.id, ownMcp.toolGrants[0]!.id))
			.run();
		const search = await call(client, "capability.search");
		expect(
			search.data.capabilities
				.find((cap: any) => cap.id === server.id)
				.tools.map((tool: any) => tool.name),
		).toEqual(["docs.search"]);
		db.update(mcpServers)
			.set({ evalStatus: "failed" })
			.where(eq(mcpServers.id, server.id))
			.run();
		expect((await call(client, "capability.search")).text).not.toContain(
			server.id,
		);
	});
	test("expired target, revoked Pack, changed preview and paused Agent reject", async () => {
		const client = await sdk();
		db.update(agentGrants)
			.set({ expiresAt: clock })
			.where(eq(agentGrants.id, grantA))
			.run();
		expect((await call(client, "context.pack", { packId })).failed).toBe(true);
		db.update(agentGrants)
			.set({ expiresAt: clock + 600000 })
			.where(eq(agentGrants.id, grantA))
			.run();
		db.update(contextPacks)
			.set({ previewFingerprint: "a".repeat(64) })
			.where(eq(contextPacks.id, packId))
			.run();
		expect((await call(client, "context.pack", { packId })).failed).toBe(true);
		services.packs.revoke(packId, actor);
		expect((await call(client, "context.pack", { packId })).failed).toBe(true);
		services.agents.pause(a, actor);
		const response = await raw({ jsonrpc: "2.0", id: 1, method: "tools/list" });
		expect(response.status).toBe(401);
		await response.body?.cancel();
	});
	test("shared Packs and Action status never expose another Agent's authorization", async () => {
		const clientA = await sdk();
		const clientB = await sdk(keyB);
		const readB = await call(clientB, "context.pack", { packId });
		expect(readB.failed).toBe(false);
		expect(readB.data.pack.grantIds).toEqual([grantB]);
		expect(readB.text).not.toContain(grantA);
		const requested = await call(clientA, "capability.request", actionInput());
		const denied = await call(clientB, "action.status", {
			requestId: requested.data.action.id,
		});
		expect(denied.failed).toBe(true);
		expect(
			evidence(denied.data.traceId).every(
				(item) => item.taskId !== services.packs.get(packId).taskId,
			),
		).toBe(true);
		const lone = services.packs.create(
			{
				task: "Only A",
				persona: "Assistant",
				scopes: docs,
				capabilityRefs: [
					{ type: "skill", id: skill.id, version: skill.version },
				],
				grantIds: [grantA],
				allowedActions: ["read"],
			},
			actor,
		);
		services.packs.activate(
			lone.id,
			services.packs.preview(lone.id).previewFingerprint,
			actor,
		);
		const cross = await call(clientB, "context.pack", { packId: lone.id });
		expect(cross.failed).toBe(true);
		expect(
			evidence(cross.data.traceId).every(
				(item) => item.packId !== lone.id && item.taskId !== lone.taskId,
			),
		).toBe(true);
	});
	test("Lease issuance needs no prior Lease and only returns its token to the bound Agent", async () => {
		expect(services.leases.list()).toHaveLength(0);
		const client = await sdk();
		const read = await call(client, "context.pack", {
			packId,
			task: "Ignored task",
		});
		expect(read.failed).toBe(false);
		expect(services.leases.list()).toHaveLength(1);
		expect(() => services.leases.validate(read.data.leaseToken, b)).toThrow();
		expect(
			services.leases.validate(read.data.leaseToken, a).lease.agentId,
		).toBe(a);
		expect(JSON.stringify(db.select().from(auditEvents).all())).not.toContain(
			read.data.leaseToken,
		);
	});
	test("explicit task scopes/refs create only authorized capability Packs; incomplete/widened input rejects", async () => {
		const client = await sdk();
		const count = services.packs.list().length;
		for (const input of [
			{ task: "Missing refs" },
			{
				task: "Missing scopes",
				capabilityRefs: [{ type: "skill", id: skill.id, version: "1" }],
			},
			{
				task: "Unowned",
				scopes: docs,
				capabilityRefs: [{ type: "skill", id: ungranted.id, version: "1" }],
			},
			{
				task: "Wide",
				scopes: [{ ...docs[0]!, resourceIds: ["*"] }],
				capabilityRefs: [{ type: "skill", id: skill.id, version: "1" }],
			},
		]) {
			expect((await call(client, "context.pack", input)).failed).toBe(true);
		}
		expect(services.packs.list()).toHaveLength(count);
		const read = await call(client, "context.pack", {
			task: "Explicit task",
			scopes: [{ ...docs[0]!, resourceIds: ["a"] }],
			capabilityRefs: [{ type: "skill", id: skill.id, version: "1" }],
		});
		expect(read.failed).toBe(false);
		expect(read.data.pack.grantIds).toEqual([grantA]);
		expect(services.packs.get(read.data.pack.id).capabilityRefs).toEqual([
			{ type: "skill", id: skill.id, version: "1" },
		]);
		expect(read.data.scopes[0].resourceIds).toEqual(["a"]);
		expect(
			evidence(read.data.traceId).every(
				(item) => item.taskId === services.packs.get(read.data.pack.id).taskId,
			),
		).toBe(true);
	});
	test("M1 management requests need no target consumption Grant; external/business writes never dispatch", async () => {
		const client = await sdk();
		expect(
			services.grants
				.list(a)
				.some((grant) => grant.capabilityId === ungranted.id),
		).toBe(false);
		expect(
			(await call(client, "capability.request", actionInput())).failed,
		).toBe(false);
		const count = services.actions.list().length;
		for (const extra of [
			{ actionType: "mail.send" },
			{ actionType: "capability.request", external: true },
			{ actionType: "capability.request", systemWrite: true },
		]) {
			const denied = await call(client, "action.request", {
				...actionInput(),
				...extra,
			});
			expect(denied.data.code).toBe("not_available_in_phase");
			expect(
				evidence(denied.data.traceId).some((event) => event.kind === "deny"),
			).toBe(true);
		}
		expect(services.actions.list()).toHaveLength(count);
	});
	test("ID/Scope/budget boundaries reject and never accept caller agentId", async () => {
		const client = await sdk();
		for (const input of [
			{ ...actionInput(), agentId: b },
			{ ...actionInput(), capabilityId: "bad id" },
			{ ...actionInput(), scopes: ["read:*"] },
			{ ...actionInput(), scopes: [{ ...docs[0]!, from: 20, to: 10 }] },
			{ ...actionInput(), expiresAt: clock },
			{ ...actionInput(), expiresAt: clock + 86400001 },
		]) {
			expect((await call(client, "capability.request", input)).failed).toBe(
				true,
			);
		}
		for (const input of [
			{ packId, ttlSeconds: 86401 },
			{ packId, tokenBudget: 128001 },
			{ packId, task: "x".repeat(4097) },
		])
			expect((await call(client, "context.pack", input)).failed).toBe(true);
		expect(services.actions.list()).toHaveLength(0);
	});
	test("authentication rejects cookies, Owner tokens, partial Bearer prefixes and absent binding without echo", async () => {
		const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
		for (const token of [
			keyA,
			`Bearer${keyA}`,
			`Basic ${keyA}`,
			`Bearer ${keyA} extra`,
			`Bearer ctx_owner_${"a".repeat(64)}`,
			"Bearer ctx_agent_short",
			`Bearer ${keyA.slice(0, -1)}`,
		]) {
			const response = await raw(list, token);
			expect(response.status).toBe(401);
			const text = await response.text();
			expect(text).not.toContain(token);
			expect(text).not.toContain(keyA);
		}
		const cookie = await raw(list, "", { Cookie: `owner=${keyA}` });
		expect(cookie.status).toBe(401);
		await cookie.body?.cancel();
		db.delete(ownerBindings).run();
		const missing = await raw(list);
		expect(missing.status).toBe(401);
		await missing.body?.cancel();
	});
	test("identity revocation/rekey during body consumption also blocks initialization and dispatch", async () => {
		const personal = services.personalTokens.create(
			{ name: "In flight", scopes: docs },
			actor,
		);
		for (const [token, method, revoke] of [
			[keyA, "initialize", () => services.agents.issueKey(a, actor)],
			[
				personal.secret,
				"tools/call",
				() => services.personalTokens.revoke(personal.token.id, actor),
			],
		] as const) {
			let controller!: ReadableStreamDefaultController<Uint8Array>;
			const body = new ReadableStream<Uint8Array>({
				start(value) {
					controller = value;
					value.enqueue(new TextEncoder().encode("{"));
				},
			});
			const payload =
				method === "initialize"
					? {
							jsonrpc: "2.0",
							id: 1,
							method,
							params: {
								protocolVersion: "2025-03-26",
								capabilities: {},
								clientInfo: { name: "In flight", version: "1" },
							},
						}
					: {
							jsonrpc: "2.0",
							id: 1,
							method,
							params: { name: "context.pack", arguments: { packId } },
						};
			const pending = gateway.handle(
				new Request(endpoint, {
					method: "POST",
					headers: {
						Authorization: `Bearer ${token}`,
						"Content-Type": "application/json",
						Accept: "application/json, text/event-stream",
					},
					body,
				}),
			);
			revoke();
			controller.enqueue(
				new TextEncoder().encode(JSON.stringify(payload).slice(1)),
			);
			controller.close();
			const response = await pending;
			expect(response.status).toBe(401);
			expect(await response.text()).not.toContain(token);
		}
		expect(services.actions.list()).toHaveLength(0);
		expect(services.leases.list()).toHaveLength(0);
	});
	test("only loopback Host and matching origin are accepted; errors do not echo header tokens", async () => {
		for (const headers of [
			{ Host: "external.invalid" },
			{ Host: "127.0.0.1.external.invalid" },
			{ Host: `localhost@${keyA}` },
			{ Origin: "https://external.invalid" },
		] as Record<string, string>[]) {
			const response = await raw(
				{ jsonrpc: "2.0", id: 1, method: "tools/list" },
				`Bearer ${keyA}`,
				headers,
			);
			expect(response.status).toBe(403);
			expect(await response.text()).not.toContain(keyA);
		}
		const remote = await gateway.handle(
			new Request("http://external.invalid/mcp", {
				headers: { Authorization: `Bearer ${keyA}` },
			}),
		);
		expect(remote.status).toBe(403);
		await remote.body?.cancel();
	});
	test("body bound, batch refusal and unsafe protocol/request identifiers are generic", async () => {
		for (const [body, headers, status] of [
			["x".repeat(1024 * 1024 + 1), {}, 413],
			["{}", { "Content-Length": "1048577" }, 413],
			[[{ jsonrpc: "2.0", id: 1, method: "tools/list" }], {}, 400],
			[{ jsonrpc: "2.0", id: keyA, method: "tools/list" }, {}, 400],
			[
				{ jsonrpc: "2.0", id: 1, method: "tools/list" },
				{ "mcp-protocol-version": keyA },
				400,
			],
		] as const) {
			const response = await raw(body, `Bearer ${keyA}`, headers);
			expect(response.status).toBe(status);
			expect(await response.text()).not.toContain(keyA);
		}
	});
	test("60 requests per principal per minute and a lower injectable limit; token rotation cannot reset personal rate", async () => {
		const low = createMcpGateway(db, services, {
			now: () => clock,
			rateLimitPerMinute: 2,
		});
		for (let index = 0; index < 2; index++) {
			const response = await raw(
				{ jsonrpc: "2.0", id: index, method: "tools/list" },
				`Bearer ${keyA}`,
				{},
				low,
			);
			expect(response.status).toBe(200);
			await response.body?.cancel();
		}
		const limited = await raw(
			{ jsonrpc: "2.0", id: 3, method: "tools/list" },
			`Bearer ${keyA}`,
			{},
			low,
		);
		expect(limited.status).toBe(429);
		expect(limited.headers.get("retry-after")).toBe("60");
		await limited.body?.cancel();
		const other = await raw(
			{ jsonrpc: "2.0", id: 4, method: "tools/list" },
			`Bearer ${keyB}`,
			{},
			low,
		);
		expect(other.status).toBe(200);
		await other.body?.cancel();
		clock += 60000;
		const reset = await raw(
			{ jsonrpc: "2.0", id: 5, method: "tools/list" },
			`Bearer ${keyA}`,
			{},
			low,
		);
		expect(reset.status).toBe(200);
		await reset.body?.cancel();
		const one = createMcpGateway(db, services, {
			now: () => clock,
			rateLimitPerMinute: 1,
		});
		const first = services.personalTokens.create(
			{ name: "One", scopes: docs },
			actor,
		);
		const second = services.personalTokens.create(
			{ name: "Two", scopes: docs },
			actor,
		);
		const okay = await raw(
			{ jsonrpc: "2.0", id: 1, method: "tools/list" },
			`Bearer ${first.secret}`,
			{},
			one,
		);
		expect(okay.status).toBe(200);
		await okay.body?.cancel();
		const rotated = await raw(
			{ jsonrpc: "2.0", id: 2, method: "tools/list" },
			`Bearer ${second.secret}`,
			{},
			one,
		);
		expect(rotated.status).toBe(429);
		await rotated.body?.cancel();
		for (let index = 0; index < 61; index++) {
			const response = await raw({
				jsonrpc: "2.0",
				id: index,
				method: "tools/list",
			});
			expect(response.status).toBe(index < 60 ? 200 : 429);
			await response.body?.cancel();
		}
		expect(() =>
			createMcpGateway(db, services, { rateLimitPerMinute: 61 }),
		).toThrow();
	});
	test("personal principals list only read tools and intersect Pack/resource scopes without Lease or grant disclosure", async () => {
		const token = services.personalTokens.create(
			{ name: "Read A", scopes: [{ ...docs[0]!, resourceIds: ["a"] }] },
			actor,
		);
		const client = await sdk(token.secret);
		expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual([
			"capability.search",
			"context.pack",
			"action.status",
		]);
		const search = await call(client, "capability.search");
		expect(search.failed).toBe(false);
		for (const cap of search.data.capabilities)
			expect(cap.scopes[0].resourceIds).toEqual(["a"]);
		const count = services.packs.list().length;
		const read = await call(client, "context.pack", { packId });
		expect(read.failed).toBe(false);
		expect(read.data.scopes).toEqual([{ ...docs[0]!, resourceIds: ["a"] }]);
		expect(read.text).not.toMatch(
			/leaseToken|grantIds|toolGrantIds|agentId|payloadHash|tokenHash|keychain/,
		);
		expect(services.leases.list()).toHaveLength(0);
		expect(services.packs.list()).toHaveLength(count);
		for (const [name, input] of [
			["capability.request", actionInput()],
			[
				"action.request",
				{ actionType: "capability.request", ...actionInput() },
			],
			[
				"context.pack",
				{
					task: "No personal create",
					scopes: docs,
					capabilityRefs: [{ type: "skill", id: skill.id, version: "1" }],
				},
			],
		] as const)
			expect((await call(client, name, input)).failed).toBe(true);
		expect(services.packs.list()).toHaveLength(count);
		expect(services.actions.list()).toHaveLength(0);
	});
	test("personal wrong resource/user binding, stale Pack and unrelated Action scopes deny", async () => {
		const token = services.personalTokens.create(
			{
				name: "Wrong resource",
				scopes: [
					{ resourceType: "docs", resourceIds: ["other"], actions: ["read"] },
				],
			},
			actor,
		);
		const client = await sdk(token.secret);
		expect((await call(client, "capability.search")).data.capabilities).toEqual(
			[],
		);
		expect((await call(client, "context.pack", { packId })).failed).toBe(true);
		const action = services.actions.create({ agentId: a, ...actionInput() }, a);
		expect(
			(await call(client, "action.status", { requestId: action.id })).failed,
		).toBe(true);
		const readToken = services.personalTokens.create(
			{ name: "Read docs", scopes: docs },
			actor,
		);
		const reader = await sdk(readToken.secret);
		db.update(agentGrants)
			.set({ version: 2 })
			.where(eq(agentGrants.id, grantA))
			.run();
		expect((await call(reader, "context.pack", { packId })).failed).toBe(true);
		db.update(ownerBindings).set({ userId: "different-owner" }).run();
		const response = await raw(
			{ jsonrpc: "2.0", id: 1, method: "tools/list" },
			`Bearer ${token.secret}`,
		);
		expect(response.status).toBe(401);
		await response.body?.cancel();
	});
	test("personal action status is Scope-filtered and never exposes another Agent's grants or hashes", async () => {
		const requested = services.actions.create(
			{ agentId: a, ...actionInput() },
			a,
		);
		const token = services.personalTokens.create(
			{ name: "Read A", scopes: [{ ...docs[0]!, resourceIds: ["a"] }] },
			actor,
		);
		const client = await sdk(token.secret);
		const status = await call(client, "action.status", {
			requestId: requested.id,
		});
		expect(status.failed).toBe(false);
		expect(status.data.action.scopes).toEqual([
			{ ...docs[0]!, resourceIds: ["a"] },
		]);
		expect(status.text).not.toMatch(
			/agentId|payloadHash|grantId|decidedBy|reason/,
		);
		db.update(actionRequests)
			.set({ createdAt: clock - 1 })
			.where(eq(actionRequests.id, requested.id))
			.run();
		expect(
			(await call(client, "action.status", { requestId: requested.id })).failed,
		).toBe(true);
		db.update(ownerBindings).set({ userId: "different-owner" }).run();
		const response = await raw(
			{ jsonrpc: "2.0", id: 1, method: "tools/list" },
			`Bearer ${token.secret}`,
		);
		expect(response.status).toBe(401);
		expect(await response.text()).not.toContain(token.secret);
		db.update(actionRequests)
			.set({ createdAt: clock })
			.where(eq(actionRequests.id, requested.id))
			.run();
		const replacement = services.personalTokens.create(
			{ name: "Replacement user", scopes: docs },
			"different-owner",
		);
		const replacementClient = await sdk(replacement.secret);
		expect(
			(
				await call(replacementClient, "action.status", {
					requestId: requested.id,
				})
			).failed,
		).toBe(true);
	});
	test("pre-dispatch Audit/Evidence failure refuses without creating Actions/Packs/Leases", async () => {
		const client = await sdk();
		auditFailure();
		const count = services.packs.list().length;
		for (const [name, input] of [
			["capability.request", actionInput()],
			["context.pack", { packId }],
			[
				"context.pack",
				{
					task: "Must not create",
					scopes: docs,
					capabilityRefs: [{ type: "skill", id: skill.id, version: "1" }],
				},
			],
		] as const)
			expect((await call(client, name, input)).data.code).toBe(
				"audit_unavailable",
			);
		expect(services.actions.list()).toHaveLength(0);
		expect(services.packs.list()).toHaveLength(count);
		expect(services.leases.list()).toHaveLength(0);
	});
	test("terminal audit failure rolls back dispatched writes; denial evidence has no raw token", async () => {
		const client = await sdk();
		auditFailure(
			"json_extract(NEW.policy_json, '$.operation') LIKE 'mcp.%' AND NEW.result = 'succeeded'",
		);
		expect(
			(await call(client, "capability.request", actionInput())).failed,
		).toBe(true);
		expect(services.actions.list()).toHaveLength(0);
		expect((await call(client, "context.pack", { packId })).failed).toBe(true);
		expect(services.leases.list()).toHaveLength(0);
		const denied = await call(client, "context.pack", { packId: keyA });
		expect(denied.data.code).toBe("invalid_arguments");
		expect(denied.text).not.toContain(keyA);
		expect(JSON.stringify(db.select().from(auditEvents).all())).not.toContain(
			keyA,
		);
		expect(
			evidence(denied.data.traceId).some((event) => event.kind === "deny"),
		).toBe(true);
	});
	test("activation evidence write failure also blocks dispatch", async () => {
		const client = await sdk();
		db.$client.exec(
			"CREATE TRIGGER synthetic_evidence_fail BEFORE INSERT ON activation_evidence BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
		);
		expect(
			(await call(client, "capability.request", actionInput())).data.code,
		).toBe("audit_unavailable");
		expect(services.actions.list()).toHaveLength(0);
		expect(db.select().from(runtimeLeases).all()).toHaveLength(0);
	});
});
