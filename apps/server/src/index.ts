import { devToolsMiddleware } from "@ai-sdk/devtools";
import { google } from "@ai-sdk/google";
import { appRouter } from "@ctxmoor/api/routers/index";
import { PROTOCOL_VERSION } from "@ctxmoor/core/protocol";
import {
	CLOUD_SCHEMA_VERSION,
	PRODUCT_VERSION,
} from "@ctxmoor/core/version.generated";
import { trpcServer } from "@hono/trpc-server";
import { wrapLanguageModel } from "ai";
import { initLogger } from "evlog";
import {
	type BetterAuthInstance,
	createAuthMiddleware,
} from "evlog/better-auth";
import { createFsDrain } from "evlog/fs";
import { type EvlogVariables, evlog } from "evlog/hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";

import { AI_MAX_BODY_BYTES, createAIHandler } from "./ai";
import { releaseAIRequest, reserveAIRequest } from "./ai-quota";
import { createContext } from "./context";
import { desktopOrigins, ENV } from "./env.server";
import { auth, db } from "./services";

initLogger({
	env: { service: "ctxmoor-server" },
});

const identifyUser = createAuthMiddleware(auth as BetterAuthInstance, {
	exclude: ["/api/auth/**"],
	maskEmail: true,
});

const app = new Hono<EvlogVariables>();

app.use(
	evlog({
		drain: process.env.NODE_ENV === "production" ? undefined : createFsDrain(),
	}),
);
app.use("*", async (c, next) => {
	await identifyUser(c.get("log"), c.req.raw.headers, c.req.path);
	await next();
});

const corsOrigins = ENV.CORS_ORIGIN.split(",")
	.map((origin) => origin.trim())
	.filter(Boolean);

app.use(
	"/*",
	cors({
		origin: [...corsOrigins, ...desktopOrigins],
		allowMethods: ["GET", "POST", "OPTIONS"],
		allowHeaders: ["Content-Type", "Authorization"],
		credentials: true,
	}),
);

app.on(["POST", "GET"], "/api/auth/*", async (c) => auth.handler(c.req.raw));

app.use(
	"/trpc/*",
	trpcServer({
		endpoint: "/trpc",
		router: appRouter,
		createContext: (_opts, context) => {
			return createContext({ context });
		},
	}),
);

const googleModel = google("gemini-2.5-flash");
const aiHandler = createAIHandler({
	getSession: (headers) => auth.api.getSession({ headers }),
	model:
		ENV.NODE_ENV === "development"
			? wrapLanguageModel({
					model: googleModel,
					middleware: devToolsMiddleware(),
				})
			: googleModel,
	trustedOrigins: [
		...corsOrigins,
		...desktopOrigins,
		new URL(ENV.BETTER_AUTH_URL).origin,
	],
	reserveRequest: (userId) => reserveAIRequest(db, userId),
	releaseRequest: (id) => releaseAIRequest(db, id),
});
const aiBodyLimit = bodyLimit({ maxSize: AI_MAX_BODY_BYTES });

app.post("/ai", aiBodyLimit, aiHandler);
app.post("/api/ai", aiBodyLimit, aiHandler);

app.get("/", (c) => {
	return c.text("OK");
});

app.get("/version", (c) => {
	return c.json({
		surface: "cloud",
		productVersion: PRODUCT_VERSION,
		protocolVersion: PROTOCOL_VERSION,
		schemaVersion: CLOUD_SCHEMA_VERSION,
		capabilities: ["auth.session"],
	});
});

export default app;
