import { eq, inArray } from "drizzle-orm";
import { createDaemonApp, DEFAULT_CONSOLE_ORIGINS } from "./app";
import { OwnerAuthService } from "./auth/owner";
import { createAuthProxy } from "./auth/proxy";
import {
	createSessionVerifier,
	type FetchLike,
	type SessionVerifier,
} from "./auth/session";
import type { SecretStore } from "./broker/secret-store";
import { type DaemonConfig, resolveDaemonConfig } from "./config";
import { createDatabase } from "./db";
import { migrateDatabase } from "./db/migrate";
import { ownerBindings, runtimeLeases } from "./db/schema";
import { createMcpGateway, ensurePlatformCapability } from "./mcp/gateway";
import { createServices } from "./services";
import { AuditService } from "./services/audit";
import { PersonalTokenService } from "./services/personal-tokens";
import type { ScanOptions } from "./services/scan";

export type DaemonOptions = {
	authURL?: string;
	trustedOrigins?: string[];
	verifier?: SessionVerifier;
	fetchIdentity?: FetchLike;
	secretStore?: SecretStore;
	scan?: ScanOptions;
	now?: () => number;
	confirmationCode?: string;
};

export async function startDaemon(
	config: DaemonConfig,
	options: DaemonOptions = {},
) {
	const validated = resolveDaemonConfig({
		NODE_ENV: config.environment,
		CTXMOOR_DAEMON_HOST: config.hostname,
		CTXMOOR_DAEMON_PORT: config.port,
		CTXMOOR_DAEMON_DATABASE_PATH: config.databasePath,
	});
	const database = createDatabase(validated.databasePath);
	let server: Bun.Server<undefined> | undefined;
	try {
		await migrateDatabase(database);
		const authURL = options.authURL ?? "http://127.0.0.1:3003";
		const verifier =
			options.verifier ??
			createSessionVerifier(authURL, {
				fetch: options.fetchIdentity,
				now: options.now,
			});
		const ownerAuth = new OwnerAuthService(database, verifier, options);
		const services = createServices(database, options);
		const mcp = createMcpGateway(database, services, { now: options.now });
		let endpoint = `http://${validated.hostname}:${validated.port}/mcp`;
		const afterBind = (userId: string) => {
			ensurePlatformCapability(database, services, userId, endpoint);
		};
		const authProxy = createAuthProxy(authURL, {
			fetch: options.fetchIdentity,
			ownerAuth,
			onSignOut(userId) {
				const now = options.now?.() ?? Date.now();
				database.transaction((tx) => {
					new PersonalTokenService(tx, { now: () => now }).revokeAll(userId);
					tx.update(runtimeLeases)
						.set({ status: "revoked", updatedAt: now })
						.where(inArray(runtimeLeases.status, ["issued", "active"]))
						.run();
					new AuditService(tx, { now: () => now }).record({
						actor: userId,
						kind: "writeback",
						result: "succeeded",
						policy: { operation: "owner.logout" },
					});
				});
			},
		});
		const app = createDaemonApp(database, {
			ownerAuth,
			authProxy,
			services,
			afterBind,
			trustedOrigins: options.trustedOrigins ?? DEFAULT_CONSOLE_ORIGINS,
			mcp: (request) => mcp.handle(request),
		});
		const listeningServer = Bun.serve({
			hostname: validated.hostname,
			port: validated.port,
			fetch: app.fetch,
		});
		server = listeningServer;
		endpoint = new URL("/mcp", listeningServer.url).href;
		const owner = database
			.select()
			.from(ownerBindings)
			.where(eq(ownerBindings.id, "owner"))
			.get();
		if (owner) afterBind(owner.userId);
		let stopping: Promise<void> | undefined;
		return {
			app,
			server: listeningServer,
			database,
			services,
			ownerAuth,
			stop() {
				stopping ??= (async () => {
					await listeningServer.stop(false);
					database.$client.close();
				})();
				return stopping;
			},
		};
	} catch (error) {
		try {
			await server?.stop(true);
		} finally {
			database.$client.close();
		}
		throw error;
	}
}

if (import.meta.main) {
	await import("varlock/auto-load");
	const { ENV } = await import("./env");
	const daemon = await startDaemon(resolveDaemonConfig(ENV), {
		authURL:
			ENV.CTXMOOR_DAEMON_AUTH_URL ??
			ENV.VITE_AUTH_URL ??
			"http://127.0.0.1:3003",
		trustedOrigins: ENV.CTXMOOR_DAEMON_ALLOWED_ORIGINS?.split(",")
			.map((origin) => origin.trim())
			.filter(Boolean),
	});
	console.log(`ctxmoor daemon listening at ${daemon.server.url.origin}`);
	const bound = daemon.database
		.select()
		.from(ownerBindings)
		.where(eq(ownerBindings.id, "owner"))
		.get();
	if (!bound)
		console.log(
			`Local owner confirmation (requires Better Auth login): ${daemon.ownerAuth.localConfirmationCode}`,
		);
	const stop = async () => {
		await daemon.stop();
		process.exit(0);
	};
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);
}
