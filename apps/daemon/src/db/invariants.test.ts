import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createDatabase, type DaemonDatabase } from "./index";
import { migrateDatabase } from "./migrate";

let database: DaemonDatabase;
beforeEach(async () => {
	database = createDatabase(":memory:");
	await migrateDatabase(database);
});
afterEach(() => database.$client.close());

describe("history cannot be rewritten through replacement", () => {
	test("enables recursive guards for implicit replacement deletes", () => {
		expect(database.$client.query("PRAGMA recursive_triggers").get()).toEqual({
			recursive_triggers: 1,
		});
	});

	test("audit and activation rowid replacement cannot erase another ID", () => {
		database.$client
			.query(
				"INSERT INTO audit_events (id, actor, result, trace_id, occurred_at) VALUES ('audit-a', 'fixture', 'deny', 'trace-a', 1)",
			)
			.run();
		database.$client
			.query(
				"INSERT INTO activation_evidence (id, task_id, trace_id, pack_id, kind, result, occurred_at) VALUES ('evidence-a', 'task-a', 'trace-a', 'pack-a', 'deny', 'deny', 1)",
			)
			.run();
		const audit = database.$client
			.query<{ slot: number }, []>(
				"SELECT rowid AS slot FROM audit_events WHERE id = 'audit-a'",
			)
			.get();
		const evidence = database.$client
			.query<{ slot: number }, []>(
				"SELECT rowid AS slot FROM activation_evidence WHERE id = 'evidence-a'",
			)
			.get();
		if (!audit || !evidence) throw new Error("Missing test fixture");
		expect(() =>
			database.$client
				.query(
					"INSERT OR REPLACE INTO audit_events (rowid, id, actor, result, trace_id, occurred_at) VALUES (?, 'audit-b', 'fixture', 'changed', 'trace-b', 2)",
				)
				.run(audit.slot),
		).toThrow();
		expect(() =>
			database.$client
				.query(
					"INSERT OR REPLACE INTO activation_evidence (rowid, id, task_id, trace_id, pack_id, kind, result, occurred_at) VALUES (?, 'evidence-b', 'task-b', 'trace-b', 'pack-a', 'deny', 'changed', 2)",
				)
				.run(evidence.slot),
		).toThrow();
		expect(database.$client.query("SELECT id FROM audit_events").all()).toEqual(
			[{ id: "audit-a" }],
		);
		expect(
			database.$client.query("SELECT id FROM activation_evidence").all(),
		).toEqual([{ id: "evidence-a" }]);
	});

	test("text primary keys require identifiers for inserts and updates", () => {
		const insert = database.$client.query(
			"INSERT INTO agent_clients (id, kind, name) VALUES (?, 'qoder', 'Fixture')",
		);
		for (const id of [null, "", " "]) {
			expect(() => insert.run(id)).toThrow("identifier");
		}
		insert.run("agent-valid");
		expect(() =>
			database.$client
				.query("UPDATE agent_clients SET id = NULL WHERE id = 'agent-valid'")
				.run(),
		).toThrow("identifier");
		expect(
			database.$client
				.query(
					"SELECT count(*) AS total FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%_id_insert'",
				)
				.get(),
		).toEqual({ total: 12 });
	});

	test("capability versions cannot be deleted or replaced", () => {
		database.$client
			.query(
				"INSERT INTO skill_packs (id, name, version, source_path) VALUES ('skill-a', 'Fixture', '1', 'fixtures/skill')",
			)
			.run();
		database.$client
			.query(
				"INSERT INTO mcp_servers (id, name, version, transport, endpoint) VALUES ('mcp-a', 'Fixture', '1', 'http', 'http://127.0.0.1/mcp')",
			)
			.run();
		for (const table of ["skill_packs", "mcp_servers"] as const) {
			expect(() =>
				database.$client.query(`DELETE FROM ${table}`).run(),
			).toThrow();
		}
		expect(() =>
			database.$client
				.query(
					"INSERT OR REPLACE INTO skill_packs (id, name, version, source_path) VALUES ('skill-b', 'Fixture', '1', 'fixtures/other')",
				)
				.run(),
		).toThrow();
		expect(() =>
			database.$client
				.query(
					"INSERT OR REPLACE INTO mcp_servers (id, name, version, transport, endpoint) VALUES ('mcp-b', 'Fixture', '1', 'http', 'http://127.0.0.1/other')",
				)
				.run(),
		).toThrow();
		database.$client
			.query(
				"UPDATE skill_packs SET status = 'deprecated' WHERE id = 'skill-a'",
			)
			.run();
	});
});
