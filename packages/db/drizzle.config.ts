import { defineConfig } from "drizzle-kit";
import "varlock/auto-load";

import { getDatabaseUrl } from "./src/config";

export default defineConfig({
	schema: "./src/schema/index.ts",
	out: "./src/migrations",
	dialect: "postgresql",
	dbCredentials: {
		url: getDatabaseUrl(
			{
				DATABASE_URL: process.env.DATABASE_URL,
				DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
			},
			true,
		),
	},
});
