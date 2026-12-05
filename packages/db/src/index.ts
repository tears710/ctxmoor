import { Socket } from "node:net";

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";

import { type DatabaseConfig, getDatabaseUrl } from "./config";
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
	const poolConfig: PoolConfig = {
		connectionString: getDatabaseUrl(env),
	};
	if (options.neonDnsFix !== false) {
		poolConfig.stream = () => {
			const socket = new Socket();
			const connect = socket.connect.bind(socket);
			// pg calls connect(port, host), or connect(path) for Unix sockets.
			socket.connect = ((port: number | string, host?: string) =>
				typeof port === "string"
					? connect(port)
					: connect({ port, host, lookup })) as typeof socket.connect;
			return socket;
		};
	}
	const pool = new Pool(poolConfig);

	return drizzle({ client: pool, relations });
}

export type Database = ReturnType<typeof createDb>;
