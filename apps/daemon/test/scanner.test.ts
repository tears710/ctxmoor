import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	cpSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type DbHandle, openDatabase } from "../src/db/client";
import { migrateDatabase } from "../src/db/migrate";
import { scanRuns } from "../src/db/schema";
import { claudeCodeAdapter } from "../src/scanner/adapters/claude-code";
import { codexAdapter } from "../src/scanner/adapters/codex";
import { qoderAdapter } from "../src/scanner/adapters/qoder";
import { parseFrontMatter, parseToml } from "../src/scanner/config";
import {
	assertReadablePath,
	NodeFileReader,
	SensitiveFileError,
} from "../src/scanner/fs-reader";
import {
	createScanService,
	MemoryScanStore,
	type ScanService,
} from "../src/scanner/service";
import type { AdapterOutput, ScanAdapter } from "../src/scanner/types";

const FIXTURES = new URL("../src/scanner/__fixtures__/", import.meta.url);

function fixturePath(name: string): string {
	return fileURLToPath(new URL(`${name}/`, FIXTURES));
}

const reader = new NodeFileReader();

function serialize(output: AdapterOutput): string {
	return JSON.stringify(output);
}

async function waitForFinish(
	service: ScanService,
	id: string,
	timeoutMs = 2000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const view = service.status(id);
		if (view && view.run.status !== "running") {
			return;
		}
		await Bun.sleep(2);
	}
	throw new Error(`scan ${id} did not finish in ${timeoutMs}ms`);
}

describe("qoder adapter", () => {
	test("extracts agents, MCP servers and skills from fixtures", async () => {
		const output = await qoderAdapter.scan({
			homeDir: fixturePath("qoder"),
			fs: reader,
		});

		expect(output.errors).toEqual([]);
		const agents = output.candidates.filter((item) => item.kind === "agent");
		const mcp = output.candidates.filter((item) => item.kind === "mcp");
		const skills = output.candidates.filter((item) => item.kind === "skill");
		expect(agents.map((item) => item.name)).toEqual(["Qoder"]);
		expect(mcp.map((item) => item.name)).toEqual(["github", "notes-remote"]);
		expect(skills.map((item) => item.name)).toEqual([
			"deal-room",
			"legacy-notes",
		]);

		const github = mcp[0];
		expect(github?.detail).toMatchObject({
			transport: "stdio",
			command: "npx",
			envKeys: ["GITHUB_TOKEN"],
			disabled: false,
		});
		expect(github?.configHash).toMatch(/^[0-9a-f]{64}$/);
		expect(github?.configPath).toEndWith(".qoder/settings.json");

		const remote = mcp[1];
		expect(remote?.detail).toMatchObject({
			transport: "http",
			endpoint: "http://127.0.0.1:7331/mcp",
			disabled: true,
		});
		expect(output.warnings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ code: "disabled-hint", kind: "qoder" }),
			]),
		);

		expect(skills[0]?.detail.version).toBe("1.2.0");
		expect(skills[1]?.detail.version).toBeNull();
		// Env values never leak into candidates.
		expect(serialize(output)).not.toContain("placeholder-not-a-secret");
	});
});

describe("claude code adapter", () => {
	test("merges .claude.json and settings.json, ignores unrelated keys", async () => {
		const output = await claudeCodeAdapter.scan({
			homeDir: fixturePath("claude_code"),
			fs: reader,
		});

		expect(output.errors).toEqual([]);
		const mcp = output.candidates.filter((item) => item.kind === "mcp");
		expect(mcp.map((item) => item.name)).toEqual([
			"filesystem",
			"linear-remote",
		]);
		expect(mcp[0]?.detail).toMatchObject({
			transport: "stdio",
			command: "npx",
		});
		expect(mcp[1]?.detail).toMatchObject({
			transport: "http",
			disabled: true,
		});
		expect(
			output.candidates.filter((item) => item.kind === "skill"),
		).toHaveLength(1);

		// Unrelated config (oauth / project history / credentials) is not read.
		expect(serialize(output)).not.toContain("owner@example.com");
		expect(serialize(output)).not.toContain("ignored by the scanner");
		expect(
			Object.keys(output.hashes).some((path) => path.includes("credentials")),
		).toBe(false);
	});
});

describe("codex adapter", () => {
	test("reads mcp_servers tables and hashes AGENTS.md", async () => {
		const output = await codexAdapter.scan({
			homeDir: fixturePath("codex"),
			fs: reader,
		});

		expect(output.errors).toEqual([]);
		const agent = output.candidates.find((item) => item.kind === "agent");
		expect(agent?.detail.agentsMdHash).toMatch(/^[0-9a-f]{64}$/);

		const mcp = output.candidates.filter((item) => item.kind === "mcp");
		expect(mcp.map((item) => item.name)).toEqual(["docs", "remote-notes"]);
		expect(mcp[0]?.detail).toMatchObject({
			transport: "stdio",
			command: "npx",
			envKeys: ["DOCS_ROOT"],
			disabled: false,
		});
		expect(mcp[1]?.detail).toMatchObject({
			transport: "http",
			envKeys: ["X-Workspace"],
			disabled: true,
		});
		// Nested tables must not masquerade as servers.
		expect(mcp.map((item) => item.name)).not.toContain("env");
		expect(mcp.map((item) => item.name)).not.toContain("headers");
	});
});

