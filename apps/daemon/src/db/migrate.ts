import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import type { DaemonDatabase } from "./client";

const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(
	new URL("../../drizzle", import.meta.url),
);

export interface MigrateOptions {
	migrationsFolder?: string;
}

/** Applies pending SQLite migrations. Returns the migration folder used. */
export function migrateDatabase(
	db: DaemonDatabase,
	options: MigrateOptions = {},
): string {
	const migrationsFolder =
		options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER;
	migrate(db, { migrationsFolder });
	return migrationsFolder;
}

export const migrationsFolderPath = DEFAULT_MIGRATIONS_FOLDER;
