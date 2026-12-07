import { trpcServer } from "@hono/trpc-server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { OwnerAuthService } from "./auth/owner";
import type { AuthProxy } from "./auth/proxy";
import { AuthError, type AuthSession } from "./auth/session";
import type { SecretStore } from "./broker/secret-store";
import { DAEMON_VERSION } from "./daemon-env";
import { type DbHandle, probeDatabase } from "./db/client";
import { createMcpGateway, type McpGateway } from "./mcp/gateway";
import { appRouter } from "./routers";
import { createScanService, type ScanService } from "./scanner/service";
import { createServices, type Services } from "./services";
import type { ContentCipher } from "./services/content-cipher";
import {
	PERSONAL_TOKEN_PREFIX,
	type PersonalTokenScope,
} from "./services/personal-token-service";

const SCOPE_RANK: Record<PersonalTokenScope, number> = {
	read: 0,
	write: 1,
	govern: 2,
};

/** Management/distribution mutations need govern; other writes need write. */
const GOVERN_PROCEDURE =
	/^(owner\.|grants\.|leases\.issue|scan\.(import|onboard)|capabilities\.(register|evaluate|deprecate|activate)|packs\.(activate|revoke)|sources\.(pause|resume|createLocal|createCookie|sync|delete|purge|restoreVersion)|agents\.(register|issueKey|pause|resume)|.*\.revoke)/;

function requiredScope(method: string, procedure: string): PersonalTokenScope {
	if (method === "GET") return "read";
	return GOVERN_PROCEDURE.test(procedure) ? "govern" : "write";
}

export interface AppDependencies extends Pick<DbHandle, "db" | "sqlite"> {
	secrets?: SecretStore;
	/** AEAD for source document bodies; production passes a file-backed key. */
	contentCipher?: ContentCipher;
	/** Tests inject a fixture-backed scanner; the daemon builds the real one. */
	scan?: ScanService;
	/** Optional prebuilt pack / lease / audit services (tests inject a clock). */
	services?: Services;
	/** MCP gateway rate limit per agent, per minute (spec §7.1). */
	mcpRateLimitPerMinute?: number;
	/** Tests may inject a gateway (custom limiter / clock). */
	mcpGateway?: McpGateway;
	/** Better Auth owner gate; when absent every /trpc request is closed. */
	ownerAuth?: OwnerAuthService;
	/** Same-origin proxy for /api/auth/* (login/logout) to the auth service. */
	authProxy?: AuthProxy;
	afterBind?: (userId: string) => Promise<void> | void;
	trustedOrigins?: string[];
	/** Public hosts a tunnel forwards to this loopback daemon. */
	allowedHosts?: string[];
}

/** The console runs on a separate loopback origin during local dev. */
const LOOPBACK_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

function normalizeHostname(value: string): string {
	return value
		.trim()
		.toLowerCase()
		.replace(/^\[|\]$/g, "");
}

function hostnameOf(host: string): string | null {
	try {
		return normalizeHostname(new URL(`http://${host}`).hostname);
	} catch {
		return null;
	}
}
const DEFAULT_CONSOLE_ORIGINS = [
	"http://localhost:3001",
	"http://127.0.0.1:3001",
	"http://tauri.localhost",
	"tauri://localhost",
];
/** Reachable before an owner exists; everything else needs a bound owner. */
const PRE_BIND_PROCEDURES = new Set(["owner.status", "owner.bind"]);