describe("missing and malformed config", () => {
	test("empty home yields missing-config hints without errors", async () => {
		const agents = [
			["qoder", qoderAdapter],
			["claude_code", claudeCodeAdapter],
			["codex", codexAdapter],
		] as const;
		for (const [name, adapter] of agents) {
			const output = await adapter.scan({
				homeDir: fixturePath("empty"),
				fs: reader,
			});
			expect(output.candidates).toHaveLength(0);
			expect(output.errors).toEqual([]);
			expect(output.warnings).toEqual([
				expect.objectContaining({ code: "missing-config", kind: name }),
			]);
		}
	});

	test("bad JSON is reported and does not abort the adapter", async () => {
		const qoder = await qoderAdapter.scan({
			homeDir: fixturePath("qoder-bad"),
			fs: reader,
		});
		// The config file exists, so the client is still detected; only the
		// unparsable content is dropped.
		expect(qoder.candidates.map((item) => item.kind)).toEqual(["agent"]);
		expect(qoder.errors).toHaveLength(1);
		expect(qoder.errors[0]).toContain("invalid JSON");

		const claude = await claudeCodeAdapter.scan({
			homeDir: fixturePath("claude_code-bad"),
			fs: reader,
		});
		// .claude.json is broken but settings.json still parses.
		expect(claude.errors).toHaveLength(1);
		expect(
			claude.candidates
				.filter((item) => item.kind === "mcp")
				.map((item) => item.name),
		).toEqual(["linear-remote"]);
		expect(claude.candidates.some((item) => item.kind === "agent")).toBe(true);

		const codex = await codexAdapter.scan({
			homeDir: fixturePath("codex-bad"),
			fs: reader,
		});
		expect(codex.errors).toHaveLength(1);
		expect(codex.candidates.map((item) => item.kind)).toEqual(["agent"]);
	});
});

describe("read-only guards", () => {
	test("refuses auth, token, cookie and credential files", () => {
		for (const path of [
			"/home/owner/.claude/.credentials.json",
			"/home/owner/.qoder/auth.json",
			"/home/owner/.codex/cookies.json",
			"/home/owner/.netrc",
			"/home/owner/.env",
		]) {
			expect(() => assertReadablePath(path)).toThrow(SensitiveFileError);
		}
		expect(() => assertReadablePath("/home/owner/.claude.json")).not.toThrow();
		expect(() =>
			assertReadablePath("/home/owner/.codex/AGENTS.md"),
		).not.toThrow();
	});

	test("the real reader refuses the credential fixture", async () => {
		await expect(
			reader.readFile(
				join(fixturePath("claude_code"), ".claude", ".credentials.json"),
			),
		).rejects.toBeInstanceOf(SensitiveFileError);
	});

	test("toml subset rejects malformed input and front matter is tolerant", () => {
		expect(() => parseToml("[mcp_servers.github")).toThrow();
		expect(() => parseToml('key = "unterminated')).toThrow();
		expect(parseToml('x = 1\ny = "v"').root).toEqual({ x: 1, y: "v" });
		expect(parseFrontMatter("plain body").attributes).toEqual({});
	});
});

