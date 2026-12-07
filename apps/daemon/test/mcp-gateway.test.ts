import { afterEach, describe, expect, test } from "bun:test";
import {
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app";
import {
	activationEvidence,
	memoryPacks,
	memoryPackVersions,
	packEvaluations,
	runtimeLeases,
} from "../src/db/schema";
import { createMcpGateway, GATEWAY_TOOL_NAMES } from "../src/mcp/index";
import { AgentRateLimiter } from "../src/mcp/rate-limit";
import { issueAgentKey, setAgentStatus } from "../src/services/agent-service";
import { revokeGrant, upsertGrant } from "../src/services/grant-service";
import { OntologyService } from "../src/services/ontology-service";
import { SourceService } from "../src/services/source-service";
import {
	CODEX,
	createHarness,
	GRANT,
	type Harness,
	QODER,
	SERVER,
	SKILL,
	START,
} from "./fixtures/ctx5";

interface ToolBody {
	traceId?: string;
	error?: { code: string; message: string };
	[key: string]: unknown;
}

interface Fixture {
	h: Harness;
	url: string;
	qoderKey: string;
	codexKey: string;
	close(): void;
}

const openServers: Array<() => void> = [];

afterEach(() => {
	while (openServers.length > 0) {
		openServers.pop()?.();
	}
});

function createFixture(limitPerMinute?: number): Fixture {
	const h = createHarness();
	const qoderKey = issueAgentKey(h.db, QODER, h.clock.now).key;
	const codexKey = issueAgentKey(h.db, CODEX, h.clock.now).key;
	const gateway = createMcpGateway({
		db: h.db,
		services: h.services,
		now: h.clock.now,
		rateLimitPerMinute: limitPerMinute,
	});
	const app = createApp({
		db: h.db,
		sqlite: h.sqlite,
		services: h.services,
		mcpGateway: gateway,
	});
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: app.fetch,
	});
	const url = `http://127.0.0.1:${server.port}`;
	const close = () => {
		server.stop(true);
		h.close();
	};
	openServers.push(close);
	return { h, url, qoderKey, codexKey, close };
}

function activePack(h: Harness, ttlSeconds = 3600, task = "weekly-brief") {
	const pack = h.services.compiler.create({
		task,
		scopes: ["mcp:github:read"],
		grantIds: [GRANT],
		capabilityRefs: [SKILL, SERVER],
		ttlSeconds,
	});
	h.services.compiler.preview(pack.id);
	h.services.compiler.activate(pack.id);
	return pack.id;
}

async function connect(fx: Fixture, key: string): Promise<Client> {
	const client = new Client({ name: "ctxmoor-gateway-test", version: "0.1.0" });
	const transport = new StreamableHTTPClientTransport(
		new URL(`${fx.url}/mcp`),
		{ requestInit: { headers: { Authorization: `Bearer ${key}` } } },
	);
	await client.connect(transport);
	return client;
}

async function call(
	client: Client,
	name: string,
	args: Record<string, unknown>,
): Promise<{ isError: boolean; body: ToolBody }> {
	const result = await client.callTool({ name, arguments: args });
	return {
		isError: result.isError === true,
		body: (result.structuredContent ?? {}) as ToolBody,
	};
}

async function issueLease(
	client: Client,
	packId: string,
	ttlSeconds?: number,
): Promise<{ leaseId: string; leaseToken: string }> {
	const { isError, body } = await call(client, "context.pack", {
		packId,
		...(ttlSeconds === undefined ? {} : { ttlSeconds }),
	});
	expect(isError).toBe(false);
	return {
		leaseId: body.leaseId as string,
		leaseToken: body.leaseToken as string,
	};
}

