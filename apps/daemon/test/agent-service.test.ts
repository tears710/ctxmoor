import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { DAEMON_HOST, DEFAULT_DAEMON_PORT } from "../src/daemon-env";
import type { DaemonDatabase } from "../src/db/client";
import { agentClients } from "../src/db/schema";
import { DomainError } from "../src/errors";
import {
	AGENT_KEY_PREFIX,
	type AgentDto,
	buildConnectSnippet,
	findAgentByAuthorization,
	generateAgentKey,
	getAgent,
	getAgentDto,
	hashAgentKey,
	issueAgentKey,
	listAgents,
	registerAgent,
	setAgentStatus,
	touchAgent,
} from "../src/services/agent-service";
import {
	CODEX,
	createHarness,
	type Harness,
	QODER,
	START,
} from "./fixtures/ctx5";

const MODULE_PATH = join(import.meta.dir, "../src/services/agent-service.ts");
const MASKED_KEY = `${AGENT_KEY_PREFIX}***`;

const harnesses: Harness[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) {
		current.close();
	}
});

function rowOf(db: DaemonDatabase, agentId: string) {
	return db
		.select()
		.from(agentClients)
		.where(eq(agentClients.id, agentId))
		.get();
}

function countAgents(db: DaemonDatabase): number {
	return db.select().from(agentClients).all().length;
}

function expectDomainError(
	run: () => unknown,
	code: DomainError["code"],
): DomainError {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(DomainError);
		expect((error as DomainError).code).toBe(code);
		return error as DomainError;
	}
	throw new Error(`expected DomainError ${code}`);
}

/**
 * The default endpoint reads `loadEnv()` at call time, so the port assertions run
 * in a child with a controlled environment and an empty cwd (no `.env` autoload).
 */
