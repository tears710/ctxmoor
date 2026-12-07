import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "./app";
import { OwnerAuthService } from "./auth/owner";
import { createAuthProxy } from "./auth/proxy";
import {
	createSessionVerifier,
	type FetchLike,
	type SessionVerifier,
} from "./auth/session";
import {
	createFileSecretStore,
	createSecuritySecretStore,
	type SecretStore,
} from "./broker/secret-store";
import {
	DAEMON_HOST,
	DAEMON_VERSION,
	type DaemonEnv,
	loadEnv,
} from "./daemon-env";
import { openDatabase } from "./db/client";
import { migrateDatabase } from "./db/migrate";
import { ownerBindings } from "./db/schema";
import {
	createEnvKeyCipher,
	createFileKeyCipher,
} from "./services/content-cipher";
import { RetentionService } from "./services/retention-service";

export interface RunningDaemon {
	server: ReturnType<typeof Bun.serve>;
	url: string;
	ownerAuth: OwnerAuthService;
	ownerBound: boolean;
	stop(): void;
}

export interface StartOptions {
	authURL?: string;
	verifier?: SessionVerifier;
	fetchIdentity?: FetchLike;
	now?: () => number;
	confirmationCode?: string;
	authTimeoutMs?: number;
}

/** The file backend is a test vault and must never run in production (spec §9). */
function resolveSecretStore(env: DaemonEnv): SecretStore {
	const backend = env.keychainBackend ?? "security";
	if (backend === "file") {
		if (env.nodeEnv !== "test") {
			throw new Error("CTXMOOR_KEYCHAIN_BACKEND=file requires NODE_ENV=test");
		}
		return createFileSecretStore(
			env.testVaultDir ?? join(env.dataDir, "test-vault"),
		);
	}
	return createSecuritySecretStore();
}

/** Opens the DB, applies migrations and binds the loopback-only HTTP server. */
export function startDaemon(
	env: DaemonEnv = loadEnv(),
	options: StartOptions = {},
): RunningDaemon {
	const handle = openDatabase(env.dbPath);
	migrateDatabase(handle.db);
	const authURL =
		options.authURL ??
		process.env.CTXMOOR_DAEMON_AUTH_URL ??
		process.env.VITE_AUTH_URL ??
		"http://127.0.0.1:3003";
	const verifier =
		options.verifier ??
		createSessionVerifier(authURL, {
			fetch: options.fetchIdentity,
			now: options.now,
		});
	const ownerAuth = new OwnerAuthService(handle.db, verifier, options);
	const authProxy = createAuthProxy(authURL, {
		fetch: options.fetchIdentity,
		timeoutMs: options.authTimeoutMs ?? env.authTimeoutMs,
	});
	const app = createApp({
		db: handle.db,
		sqlite: handle.sqlite,
		secrets: resolveSecretStore(env),
		contentCipher: env.contentKey
			? createEnvKeyCipher(env.contentKey)
			: createFileKeyCipher(env.dataDir),
		mcpRateLimitPerMinute: env.mcpRateLimitPerMinute,
		ownerAuth,
		authProxy,
		trustedOrigins: env.allowedOrigins,
		allowedHosts: env.allowedHosts,
	});
	const server = Bun.serve({
		hostname: env.host,
		port: env.port,
		fetch: app.fetch,
	});
	const url = `http://${DAEMON_HOST}:${server.port}`;
	const ownerBound = !!handle.db
		.select({ userId: ownerBindings.userId })
		.from(ownerBindings)
		.where(eq(ownerBindings.id, "owner"))
		.get();
	const quarantineEnv = process.env.CTXMOOR_QUARANTINE_DAYS?.trim();
	const requestedQuarantine = quarantineEnv ? Number(quarantineEnv) : undefined;
	const retention = new RetentionService({
		db: handle.db,
		sqlite: handle.sqlite,
		now: options.now,
		retentionDays:
			requestedQuarantine !== undefined && Number.isFinite(requestedQuarantine)
				? requestedQuarantine
				: undefined,
	});
	const sweepRetention = () => {
		try {
			const report = retention.sweep();
			if (report.purged.length > 0) {
				console.log(
					`ctxmoor retention: purged ${report.purged.length} quarantined source(s)`,
				);
			}
			for (const failure of report.failed) {
				console.error(
					`ctxmoor retention: ${failure.sourceId} ${failure.message}`,
				);
			}
		} catch (cause) {
			console.error("ctxmoor retention sweep failed", cause);
		}
	};
	sweepRetention();
	const retentionTimer = setInterval(sweepRetention, 60 * 60 * 1000);
	retentionTimer.unref?.();
	return {
		server,
		url,
		ownerAuth,
		ownerBound,
		stop: () => {
			clearInterval(retentionTimer);
			server.stop(true);
			handle.close();
		},
	};
}

if (import.meta.main) {
	const env = loadEnv();
	const daemon = startDaemon(env);
	console.log(
		`ctxmoor daemon ${DAEMON_VERSION} listening on ${daemon.url} (db: ${env.dbPath}, env: ${env.nodeEnv})`,
	);
	if (!daemon.ownerBound) {
		console.log(
			`Local owner confirmation (requires Better Auth login): ${daemon.ownerAuth.localConfirmationCode}`,
		);
	}
	const shutdown = () => {
		daemon.stop();
		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
}