describe("MCP gateway tools", () => {
	test("registers exactly the public tool contract", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const tools = (await client.listTools()).tools.map((tool) => tool.name);
		expect(tools.sort()).toEqual([...GATEWAY_TOOL_NAMES].sort());
	});

	test("context.pack issues an agent-bound lease and lists authorized capabilities", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const packId = activePack(fx.h);

		const { isError, body } = await call(client, "context.pack", { packId });
		expect(isError).toBe(false);
		const leaseId = body.leaseId as string;
		expect(leaseId.startsWith("lease_")).toBe(true);
		expect((body.leaseToken as string).startsWith("ctx_lease_")).toBe(true);
		expect(body.packId).toBe(packId);
		expect(body.scopes).toEqual(["mcp:github:read"]);

		const capabilities = body.capabilities as Array<{
			id: string;
			type: string;
			tools: string[];
		}>;
		const serverCapability = capabilities.find((cap) => cap.id === SERVER);
		expect(serverCapability?.tools).toEqual(["list_issues"]);
		expect(body.tools).toEqual(["list_issues"]);

		// The lease is persisted for this agent only.
		const lease = fx.h.db
			.select()
			.from(runtimeLeases)
			.where(eq(runtimeLeases.id, leaseId))
			.get();
		expect(lease?.agentId).toBe(QODER);
	});

	test("context.pack resolves an active pack by task", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const packId = activePack(fx.h, 3600, "quarterly-review");
		const { isError, body } = await call(client, "context.pack", {
			task: "quarterly-review",
		});
		expect(isError).toBe(false);
		expect(body.packId).toBe(packId);
	});

	test("capability.search filters the lease's capabilities", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const { leaseToken } = await issueLease(client, activePack(fx.h));

		const all = await call(client, "capability.search", { leaseToken });
		expect(all.isError).toBe(false);
		expect((all.body.capabilities as unknown[]).length).toBeGreaterThan(0);

		const filtered = await call(client, "capability.search", {
			leaseToken,
			query: "list_issues",
		});
		expect(filtered.isError).toBe(false);
		const capabilities = filtered.body.capabilities as Array<{ id: string }>;
		expect(capabilities.map((cap) => cap.id)).toEqual([SERVER]);
	});

	test("capability.request creates a pending, policy-rated request", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);

		const { isError, body } = await call(client, "capability.request", {
			capabilityId: SKILL,
			scopes: ["skill:weekly-brief:read"],
			ttlSeconds: 900,
			reason: "need the weekly brief skill for this task",
		});
		expect(isError).toBe(false);
		expect(body.status).toBe("pending");
		expect(body.riskLevel).toBe("g2");
		expect((body.requestId as string).startsWith("action_")).toBe(true);
	});

	test("action.request classifies G1/G2 as admitted and G3 as pending", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const { leaseToken } = await issueLease(client, activePack(fx.h));

		const g1 = await call(client, "action.request", {
			leaseToken,
			actionType: "read_file",
			target: "workspace/report.md",
		});
		expect(g1.isError).toBe(false);
		expect(g1.body.riskLevel).toBe("g1");
		expect(g1.body.status).toBe("approved");
		expect(g1.body.requiresApproval).toBe(false);

		const g2 = await call(client, "action.request", {
			leaseToken,
			actionType: "update_record",
			target: "records/42",
		});
		expect(g2.body.riskLevel).toBe("g2");
		expect(g2.body.status).toBe("approved");

		const g3 = await call(client, "action.request", {
			leaseToken,
			actionType: "send_email",
			target: "customer@example.com",
		});
		expect(g3.body.riskLevel).toBe("g3");
		expect(g3.body.status).toBe("pending");
		expect(g3.body.requiresApproval).toBe(true);
	});

	test("action.request executes a supported local action and returns a receipt", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-action-mcp-"));
		const previous = process.env.CTXMOOR_ACTION_DIR;
		process.env.CTXMOOR_ACTION_DIR = dir;
		try {
			const fx = createFixture();
			const client = await connect(fx, fx.qoderKey);
			const { leaseToken } = await issueLease(client, activePack(fx.h));
			const { isError, body } = await call(client, "action.request", {
				leaseToken,
				actionType: "file.write",
				payload: { path: "note.md", content: "via mcp" },
			});
			expect(isError).toBe(false);
			expect(body.status).toBe("executed");
			expect(body.receipt).toMatchObject({
				kind: "file.write",
				path: "note.md",
			});
			expect(readFileSync(join(dir, "note.md"), "utf8")).toBe("via mcp");
		} finally {
			if (previous === undefined) {
				delete process.env.CTXMOOR_ACTION_DIR;
			} else {
				process.env.CTXMOOR_ACTION_DIR = previous;
			}
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("a caller cannot downgrade a G3 action by claiming it is reversible", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const { leaseToken } = await issueLease(client, activePack(fx.h));

		const { body } = await call(client, "action.request", {
			leaseToken,
			actionType: "delete_record",
			target: "records/7",
			reversible: true,
			writesSystem: false,
		});
		expect(body.riskLevel).toBe("g3");
		expect(body.status).toBe("pending");
	});

	test("context.pack resolves a twin into a scope-capped lease", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const packId = activePack(fx.h);
		fx.h.services.twins.create({
			name: "github-reviewer",
			persona: "You review issues read-only.",
			packId,
			scopes: ["mcp:github:read"],
			grantIds: [GRANT],
		});

		const { isError, body } = await call(client, "context.pack", {
			twin: "github-reviewer",
		});
		expect(isError).toBe(false);
		expect(body.twinName).toBe("github-reviewer");
		expect(body.persona).toContain("read-only");
		expect(body.scopes).toEqual(["mcp:github:read"]);
		expect((body.leaseToken as string).startsWith("ctx_lease_")).toBe(true);
	});

	test("ontology tools expose only entities visible to the lease", async () => {
		const fx = createFixture();
		new OntologyService({ db: fx.h.db }).rebuild();
		const client = await connect(fx, fx.qoderKey);
		const { leaseToken } = await issueLease(client, activePack(fx.h));

		const stats = await call(client, "ontology.stats", { leaseToken });
		expect(stats.isError).toBe(false);
		expect((stats.body.stats as { entities: number }).entities).toBeGreaterThan(
			0,
		);

		const found = await call(client, "ontology.search", {
			leaseToken,
			query: "github",
			type: "mcp_server",
		});
		expect(found.isError).toBe(false);
		const entities = found.body.entities as Array<{ name: string }>;
		expect(entities.map((entity) => entity.name)).toContain("github");

		new OntologyService({ db: fx.h.db }).createBusinessEntity({
			type: "account",
			name: "Apollo",
			aliasMatches: [{ name: "阿波罗", matchType: "close" }],
			scopes: ["mcp:github:read"],
		});
		const aliased = await call(client, "ontology.search", {
			leaseToken,
			query: "Apollo",
		});
		const apollo = (
			aliased.body.entities as Array<{
				name: string;
				aliasMatches: Array<{ name: string; matchType: string }>;
			}>
		).find((entity) => entity.name === "Apollo");
		expect(apollo?.aliasMatches).toEqual([
			{ name: "阿波罗", matchType: "close" },
		]);
	});

	test("action.status returns the request with its payload redacted", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const { leaseToken } = await issueLease(client, activePack(fx.h));

		const created = await call(client, "action.request", {
			leaseToken,
			actionType: "read_file",
			target: "workspace/report.md",
			payload: { note: "token: abcdef123456" },
		});
		const requestId = created.body.requestId as string;

		const { isError, body } = await call(client, "action.status", {
			requestId,
		});
		expect(isError).toBe(false);
		expect(body.status).toBe("approved");
		expect(JSON.stringify(body.payload)).toContain("[REDACTED:secret]");
		expect(JSON.stringify(body.payload)).not.toContain("abcdef123456");
	});
});