function runSnippetChild<T>(port: string | null): T {
	const dir = mkdtempSync(join(tmpdir(), "ctxmoor-agent-snippet-"));
	try {
		const source = `
			const svc = await import(${JSON.stringify(MODULE_PATH)});
			const agent = {
				id: "agent_child",
				kind: "qoder",
				name: "Child",
				version: null,
				configPath: null,
				status: "active",
				lastSeenAt: null,
				createdAt: 0,
				hasKey: false,
			};
			process.stdout.write(JSON.stringify(svc.buildConnectSnippet(agent, null)));
		`;
		const baseEnv = { ...process.env };
		delete baseEnv.CTXMOOR_DAEMON_PORT;
		const proc = Bun.spawnSync({
			cmd: [process.execPath, "-e", source],
			cwd: dir,
			env: port === null ? baseEnv : { ...baseEnv, CTXMOOR_DAEMON_PORT: port },
			stdout: "pipe",
			stderr: "pipe",
		});
		if (proc.exitCode !== 0) {
			throw new Error(`snippet child failed: ${proc.stderr.toString()}`);
		}
		return JSON.parse(proc.stdout.toString()) as T;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("agent key material", () => {
	test("generates ctx_agent_ plus 64 lowercase hex characters", () => {
		const key = generateAgentKey();
		expect(key.startsWith(AGENT_KEY_PREFIX)).toBe(true);
		expect(key).toMatch(/^ctx_agent_[0-9a-f]{64}$/);
		expect(key.length).toBe(AGENT_KEY_PREFIX.length + 64);
	});

	test("never repeats a key across 100 draws", () => {
		const keys = new Set(Array.from({ length: 100 }, () => generateAgentKey()));
		expect(keys.size).toBe(100);
	});

	test("hashes to sha256:<hex> matching an independent digest", () => {
		const key = generateAgentKey();
		const expected = createHash("sha256").update(key).digest("hex");
		expect(hashAgentKey(key)).toBe(`sha256:${expected}`);
		expect(hashAgentKey(key)).toMatch(/^sha256:[0-9a-f]{64}$/);
	});

	test("hashing is deterministic, key-sensitive and never echoes the key", () => {
		const left = generateAgentKey();
		const right = generateAgentKey();
		expect(hashAgentKey(left)).toBe(hashAgentKey(left));
		expect(hashAgentKey(left)).not.toBe(hashAgentKey(right));
		expect(hashAgentKey(left)).not.toContain(left);
		expect(hashAgentKey(`${left} `)).not.toBe(hashAgentKey(left));
	});
});

describe("registerAgent", () => {
	test("creates an active agent with no key and clock-stamped timestamps", () => {
		const h = harness();
		const agent = registerAgent(
			h.db,
			{ kind: "claude_code", name: "Claude" },
			h.clock.now,
		);
		expect(agent.id.startsWith("agent_")).toBe(true);
		expect(agent).toEqual({
			id: agent.id,
			kind: "claude_code",
			name: "Claude",
			version: null,
			configPath: null,
			status: "active",
			lastSeenAt: null,
			createdAt: START,
			hasKey: false,
		});
		expect(rowOf(h.db, agent.id)?.updatedAt).toBe(START);
		expect(rowOf(h.db, agent.id)?.apiKeyHash).toBeNull();
	});

	test("persists version and configPath when supplied", () => {
		const h = harness();
		const agent = registerAgent(
			h.db,
			{
				kind: "codex",
				name: "Codex CLI",
				version: "0.4.2",
				configPath: "~/.codex/config.toml",
			},
			h.clock.now,
		);
		expect(agent.version).toBe("0.4.2");
		expect(agent.configPath).toBe("~/.codex/config.toml");
	});

	test("is idempotent by (kind, name) and refreshes metadata in place", () => {
		const h = harness();
		const first = registerAgent(
			h.db,
			{ kind: "qoder", name: "Qoder", version: "1.0.0" },
			h.clock.now,
		);
		const before = countAgents(h.db);
		h.clock.advance(5_000);
		const second = registerAgent(
			h.db,
			{
				kind: "qoder",
				name: "Qoder",
				version: "1.1.0",
				configPath: "~/.qoder/settings.json",
			},
			h.clock.now,
		);
		expect(second.id).toBe(first.id);
		expect(countAgents(h.db)).toBe(before);
		expect(second.version).toBe("1.1.0");
		expect(second.configPath).toBe("~/.qoder/settings.json");
		expect(second.createdAt).toBe(START);
		expect(rowOf(h.db, first.id)?.updatedAt).toBe(START + 5_000);
	});

	test("omitted version and configPath keep the stored values", () => {
		const h = harness();
		const first = registerAgent(
			h.db,
			{ kind: "qoder", name: "Qoder", version: "1.0.0", configPath: "a.json" },
			h.clock.now,
		);
		const second = registerAgent(
			h.db,
			{ kind: "qoder", name: "Qoder" },
			h.clock.now,
		);
		expect(second.id).toBe(first.id);
		expect(second.version).toBe("1.0.0");
		expect(second.configPath).toBe("a.json");
	});

	test("explicit nulls also keep the stored values (nullish, not falsy)", () => {
		const h = harness();
		registerAgent(
			h.db,
			{ kind: "qoder", name: "Qoder", version: "1.0.0", configPath: "a.json" },
			h.clock.now,
		);
		const second = registerAgent(
			h.db,
			{ kind: "qoder", name: "Qoder", version: null, configPath: null },
			h.clock.now,
		);
		expect(second.version).toBe("1.0.0");
		expect(second.configPath).toBe("a.json");
	});

	test("an empty string overwrites the stored value", () => {
		const h = harness();
		registerAgent(
			h.db,
			{ kind: "qoder", name: "Qoder", version: "1.0.0" },
			h.clock.now,
		);
		const second = registerAgent(
			h.db,
			{ kind: "qoder", name: "Qoder", version: "" },
			h.clock.now,
		);
		expect(second.version).toBe("");
	});

	test("same name under a different kind is a separate agent", () => {
		const h = harness();
		const qoder = registerAgent(
			h.db,
			{ kind: "qoder", name: "Shared" },
			h.clock.now,
		);
		const codex = registerAgent(
			h.db,
			{ kind: "codex", name: "Shared" },
			h.clock.now,
		);
		expect(codex.id).not.toBe(qoder.id);
		expect(countAgents(h.db)).toBe(4);
	});

	test("names are matched verbatim: case and whitespace are significant", () => {
		const h = harness();
		const base = registerAgent(
			h.db,
			{ kind: "claude_code", name: "Claude" },
			h.clock.now,
		);
		const lower = registerAgent(
			h.db,
			{ kind: "claude_code", name: "claude" },
			h.clock.now,
		);
		const padded = registerAgent(
			h.db,
			{ kind: "claude_code", name: "Claude " },
			h.clock.now,
		);
		expect(new Set([base.id, lower.id, padded.id]).size).toBe(3);
	});

	test("re-registering keeps the key hash, status and lastSeenAt", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		setAgentStatus(h.db, QODER, "paused", h.clock.now);
		touchAgent(h.db, QODER, START + 1_000);
		const again = registerAgent(
			h.db,
			{ kind: "qoder", name: "Qoder", version: "2.0.0" },
			h.clock.now,
		);
		expect(again.id).toBe(QODER);
		expect(again.hasKey).toBe(true);
		expect(again.status).toBe("paused");
		expect(again.lastSeenAt).toBe(START + 1_000);
		expect(rowOf(h.db, QODER)?.apiKeyHash).toBe(hashAgentKey(issued.key));
	});
});

describe("agent lookup", () => {
	test("listAgents projects every row without exposing apiKeyHash", () => {
		const h = harness();
		issueAgentKey(h.db, QODER, h.clock.now);
		const listed = listAgents(h.db);
		expect(listed.map((agent) => agent.id).sort()).toEqual(
			[CODEX, QODER].sort(),
		);
		for (const agent of listed) {
			expect("apiKeyHash" in agent).toBe(false);
		}
		expect(listed.find((agent) => agent.id === QODER)?.hasKey).toBe(true);
		expect(listed.find((agent) => agent.id === CODEX)?.hasKey).toBe(false);
	});

	test("getAgent returns the raw row including the hash", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		expect(getAgent(h.db, QODER).apiKeyHash).toBe(hashAgentKey(issued.key));
	});

	test("getAgentDto masks the hash behind hasKey", () => {
		const h = harness();
		issueAgentKey(h.db, QODER, h.clock.now);
		const dto = getAgentDto(h.db, QODER);
		expect(dto.hasKey).toBe(true);
		expect("apiKeyHash" in dto).toBe(false);
		expect(dto.name).toBe("Qoder");
	});

	test("unknown ids raise AGENT_NOT_FOUND on both getters", () => {
		const h = harness();
		expectDomainError(
			() => getAgent(h.db, "agent_01ARZ3NDEKTSV4RRFFQ69G5F99"),
			"AGENT_NOT_FOUND",
		);
		expectDomainError(
			() => getAgentDto(h.db, "agent_01ARZ3NDEKTSV4RRFFQ69G5F99"),
			"AGENT_NOT_FOUND",
		);
	});
});

