import { fileURLToPath } from "node:url";

import { migrate } from "drizzle-orm/node-postgres/migrator";

import { type DatabaseConfig, getDatabaseUrl } from "./config";
import { createDb } from "./index";

export async function migrateDatabase(env: DatabaseConfig): Promise<void> {
	const db = createDb({ DATABASE_URL: getDatabaseUrl(env, true) });
	try {
		await migrate(db, {
			migrationsFolder: fileURLToPath(new URL("./migrations", import.meta.url)),
		});
	} finally {
		await db.$client.end();
	}
}

if (import.meta.main) {
	await import("varlock/auto-load");
	await migrateDatabase({
		DATABASE_URL: process.env.DATABASE_URL,
		DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
	});
	console.log("Migrations applied successfully");
}