describe("answerability through the gateway", () => {
	async function packWithNotes(fx: Fixture, content: string) {
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-mcp-answerable-"));
		writeFileSync(join(dir, "notes.md"), content);
		const sources = new SourceService({ db: fx.h.db });
		const source = sources.create({
			kind: "local_file",
			name: `notes-${Date.now()}`,
			config: { path: dir },
			scopes: ["memory:read"],
		});
		await sources.sync(source.id);
		const grant = upsertGrant(fx.h.db, {
			agentId: QODER,
			capabilityType: "source",
			capabilityId: source.id,
			mode: "readonly",
			scopes: ["memory:read"],
		});
		const pack = fx.h.services.compiler.create({
			task: "notes-read",
			scopes: ["memory:read", "mcp:github:read"],
			grantIds: [grant.id, GRANT],
			capabilityRefs: [SKILL],
			sourceRefs: [source.id],
		});
		fx.h.services.compiler.preview(pack.id);
		fx.h.services.compiler.activate(pack.id);
		return {
			dir,
			packId: pack.id,
			sourceId: source.id,
		};
	}

	test("context.answerable separates covered questions from evidence gaps", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const notes = await packWithNotes(
			fx,
			"Apollo launch is scheduled for March. The launch owner is Li Wei.",
		);
		try {
			const lease = await issueLease(client, notes.packId);

			const covered = await call(client, "context.answerable", {
				leaseToken: lease.leaseToken,
				question: "Apollo launch owner",
			});
			expect(covered.isError).toBe(false);
			expect(covered.body.coverage).toBe(1);
			expect(covered.body.verdict).toBe("answerable");
			expect(covered.body.basisSummary).toEqual({
				terms: { total: 0, curated: 0, extracted: 0 },
				claims: { approved: 0, candidate: 0 },
			});

			const gap = await call(client, "context.answerable", {
				leaseToken: lease.leaseToken,
				question: "广告投放回报",
			});
			expect(gap.isError).toBe(false);
			expect(gap.body.coverage).toBe(0);
			expect(gap.body.verdict).toBe("insufficient");
			expect(gap.body.missing as string[]).toContain("广告");
		} finally {
			rmSync(notes.dir, { recursive: true, force: true });
		}
	});

	test("action.request waits for a human when evidence is missing", async () => {
		const actionDir = mkdtempSync(join(tmpdir(), "ctxmoor-mcp-gate-"));
		const previous = process.env.CTXMOOR_ACTION_DIR;
		process.env.CTXMOOR_ACTION_DIR = actionDir;
		try {
			const fx = createFixture();
			const client = await connect(fx, fx.qoderKey);
			const notes = await packWithNotes(
				fx,
				"Apollo launch is scheduled for March.",
			);
			const lease = await issueLease(client, notes.packId);

			const gated = await call(client, "action.request", {
				leaseToken: lease.leaseToken,
				actionType: "file.write",
				payload: { path: "brief.md", content: "gated" },
				question: "广告投放回报",
			});
			expect(gated.isError).toBe(false);
			expect(gated.body.status).toBe("pending");
			expect(gated.body.requiresApproval).toBe(true);
			expect((gated.body.answerability as { coverage: number }).coverage).toBe(
				0,
			);

			const stored = await call(client, "action.status", {
				requestId: gated.body.requestId as string,
			});
			const evidence = (
				stored.body.payload as {
					__answerability?: { coverage: number; missing: string[] };
				}
			).__answerability;
			expect(evidence?.coverage).toBe(0);
			expect(evidence?.missing).toContain("广告");

			const allowed = await call(client, "action.request", {
				leaseToken: lease.leaseToken,
				actionType: "file.write",
				payload: { path: "brief.md", content: "covered" },
				question: "Apollo launch",
			});
			expect(allowed.isError).toBe(false);
			expect(allowed.body.status).toBe("executed");
			expect(readFileSync(join(actionDir, "brief.md"), "utf8")).toBe("covered");

			rmSync(notes.dir, { recursive: true, force: true });
		} finally {
			if (previous === undefined) {
				delete process.env.CTXMOOR_ACTION_DIR;
			} else {
				process.env.CTXMOOR_ACTION_DIR = previous;
			}
			rmSync(actionDir, { recursive: true, force: true });
		}
	});
});

