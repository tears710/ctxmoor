import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { migrationsFolder } from "./history";
import { createDatabase, type DaemonDatabase } from "./index";
import { migrateDatabase } from "./migrate";

let database: DaemonDatabase;
beforeEach(async () => {
	database = createDatabase(":memory:");
	await migrateDatabase(database);
});
afterEach(() => database.$client.close());

describe("migration history verification", () => {
	test("rejects wrong hashes without repairing or changing the database", async () => {
		database.$client
			.query("UPDATE __drizzle_migrations SET hash = ? WHERE id = 1")
			.run("a".repeat(64));
		const before = database.$client
			.query("SELECT * FROM __drizzle_migrations")
			.all();
		await expect(migrateDatabase(database)).rejects.toThrow("history");
		expect(
			database.$client.query("SELECT * FROM __drizzle_migrations").all(),
		).toEqual(before);
	});

	test("rejects unknown or reordered migration names", async () => {
		database.$client
			.query(
				"UPDATE __drizzle_migrations SET name = 'unknown_migration' WHERE id = 1",
			)
			.run();
		await expect(migrateDatabase(database)).rejects.toThrow("history");
	});

	test("rejects future history", async () => {
		database.$client
			.query(
				"INSERT INTO __drizzle_migrations (hash, created_at, name) VALUES (?, ?, ?)",
			)
			.run("b".repeat(64), Date.now() + 100000, "future_migration");
		await expect(migrateDatabase(database)).rejects.toThrow("future");
	});

	test("rejects untracked schema changes and missing guards", async () => {
		database.$client.exec("ALTER TABLE scan_runs ADD COLUMN untracked TEXT");
		await expect(migrateDatabase(database)).rejects.toThrow("columns");
	});

	test("rejects missing business tables", async () => {
		database.$client.exec("DROP TABLE scan_runs");
		await expect(migrateDatabase(database)).rejects.toThrow("tables");
	});

	test("rejects missing audit protection", async () => {
		database.$client.exec("DROP TRIGGER audit_events_no_delete");
		await expect(migrateDatabase(database)).rejects.toThrow("guards");
	});

	test("upgrades a valid migration prefix and keeps existing data", async () => {
		const directory = mkdtempSync(join(tmpdir(), "ctxmoor-migration-prefix-"));
		const prefix = createDatabase(":memory:");
		try {
			for (const migration of readMigrationFiles({ migrationsFolder }).slice(
				0,
				2,
			)) {
				cpSync(
					join(migrationsFolder, migration.name),
					join(directory, migration.name),
					{ recursive: true },
				);
			}
			migrate(prefix, { migrationsFolder: directory });
			prefix.$client
				.query(
					"INSERT INTO agent_clients (id, kind, name) VALUES ('fixture-prefix', 'qoder', 'Fixture')",
				)
				.run();
			await migrateDatabase(prefix);
			expect(
				prefix.$client
					.query("SELECT name FROM agent_clients WHERE id = 'fixture-prefix'")
					.get(),
			).toEqual({ name: "Fixture" });
			expect(
				prefix.$client
					.query("SELECT count(*) AS total FROM __drizzle_migrations")
					.get(),
			).toEqual({ total: readMigrationFiles({ migrationsFolder }).length });
		} finally {
			prefix.$client.close();
			rmSync(directory, { recursive: true });
		}
	});

	test("opening future data does not write headers or change its bytes", async () => {
		const directory = mkdtempSync(join(tmpdir(), "ctxmoor-future-db-"));
		const path = join(directory, "database.db");
		const existing = createDatabase(path);
		await migrateDatabase(existing);
		existing.$client
			.query(
				"INSERT INTO __drizzle_migrations (hash, created_at, name) VALUES (?, ?, ?)",
			)
			.run("c".repeat(64), Date.now() + 100000, "future_migration");
		existing.$client.close();
		const before = readFileSync(path);
		try {
			expect(() => createDatabase(path)).toThrow("future");
			expect(readFileSync(path)).toEqual(before);
		} finally {
			rmSync(directory, { recursive: true });
		}
	});
});
