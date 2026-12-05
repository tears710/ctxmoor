import { Database as MemoryDatabase } from "bun:sqlite";
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import { Socket } from "node:net";
import { fileURLToPath } from "node:url";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Client, Pool } from "pg";

import { type DatabaseConfig, getDatabaseUrl } from "./config";
import { aiRequest, session, todo, user } from "./schema";

// Keep DNS and socket boundaries offline, including ordinary hostname lookups.
const dnsLookupSpy = spyOn(dns, "lookup").mockImplementation(((
	hostname: string,
	options: unknown,
	callback: unknown,
) => {
	const cb = (typeof options === "function" ? options : callback) as (
		error: null,
		address: string,
		family: number,
	) => void;
	cb(null, hostname === "ordinary.invalid" ? "::1" : "127.0.0.1", 6);
}) as typeof dns.lookup);
const lookupBeforeImport = dns.lookup;
const orderBeforeImport = dns.getDefaultResultOrder();
const orderSpy = spyOn(dns, "setDefaultResultOrder");
const { lookup } = await import("./dns-fix");
const { createDb } = await import("./index");
const { migrateDatabase } = await import("./migrate");
const lookupUnchanged = dns.lookup === lookupBeforeImport;
const orderUnchanged = dns.getDefaultResultOrder() === orderBeforeImport;
const orderChanges = orderSpy.mock.calls.length;
orderSpy.mockRestore();
afterAll(() => dnsLookupSpy.mockRestore());

const pooled = "postgresql://test:test@localhost:5432/ctxmoor_offline";
const unpooled = "postgres://test:test@localhost:5433/ctxmoor_offline";
const migrationsFolder = fileURLToPath(
	new URL("./migrations", import.meta.url),
);
const initialFolder = `${migrationsFolder}/20261201071109_neon_postgres_init`;
const migrations = readMigrationFiles({ migrationsFolder });
const incremental = migrations.find((migration) =>
	migration.name?.endsWith("_todo_admin_ai_request"),
);
if (!incremental) throw new Error("Missing incremental migration");
const migrationSql = incremental.sql.join("--> statement-breakpoint");
const snapshot = JSON.parse(
	readFileSync(`${migrationsFolder}/${incremental.name}/snapshot.json`, "utf8"),
) as {
	type: string;
	version: string;
	prevIds: string[];
	deltas: {
		op: string;
		row?: { entityType: string; table?: string; name: string };
	}[];
};