describe("MCP gateway auth and error codes", () => {
	test("missing Authorization is UNAUTHENTICATED with HTTP 401", async () => {
		const fx = createFixture();
		const response = await fetch(`${fx.url}/mcp`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
		expect(response.status).toBe(401);
		const body = (await response.json()) as {
			error: { code: string; traceId: string };
		};
		expect(body.error.code).toBe("UNAUTHENTICATED");
		expect(body.error.traceId.startsWith("trace_")).toBe(true);
	});

	test("an unknown Agent Key is UNAUTHENTICATED", async () => {
		const fx = createFixture();
		await expect(
			connect(
				fx,
				"ctx_agent_0000000000000000000000000000000000000000000000000000000000000000",
			),
		).rejects.toThrow(/UNAUTHENTICATED/);
	});

	test("a paused agent is DENIED", async () => {
		const fx = createFixture();
		setAgentStatus(fx.h.db, QODER, "paused", fx.h.clock.now);
		await expect(connect(fx, fx.qoderKey)).rejects.toThrow(/DENIED/);
	});

	test("DENIED when the agent owns none of the pack's grants, with deny evidence and audit", async () => {
		const fx = createFixture();
		const packId = activePack(fx.h);
		const client = await connect(fx, fx.codexKey);

		const { isError, body } = await call(client, "context.pack", { packId });
		expect(isError).toBe(true);
		expect(body.error?.code).toBe("DENIED");
		const traceId = body.traceId as string;

		const replay = fx.h.services.audit.replay(traceId);
		expect(
			replay.some(
				(event) => event.source === "evidence" && event.kind === "deny",
			),
		).toBe(true);
		expect(replay.some((event) => event.source === "audit")).toBe(true);
	});

	test("NOT_FOUND for an unknown pack", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const { isError, body } = await call(client, "context.pack", {
			packId: "pack_01ARZ3NDEKTSV4RRFFQ69G5F99",
		});
		expect(isError).toBe(true);
		expect(body.error?.code).toBe("NOT_FOUND");
	});

	test("another agent cannot read or extend this agent's lease", async () => {
		const fx = createFixture();
		const qoder = await connect(fx, fx.qoderKey);
		const { leaseToken } = await issueLease(qoder, activePack(fx.h));

		const codex = await connect(fx, fx.codexKey);
		const { isError, body } = await call(codex, "capability.search", {
			leaseToken,
		});
		expect(isError).toBe(true);
		expect(body.error?.code).toBe("DENIED");
	});

	test("LEASE_EXPIRED once the lease TTL passes", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const { leaseToken } = await issueLease(client, activePack(fx.h), 30);

		fx.h.clock.advance(31_000);
		const { isError, body } = await call(client, "capability.search", {
			leaseToken,
		});
		expect(isError).toBe(true);
		expect(body.error?.code).toBe("LEASE_EXPIRED");
	});

	test("PACK_EXPIRED when the pack expires under a still-valid lease", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const packId = activePack(fx.h, 60);
		const { leaseId, leaseToken } = await issueLease(client, packId);

		// The lease is capped by the pack expiry at issue time; extend it so the
		// pack check, not the lease check, is what fails.
		fx.h.db
			.update(runtimeLeases)
			.set({ expiresAt: START + 24 * 60 * 60 * 1000 })
			.where(eq(runtimeLeases.id, leaseId))
			.run();
		fx.h.clock.advance(61_000);

		const { isError, body } = await call(client, "capability.search", {
			leaseToken,
		});
		expect(isError).toBe(true);
		expect(body.error?.code).toBe("PACK_EXPIRED");
	});

	test("authorization is re-checked per call: revoking the grant denies a live lease", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const { leaseToken } = await issueLease(client, activePack(fx.h));

		// The lease exists and the tool grant is untouched; only the parent grant dies.
		revokeGrant(fx.h.db, GRANT);

		const { isError, body } = await call(client, "capability.search", {
			leaseToken,
		});
		expect(isError).toBe(true);
		expect(body.error?.code).toBe("DENIED");
	});
});