describe("issueAgentKey", () => {
	test("returns the plaintext once and stores only its hash", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		expect(issued.key).toMatch(/^ctx_agent_[0-9a-f]{64}$/);
		expect(issued.agent.hasKey).toBe(true);
		const row = rowOf(h.db, QODER);
		expect(row?.apiKeyHash).toBe(hashAgentKey(issued.key));
		expect(JSON.stringify(row)).not.toContain(issued.key);
	});

	test("stamps updatedAt from the injected clock and leaves identity alone", () => {
		const h = harness();
		h.clock.advance(9_000);
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		const row = rowOf(h.db, QODER);
		expect(row?.updatedAt).toBe(START + 9_000);
		expect(row?.createdAt).toBe(START);
		expect(row?.version).toBe("1.0.0");
		expect(row?.status).toBe("active");
		expect(row?.lastSeenAt).toBeNull();
		expect(issued.agent.id).toBe(QODER);
	});

	test("rotation replaces the hash so the previous key stops resolving", () => {
		const h = harness();
		const first = issueAgentKey(h.db, QODER, h.clock.now);
		const second = issueAgentKey(h.db, QODER, h.clock.now);
		expect(second.key).not.toBe(first.key);
		expect(countAgents(h.db)).toBe(2);
		expect(rowOf(h.db, QODER)?.apiKeyHash).toBe(hashAgentKey(second.key));
		expect(findAgentByAuthorization(h.db, `Bearer ${first.key}`)).toBeNull();
		expect(findAgentByAuthorization(h.db, `Bearer ${second.key}`)?.id).toBe(
			QODER,
		);
	});

	test("each agent gets its own key and the keys are not interchangeable", () => {
		const h = harness();
		const qoder = issueAgentKey(h.db, QODER, h.clock.now);
		const codex = issueAgentKey(h.db, CODEX, h.clock.now);
		expect(qoder.key).not.toBe(codex.key);
		expect(findAgentByAuthorization(h.db, `Bearer ${qoder.key}`)?.id).toBe(
			QODER,
		);
		expect(findAgentByAuthorization(h.db, `Bearer ${codex.key}`)?.id).toBe(
			CODEX,
		);
	});

	test("unknown agent raises AGENT_NOT_FOUND without writing a row", () => {
		const h = harness();
		const before = countAgents(h.db);
		expectDomainError(
			() => issueAgentKey(h.db, "agent_01ARZ3NDEKTSV4RRFFQ69G5F99"),
			"AGENT_NOT_FOUND",
		);
		expect(countAgents(h.db)).toBe(before);
		expect(rowOf(h.db, QODER)?.apiKeyHash).toBeNull();
	});

	test("issuing a key does not resume a paused agent", () => {
		const h = harness();
		setAgentStatus(h.db, QODER, "paused", h.clock.now);
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		expect(issued.agent.status).toBe("paused");
	});
});

