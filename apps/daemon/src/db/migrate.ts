import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { resolveDaemonConfig } from "../config";
import { assertMigrationHistory, migrationsFolder } from "./history";
import { createDatabase, type DaemonDatabase } from "./index";

export async function migrateDatabase(database: DaemonDatabase): Promise<void> {
	assertMigrationHistory(database.$client);
	await migrate(database, { migrationsFolder });
	assertMigrationHistory(database.$client);
}

if (import.meta.main) {
	await import("varlock/auto-load");
	const { ENV } = await import("../env");
	const config = resolveDaemonConfig(ENV);
	const database = createDatabase(config.databasePath);
	try {
		await migrateDatabase(database);
		console.log("Local daemon migrations applied");
	} finally {
		database.$client.close();
	}
}
