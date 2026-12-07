import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

/** The daemon must never bind a public interface (spec §4, §11). */
export const DAEMON_HOST = "127.0.0.1";
export const DEFAULT_DAEMON_PORT = 8787;
export const DAEMON_VERSION = "0.1.0-m1";
export const DEFAULT_AUTH_TIMEOUT_MS = 30_000;

const envSchema = z.object({
	CTXMOOR_DAEMON_PORT: z.coerce
		.number()
		.int()
		.min(1)
		.max(65535)
		.default(DEFAULT_DAEMON_PORT),
	CTXMOOR_DAEMON_DB_PATH: z.string().min(1).optional(),
	CTXMOOR_DATA_DIR: z.string().min(1).optional(),
	CTXMOOR_KEYCHAIN_BACKEND: z.enum(["security", "file"]).optional(),
	CTXMOOR_TEST_VAULT_DIR: z.string().min(1).optional(),
	/** 32-byte base64 or hex content key; empty means use the data-dir key file. */
	CTXMOOR_CONTENT_KEY: z.string().min(1).optional(),
	CTXMOOR_DAEMON_AUTH_TIMEOUT_MS: z.coerce
		.number()
		.int()
		.min(1_000)
		.max(120_000)
		.default(DEFAULT_AUTH_TIMEOUT_MS),
	CTXMOOR_CONSOLE_TOKEN: z.string().min(16).optional(),
	CTXMOOR_MCP_RATE_LIMIT_PER_MIN: z.coerce
		.number()
		.int()
		.min(1)
		.max(10_000)
		.default(60),
	/** Extra console origins (comma-separated) for CORS and origin checks. */
	CTXMOOR_DAEMON_ALLOWED_ORIGINS: z.string().optional(),
	/** Tunnel hostnames (comma-separated) allowed past the Host guard. */
	CTXMOOR_DAEMON_ALLOWED_HOSTS: z.string().optional(),
	CTXMOOR_ACTION_DIR: z.string().min(1).optional(),
	CTXMOOR_ACTION_ALLOW_PRIVATE: z.enum(["0", "1"]).optional(),
	CTXMOOR_MAIL_COMMAND: z.string().min(1).optional(),
	NODE_ENV: z
		.enum(["development", "test", "production"])
		.default("development"),
});

export interface DaemonEnv {
	host: typeof DAEMON_HOST;
	port: number;
	dbPath: string;
	dataDir: string;
	nodeEnv: "development" | "test" | "production";
	keychainBackend?: "security" | "file";
	testVaultDir?: string;
	contentKey?: string;
	/** Explicit console token; when absent the daemon reads/creates the 0600 file. */
	consoleToken?: string;
	/** Per-agent MCP gateway rate limit (spec §7.1). */
	mcpRateLimitPerMinute: number;
	/** Auth proxy timeout; Better Auth cold starts can exceed five seconds. */
	authTimeoutMs: number;
	/** Extra console origins allowed for CORS and POST origin checks. */
	allowedOrigins: string[];
	/** Tunnel hostnames allowed past the loopback Host guard. */
	allowedHosts: string[];
}

function parseList(value: string | undefined): string[] {
	return (value ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean);
}

export function loadEnv(
	source: Record<string, string | undefined> = process.env,
): DaemonEnv {
	const parsed = envSchema.parse(source);
	const dataDir = parsed.CTXMOOR_DATA_DIR ?? join(homedir(), ".ctxmoor");
	const dbPath = parsed.CTXMOOR_DAEMON_DB_PATH ?? join(dataDir, "ctxmoor.db");
	return {
		host: DAEMON_HOST,
		port: parsed.CTXMOOR_DAEMON_PORT,
		dbPath,
		dataDir,
		nodeEnv: parsed.NODE_ENV,
		keychainBackend: parsed.CTXMOOR_KEYCHAIN_BACKEND,
		testVaultDir: parsed.CTXMOOR_TEST_VAULT_DIR,
		contentKey: parsed.CTXMOOR_CONTENT_KEY,
		consoleToken: parsed.CTXMOOR_CONSOLE_TOKEN,
		mcpRateLimitPerMinute: parsed.CTXMOOR_MCP_RATE_LIMIT_PER_MIN,
		authTimeoutMs: parsed.CTXMOOR_DAEMON_AUTH_TIMEOUT_MS,
		allowedOrigins: parseList(parsed.CTXMOOR_DAEMON_ALLOWED_ORIGINS),
		allowedHosts: parseList(parsed.CTXMOOR_DAEMON_ALLOWED_HOSTS),
	};
}