describe("scan service", () => {
	let dir: string;
	let handle: DbHandle;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-scan-"));
		handle = openDatabase(join(dir, "ctxmoor.db"));
		migrateDatabase(handle.db);
	});

	afterAll(() => {
		handle.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("a hanging client times out without blocking the others", async () => {
		const hanging: ScanAdapter = {
			kind: "codex",
			name: "Codex",
			scan: () => new Promise<AdapterOutput>(() => {}),
		};
		const service = createScanService({
			db: handle.db,
			homeDir: fixturePath("qoder"),
			adapters: [qoderAdapter, hanging],
			timeoutMs: 30,
			store: new MemoryScanStore(),
		});

		const started = service.start();
		await waitForFinish(service, started.id);

		const status = service.status(started.id);
		const qoder = status?.clients.find((item) => item.kind === "qoder");
		const codex = status?.clients.find((item) => item.kind === "codex");
		expect(qoder?.status).toBe("succeeded");
		expect(codex?.status).toBe("failed");
		expect(codex?.errors[0]).toContain("timed out");

		const result = service.result(started.id);
		expect(result?.run.status).toBe("succeeded");
		expect(result?.candidates.length).toBeGreaterThan(0);

		const [row] = handle.db.select().from(scanRuns).all();
		expect(row?.status).toBe("succeeded");
		expect(row?.agentsFound).toBe(1);
		expect(row?.mcpFound).toBe(2);
		expect(row?.skillsFound).toBe(2);
	});

	test("all clients failing marks the run failed", async () => {
		const hanging: ScanAdapter = {
			kind: "qoder",
			name: "Qoder",
			scan: () => new Promise<AdapterOutput>(() => {}),
		};
		const service = createScanService({
			db: handle.db,
			homeDir: fixturePath("empty"),
			adapters: [hanging],
			timeoutMs: 20,
			store: new MemoryScanStore(),
		});
		const started = service.start();
		await waitForFinish(service, started.id);
		const result = service.result(started.id);
		expect(result?.run.status).toBe("failed");
		expect(result?.run.error).toContain("timed out");
	});

	test("reports config_hash drift between two scans", async () => {
		const home = mkdtempSync(join(dir, "home-"));
		cpSync(fixturePath("qoder"), home, { recursive: true });
		const service = createScanService({
			db: handle.db,
			homeDir: home,
			adapters: [qoderAdapter],
			timeoutMs: 1000,
			store: new MemoryScanStore(),
		});

		const first = service.start();
		await waitForFinish(service, first.id);
		expect(service.result(first.id)?.drift).toEqual([]);

		const settingsPath = join(home, ".qoder", "settings.json");
		const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
		settings.theme = "dark";
		writeFileSync(settingsPath, JSON.stringify(settings));

		const second = service.start();
		await waitForFinish(service, second.id);
		const drift = service.result(second.id)?.drift ?? [];
		expect(drift).toHaveLength(1);
		expect(drift[0]?.path).toBe(settingsPath);
		expect(drift[0]?.previousHash).not.toBe(drift[0]?.currentHash);
	});

	test("results survive only as a summary once memory is dropped", async () => {
		const service = createScanService({
			db: handle.db,
			homeDir: fixturePath("codex"),
			adapters: [codexAdapter],
			timeoutMs: 1000,
			store: new MemoryScanStore(),
		});
		const started = service.start();
		await waitForFinish(service, started.id);

		const restarted = createScanService({
			db: handle.db,
			homeDir: fixturePath("codex"),
			adapters: [codexAdapter],
			store: new MemoryScanStore(),
		});
		const view = restarted.result(started.id);
		expect(view?.candidatesAvailable).toBe(false);
		expect(view?.candidates).toEqual([]);
		expect(view?.run?.agentsFound).toBe(1);
	});
});

describe("memory and knowledge manifests", () => {
	test("qoder CN root yields user/project memory and knowledge inventories", async () => {
		const output = await qoderAdapter.scan({
			homeDir: fixturePath("qoder-cn"),
			fs: reader,
		});
		expect(output.errors).toEqual([]);
		const memory = output.candidates.filter((item) => item.kind === "memory");
		const knowledge = output.candidates.filter(
			(item) => item.kind === "knowledge",
		);
		expect(memory.map((item) => item.name)).toEqual([
			"user-memory",
			"project-memory:-tmp-proj",
		]);
		expect(knowledge.map((item) => item.name)).toEqual(["qoder-knowledge"]);

		const user = memory[0];
		expect(user?.detail).toMatchObject({
			scope: "user",
			entryCount: 2,
			contentIngested: false,
		});
		if (!user) throw new Error("user-memory candidate missing");
		const entries = (
			user.detail as {
				entries: Array<{ path: string; bytes: number; hash: string }>;
			}
		).entries;
		expect(
			entries.every(
				(entry) => /^[0-9a-f]{64}$/.test(entry.hash) && entry.bytes > 0,
			),
		).toBe(true);
		expect(serialize(output)).not.toContain("prefers concise answers");

		expect(memory[1]?.detail).toMatchObject({
			scope: "project",
			entryCount: 1,
		});
		expect(knowledge[0]?.detail).toMatchObject({ entryCount: 1 });
	});

	test("claude global CLAUDE.md and project memory are inventoried", async () => {
		const output = await claudeCodeAdapter.scan({
			homeDir: fixturePath("claude_code-memory"),
			fs: reader,
		});
		const memory = output.candidates.filter((item) => item.kind === "memory");
		expect(memory.map((item) => item.name)).toEqual([
			"user-memory",
			"project-memory:-tmp-proj",
		]);
		expect(memory[0]?.configPath).toEndWith(".claude/CLAUDE.md");
	});

	test("codex AGENTS.md and memories dir are inventoried", async () => {
		const output = await codexAdapter.scan({
			homeDir: fixturePath("codex-memory"),
			fs: reader,
		});
		const memory = output.candidates.filter((item) => item.kind === "memory");
		expect(memory.map((item) => item.name)).toEqual([
			"agents-md",
			"user-memory",
		]);
		expect(output.candidates.some((item) => item.kind === "agent")).toBe(true);
	});
});
