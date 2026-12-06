/**
 * M1 end-to-end smoke (spec §12.2). Boots a throwaway daemon with a temporary
 * SQLite file, the file keychain backend and the three scanner fixtures, then
 * walks the seven acceptance steps. No real home directory, Keychain item or
 * network endpoint is touched.
 *
 *   bun scripts/m1-smoke.ts
 *
 * Exit code 0 only when every step passes; the ten-minute budget is measured
 * from daemon start to the first controlled MCP call.
 */

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ScanCandidate, ScanRun } from "@ctxmoor/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/app";
import { OwnerAuthService } from "../src/auth/owner";
import { createFileSecretStore } from "../src/broker/secret-store";
import { openDatabase } from "../src/db/client";
import { migrateDatabase } from "../src/db/migrate";
import { activationEvidence } from "../src/db/schema";
import { defaultAdapters } from "../src/scanner/adapters";
import { createScanService, MemoryScanStore } from "../src/scanner/service";
import { createServices } from "../src/services";

const FIXTURES = fileURLToPath(
	new URL("../src/scanner/__fixtures__/", import.meta.url),
);
const TEN_MINUTES_MS = 10 * 60 * 1000;
const SMOKE_COOKIE = "better-auth.session_token=smoke-session";
const SMOKE_ORIGIN = "http://127.0.0.1:3001";

interface StepResult {
	step: string;
	ok: boolean;
	detail?: string;
}

const results: StepResult[] = [];
let failures = 0;

function check(step: string, condition: boolean, detail?: string): void {
	results.push({ step, ok: condition, detail });
	if (!condition) {
		failures += 1;
	}
	const icon = condition ? "PASS" : "FAIL";
	console.log(`  [${icon}] ${step}${detail ? ` — ${detail}` : ""}`);
}

function must<T>(value: T | undefined | null, message: string): T {
	if (value === undefined || value === null) {
		throw new Error(message);
	}
	return value;
}

interface TrpcErrorShape {
	message?: string;
	data?: { code?: string };
}

async function trpc<T>(
	base: string,
	method: "GET" | "POST",
	path: string,
	input?: unknown,
): Promise<T> {
	let url = `${base}/trpc/${path}`;
	const headers = {
		"content-type": "application/json",
		cookie: SMOKE_COOKIE,
		origin: SMOKE_ORIGIN,
	};
	const init: RequestInit =
		method === "POST"
			? {
					method: "POST",
					headers,
					body: JSON.stringify(input ?? {}),
				}
			: { method: "GET", headers };
	if (method === "GET" && input !== undefined) {
		url += `?input=${encodeURIComponent(JSON.stringify(input))}`;
	}
	const response = await fetch(url, init);
	const body = (await response.json()) as {
		result?: { data: T };
		error?: TrpcErrorShape;
	};
	if (body.error) {
		const code = body.error.data?.code ?? "TRPC_ERROR";
		throw new Error(`${path} failed: ${code} ${body.error.message ?? ""}`);
	}
	if (!response.ok || !body.result) {
		throw new Error(`${path} returned HTTP ${response.status}`);
	}
	return body.result.data;
}

const query = <T>(base: string, path: string, input?: unknown) =>
	trpc<T>(base, "GET", path, input);
const mutate = <T>(base: string, path: string, input?: unknown) =>
	trpc<T>(base, "POST", path, input);

function buildFixtureHome(root: string): string {
	const home = join(root, "home");
	mkdirSync(home, { recursive: true });
	for (const name of [".qoder", ".claude", ".codex"]) {
		cpSync(join(FIXTURES, clientFixtureDir(name), name), join(home, name), {
			recursive: true,
		});
	}
	cpSync(
		join(FIXTURES, "claude_code", ".claude.json"),
		join(home, ".claude.json"),
	);
	return home;
}

function clientFixtureDir(dotDir: string): string {
	if (dotDir === ".qoder") {
		return "qoder";
	}
	if (dotDir === ".claude") {
		return "claude_code";
	}
	return "codex";
}