describe("MCP gateway rate limiting", () => {
	test("RATE_LIMITED after the per-agent limit, with deny evidence", async () => {
		const fx = createFixture(2);
		const client = await connect(fx, fx.qoderKey);

		let limited: Error | null = null;
		for (let i = 0; i < 4; i++) {
			try {
				await call(client, "capability.search", {
					leaseToken: "ctx_lease_01ARZ3NDEKTSV4RRFFQ69G5F00",
				});
			} catch (error) {
				limited = error as Error;
				break;
			}
		}
		expect(limited).not.toBeNull();
		expect(limited?.message).toMatch(/RATE_LIMITED/);

		const denyRows = fx.h.db
			.select()
			.from(activationEvidence)
			.where(eq(activationEvidence.kind, "deny"))
			.all();
		expect(denyRows.length).toBeGreaterThan(0);
	});
});

describe("AgentRateLimiter", () => {
	test("allows the limit, denies the next call, and resets on a new window", () => {
		let now = 0;
		const limiter = new AgentRateLimiter({
			limit: 2,
			windowMs: 1000,
			now: () => now,
		});
		expect(limiter.take("agent_a")).toBe(true);
		expect(limiter.take("agent_a")).toBe(true);
		expect(limiter.take("agent_a")).toBe(false);
		expect(limiter.take("agent_b")).toBe(true);
		now = 1000;
		expect(limiter.take("agent_a")).toBe(true);
	});
});

