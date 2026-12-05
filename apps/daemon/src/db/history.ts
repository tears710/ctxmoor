import type { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";

export const migrationsFolder = fileURLToPath(
	new URL("./migrations", import.meta.url),
);

type SnapshotEntry = {
	entityType: string;
	name: string;
	table?: string;
	type?: string;
	notNull?: boolean;
	columns?: string[];
};

type HistoryRow = {
	name: string | null;
	hash: string;
	created_at: number | null;
};
type Column = { name: string; type: string; required: number; pk: number };

export function assertMigrationHistory(client: Database): void {
	const tables = client
		.query<{ name: string }, []>(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
		)
		.all()
		.map((table) => table.name);
	const businessTables = tables
		.filter((name) => name !== "__drizzle_migrations")
		.sort();
	if (!tables.includes("__drizzle_migrations")) {
		if (businessTables.length)
			throw new Error("Database schema has no migration history");
		return;
	}

	const history = client
		.query<HistoryRow, []>(
			"SELECT name, hash, created_at FROM __drizzle_migrations ORDER BY id",
		)
		.all();
	const migrations = readMigrationFiles({ migrationsFolder });
	if (history.length > migrations.length)
		throw new Error("Database contains future migrations");
	for (const [index, row] of history.entries()) {
		const expected = migrations[index];
		if (
			!expected ||
			row.name !== expected.name ||
			row.hash !== expected.hash ||
			row.created_at !== expected.folderMillis
		) {
			throw new Error(
				"Database migration history does not match this application",
			);
		}
	}
	if (!history.length) {
		if (businessTables.length)
			throw new Error("Database schema has no applied migrations");
		return;
	}

	const last = migrations[history.length - 1];
	if (!last) throw new Error("Database migration snapshot is unavailable");
	const snapshot = JSON.parse(
		readFileSync(join(migrationsFolder, last.name, "snapshot.json"), "utf8"),
	) as { ddl: SnapshotEntry[] };
	const expectedTables = snapshot.ddl
		.filter((entry) => entry.entityType === "tables")
		.map((entry) => entry.name)
		.sort();
	if (JSON.stringify(businessTables) !== JSON.stringify(expectedTables)) {
		throw new Error(
			"Database tables do not match the applied migration snapshot",
		);
	}
	for (const table of expectedTables) {
		const columns = snapshot.ddl.filter(
			(entry) => entry.entityType === "columns" && entry.table === table,
		);
		const primary = new Set(
			snapshot.ddl
				.filter((entry) => entry.entityType === "pks" && entry.table === table)
				.flatMap((entry) => entry.columns ?? []),
		);
		const actual = client
			.query<Column, [string]>(
				'SELECT name, type, "notnull" AS required, pk FROM pragma_table_info(?)',
			)
			.all(table);
		if (actual.length !== columns.length)
			throw new Error(
				"Database columns do not match the applied migration snapshot",
			);
		for (const column of columns) {
			const found = actual.find((entry) => entry.name === column.name);
			if (
				!column.type ||
				!found ||
				found.type.toLowerCase() !== column.type.toLowerCase() ||
				Boolean(found.required) !== (column.notNull === true) ||
				Boolean(found.pk) !== primary.has(column.name)
			) {
				throw new Error(
					"Database column definitions do not match the applied migration snapshot",
				);
			}
		}
	}

	const expectedTriggers = new Set<string>();
	for (const migration of migrations.slice(0, history.length)) {
		for (const statement of migration.sql) {
			const create = /^\s*CREATE TRIGGER\s+([a-z0-9_]+)/i.exec(statement);
			const drop = /^\s*DROP TRIGGER\s+(?:IF EXISTS\s+)?([a-z0-9_]+)/i.exec(
				statement,
			);
			if (create?.[1]) expectedTriggers.add(create[1]);
			if (drop?.[1]) expectedTriggers.delete(drop[1]);
		}
	}
	const triggers = new Set(
		client
			.query<{ name: string }, []>(
				"SELECT name FROM sqlite_master WHERE type = 'trigger'",
			)
			.all()
			.map((trigger) => trigger.name),
	);
	for (const name of expectedTriggers) {
		if (!triggers.has(name))
			throw new Error("Database history guards are missing");
	}
}