function agentKindOf(
	candidate: ScanCandidate,
): "qoder" | "claude_code" | "codex" {
	const client = candidate.detail.client;
	if (client === "qoder" || client === "claude_code" || client === "codex") {
		return client;
	}
	throw new Error(`unexpected agent client: ${String(client)}`);
}

async function waitForScan(
	service: ReturnType<typeof createScanService>,
	id: string,
	timeoutMs = 10_000,
): Promise<ScanRun> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const view = service.status(id);
		if (view && view.run.status !== "running") {
			return view.run;
		}
		await Bun.sleep(20);
	}
	throw new Error(`scan ${id} did not finish within ${timeoutMs}ms`);
}

interface AgentDto {
	id: string;
	kind: "qoder" | "claude_code" | "codex";
	name: string;
}

interface GrantResult {
	id: string;
}

interface PackDto {
	id: string;
	status: string;
}

interface LeaseDto {
	id: string;
	status: string;
}

interface ToolCallBody {
	traceId?: string;
	error?: { code: string; message: string };
	leaseId?: string;
	[key: string]: unknown;
}

async function connectClient(base: string, key: string): Promise<Client> {
	const client = new Client({ name: "ctxmoor-m1-smoke", version: "0.1.0" });
	const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
		requestInit: { headers: { Authorization: `Bearer ${key}` } },
	});
	await client.connect(transport);
	return client;
}

async function callTool(
	client: Client,
	name: string,
	args: Record<string, unknown>,
): Promise<{ isError: boolean; body: ToolCallBody }> {
	const result = await client.callTool({ name, arguments: args });
	return {
		isError: result.isError === true,
		body: (result.structuredContent ?? {}) as ToolCallBody,
	};
}

