import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DAEMON_HOST,
	DAEMON_VERSION,
	DEFAULT_AUTH_TIMEOUT_MS,
} from "../src/daemon-env";
import { openDatabase } from "../src/db/client";
import { migrateDatabase } from "../src/db/migrate";
import { startDaemon } from "../src/index";
import { runMcpHandshakeProbe } from "../src/mcp/probe";

const dir = mkdtempSync(join(tmpdir(), "ctxmoor-probe-"));

try {
	const dbHandle = openDatabase(join(dir, "migration.db"));
	migrateDatabase(dbHandle.db);
	const tables = dbHandle.sqlite
		.query(
			"select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '\\_\\_drizzle%' escape '\\' order by name",
		)
		.all() as Array<{ name: string }>;
	const journal = dbHandle.sqlite.query("pragma journal_mode").get() as {
		journal_mode: string;
	};
	dbHandle.close();

	const daemon = startDaemon({
		host: DAEMON_HOST,
		port: 0,
		dbPath: join(dir, "daemon.db"),
		dataDir: dir,
		nodeEnv: "test",
		mcpRateLimitPerMinute: 60,
		authTimeoutMs: DEFAULT_AUTH_TIMEOUT_MS,
		allowedOrigins: [],
		allowedHosts: [],
	});
	const health = await fetch(`${daemon.url}/healthz`).then((response) =>
		response.json(),
	);
	const ping = (await fetch(`${daemon.url}/trpc/system.ping`).then((response) =>
		response.json(),
	)) as { result: { data: unknown } };
	daemon.stop();

	const mcp = await runMcpHandshakeProbe();

	console.log(
		JSON.stringify(
			{
				daemonVersion: DAEMON_VERSION,
				migration: {
					journalMode: journal.journal_mode,
					tables: tables.map((t) => t.name),
				},
				health,
				trpcSystemPing: ping.result.data,
				mcp: {
					transport: mcp.transport,
					server: mcp.server,
					tools: mcp.tools,
					callResult: mcp.callResult,
				},
			},
			null,
			2,
		),
	);
} finally {
	rmSync(dir, { recursive: true, force: true });
}