describe("setAgentStatus", () => {
	test("pauses and resumes with clock-stamped updatedAt", () => {
		const h = harness();
		h.clock.advance(2_000);
		const paused = setAgentStatus(h.db, QODER, "paused", h.clock.now);
		expect(paused.status).toBe("paused");
		expect(rowOf(h.db, QODER)?.updatedAt).toBe(START + 2_000);
		h.clock.advance(3_000);
		const active = setAgentStatus(h.db, QODER, "active", h.clock.now);
		expect(active.status).toBe("active");
		expect(rowOf(h.db, QODER)?.updatedAt).toBe(START + 5_000);
	});

	test("pausing keeps the key hash; the paused gate lives in the caller", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		setAgentStatus(h.db, QODER, "paused", h.clock.now);
		const resolved = findAgentByAuthorization(h.db, `Bearer ${issued.key}`);
		expect(resolved?.id).toBe(QODER);
		expect(resolved?.status).toBe("paused");
	});

	test("unknown agent raises AGENT_NOT_FOUND and changes nothing", () => {
		const h = harness();
		expectDomainError(
			() => setAgentStatus(h.db, "agent_01ARZ3NDEKTSV4RRFFQ69G5F99", "paused"),
			"AGENT_NOT_FOUND",
		);
		expect(rowOf(h.db, QODER)?.status).toBe("active");
	});
});

