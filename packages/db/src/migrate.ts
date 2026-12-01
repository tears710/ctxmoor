import "varlock/auto-load";

import { neon, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";

import { installNeonDnsFix } from "./dns-fix";

installNeonDnsFix();
neonConfig.fetchFunction = fetch;

const connectionString =
	process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

if (!connectionString) {
	throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL must be set");
}

const sql = neon(connectionString);
const db = drizzle({ client: sql });

await migrate(db, { migrationsFolder: "./src/migrations" });

console.log("Migrations applied successfully");
