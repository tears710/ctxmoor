import { Database as SQLiteDatabase } from "bun:sqlite";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { assertMigrationHistory } from "./history";
import { schema } from "./schema";

const APPLICATION_ID = 0x4354584d;
const allowedTables = new Set([
	"__drizzle_migrations",
	...Object.values(schema).map(getTableName),
]);

export function createDatabase(filename: string) {
	const path = filename === ":memory:" ? filename : resolve(filename);
	if (path !== ":memory:") {
		if (existsSync(path)) {
			const stat = lstatSync(path);
			if (!stat.isFile() || stat.isSymbolicLink()) {
				throw new Error("Database path must be a regular file");
			}
			if (stat.mode & 0o077) {
				throw new Error("Database file must have private permissions");
			}
		} else {
			mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
			closeSync(openSync(path, "wx", 0o600));
		}
	}

	const client = new SQLiteDatabase(path, { create: true, strict: true });
	try {
		const tables = client
			.query<{ name: string }, []>(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
			)
			.all();
		const applicationId = client
			.query<{ application_id: number }, []>("PRAGMA application_id")
			.get()?.application_id;
		if (
			(applicationId !== 0 && applicationId !== APPLICATION_ID) ||
			(tables.length &&
				(applicationId !== APPLICATION_ID ||
					!tables.some((table) => table.name === "__drizzle_migrations"))) ||
			tables.some((table) => !allowedTables.has(table.name))
		) {
			throw new Error(
				"Refusing to initialize an existing unversioned or unrelated database",
			);
		}
		assertMigrationHistory(client);
		client.exec(`PRAGMA application_id = ${APPLICATION_ID}`);
		client.exec("PRAGMA foreign_keys = ON");
		client.exec("PRAGMA recursive_triggers = ON");
		client.exec("PRAGMA journal_mode = WAL");
		return drizzle({ client });
	} catch (error) {
		client.close();
		throw error;
	}
}

export type DaemonDatabase = ReturnType<typeof createDatabase>;