describe("manifest sources through the gateway", () => {
	test("context.sources returns inventory only for a source-only pack", async () => {
		const fx = createFixture();
		const client = await connect(fx, fx.qoderKey);
		const sources = new SourceService({ db: fx.h.db });
		const manifest = sources.createManifest({
			kind: "agent_memory",
			name: "qoder:user-memory",
			config: {
				root: "/tmp/memory",
				scope: "user",
				client: "qoder",
				entryCount: 2,
				totalBytes: 120,
				entries: [
					{ path: "/tmp/memory/a.md", bytes: 60, hash: "a".repeat(64) },
					{ path: "/tmp/memory/b.md", bytes: 60, hash: "b".repeat(64) },
				],
				contentIngested: false,
			},
			scopes: ["memory:read"],
		});
		sources.setStatus(manifest.id, "active");
		const grant = upsertGrant(fx.h.db, {
			agentId: QODER,
			capabilityType: "source",
			capabilityId: manifest.id,
			mode: "readonly",
			scopes: ["memory:read"],
		});
		const pack = fx.h.services.compiler.create({
			task: "memory-brief",
			scopes: ["memory:read"],
			grantIds: [grant.id],
			sourceRefs: [manifest.id],
		});
		fx.h.services.compiler.preview(pack.id);
		fx.h.services.compiler.activate(pack.id);

		const lease = await issueLease(client, pack.id);
		const { isError, body } = await call(client, "context.sources", {
			leaseToken: lease.leaseToken,
		});
		expect(isError).toBe(false);
		expect(body.total).toBe(1);
		expect(body.contentIngestionGated).toBe(true);
		const listed = body.sources as Array<Record<string, unknown>>;
		expect(listed[0]).toMatchObject({
			name: "qoder:user-memory",
			kind: "agent_memory",
			entryCount: 2,
			contentIngested: false,
		});
		expect(listed[0]?.entries).toBeUndefined();
		expect(JSON.stringify(body)).not.toContain("a".repeat(64));

		const denied = await call(client, "context.sources", {
			leaseToken: lease.leaseToken,
			kind: "agent_knowledge",
		});
		expect(denied.body.total).toBe(0);
	});

	test("context.memory returns decrypted bodies for an ingested authorized source", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-mcp-memory-"));
		try {
			const file = join(dir, "MEMORY.md");
			writeFileSync(file, "# Memory\n\nprefers concise answers");
			const fx = createFixture();
			const client = await connect(fx, fx.qoderKey);
			const sources = new SourceService({ db: fx.h.db });
			const manifest = sources.createManifest({
				kind: "agent_memory",
				name: "qoder:user-memory",
				config: {
					root: dir,
					scope: "user",
					client: "qoder",
					entryCount: 1,
					totalBytes: 34,
					entries: [{ path: file, bytes: 34, hash: "a".repeat(64) }],
					contentIngested: false,
				},
				scopes: ["memory:read"],
			});
			sources.setStatus(manifest.id, "active");
			const grant = upsertGrant(fx.h.db, {
				agentId: QODER,
				capabilityType: "source",
				capabilityId: manifest.id,
				mode: "readonly",
				scopes: ["memory:read"],
			});
			const pack = fx.h.services.compiler.create({
				task: "memory-read",
				scopes: ["memory:read"],
				grantIds: [grant.id],
				sourceRefs: [manifest.id],
			});
			fx.h.services.compiler.preview(pack.id);
			fx.h.services.compiler.activate(pack.id);
			await sources.sync(manifest.id);

			const lease = await issueLease(client, pack.id);
			const { isError, body } = await call(client, "context.memory", {
				leaseToken: lease.leaseToken,
			});
			expect(isError).toBe(false);
			expect(body.contentIngested).toBe(true);
			expect(body.total).toBe(1);
			const files = body.files as Array<Record<string, unknown>>;
			expect(files[0]?.content).toContain("prefers concise answers");
			expect(files[0]?.path).toBe(realpathSync(file));

			const empty = await call(client, "context.memory", {
				leaseToken: lease.leaseToken,
				query: "not-in-any-document",
			});
			expect(empty.body.total).toBe(0);

			const feedback = await call(client, "context.feedback", {
				leaseToken: lease.leaseToken,
				sourceId: manifest.id,
				outcome: "adopted",
				note: "used in answer",
			});
			expect(feedback.isError).toBe(false);
			expect(feedback.body.status).toBe("reported");
			const deniedFeedback = await call(client, "context.feedback", {
				leaseToken: lease.leaseToken,
				sourceId: "src_not_authorized",
				outcome: "conflict",
			});
			expect(deniedFeedback.isError).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("context.memory paginates with a stable path cursor", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-mcp-cursor-"));
		try {
			const paths = ["a.md", "b.md", "c.md"].map((name) => join(dir, name));
			for (const [index, file] of paths.entries()) {
				writeFileSync(file, `# Note ${index + 1}\n\nbody ${index + 1}`);
			}
			const fx = createFixture();
			const client = await connect(fx, fx.qoderKey);
			const sources = new SourceService({ db: fx.h.db });
			const manifest = sources.createManifest({
				kind: "agent_memory",
				name: "qoder:cursor-test",
				config: {
					root: dir,
					scope: "user",
					client: "qoder",
					entryCount: paths.length,
					totalBytes: 60,
					entries: paths.map((path) => ({
						path,
						bytes: 20,
						hash: "b".repeat(64),
					})),
					contentIngested: false,
				},
				scopes: ["memory:read"],
			});
			sources.setStatus(manifest.id, "active");
			const grant = upsertGrant(fx.h.db, {
				agentId: QODER,
				capabilityType: "source",
				capabilityId: manifest.id,
				mode: "readonly",
				scopes: ["memory:read"],
			});
			const pack = fx.h.services.compiler.create({
				task: "cursor-read",
				scopes: ["memory:read"],
				grantIds: [grant.id],
				sourceRefs: [manifest.id],
			});
			fx.h.services.compiler.preview(pack.id);
			fx.h.services.compiler.activate(pack.id);
			await sources.sync(manifest.id);

			const lease = await issueLease(client, pack.id);
			const first = await call(client, "context.memory", {
				leaseToken: lease.leaseToken,
				limit: 2,
			});
			expect(first.body.total).toBe(3);
			expect(first.body.returned).toBe(2);
			expect(first.body.hasMore).toBe(true);
			expect(typeof first.body.nextCursor).toBe("string");

			const second = await call(client, "context.memory", {
				leaseToken: lease.leaseToken,
				limit: 2,
				cursor: first.body.nextCursor as string,
			});
			expect(second.body.total).toBe(3);
			expect(second.body.returned).toBe(1);
			expect(second.body.hasMore).toBe(false);
			expect(second.body.nextCursor).toBeNull();

			const seen = [
				...((first.body.files as Array<{ path: string }>) ?? []),
				...((second.body.files as Array<{ path: string }>) ?? []),
			].map((file) => file.path);
			expect(new Set(seen).size).toBe(3);

			const search = await call(client, "context.search", {
				leaseToken: lease.leaseToken,
				query: "body",
				limit: 2,
			});
			expect(search.body.total).toBe(3);
			expect(search.body.returned).toBe(2);
			expect(search.body.hasMore).toBe(true);
			const snippet = (
				search.body.matches as Array<{ snippet: string; offset: number }>
			)[0];
			expect(snippet?.snippet).toContain("body");
			expect(snippet?.offset ?? -1).toBeGreaterThanOrEqual(0);

			const rest = await call(client, "context.search", {
				leaseToken: lease.leaseToken,
				query: "body",
				limit: 2,
				cursor: search.body.nextCursor as string,
			});
			expect(rest.body.returned).toBe(1);
			expect(rest.body.hasMore).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("context.search denies an explicitly blocked source", async () => {
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-mcp-gate-read-"));
		try {
			writeFileSync(join(dir, "note.md"), "blocked body");
			const fx = createFixture();
			const client = await connect(fx, fx.qoderKey);
			const sources = new SourceService({ db: fx.h.db });
			const manifest = sources.createManifest({
				kind: "agent_memory",
				name: "qoder:gate-read",
				config: {
					root: dir,
					scope: "user",
					client: "qoder",
					entryCount: 1,
					totalBytes: 20,
					entries: [
						{ path: join(dir, "note.md"), bytes: 20, hash: "c".repeat(64) },
					],
					contentIngested: false,
				},
				scopes: ["memory:read"],
			});
			sources.setStatus(manifest.id, "active");
			const grant = upsertGrant(fx.h.db, {
				agentId: QODER,
				capabilityType: "source",
				capabilityId: manifest.id,
				mode: "readonly",
				scopes: ["memory:read"],
			});
			const pack = fx.h.services.compiler.create({
				task: "gate-read",
				scopes: ["memory:read"],
				grantIds: [grant.id],
				sourceRefs: [manifest.id],
			});
			fx.h.services.compiler.preview(pack.id);
			fx.h.services.compiler.activate(pack.id);
			await sources.sync(manifest.id);

			fx.h.db
				.insert(memoryPacks)
				.values({
					id: "mpack_gate_read",
					name: "gate-read-pack",
					description: null,
					scopeKey: "memory:read",
					scopesJson: JSON.stringify(["memory:read"]),
					status: "active",
					currentVersionId: null,
					channelSourceId: null,
					deletedAt: null,
					createdAt: START,
					updatedAt: START,
				})
				.run();
			fx.h.db
				.insert(memoryPackVersions)
				.values({
					id: "mpv_gate_read",
					packId: "mpack_gate_read",
					version: 1,
					parentVersionId: null,
					status: "published",
					contentHash: "d".repeat(64),
					claimIdsJson: "[]",
					claimDigestsJson: "[]",
					evidenceSnapshotIdsJson: "[]",
					statsJson: "{}",
					derivedSourceId: manifest.id,
					note: null,
					publishedAt: START,
					createdAt: START,
					updatedAt: START,
				})
				.run();
			fx.h.db
				.insert(packEvaluations)
				.values({
					id: "eval_gate_read",
					packId: "mpack_gate_read",
					versionId: "mpv_gate_read",
					baselineVersionId: null,
					verdict: "blocked",
					metricsJson: "{}",
					comparisonJson: null,
					createdBy: "owner",
					createdAt: START + 10,
				})
				.run();

			const lease = await issueLease(client, pack.id);
			const denied = await call(client, "context.search", {
				leaseToken: lease.leaseToken,
				query: "body",
				sourceId: manifest.id,
			});
			expect(denied.isError).toBe(true);
			expect(denied.body.error?.code).toBe("DENIED");

			const filtered = await call(client, "context.search", {
				leaseToken: lease.leaseToken,
				query: "body",
			});
			expect(filtered.isError).toBe(false);
			expect(filtered.body.total).toBe(0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