describe("touchAgent", () => {
	test("records lastSeenAt and updatedAt at the supplied instant", () => {
		const h = harness();
		touchAgent(h.db, QODER, START + 7_000);
		const row = rowOf(h.db, QODER);
		expect(row?.lastSeenAt).toBe(START + 7_000);
		expect(row?.updatedAt).toBe(START + 7_000);
		expect(getAgentDto(h.db, QODER).lastSeenAt).toBe(START + 7_000);
	});

	test("does not disturb status, key hash or createdAt", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		setAgentStatus(h.db, QODER, "paused", h.clock.now);
		touchAgent(h.db, QODER, START + 1_000);
		const row = rowOf(h.db, QODER);
		expect(row?.status).toBe("paused");
		expect(row?.apiKeyHash).toBe(hashAgentKey(issued.key));
		expect(row?.createdAt).toBe(START);
	});

	test("an unknown id is a silent no-op", () => {
		const h = harness();
		const before = countAgents(h.db);
		touchAgent(h.db, "agent_01ARZ3NDEKTSV4RRFFQ69G5F99", START + 1_000);
		expect(countAgents(h.db)).toBe(before);
		expect(rowOf(h.db, QODER)?.lastSeenAt).toBeNull();
	});
});

describe("findAgentByAuthorization", () => {
	test("resolves a well-formed Bearer header to the owning row", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, CODEX, h.clock.now);
		const found = findAgentByAuthorization(h.db, `Bearer ${issued.key}`);
		expect(found?.id).toBe(CODEX);
		expect(found?.kind).toBe("codex");
		expect(found?.apiKeyHash).toBe(hashAgentKey(issued.key));
	});

	test("the scheme is case-insensitive and tolerates repeated whitespace", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		for (const header of [
			`bearer ${issued.key}`,
			`BEARER ${issued.key}`,
			`Bearer   ${issued.key}`,
			`Bearer\t${issued.key}`,
		]) {
			expect(findAgentByAuthorization(h.db, header)?.id).toBe(QODER);
		}
	});

	test("returns null for a well-formed key that was never issued", () => {
		const h = harness();
		issueAgentKey(h.db, QODER, h.clock.now);
		expect(
			findAgentByAuthorization(h.db, `Bearer ${generateAgentKey()}`),
		).toBeNull();
	});

	test("returns null when no agent holds a key at all", () => {
		const h = harness();
		expect(
			findAgentByAuthorization(h.db, `Bearer ${generateAgentKey()}`),
		).toBeNull();
	});

	test("rejects malformed headers without touching the database", () => {
		const guarded = new Proxy({} as DaemonDatabase, {
			get() {
				throw new Error("malformed header must not reach the database");
			},
		});
		const key = generateAgentKey();
		for (const header of [
			null,
			"",
			key,
			`Basic ${key}`,
			`Bearer ${key} extra`,
			`Bearer ${key} `,
			` Bearer ${key}`,
			`Bearer ${key}\n`,
			"Bearer",
			"Bearer ",
			`Bearer ctxmcp_live_${"a".repeat(64)}`,
			`Bearer ${"a".repeat(64)}`,
		]) {
			expect(findAgentByAuthorization(guarded, header)).toBeNull();
		}
	});

	test("a truncated key prefix does not match the stored hash", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		expect(
			findAgentByAuthorization(h.db, `Bearer ${issued.key.slice(0, -1)}`),
		).toBeNull();
		expect(
			findAgentByAuthorization(h.db, `Bearer ${AGENT_KEY_PREFIX}`),
		).toBeNull();
	});
});

