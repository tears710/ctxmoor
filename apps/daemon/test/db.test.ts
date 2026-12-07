import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DbHandle, openDatabase, probeDatabase } from "../src/db/client";
import { migrateDatabase, migrationsFolderPath } from "../src/db/migrate";
import { scanRuns, toolGrants } from "../src/db/schema";

const ULID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

describe("sqlite schema and migration", () => {
	let dir: string;
	let handle: DbHandle;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-db-"));
		handle = openDatabase(join(dir, "ctxmoor.db"));
		migrateDatabase(handle.db);
	});

	afterAll(() => {
		handle.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("creates the 12 M1 tables plus v2 source/ontology/twin/im, memory pack and personal token tables", () => {
		const rows = handle.sqlite
			.query(
				"select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '\\_\\_drizzle%' escape '\\' order by name",
			)
			.all() as Array<{ name: string }>;
		expect(rows.map((row) => row.name)).toEqual([
			"action_requests",
			"activation_evidence",
			"agent_clients",
			"agent_grants",
			"audit_events",
			"citation_feedback",
			"context_packs",
			"credential_bindings",
			"export_shares",
			"im_channels",
			"mcp_servers",
			"memory_claim_evidence",
			"memory_claims",
			"memory_pack_versions",
			"memory_packs",
			"ontology_entities",
			"ontology_relations",
			"ontology_terms",
			"owner_bindings",
			"pack_evaluations",
			"persona_versions",
			"personal_mcp_tokens",
			"runtime_leases",
			"scan_runs",
			"skill_packs",
			"source_connections",
			"source_documents",
			"source_snapshots",
			"tool_grants",
			"twins",
		]);
		expect(
			migrationsFolderPath.endsWith(join("apps", "daemon", "drizzle")),
		).toBe(true);
	});

	test("uses WAL and foreign keys", () => {
		const journal = handle.sqlite.query("pragma journal_mode").get() as {
			journal_mode: string;
		};
		const foreignKeys = handle.sqlite.query("pragma foreign_keys").get() as {
			foreign_keys: number;
		};
		expect(journal.journal_mode).toBe("wal");
		expect(foreignKeys.foreign_keys).toBe(1);
	});

	test("inserts and reads a scan run", () => {
		handle.db
			.insert(scanRuns)
			.values({
				id: `scan_${ULID}`,
				startedAt: 1,
				finishedAt: 2,
				agentsFound: 2,
				skillsFound: 1,
				mcpFound: 1,
				status: "succeeded",
				error: null,
				createdAt: 1,
				updatedAt: 2,
			})
			.run();
		const [row] = handle.db.select().from(scanRuns).all();
		expect(row?.status).toBe("succeeded");
		expect(row?.agentsFound).toBe(2);
		expect(probeDatabase(handle.sqlite)).toBe(true);
	});

	test("rejects a tool grant pointing at a missing agent grant", () => {
		expect(() =>
			handle.db
				.insert(toolGrants)
				.values({
					id: `toolgrant_${ULID}`,
					grantId: `grant_${ULID}`,
					serverId: `mcp_${ULID}`,
					toolName: "list_issues",
					mode: "readonly",
					scopesJson: "[]",
					expiresAt: null,
					createdAt: 1,
					updatedAt: 1,
				})
				.run(),
		).toThrow();
	});
});
