import type { LookupFunction } from "node:net";

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";

import type { DatabaseConfig } from "./config";
import { lookup } from "./dns-fix";
import { relations } from "./relations";

export type CreateDbOptions = {
	/** Skip the DoH resolver used for networks that poison *.neon.tech DNS. */
	neonDnsFix?: boolean;
};

export function createDb(
	env: DatabaseConfig,
	options: CreateDbOptions = {},
) {
	const poolConfig: PoolConfig & { lookup?: LookupFunction } = {
		connectionString: env.DATABASE_URL,
	};
	if (options.neonDnsFix !== false) {
		poolConfig.lookup = lookup as unknown as LookupFunction;
	}
	const pool = new Pool(poolConfig);

	return drizzle({ client: pool, relations });
}

export type Database = ReturnType<typeof createDb>;