describe("buildConnectSnippet", () => {
	function agentOf(h: Harness, agentId: string): AgentDto {
		return getAgentDto(h.db, agentId);
	}

	test("qoder and claude_code get an http MCP JSON block carrying the key", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		const snippet = buildConnectSnippet(
			issued.agent,
			issued.key,
			"http://127.0.0.1:8787/mcp",
		);
		const parsed = JSON.parse(snippet.snippet) as {
			mcpServers: {
				ctxmoor: {
					type: string;
					url: string;
					headers: { Authorization: string };
				};
			};
		};
		expect(parsed.mcpServers.ctxmoor).toEqual({
			type: "http",
			url: "http://127.0.0.1:8787/mcp",
			headers: { Authorization: `Bearer ${issued.key}` },
		});
		expect(snippet.agentId).toBe(QODER);
		expect(snippet.kind).toBe("qoder");
		expect(snippet.endpoint).toBe("http://127.0.0.1:8787/mcp");

		const claude = registerAgent(
			h.db,
			{ kind: "claude_code", name: "Claude" },
			h.clock.now,
		);
		const claudeSnippet = buildConnectSnippet(claude, null, "http://host/mcp");
		expect(JSON.parse(claudeSnippet.snippet)).toEqual({
			mcpServers: {
				ctxmoor: {
					type: "http",
					url: "http://host/mcp",
					headers: { Authorization: `Bearer ${MASKED_KEY}` },
				},
			},
		});
	});

	test("codex gets a TOML block with a separate headers table", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, CODEX, h.clock.now);
		const snippet = buildConnectSnippet(
			issued.agent,
			issued.key,
			"http://127.0.0.1:8787/mcp",
		);
		expect(snippet.kind).toBe("codex");
		expect(snippet.snippet).toBe(
			[
				"[mcp_servers.ctxmoor]",
				'url = "http://127.0.0.1:8787/mcp"',
				"",
				"[mcp_servers.ctxmoor.headers]",
				`Authorization = "Bearer ${issued.key}"`,
				"",
			].join("\n"),
		);
		expect(snippet.snippet.endsWith("\n")).toBe(true);
	});

	test("maskedKey is always the mask, even when the plaintext is embedded", () => {
		const h = harness();
		const issued = issueAgentKey(h.db, QODER, h.clock.now);
		const withKey = buildConnectSnippet(issued.agent, issued.key);
		expect(withKey.maskedKey).toBe(MASKED_KEY);
		expect(withKey.snippet).toContain(issued.key);
		expect(withKey.snippet).not.toContain(MASKED_KEY);

		const masked = buildConnectSnippet(agentOf(h, QODER), null);
		expect(masked.maskedKey).toBe(MASKED_KEY);
		expect(masked.snippet).toContain(MASKED_KEY);
		expect(masked.snippet).not.toContain(issued.key);
	});

	test("falls back to the per-kind config path when the agent has none", () => {
		const h = harness();
		const claude = registerAgent(
			h.db,
			{ kind: "claude_code", name: "Claude" },
			h.clock.now,
		);
		expect(buildConnectSnippet(agentOf(h, QODER), null).configPath).toBe(
			"~/.qoder/settings.json",
		);
		expect(buildConnectSnippet(claude, null).configPath).toBe(".mcp.json");
		expect(buildConnectSnippet(agentOf(h, CODEX), null).configPath).toBe(
			"~/.codex/config.toml",
		);
	});

	test("an explicit configPath wins over the per-kind default", () => {
		const h = harness();
		const agent = registerAgent(
			h.db,
			{ kind: "qoder", name: "Custom", configPath: "/tmp/custom.json" },
			h.clock.now,
		);
		expect(buildConnectSnippet(agent, null).configPath).toBe(
			"/tmp/custom.json",
		);
	});

	test("an empty configPath is kept rather than replaced by the default", () => {
		const h = harness();
		const agent = registerAgent(
			h.db,
			{ kind: "qoder", name: "Empty", configPath: "" },
			h.clock.now,
		);
		expect(buildConnectSnippet(agent, null).configPath).toBe("");
	});

	test("the default endpoint is loopback plus the configured port", () => {
		const snippet = runSnippetChild<{ endpoint: string; snippet: string }>(
			"8791",
		);
		expect(snippet.endpoint).toBe(`http://${DAEMON_HOST}:8791/mcp`);
		expect(snippet.snippet).toContain(`http://${DAEMON_HOST}:8791/mcp`);
		expect(DAEMON_HOST).toBe("127.0.0.1");
	});

	test("the default endpoint falls back to 8787 with no port override", () => {
		const snippet = runSnippetChild<{ endpoint: string }>(null);
		expect(snippet.endpoint).toBe(
			`http://${DAEMON_HOST}:${DEFAULT_DAEMON_PORT}/mcp`,
		);
	});
});
