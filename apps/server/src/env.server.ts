import { z } from "zod";

const schema = z.object({
	NODE_ENV: z
		.enum(["development", "production", "test"])
		.default("development"),
	BETTER_AUTH_SECRET: z.string().min(32),
	BETTER_AUTH_URL: z.string().url().optional(),
	CORS_ORIGIN: z.string().min(1),
	GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
	DATABASE_URL: z.string().min(1),
	DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
	OW_BRIDGE_PORT: z.string().min(1).optional(),
	OW_BRIDGE_URL: z.string().url().optional(),
	OW_HOME: z.string().min(1).optional(),
	GITHUB_CLIENT_ID: z.string().min(1).optional(),
	GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
	GOOGLE_CLIENT_ID: z.string().min(1).optional(),
	GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
	OAUTH_CALLBACK_BASE_URL: z.string().url().optional(),
	SMTP_HOST: z.string().min(1).optional(),
	SMTP_PORT: z.coerce.number().optional(),
	SMTP_USER: z.string().min(1).optional(),
	SMTP_PASS: z.string().min(1).optional(),
	SMTP_FROM: z.string().min(1).optional(),
	POLAR_SERVER: z.enum(["sandbox", "production"]).default("sandbox"),
	POLAR_ACCESS_TOKEN: z.string().min(1).optional(),
	POLAR_WEBHOOK_SECRET: z.string().min(1).optional(),
	POLAR_PRODUCT_PRO_ID: z.string().min(1).optional(),
	POLAR_SUCCESS_URL: z.string().url().optional(),
	POLAR_RETURN_URL: z.string().url().optional(),
	POSTHOG_PROJECT_TOKEN: z.string().min(1).optional(),
	POSTHOG_HOST: z.string().url().optional(),
	VERCEL_URL: z.string().min(1).optional(),
});

const parsed = schema.parse(process.env);
const baseURL =
	parsed.BETTER_AUTH_URL?.replace(/\/+$/, "") ??
	(parsed.VERCEL_URL
		? `https://${parsed.VERCEL_URL}`
		: "http://localhost:3000");

export const ENV = { ...parsed, BETTER_AUTH_URL: baseURL };

/** Packaged desktop builds serve the frontend from their own origin, not CORS_ORIGIN. */
export const desktopOrigins = ["tauri://localhost", "http://tauri.localhost"];
