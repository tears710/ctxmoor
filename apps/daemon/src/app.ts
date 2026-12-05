import type { Capability } from "@ctxmoor/core/protocol";
import { PROTOCOL_VERSION } from "@ctxmoor/core/protocol";
import { DAEMON_SCHEMA_VERSION, PRODUCT_VERSION } from "@ctxmoor/core/version.generated";
import { trpcServer } from "@hono/trpc-server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { OwnerAuthService } from "./auth/owner";
import type { AuthProxy } from "./auth/proxy";
import { AuthError, type AuthSession } from "./auth/session";
import type { DaemonDatabase } from "./db";
import { daemonRouter } from "./routers";
import type { Services } from "./services";

export { daemonRouter } from "./routers";
const DAEMON_CAPABILITIES = ["system.status"] as const satisfies readonly Capability[];
export const DEFAULT_CONSOLE_ORIGINS = [
	"http://localhost:3001", "http://127.0.0.1:3001", "http://localhost:8787", "http://127.0.0.1:8787",
	"http://tauri.localhost", "tauri://localhost",
];
export type AppOptions = {
	ownerAuth?: OwnerAuthService;
	authProxy?: AuthProxy;
	services?: Services;
	afterBind?: (userId: string) => Promise<void> | void;
	trustedOrigins?: string[];
	mcp?: (request: Request) => Promise<Response>;
};
function readDbSchemaVersion(database: DaemonDatabase): number {
	return database.$client.query<{ count: number }, []>("SELECT count(*) AS count FROM __drizzle_migrations").get()?.count ?? 0;
}

export function createDaemonApp(database: DaemonDatabase, options: AppOptions = {}) {
	const app = new Hono<{ Variables: { authSession: AuthSession | null } }>();
	const origins = new Set(options.trustedOrigins ?? DEFAULT_CONSOLE_ORIGINS);
	app.use(secureHeaders());
	app.use(async (c, next) => {
		c.header("Cache-Control", "no-store");
		const hostname = new URL(c.req.url).hostname;
		const host = c.req.header("host");
		if ((hostname !== "127.0.0.1" && hostname !== "localhost") ||
			(host !== undefined && !/^(127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host))) {
			return c.json({ error: "Untrusted host" }, 403);
		}
		await next();
	});
	app.use(bodyLimit({ maxSize: 1024 * 1024 }));

	app.get("/healthz", (c) => {
		try {
			database.$client.query("SELECT 1").get();
			return c.json({ service: "ctxmoor-daemon", version: PRODUCT_VERSION, database: "ready" });
		} catch {
			return c.json({ service: "ctxmoor-daemon", version: PRODUCT_VERSION, database: "unavailable" }, 503);
		}
	});
	app.get("/version", (c) => {
		try {
			return c.json({ service: "ctxmoor-daemon", surface: "daemon", productVersion: PRODUCT_VERSION,
				protocolVersion: PROTOCOL_VERSION, schemaVersion: DAEMON_SCHEMA_VERSION,
				dbSchemaVersion: readDbSchemaVersion(database), capabilities: DAEMON_CAPABILITIES });
		} catch { return c.json({ error: "Database unavailable" }, 503); }
	});

	app.use("/trpc/*", cors({
		origin: (origin) => origins.has(origin) ? origin : undefined,
		allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["Content-Type"], credentials: true,
	}));
	app.use("/trpc/*", async (c, next) => {
		if (options.ownerAuth) {
			const origin = c.req.header("origin");
			if ((origin !== undefined && !origins.has(origin)) || (c.req.method === "POST" && origin === undefined)) {
				return c.json({ error: { message: "Untrusted origin", data: { code: "FORBIDDEN" } } }, 403);
			}
			try { c.set("authSession", await options.ownerAuth.resolveSession(c.req.raw.headers)); }
			catch (error) {
				const unavailable = error instanceof AuthError && error.code === "AUTH_UNAVAILABLE";
				return c.json({ error: { message: unavailable ? "Authentication unavailable" : "Authentication required",
					data: { code: unavailable ? "INTERNAL_SERVER_ERROR" : "UNAUTHORIZED" } } }, unavailable ? 503 : 401);
			}
		} else c.set("authSession", null);
		await next();
	});
	app.use("/trpc/*", trpcServer({
		endpoint: "/trpc", router: daemonRouter,
		createContext: (_opts, context) => ({ database, ownerAuth: options.ownerAuth,
			session: context.get("authSession") ?? null, services: options.services, afterBind: options.afterBind }),
	}));
	app.all("/mcp", async (c) => options.mcp
		? await options.mcp(c.req.raw)
		: c.json({ error: "Agent authentication is not configured" }, 401));
	app.all("/api/auth/*", async (c) => {
		if (!options.authProxy) return c.json({ error: "Identity proxy is not configured" }, 503);
		const origin = c.req.header("origin");
		if ((origin !== undefined && !origins.has(origin)) || (c.req.method === "POST" && origin === undefined)) {
			return c.json({ error: "Untrusted authentication origin" }, 403);
		}
		return options.authProxy(c.req.raw);
	});
	app.notFound((c) => c.json({ error: "Not found" }, 404));
	app.onError((error, c) => {
		if (error instanceof HTTPException) return c.json({ error: "Request rejected" }, error.status);
		if (error instanceof AuthError) return c.json({ error: error.message }, error.code === "AUTH_UNAVAILABLE" ? 503 : 401);
		return c.json({ error: "Request could not be processed" }, 500);
	});
	return app;
}
