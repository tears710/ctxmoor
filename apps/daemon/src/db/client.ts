import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";

export function createDatabase(raw: Database) {
	return drizzle({ client: raw });
}

export type DaemonDatabase = ReturnType<typeof createDatabase>;

export interface DbHandle {
	db: DaemonDatabase;
	sqlite: Database;
	close(): void;
}

/** Opens the local database in WAL mode; creates the parent directory 0700. */
export function openDatabase(path: string): DbHandle {
	if (path !== ":memory:") {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	}
	const sqlite = new Database(path, { create: true });
	sqlite.exec("PRAGMA journal_mode = WAL;");
	sqlite.exec("PRAGMA foreign_keys = ON;");
	sqlite.exec("PRAGMA busy_timeout = 5000;");
	// Overwrite deleted cell content so purged ciphertext is not left in pages.
	sqlite.exec("PRAGMA secure_delete = ON;");
	return {
		db: createDatabase(sqlite),
		sqlite,
		close: () => sqlite.close(),
	};
}

/** Cheap liveness probe used by /healthz and system.ping. */
export function probeDatabase(sqlite: Database): boolean {
	try {
		sqlite.query("select 1 as ok").get();
		return true;
	} catch {
		return false;
	}
}
