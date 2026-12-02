import { createAuth } from "@open-workbench/auth";
import { createDb } from "@open-workbench/db";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";

import { desktopOrigins, ENV, trustedOrigins } from "./env";
import { polarWebhookHandlers } from "./polar";

const db = createDb(
	{ DATABASE_URL: ENV.DATABASE_URL },
	{ neonDnsFix: !process.env.VERCEL },
);

const auth = createAuth(
	{
		BETTER_AUTH_SECRET: ENV.BETTER_AUTH_SECRET,
		BETTER_AUTH_URL: ENV.BETTER_AUTH_URL,
		CORS_ORIGIN: ENV.CORS_ORIGIN,
		GITHUB_CLIENT_ID: ENV.GITHUB_CLIENT_ID,
		GITHUB_CLIENT_SECRET: ENV.GITHUB_CLIENT_SECRET,
		GOOGLE_CLIENT_ID: ENV.GOOGLE_CLIENT_ID,
		GOOGLE_CLIENT_SECRET: ENV.GOOGLE_CLIENT_SECRET,
		OAUTH_CALLBACK_BASE_URL: ENV.OAUTH_CALLBACK_BASE_URL,
		POLAR_ACCESS_TOKEN: ENV.POLAR_ACCESS_TOKEN,
		POLAR_SERVER: ENV.POLAR_SERVER,
		POLAR_WEBHOOK_SECRET: ENV.POLAR_WEBHOOK_SECRET,
		POLAR_SUCCESS_URL: ENV.POLAR_SUCCESS_URL,
		POLAR_RETURN_URL: ENV.POLAR_RETURN_URL,
		POLAR_PRODUCT_PRO_ID: ENV.POLAR_PRODUCT_PRO_ID,
	},
	db,
	desktopOrigins,
	polarWebhookHandlers,
	trustedOrigins,
);

export const app = new Hono();

app.use(
	"*",
	cors({
		origin: trustedOrigins,
		allowMethods: ["GET", "POST", "OPTIONS"],
		allowHeaders: ["Content-Type", "Authorization"],
		credentials: true,
		maxAge: 600,
	}),
);

app.get("/api/health", async (c) => {
	try {
		await db.execute(sql`select 1`);
		return c.json({ ok: true, db: "ok", baseURL: ENV.BETTER_AUTH_URL });
	} catch (error) {
		console.error("auth health check failed", error);
		return c.json({ ok: false, db: "error" }, 503);
	}
});

app.get("/", (c) => c.text("OK"));

app.on(["POST", "GET"], "/api/auth/*", (c) => auth.handler(c.req.raw));
