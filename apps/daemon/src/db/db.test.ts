import { Database as SQLiteDatabase } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	lstatSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getTableName } from "drizzle-orm";
import { createDatabase, type DaemonDatabase } from "./index";
import { migrateDatabase } from "./migrate";
import { agentClients, schema } from "./schema";

let database: DaemonDatabase;

beforeEach(async () => {
	database = createDatabase(":memory:");
	await migrateDatabase(database);
});
afterEach(() => database.$client.close());

function insertAgent() {
	database.$client
		.query("INSERT INTO agent_clients (id, kind, name) VALUES (?, ?, ?)")
		.run("agent-fixture", "qoder", "Fixture Agent");
}

describe("M1 SQLite schema", () => {
	test("migrates twelve foundation tables plus owner identity and personal tokens", () => {
		const tables = database.$client
			.query<{ name: string }, []>(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'",
			)
			.all()
			.map((table) => table.name)
			.sort();
		expect(tables).toEqual(Object.values(schema).map(getTableName).sort());
		expect(tables).toHaveLength(14);
		expect(database.$client.query("PRAGMA foreign_keys").get()).toEqual({
			foreign_keys: 1,
		});
	});

	test("repeated migration preserves rows and migration history", async () => {
		await database
			.insert(agentClients)
			.values({ id: "agent-fixture", kind: "qoder", name: "Fixture" })
			.run();
		const first = database.$client
			.query("SELECT count(*) AS total FROM __drizzle_migrations")
			.get();
		await migrateDatabase(database);
		expect(
			database.$client
				.query("SELECT count(*) AS total FROM __drizzle_migrations")
				.get(),
		).toEqual(first);
		expect(await database.select().from(agentClients).all()).toHaveLength(1);
	});

	test("rejects plaintext Agent keys and stores only hashes", () => {
		expect(() =>
			database.$client
				.query(
					"INSERT INTO agent_clients (id, kind, name, api_key_hash) VALUES (?, ?, ?, ?)",
				)
				.run("agent-bad", "qoder", "Fixture", "synthetic-secret"),
		).toThrow();
		database.$client
			.query(
				"INSERT INTO agent_clients (id, kind, name, api_key_hash) VALUES (?, ?, ?, ?)",
			)
			.run("agent-hash", "qoder", "Fixture", "a".repeat(64));
	});

	test("credential records contain metadata, not credential value columns", () => {
		const columns = database.$client
			.query<{ name: string }, []>("PRAGMA table_info('credential_bindings')")
			.all()
			.map((column) => column.name);
		expect(columns).toContain("keychain_service");
		expect(columns).toContain("keychain_account");
		expect(columns).toContain("version");
		for (const name of [
			"secret",
			"token",
			"value",
			"password",
			"access_token",
			"refresh_token",
			"api_key",
		]) {
			expect(columns).not.toContain(name);
		}
	});

	test("grants default to deny and require an existing Agent", () => {
		const insert = database.$client.query(
			"INSERT INTO agent_grants (id, agent_id, capability_type, capability_id, expires_at) VALUES (?, ?, ?, ?, ?)",
		);
		expect(() =>
			insert.run("grant-missing", "missing", "skill", "skill-fixture", 10000),
		).toThrow();
		insertAgent();
		insert.run(
			"grant-fixture",
			"agent-fixture",
			"skill",
			"skill-fixture",
			10000,
		);
		expect(
			database.$client
				.query("SELECT mode FROM agent_grants WHERE id = 'grant-fixture'")
				.get(),
		).toEqual({ mode: "deny" });
	});

	test("validates enum, JSON and positive version constraints", () => {
		expect(() =>
			database.$client
				.query(
					"INSERT INTO agent_clients (id, kind, name) VALUES ('bad', 'other', 'Fixture')",
				)
				.run(),
		).toThrow();
		insertAgent();
		expect(() =>
			database.$client
				.query(
					"INSERT INTO agent_grants (id, agent_id, capability_type, capability_id, expires_at, scopes_json, version) VALUES (?, ?, ?, ?, ?, ?, ?)",
				)
				.run(
					"grant-bad",
					"agent-fixture",
					"skill",
					"skill-fixture",
					10000,
					"not-json",
					1,
				),
		).toThrow();
		expect(() =>
			database.$client
				.query(
					"INSERT INTO agent_grants (id, agent_id, capability_type, capability_id, expires_at, version) VALUES (?, ?, ?, ?, ?, ?)",
				)
				.run("grant-bad", "agent-fixture", "skill", "skill-fixture", 10000, 0),
		).toThrow();
	});

	test("rejects duplicate capability versions and changes to versioned content", () => {
		const insert = database.$client.query(
			"INSERT INTO skill_packs (id, name, version, source_path) VALUES (?, ?, ?, ?)",
		);
		insert.run("skill-a", "Fixture Skill", "1", "fixtures/skill");
		expect(() =>
			insert.run("skill-b", "Fixture Skill", "1", "fixtures/skill"),
		).toThrow();
		expect(() =>
			database.$client
				.query("UPDATE skill_packs SET version = '2' WHERE id = 'skill-a'")
				.run(),
		).toThrow();
		database.$client
			.query(
				"UPDATE skill_packs SET eval_status = 'passed' WHERE id = 'skill-a'",
			)
			.run();
	});

	test("rejects an empty task and active packs without a preview and authority", () => {
		expect(() =>
			database.$client
				.query(
					"INSERT INTO context_packs (id, task_id, task, persona) VALUES ('pack-empty', 'task-a', ' ', 'default')",
				)
				.run(),
		).toThrow();
		database.$client
			.query(
				"INSERT INTO context_packs (id, task_id, task, persona) VALUES ('pack-a', 'task-a', 'Fixture task', 'default')",
			)
			.run();
		expect(() =>
			database.$client
				.query("UPDATE context_packs SET status = 'active' WHERE id = 'pack-a'")
				.run(),
		).toThrow();
	});

	test("enforces action request idempotency", () => {
		insertAgent();
		const insert = database.$client.query(
			"INSERT INTO action_requests (id, agent_id, action_type, target, payload_json, payload_hash, scopes_json, policy_version, risk_level, expires_at, idempotency_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		);
		const values = [
			"agent-fixture",
			"capability.request",
			"skill-fixture",
			"{}",
			"b".repeat(64),
			"[]",
			1,
			"g2",
			10000,
			"agent-fixture:request-a",
		] as const;
		insert.run("action-a", ...values);
		expect(() => insert.run("action-b", ...values)).toThrow();
	});

	test("audit and activation evidence cannot be updated, deleted or replaced", () => {
		database.$client
			.query(
				"INSERT INTO audit_events (id, actor, result, trace_id, occurred_at) VALUES ('event-a', 'fixture', 'denied', 'trace-a', 1)",
			)
			.run();
		database.$client
			.query(
				"INSERT INTO activation_evidence (id, task_id, trace_id, pack_id, kind, result, occurred_at) VALUES ('evidence-a', 'task-a', 'trace-a', 'pack-a', 'deny', 'denied', 1)",
			)
			.run();
		for (const [table, id] of [
			["audit_events", "event-a"],
			["activation_evidence", "evidence-a"],
		] as const) {
			expect(() =>
				database.$client
					.query(`UPDATE ${table} SET result = 'changed' WHERE id = ?`)
					.run(id),
			).toThrow();
			expect(() =>
				database.$client.query(`DELETE FROM ${table} WHERE id = ?`).run(id),
			).toThrow();
		}
		expect(() =>
			database.$client
				.query(
					"INSERT OR REPLACE INTO audit_events (id, actor, result, trace_id, occurred_at) VALUES ('event-a', 'fixture', 'changed', 'trace-a', 2)",
				)
				.run(),
		).toThrow();
		expect(() =>
			database.$client
				.query(
					"INSERT OR REPLACE INTO activation_evidence (id, task_id, trace_id, pack_id, kind, result, occurred_at) VALUES ('evidence-a', 'task-a', 'trace-a', 'pack-a', 'deny', 'changed', 2)",
				)
				.run(),
		).toThrow();
	});
});

describe("local database file safety", () => {
	test("creates private database files and uses WAL", async () => {
		const directory = mkdtempSync(join(tmpdir(), "ctxmoor-db-"));
		const path = join(directory, "private", "database.db");
		const fileDb = createDatabase(path);
		try {
			await migrateDatabase(fileDb);
			expect(lstatSync(path).mode & 0o777).toBe(0o600);
			expect(fileDb.$client.query("PRAGMA journal_mode").get()).toEqual({
				journal_mode: "wal",
			});
		} finally {
			fileDb.$client.close();
			rmSync(directory, { recursive: true });
		}
	});

	test("does not alter an existing unrelated database", () => {
		const directory = mkdtempSync(join(tmpdir(), "ctxmoor-existing-"));
		const path = join(directory, "existing.db");
		const existing = new SQLiteDatabase(path);
		existing.exec(
			"CREATE TABLE existing_data (value TEXT); INSERT INTO existing_data VALUES ('keep')",
		);
		existing.close();
		chmodSync(path, 0o600);
		const before = readFileSync(path);
		try {
			expect(() => createDatabase(path)).toThrow("unversioned");
			expect(readFileSync(path)).toEqual(before);
		} finally {
			rmSync(directory, { recursive: true });
		}
	});

	test("rejects a symbolic link to another database", () => {
		const directory = mkdtempSync(join(tmpdir(), "ctxmoor-link-"));
		const path = join(directory, "target.db");
		const target = createDatabase(path);
		target.$client.close();
		symlinkSync(path, join(directory, "linked.db"));
		try {
			expect(() => createDatabase(join(directory, "linked.db"))).toThrow(
				"regular file",
			);
		} finally {
			rmSync(directory, { recursive: true });
		}
	});
});