function hashFile(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

describe("incremental migration and ownership schema", () => {
	test("keeps the applied initial SQL and snapshot byte-for-byte", () => {
		expect(hashFile(`${initialFolder}/migration.sql`)).toBe(
			"0f432323536a21d4316d452fa523abe929918b2fd6500d524a741f1130106d5d",
		);
		expect(hashFile(`${initialFolder}/snapshot.json`)).toBe(
			"4453453467af0ba45f0093b407d7056231eeb34d3c1540828820955fcd0820d5",
		);
		expect(snapshot.type).toBe("diff");
		expect(snapshot.version).toBe("9");
		expect(snapshot.prevIds).toEqual(["7d59b506-af25-4253-9b4d-895fc1eb5ff6"]);
		expect(snapshot.deltas.every((delta) => delta.op === "create")).toBe(true);
	});

	test("contains all five admin columns with their existing contracts", () => {
		for (const [table, column, type] of [
			["user", "role", "text"],
			["user", "banned", "boolean DEFAULT false"],
			["user", "ban_reason", "text"],
			["user", "ban_expires", "timestamp"],
			["session", "impersonated_by", "text"],
		]) {
			expect(migrationSql).toContain(
				`ALTER TABLE "${table}" ADD COLUMN "${column}" ${type};`,
			);
			expect(
				snapshot.deltas.some(
					(delta) =>
						delta.row?.entityType === "columns" &&
						delta.row.table === table &&
						delta.row.name === column,
				),
			).toBe(true);
		}
		expect(user.banned.notNull).toBe(false);
		expect(user.banned.default).toBe(false);
		expect(session.impersonatedBy.notNull).toBe(false);
	});

	test("adds a nullable Todo owner without assigning or deleting old rows", () => {
		const addOwner = incremental.sql.find((statement) =>
			statement.includes('ALTER TABLE "todo" ADD COLUMN "user_id"'),
		);
		expect(addOwner?.trim()).toBe(
			'ALTER TABLE "todo" ADD COLUMN "user_id" text;',
		);
		expect(todo.userId.notNull).toBe(false);
		expect(todo.userId.default).toBeUndefined();
		expect(migrationSql).not.toMatch(
			/(?:^|;)\s*(UPDATE|DELETE|DROP|TRUNCATE)\b/im,
		);

		// This exact ADD COLUMN statement is also supported by in-memory SQLite.
		// PostgreSQL FK/index contracts are checked independently below.
		const memory = new MemoryDatabase(":memory:");
		try {
			memory.exec(
				"CREATE TABLE todo (id integer PRIMARY KEY, text text NOT NULL, completed boolean NOT NULL)",
			);
			memory.exec("INSERT INTO todo VALUES (1, 'legacy task', false)");
			memory.exec(addOwner!);
			expect(memory.query("SELECT * FROM todo").all()).toEqual([
				{ id: 1, text: "legacy task", completed: 0, user_id: null },
			]);
		} finally {
			memory.close();
		}
	});

	test("has AI timestamps, ownership cascade and the three required indexes", () => {
		expect(migrationSql).toContain('CREATE TABLE "ai_request"');
		for (const declaration of [
			'"id" text PRIMARY KEY',
			'"user_id" text NOT NULL',
			'"created_at" timestamp with time zone DEFAULT now() NOT NULL',
			'"expires_at" timestamp with time zone NOT NULL',
			'"finished_at" timestamp with time zone',
		])
			expect(migrationSql).toContain(declaration);
		expect(aiRequest.id.primary).toBe(true);
		expect(aiRequest.userId.notNull).toBe(true);
		expect(aiRequest.createdAt.notNull).toBe(true);
		expect(aiRequest.createdAt.hasDefault).toBe(true);
		expect(aiRequest.expiresAt.notNull).toBe(true);
		expect(aiRequest.finishedAt.notNull).toBe(false);
		for (const column of [
			aiRequest.createdAt,
			aiRequest.expiresAt,
			aiRequest.finishedAt,
		]) {
			expect(column.getSQLType()).toBe("timestamp with time zone");
		}
		for (const table of [todo, aiRequest]) {
			const [fk] = getTableConfig(table).foreignKeys;
			expect(fk?.onDelete).toBe("cascade");
			expect(fk?.reference().foreignColumns).toEqual([user.id]);
		}
		for (const [name, table, columns] of [
			["todo_userId_idx", "todo", '"user_id"'],
			[
				"ai_request_userId_createdAt_idx",
				"ai_request",
				'"user_id","created_at"',
			],
			[
				"ai_request_userId_expiresAt_idx",
				"ai_request",
				'"user_id","expires_at"',
			],
		]) {
			expect(migrationSql).toContain(
				`CREATE INDEX "${name}" ON "${table}" (${columns})`,
			);
		}
		expect(
			getTableConfig(aiRequest).indexes.map((index) =>
				index.config.columns.map((column) =>
					"name" in column ? column.name : undefined,
				),
			),
		).toEqual([
			["user_id", "created_at"],
			["user_id", "expires_at"],
		]);
	});
});

describe("local pg resolver", () => {
	test("imports do not replace global DNS or change result order", () => {
		expect(lookupUnchanged).toBe(true);
		expect(orderUnchanged).toBe(true);
		expect(orderChanges).toBe(0);
	});

	test("preserves numeric family 6 and options for ordinary hostnames", () => {
		const callback = () => {};
		lookup("ordinary.invalid", 6, callback);
		expect(dnsLookupSpy).toHaveBeenLastCalledWith(
			"ordinary.invalid",
			6,
			callback,
		);
		const options = { family: 6, all: true } as const;
		lookup("ordinary.invalid", options, callback);
		expect(dnsLookupSpy).toHaveBeenLastCalledWith(
			"ordinary.invalid",
			options,
			callback,
		);
		lookup("ordinary.invalid", callback);
		expect(dnsLookupSpy).toHaveBeenLastCalledWith("ordinary.invalid", callback);
	});

	test("pg invokes a fresh stream factory whose connect receives the local lookup", async () => {
		const socketSpy = spyOn(Socket.prototype, "connect").mockImplementation(
			function (this: Socket) {
				return this;
			},
		);
		const db = createDb({ DATABASE_URL: pooled });
		const client = new Client(db.$client.options);
		try {
			expect(db.$client.options).not.toHaveProperty("lookup");
			expect(db.$client.options.stream).toBeFunction();
			const connection = client.connection as unknown as {
				connect(port: number | string, host?: string): void;
			};
			connection.connect(5432, "ep-offline.neon.tech");
			expect(socketSpy).toHaveBeenLastCalledWith({
				port: 5432,
				host: "ep-offline.neon.tech",
				lookup,
			});
			connection.connect("/tmp/ctxmoor-offline-pg.sock");
			expect(socketSpy).toHaveBeenLastCalledWith(
				"/tmp/ctxmoor-offline-pg.sock",
			);
			const secondStream = db.$client.options.stream!();
			expect(secondStream).not.toBe(client.connection.stream);
			secondStream?.destroy();
			expect(db.query.aiRequest).toBeDefined();
		} finally {
			client.connection.stream.destroy();
			await db.$client.end();
			socketSpy.mockRestore();
		}
	});

	test("the explicit opt-out uses pg's native stream", async () => {
		const db = createDb({ DATABASE_URL: pooled }, { neonDnsFix: false });
		try {
			expect(db.$client.options.stream).toBeUndefined();
		} finally {
			await db.$client.end();
		}
	});

	test("node-postgres migration errors still close the locally configured pool", async () => {
		const querySpy = spyOn(Pool.prototype, "query").mockImplementation(() => {
			throw new Error("offline database boundary");
		});
		const endSpy = spyOn(Pool.prototype, "end").mockImplementation(() =>
			Promise.resolve(),
		);
		try {
			await expect(
				migrateDatabase({ DATABASE_URL_UNPOOLED: unpooled }),
			).rejects.toThrow("Failed query: CREATE SCHEMA");
			expect(querySpy).toHaveBeenCalledTimes(1);
			expect(endSpy).toHaveBeenCalledTimes(1);
			const pool = endSpy.mock.contexts[0] as Pool;
			expect(pool.options.connectionString).toBe(unpooled);
			expect(pool.options.stream).toBeFunction();
		} finally {
			querySpy.mockRestore();
			endSpy.mockRestore();
		}
	});
});

describe("database URL validation", () => {
	test("accepts either URL and chooses pooled for runtime, unpooled for migrations", async () => {
		expect(getDatabaseUrl({ DATABASE_URL: pooled })).toBe(pooled);
		expect(getDatabaseUrl({ DATABASE_URL_UNPOOLED: unpooled })).toBe(unpooled);
		expect(
			getDatabaseUrl({ DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: unpooled }),
		).toBe(pooled);
		expect(
			getDatabaseUrl(
				{ DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: unpooled },
				true,
			),
		).toBe(unpooled);
		const db = createDb({ DATABASE_URL_UNPOOLED: unpooled });
		await db.$client.end();
	});

	test("rejects absent or invalid URLs before constructing a pool", () => {
		for (const env of [
			{},
			{ DATABASE_URL: "", DATABASE_URL_UNPOOLED: "" },
			{ DATABASE_URL: "file:/data/local.db" },
			{ DATABASE_URL_UNPOOLED: "https://localhost/database" },
			{ DATABASE_URL: "not-a-url" },
			{ DATABASE_URL: "postgresql:database" },
			{ DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: "invalid" },
		] satisfies DatabaseConfig[]) {
			expect(() => getDatabaseUrl(env)).toThrow();
			expect(() => createDb(env)).toThrow();
		}
	});

	test.each([
		{ DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: "", valid: true },
		{ DATABASE_URL: "", DATABASE_URL_UNPOOLED: unpooled, valid: true },
		{ DATABASE_URL: "", DATABASE_URL_UNPOOLED: "", valid: false },
		{
			DATABASE_URL: "file:/data/local.db",
			DATABASE_URL_UNPOOLED: "",
			valid: false,
		},
	])(
		"Drizzle config entry validates $DATABASE_URL / $DATABASE_URL_UNPOOLED",
		(env) => {
			// Import only: never invoke generate, migrate or push from these checks.
			const child = Bun.spawnSync(
				[process.execPath, "-e", "await import('./drizzle.config.ts')"],
				{
					cwd: fileURLToPath(new URL("..", import.meta.url)),
					env: {
						PATH: process.env.PATH ?? "",
						HOME: process.env.HOME ?? "",
						NODE_ENV: "production",
						DATABASE_URL: env.DATABASE_URL,
						DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
					},
					stdout: "pipe",
					stderr: "pipe",
				},
			);
			expect(child.exitCode === 0).toBe(env.valid);
		},
	);

	test("Varlock allows either URL alone without weakening the server schema", async () => {
		for (const env of [
			{ DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: "" },
			{ DATABASE_URL: "", DATABASE_URL_UNPOOLED: unpooled },
			{ DATABASE_URL: "", DATABASE_URL_UNPOOLED: "" },
		]) {
			const child = Bun.spawnSync(
				[
					process.execPath,
					"-e",
					`
				import { internal } from 'varlock';
				import { getDatabaseUrl } from './src/config.ts';
				const graph = await internal.loadEnvGraph({
					basePath: process.cwd() + '/', entryFilePaths: ['.env.schema'],
					overrideValues: { NODE_ENV: 'production', ...${JSON.stringify(env)} },
					processEnvOverride: {}, skipCache: true, checkGitIgnored: false,
				});
				internal.checkForSchemaErrors(graph);
				await graph.resolveEnvValues(['DATABASE_URL', 'DATABASE_URL_UNPOOLED']);
				let connectionValid = false;
				try { getDatabaseUrl(graph.getResolvedEnvStringObject()); connectionValid = true; } catch {}
				console.log(JSON.stringify({ invalid: graph.isInvalid, pooledRequired: graph.configSchema.DATABASE_URL.isRequired,
					unpooledRequired: graph.configSchema.DATABASE_URL_UNPOOLED.isRequired, connectionValid }));
			`,
				],
				{
					cwd: fileURLToPath(new URL("..", import.meta.url)),
					env: { PATH: process.env.PATH ?? "", NODE_ENV: "production" },
					stdout: "pipe",
					stderr: "pipe",
				},
			);
			expect(child.exitCode).toBe(0);
			expect(JSON.parse(child.stdout.toString())).toEqual({
				invalid: false,
				pooledRequired: false,
				unpooledRequired: false,
				connectionValid: Boolean(env.DATABASE_URL || env.DATABASE_URL_UNPOOLED),
			});
		}
		const serverSchema = readFileSync(
			new URL("../../../apps/server/.env.schema", import.meta.url),
			"utf8",
		);
		expect(serverSchema).toContain("# @defaultRequired=true");
		expect(serverSchema).toContain(
			"# @type=string(minLength=1)\nDATABASE_URL=",
		);
	});
});