export function createApp(deps: AppDependencies): Hono<{
	Variables: { authSession: AuthSession | null };
}> {
	const app = new Hono<{ Variables: { authSession: AuthSession | null } }>();
	const scan = deps.scan ?? createScanService({ db: deps.db });
	const services =
		deps.services ?? createServices(deps.db, { cipher: deps.contentCipher });
	const mcp =
		deps.mcpGateway ??
		createMcpGateway({
			db: deps.db,
			services,
			contentCipher: deps.contentCipher,
			rateLimitPerMinute: deps.mcpRateLimitPerMinute,
		});
	const origins = new Set([
		...DEFAULT_CONSOLE_ORIGINS,
		...(deps.trustedOrigins ?? []),
	]);
	const allowedHosts = new Set(
		(deps.allowedHosts ?? []).map(normalizeHostname).filter(Boolean),
	);
	const trustedHost = (hostname: string | null): boolean =>
		hostname !== null &&
		(LOOPBACK_HOSTNAMES.has(hostname) || allowedHosts.has(hostname));

	app.use(secureHeaders());
	app.use(bodyLimit({ maxSize: 1024 * 1024 }));

	app.use(async (c, next) => {
		c.header("Cache-Control", "no-store");
		const hostname = normalizeHostname(new URL(c.req.url).hostname);
		const host = c.req.header("host");
		if (
			!trustedHost(hostname) ||
			(host !== undefined && !trustedHost(hostnameOf(host)))
		) {
			return c.json({ error: "Untrusted host" }, 403);
		}
		await next();
	});

	// Unauthenticated liveness endpoint (spec §4).
	app.get("/healthz", (c) => {
		const dbOk = probeDatabase(deps.sqlite);
		return c.json(
			{
				status: dbOk ? "ok" : "degraded",
				service: "ctxmoor-daemon",
				version: DAEMON_VERSION,
				db: dbOk ? "ok" : "error",
			},
			dbOk ? 200 : 503,
		);
	});

	// Stateless Streamable HTTP MCP gateway, Agent-Key authenticated (spec §7).
	app.all("/mcp", (c) => mcp.handle(c.req.raw));

	// Browser console reads the control plane cross-origin; only trusted
	// loopback origins are echoed and cookies ride along for session auth.
	app.use(
		"/trpc/*",
		cors({
			origin: (origin) =>
				origin && (origins.has(origin) || LOOPBACK_ORIGIN.test(origin))
					? origin
					: undefined,
			allowMethods: ["GET", "POST", "OPTIONS"],
			allowHeaders: ["content-type", "authorization"],
			credentials: true,
			maxAge: 600,
		}),
	);

	app.use("/trpc/*", async (c, next) => {
		if (c.req.method === "OPTIONS") {
			await next();
			return;
		}
		const origin = c.req.header("origin");
		if (
			(origin !== undefined &&
				!origins.has(origin) &&
				!LOOPBACK_ORIGIN.test(origin)) ||
			(c.req.method === "POST" && origin === undefined)
		) {
			return c.json({ error: "Untrusted origin" }, 403);
		}
		const ownerAuth = deps.ownerAuth;
		if (!ownerAuth) {
			return c.json(
				{
					error: {
						message: "Owner authentication is not configured",
						data: { code: "INTERNAL_SERVER_ERROR" },
					},
				},
				503,
			);
		}
		let session: AuthSession | null;
		const authorization = c.req.header("authorization");
		const procedure = new URL(c.req.url).pathname.slice("/trpc/".length);
		if (authorization?.includes(PERSONAL_TOKEN_PREFIX)) {
			let tokenSession: { session: AuthSession; scopes: PersonalTokenScope[] };
			try {
				tokenSession = ownerAuth.resolveTokenSession(authorization);
			} catch (error) {
				const ownerRequired =
					error instanceof AuthError && error.code === "OWNER_REQUIRED";
				return c.json(
					{
						error: {
							message: ownerRequired
								? "Owner binding required"
								: "Invalid or expired personal token",
							data: { code: ownerRequired ? "OWNER_REQUIRED" : "UNAUTHORIZED" },
						},
					},
					ownerRequired ? 403 : 401,
				);
			}
			const required = requiredScope(c.req.method, procedure);
			const rank = Math.max(
				...tokenSession.scopes.map((scope) => SCOPE_RANK[scope]),
			);
			if (rank < SCOPE_RANK[required]) {
				return c.json(
					{
						error: {
							message: `personal token lacks the ${required} scope`,
							data: { code: "FORBIDDEN" },
						},
					},
					403,
				);
			}
			session = tokenSession.session;
			c.set("authSession", session);
			await next();
			return;
		}
		try {
			session = await ownerAuth.resolveSession(c.req.raw.headers);
		} catch (error) {
			const unavailable =
				error instanceof AuthError && error.code === "AUTH_UNAVAILABLE";
			return c.json(
				{
					error: {
						message: unavailable
							? "Authentication unavailable"
							: "Authentication required",
						data: {
							code: unavailable ? "INTERNAL_SERVER_ERROR" : "UNAUTHORIZED",
						},
					},
				},
				unavailable ? 503 : 401,
			);
		}
		if (!session) {
			return c.json(
				{
					error: {
						message: "Authentication required",
						data: { code: "UNAUTHORIZED" },
					},
				},
				401,
			);
		}
		c.set("authSession", session);
		if (
			!PRE_BIND_PROCEDURES.has(procedure) &&
			!ownerAuth.status(session).isOwner
		) {
			return c.json(
				{ error: { message: "Owner required", data: { code: "FORBIDDEN" } } },
				403,
			);
		}
		await next();
	});

	app.use(
		"/trpc/*",
		trpcServer({
			router: appRouter,
			createContext: (_opts, context) => ({
				db: deps.db,
				sqlite: deps.sqlite,
				secrets: deps.secrets,
				contentCipher: deps.contentCipher,
				scan,
				services,
				ownerAuth: deps.ownerAuth,
				session: context.get("authSession") ?? null,
				afterBind: deps.afterBind,
			}),
		}),
	);

	app.all("/api/auth/*", async (c) => {
		if (!deps.authProxy) {
			return c.json({ error: "Identity proxy is not configured" }, 503);
		}
		const origin = c.req.header("origin");
		if (
			(origin !== undefined &&
				!origins.has(origin) &&
				!LOOPBACK_ORIGIN.test(origin)) ||
			(c.req.method === "POST" && origin === undefined)
		) {
			return c.json({ error: "Untrusted authentication origin" }, 403);
		}
		return deps.authProxy(c.req.raw);
	});

	app.notFound((c) => c.json({ error: "Not found" }, 404));
	app.onError((error, c) => {
		if (error instanceof HTTPException) {
			return c.json({ error: "Request rejected" }, error.status);
		}
		if (error instanceof AuthError) {
			return c.json(
				{ error: error.message },
				error.code === "AUTH_UNAVAILABLE" ? 503 : 401,
			);
		}
		return c.json({ error: "Request could not be processed" }, 500);
	});

	return app;
}