async function main(): Promise<void> {
	const startedAt = Date.now();
	const root = mkdtempSync(join(tmpdir(), "ctxmoor-m1-smoke-"));
	const home = buildFixtureHome(root);
	const dbPath = join(root, "ctxmoor.db");
	const vaultDir = join(root, "test-vault");
	const handle = openDatabase(dbPath);
	migrateDatabase(handle.db);

	const scan = createScanService({
		db: handle.db,
		homeDir: home,
		adapters: defaultAdapters,
		timeoutMs: 5_000,
		store: new MemoryScanStore(),
	});
	const services = createServices(handle.db);
	const secrets = createFileSecretStore(vaultDir);
	const ownerAuth = new OwnerAuthService(
		handle.db,
		async () => ({
			userId: "smoke-owner",
			sessionId: "smoke-session",
			expiresAt: Date.now() + 3_600_000,
		}),
		{ confirmationCode: "smoke-confirmation-code" },
	);
	const smokeSession = await ownerAuth.resolveSession(new Headers());
	if (smokeSession) ownerAuth.bind(smokeSession, "smoke-confirmation-code");
	const app = createApp({
		db: handle.db,
		sqlite: handle.sqlite,
		scan,
		services,
		secrets,
		mcpRateLimitPerMinute: 600,
		ownerAuth,
	});
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: app.fetch,
	});
	const base = `http://127.0.0.1:${server.port}`;
	const clients: Client[] = [];

	const finish = () => {
		for (const client of clients) {
			void client.close().catch(() => undefined);
		}
		server.stop(true);
		handle.close();
		rmSync(root, { recursive: true, force: true });
	};

	try {
		console.log(`ctxmoor M1 smoke · daemon ${base} (fixtures: ${home})`);
		console.log("\n§12.2-1 daemon + fixtures");

		const health = (await fetch(`${base}/healthz`).then((response) =>
			response.json(),
		)) as { status?: string };
		check("daemon healthz", health.status === "ok", JSON.stringify(health));

		const scanStart = await mutate<{ id: string }>(base, "scan.start");
		const run = await waitForScan(scan, scanStart.id);
		check("scan finished", run.status === "succeeded", `status=${run.status}`);
		const scanResult = await query<{ candidates: ScanCandidate[] }>(
			base,
			"scan.result",
			{ id: run.id },
		);
		const candidates = scanResult.candidates;
		const agentCandidates = candidates.filter((c) => c.kind === "agent");
		const skillCandidates = candidates.filter((c) => c.kind === "skill");
		const mcpCandidates = candidates.filter((c) => c.kind === "mcp");
		check(
			"three agent clients found",
			new Set(agentCandidates.map((c) => c.name)).size === 3,
			agentCandidates.map((c) => c.name).join(", "),
		);
		check(
			"skills and MCP discovered",
			skillCandidates.length >= 2 && mcpCandidates.length >= 1,
			`skills=${skillCandidates.length} mcp=${mcpCandidates.length}`,
		);

		console.log("\n§12.2-2 onboarding: agents, capabilities, grants");

		const agents = new Map<string, AgentDto>();
		for (const candidate of agentCandidates) {
			const kind = agentKindOf(candidate);
			const agent = await mutate<AgentDto>(base, "agents.register", {
				kind,
				name: candidate.name,
				version:
					typeof candidate.detail.version === "string"
						? candidate.detail.version
						: null,
				configPath: candidate.configPath,
			});
			agents.set(agent.kind, agent);
		}
		check(
			"three agents registered",
			agents.size === 3,
			[...agents.keys()].join(", "),
		);

		const qoder = must(agents.get("qoder"), "qoder agent missing");
		const codex = must(agents.get("codex"), "codex agent missing");
		const claude = must(agents.get("claude_code"), "claude agent missing");
		const qoderKey = await mutate<{ key: string }>(base, "agents.issueKey", {
			agentId: qoder.id,
		});
		const codexKey = await mutate<{ key: string }>(base, "agents.issueKey", {
			agentId: codex.id,
		});
		check(
			"agent keys issued",
			qoderKey.key.startsWith("ctx_agent_") &&
				codexKey.key.startsWith("ctx_agent_"),
		);

		const registeredSkills: string[] = [];
		for (const candidate of skillCandidates) {
			if (registeredSkills.length >= 2) {
				break;
			}
			const version =
				typeof candidate.detail.version === "string"
					? candidate.detail.version
					: "1.0.0";
			const skill = await mutate<{ id: string }>(
				base,
				"capabilities.register",
				{
					type: "skill",
					name: candidate.name,
					version,
					sourcePath: candidate.configPath ?? candidate.name,
					manifest: {},
					compatibleAgents: [qoder.kind, claude.kind],
					evalStatus: "passed",
				},
			);
			registeredSkills.push(skill.id);
		}
		check("two skills registered", registeredSkills.length === 2);

		const mcpCandidate = must(mcpCandidates[0], "no MCP candidate");
		const mcp = await mutate<{ id: string }>(base, "capabilities.register", {
			type: "mcp",
			name: mcpCandidate.name,
			version: "1.0.0",
			transport: mcpCandidate.detail.transport === "http" ? "http" : "stdio",
			endpoint: null,
			command: { command: "npx" },
			tools: [{ name: "search_issues", scopes: ["mcp:github:read"] }],
		});
		check("one MCP registered", Boolean(mcp.id), mcpCandidate.name);

		const qoderGrant = await mutate<GrantResult>(base, "grants.upsert", {
			agentId: qoder.id,
			capabilityType: "mcp",
			capabilityId: mcp.id,
			mode: "readonly",
			scopes: ["mcp:github:read"],
		});
		const claudeGrant = await mutate<GrantResult>(base, "grants.upsert", {
			agentId: claude.id,
			capabilityType: "skill",
			capabilityId: must(registeredSkills[0], "no skill"),
			mode: "draft",
			scopes: ["pack:read"],
		});
		check(
			"Qoder readonly · Claude draft · Codex none",
			Boolean(qoderGrant.id && claudeGrant.id),
		);

		console.log("\n§12.2-3 pack preview → activate → lease");

		const pack = await mutate<PackDto>(base, "packs.create", {
			task: "准备周三客户会",
			scopes: ["mcp:github:read"],
			capabilityRefs: [mcp.id],
			grantIds: [qoderGrant.id],
			ttlSeconds: 1800,
		});
		const preview = await mutate<{
			allowed: boolean;
			effectiveScopes: string[];
		}>(base, "packs.preview", { packId: pack.id });
		check(
			"preview shows a non-empty intersection",
			preview.allowed && preview.effectiveScopes.includes("mcp:github:read"),
			preview.effectiveScopes.join(", "),
		);
		const activated = await mutate<PackDto>(base, "packs.activate", {
			packId: pack.id,
		});
		check("pack active", activated.status === "active");
		const issued = await mutate<{ lease: LeaseDto }>(base, "leases.issue", {
			packId: pack.id,
			agentId: qoder.id,
		});
		check("lease issued", issued.lease.status === "active", issued.lease.id);

		const consoleSnapshot = await query<{
			agents: unknown[];
			skills: unknown[];
			packs: unknown[];
			packPreviews: Record<string, unknown>;
		}>(base, "console.snapshot");
		check(
			"console snapshot sees the live state",
			consoleSnapshot.agents.length === 3 &&
				consoleSnapshot.skills.length >= 2 &&
				consoleSnapshot.packs.length >= 1 &&
				consoleSnapshot.packPreviews[pack.id] != null,
			`agents=${consoleSnapshot.agents.length} skills=${consoleSnapshot.skills.length} packs=${consoleSnapshot.packs.length}`,
		);

		console.log("\n§12.2-4 Qoder allowed, Codex denied with evidence");

		const qoderClient = await connectClient(base, qoderKey.key);
		clients.push(qoderClient);
		const qoderCall = await callTool(qoderClient, "context.pack", {
			packId: pack.id,
		});
		check(
			"Qoder context.pack succeeds",
			!qoderCall.isError && typeof qoderCall.body.leaseId === "string",
			String(qoderCall.body.traceId),
		);
		check(
			"context.pack ships scoped content and credential handles",
			Array.isArray(qoderCall.body.content) &&
				Array.isArray(qoderCall.body.credentialHandles),
			`content=${(qoderCall.body.content as unknown[]).length} handles=${(qoderCall.body.credentialHandles as unknown[]).length}`,
		);
		const qoderTrace = must(qoderCall.body.traceId, "missing traceId");

		const codexClient = await connectClient(base, codexKey.key);
		clients.push(codexClient);
		const codexCall = await callTool(codexClient, "context.pack", {
			packId: pack.id,
		});
		check(
			"Codex context.pack denied",
			codexCall.isError && codexCall.body.error?.code === "DENIED",
			codexCall.body.error?.code,
		);
		const denyRows = handle.db
			.select()
			.from(activationEvidence)
			.all()
			.filter((row) => row.kind === "deny" && row.result === "denied");
		check(
			"deny evidence written",
			denyRows.length >= 1,
			`${denyRows.length} row(s)`,
		);

		console.log("\n§12.2-5 sources, ontology and digital twins");

		const docsDir = join(root, "docs");
		mkdirSync(docsDir, { recursive: true });
		writeFileSync(
			join(docsDir, "entities.json"),
			JSON.stringify({
				entities: [{ type: "organization", name: "Acme" }],
				relations: [],
			}),
		);
		writeFileSync(join(docsDir, "notes.md"), "Acme is the pilot customer.");
		const source = await mutate<{ id: string }>(base, "sources.createLocal", {
			name: "smoke-docs",
			path: docsDir,
			scopes: ["source:local:smoke"],
		});
		const synced = await mutate<{ documents: number }>(base, "sources.sync", {
			id: source.id,
		});
		check("local source sync stored both documents", synced.documents === 2);

		const rebuilt = await mutate<{
			entities: number;
			documentsScanned: number;
			errors: string[];
		}>(base, "ontology.rebuild");
		check(
			"ontology rebuild indexed the source",
			rebuilt.documentsScanned === 2 && rebuilt.entities >= 4,
			`entities=${rebuilt.entities} docs=${rebuilt.documentsScanned}`,
		);
		const visible = await query<Array<{ name: string }>>(
			base,
			"ontology.search",
			{ type: "organization", scopes: ["source:local:smoke"] },
		);
		const hidden = await query<Array<{ name: string }>>(
			base,
			"ontology.search",
			{ type: "organization", scopes: ["source:local:other"] },
		);
		check(
			"row-level scope hides tagged entities",
			visible.some((entity) => entity.name === "Acme") &&
				!hidden.some((entity) => entity.name === "Acme"),
			`visible=${visible.length} hidden=${hidden.length}`,
		);

		const twin = await mutate<{ id: string; scopes: string[] }>(
			base,
			"twins.create",
			{
				name: "smoke-reviewer",
				persona: "Read-only GitHub reviewer.",
				packId: pack.id,
				scopes: ["mcp:github:read"],
				grantIds: [qoderGrant.id],
			},
		);
		const twinResolution = await query<{
			scopes: string[];
			capabilities: unknown[];
		}>(base, "twins.resolve", { id: twin.id, agentId: qoder.id });
		check(
			"twin resolves to its scope ceiling",
			twinResolution.scopes.length === 1 &&
				twinResolution.scopes[0] === "mcp:github:read",
			twinResolution.scopes.join(", "),
		);
		const twinCall = await callTool(qoderClient, "context.pack", {
			twin: "smoke-reviewer",
		});
		check(
			"MCP context.pack accepts a twin",
			!twinCall.isError && twinCall.body.twinName === "smoke-reviewer",
			String(twinCall.body.traceId),
		);
		const qoderLeaseToken = must(
			qoderCall.body.leaseToken,
			"missing lease token",
		);
		const ontologySearch = await callTool(qoderClient, "ontology.search", {
			leaseToken: qoderLeaseToken,
			query: "github",
		});
		check(
			"MCP ontology.search honors the lease",
			!ontologySearch.isError && Array.isArray(ontologySearch.body.entities),
			String(ontologySearch.body.traceId),
		);

		console.log("\n§12.2-6 revoked grant and expired lease both refuse");

		const shortCall = await callTool(qoderClient, "context.pack", {
			packId: pack.id,
			ttlSeconds: 1,
		});
		const shortLeaseToken = must(shortCall.body.leaseToken, "no short lease");
		await mutate(base, "grants.revoke", { id: qoderGrant.id });
		const afterRevoke = await callTool(qoderClient, "context.pack", {
			packId: pack.id,
		});
		check(
			"Qoder denied after grant revoked",
			afterRevoke.isError && afterRevoke.body.error?.code === "DENIED",
			afterRevoke.body.error?.code,
		);

		await Bun.sleep(1_200);
		const expired = await callTool(qoderClient, "capability.search", {
			leaseToken: shortLeaseToken,
		});
		check(
			"expired lease refused",
			expired.isError && expired.body.error?.code === "LEASE_EXPIRED",
			expired.body.error?.code,
		);

		console.log("\n§12.2-7 audit replay restores the call sequence");

		const replay = await query<{
			events: Array<{ kind?: string; at: number; result: string }>;
		}>(base, "audit.replay", { traceId: qoderTrace });
		const ordered = replay.events.every((event, index) => {
			const previous = replay.events[index - 1];
			return previous === undefined || previous.at <= event.at;
		});
		check(
			"replay returns the Qoder trace in time order",
			replay.events.length >= 1 && ordered,
			`${replay.events.length} event(s)`,
		);
		const denyTrace = must(codexCall.body.traceId, "missing deny trace");
		const denyReplay = await query<{ events: Array<{ result: string }> }>(
			base,
			"audit.replay",
			{ traceId: denyTrace },
		);
		check(
			"denial is replayable",
			denyReplay.events.some((event) => event.result === "denied"),
			`${denyReplay.events.length} event(s)`,
		);

		console.log("\n§12.2-8 time budget");

		const elapsed = Date.now() - startedAt;
		check(
			"daemon start → first controlled call under 10 minutes",
			elapsed < TEN_MINUTES_MS,
			`${(elapsed / 1000).toFixed(1)}s`,
		);
	} finally {
		finish();
	}

	const passed = results.filter((result) => result.ok).length;
	console.log(`\n${passed}/${results.length} checks passed`);
	if (failures > 0) {
		console.error(`SMOKE FAILED (${failures} check(s))`);
		process.exit(1);
	}
	console.log("SMOKE OK");
}

await main();
