import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createDatabase, type DaemonDatabase } from "../db/index";
import { migrateDatabase } from "../db/migrate";
import { agentClients, agentGrants, scanRuns } from "../db/schema";
import { Scanner, type ScanOptions, ScanService } from "./scan";

let database: DaemonDatabase;
beforeEach(async () => {
	database = createDatabase(":memory:");
	await migrateDatabase(database);
	// Synthetic in-memory fixture for the declared schema; no on-disk DB/schema is modified.
	const columns = database.$client
		.query<{ name: string }, []>("PRAGMA table_info(scan_runs)")
		.all();
	if (!columns.some((column) => column.name === "candidates_json")) {
		database.$client.exec(
			"ALTER TABLE scan_runs ADD COLUMN candidates_json TEXT NOT NULL DEFAULT '[]'",
		);
	}
});
afterEach(() => database.$client.close());
const homeDirectory = "/synthetic-home";
function io(
	files: Record<string, string>,
	extra: Partial<ScanOptions> = {},
): ScanOptions {
	return {
		homeDirectory,
		now: () => 1000,
		readFile: async (path) => {
			if (path in files) return files[path]!;
			throw Object.assign(new Error("Synthetic missing file"), {
				code: "ENOENT",
			});
		},
		...extra,
	};
}

describe("read-only scan workflow", () => {
	test("discovers three clients, JSON/TOML MCP metadata and directory-only skills; persists without grants", async () => {
		const calls: string[] = [];
		const files = {
			"/synthetic-home/.qoder/settings.json": JSON.stringify({
				version: "1.0",
				mcpServers: {
					files: {
						command: "/usr/bin/node",
						args: ["server.js", "--token", "fixture-secret"],
						env: { API_KEY: "fixture-secret" },
					},
				},
			}),
			"/synthetic-home/.claude.json": JSON.stringify({
				mcpServers: {
					remote: {
						url: "https://user:fixture-secret@example.test/mcp",
						headers: { Authorization: "Bearer fixture-secret" },
					},
				},
			}),
			"/synthetic-home/.codex/config.toml":
				'[mcp_servers.docs]\ncommand = "npx"\nargs = ["docs-server"]\n[mcp_servers.docs.env]\nAPI_KEY = "fixture-secret"\n',
		};
		const options = io(files, {
			readDirectory: async (path) =>
				path.endsWith(".qoder/skills")
					? [
							{ name: "notes", isDirectory: true },
							{ name: "linked", isDirectory: true, isSymbolicLink: true },
							{ name: "../escape", isDirectory: true },
							{ name: "file", isDirectory: false },
						]
					: [],
		});
		const reader = options.readFile!;
		options.readFile = async (path) => {
			calls.push(path);
			return reader(path);
		};
		const service = new ScanService(database, options);
		const result = await service.start();
		expect(result.run.status).toBe("completed");
		expect(result.run.agentsFound).toBe(3);
		expect(result.run.skillsFound).toBe(1);
		expect(result.run.mcpFound).toBe(3);
		expect(
			result.candidates.find((candidate) => candidate.name === "files")
				?.metadata,
		).toEqual({
			transport: "stdio",
			commandName: "node",
			argumentCount: 3,
			disabled: false,
		});
		expect(
			result.candidates.find((candidate) => candidate.name === "notes")
				?.metadata,
		).toEqual({ directoryOnly: true, contentRead: false });
		expect(
			result.candidates.some(
				(candidate) => candidate.kind === "credential_risk",
			),
		).toBe(true);
		const persisted = JSON.stringify(database.select().from(scanRuns).get());
		for (const forbidden of [
			"fixture-secret",
			"Authorization",
			"API_KEY",
			"server.js",
			"https://user:",
		])
			expect(persisted).not.toContain(forbidden);
		expect(
			calls.every(
				(path) =>
					!/SKILL\.md|AGENTS\.md|auth\.json|token|cookie|\.env/.test(path),
			),
		).toBe(true);
		expect(database.select().from(agentGrants).all()).toEqual([]);
		expect(database.select().from(agentClients).all()).toEqual([]);
		const restarted = new ScanService(database, io({}));
		expect(restarted.get(result.run.id)).toEqual(result);
		expect(restarted.latest()).toEqual(result);
		expect(restarted.get("unknown")).toBeNull();
	});

	test("running is observable before the injected reader resolves", async () => {
		let release!: (value: string) => void;
		const pending = new Promise<string>((resolve) => {
			release = resolve;
		});
		const service = new ScanService(
			database,
			io(
				{},
				{
					readFile: async (path) =>
						path.includes(".qoder/")
							? pending
							: path.endsWith(".toml")
								? ""
								: "{}",
				},
			),
		);
		const started = service.start();
		expect(service.latest()?.run.status).toBe("running");
		expect(service.latest()?.candidates).toEqual([]);
		release("{}");
		expect((await started).run.status).toBe("completed");
	});

	test("missing clients are clean absences and do not invent candidates", async () => {
		const service = new ScanService(database, io({}));
		expect(service.latest()).toBeNull();
		const result = await service.start();
		expect(result.run.status).toBe("completed");
		expect(result.candidates).toEqual([]);
	});

	test("bad JSON and access denial are isolated from the healthy client; error values never leak", async () => {
		const result = await new ScanService(
			database,
			io(
				{},
				{
					readFile: async (path) => {
						if (path.includes(".qoder/")) return '{"password":"fixture-secret"';
						if (path.includes(".claude"))
							throw Object.assign(new Error("password=fixture-secret"), {
								code: "EACCES",
							});
						return 'version = "2"';
					},
				},
			),
		).start();
		expect(result.run.status).toBe("partial");
		expect(result.run.agentsFound).toBe(1);
		expect(result.run.error).toBe(
			"qoder:invalid_config; claude_code:access_denied",
		);
		expect(JSON.stringify(result)).not.toContain("fixture-secret");
	});

	test("all failed sources produce failed, not a completed fixed sample", async () => {
		const result = await new ScanService(
			database,
			io(
				{},
				{
					readFile: async () => {
						throw Object.assign(new Error("No access"), { code: "EPERM" });
					},
				},
			),
		).start();
		expect(result.run.status).toBe("failed");
		expect(result.candidates).toEqual([]);
	});

	test("source deadline can be injected short; late completion cannot change persisted candidates", async () => {
		let release!: (value: string) => void;
		let directoryCalls = 0;
		const pending = new Promise<string>((resolve) => {
			release = resolve;
		});
		const options = io(
			{},
			{
				timeoutMs: 5,
				readFile: async (path) =>
					path.includes(".qoder/")
						? pending
						: path.endsWith(".toml")
							? ""
							: "{}",
				readDirectory: async () => {
					directoryCalls++;
					return [];
				},
			},
		);
		const service = new ScanService(database, options);
		const result = await service.start();
		expect(result.run.status).toBe("partial");
		expect(result.run.error).toBe("qoder:timeout");
		const count = directoryCalls;
		release('{"mcpServers":{"late":{"command":"node"}}}');
		await pending;
		await Promise.resolve();
		expect(directoryCalls).toBe(count);
		expect(service.get(result.run.id)).toEqual(result);
	});

	test("readFile-only injection never falls back to physical skill directories", async () => {
		const result = await new Scanner({
			readFile: async (path) => (path.endsWith(".toml") ? "" : "{}"),
		}).scan();
		expect(
			result.candidates.filter((candidate) => candidate.kind === "skill"),
		).toEqual([]);
	});

	test("path overrides refuse credential files without reading them", async () => {
		const reads: string[] = [];
		const result = await new ScanService(
			database,
			io(
				{},
				{
					paths: {
						qoder: "/synthetic-home/auth.json",
						claude_code: "/synthetic-home/.env",
						codex: "/synthetic-home/token/config.json",
					},
					readFile: async (path) => {
						reads.push(path);
						return "{}";
					},
				},
			),
		).start();
		expect(reads).toEqual([]);
		expect(result.run.status).toBe("failed");
	});

	test("latest uses insertion order when injected timestamps are equal", async () => {
		const service = new ScanService(database, io({}));
		const first = await service.start();
		const second = await service.start();
		expect(first.run.id).not.toBe(second.run.id);
		expect(service.latest()?.run.id).toBe(second.run.id);
	});

	test("supports synthetic root-relative path overrides", async () => {
		const result = await new ScanService(
			database,
			io(
				{ "/synthetic-home/custom/config.json": '{"version":"3"}' },
				{
					paths: { qoder: "custom/config.json" },
				},
			),
		).start();
		expect(result.candidates[0]?.version).toBe("3");
		expect(result.candidates[0]?.sourcePath).toBe(
			"/synthetic-home/custom/config.json",
		);
	});
});
