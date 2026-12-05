import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const configSchema = z.object({
	hostname: z.literal("127.0.0.1"),
	port: z.coerce.number().int().min(0).max(65535),
	databasePath: z.string().min(1),
	environment: z.enum(["development", "production", "test"]),
});

export type DaemonConfig = z.infer<typeof configSchema>;

export function resolveDaemonConfig(env: {
	NODE_ENV?: string;
	CTXMOOR_DAEMON_HOST?: string;
	CTXMOOR_DAEMON_PORT?: string | number;
	CTXMOOR_DAEMON_DATABASE_PATH?: string;
}): DaemonConfig {
	return configSchema.parse({
		hostname: env.CTXMOOR_DAEMON_HOST ?? "127.0.0.1",
		port: env.CTXMOOR_DAEMON_PORT ?? 8787,
		databasePath:
			env.CTXMOOR_DAEMON_DATABASE_PATH ??
			join(homedir(), ".ctxmoor", "ctxmoor.db"),
		environment: env.NODE_ENV ?? "development",
	});
}
