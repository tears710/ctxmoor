import { z } from "zod";

const schema = z.object({
	NODE_ENV: z.enum(["development", "production", "test"]).default("production"),
	BETTER_AUTH_SECRET: z.string().min(32),
	BETTER_AUTH_URL: z.string().url().optional(),
	CORS_ORIGIN: z.string().min(1),
	DATABASE_URL: z.string().min(1),
	GITHUB_CLIENT_ID: z.string().min(1).optional(),
	GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
	GOOGLE_CLIENT_ID: z.string().min(1).optional(),
	GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
	OAUTH_CALLBACK_BASE_URL: z.string().url().optional(),
	// Invalid/missing SMTP settings fail when sending, not during auth startup.
	SMTP_HOST: z.string().optional(),
	SMTP_PORT: z.coerce.number().optional().catch(undefined),
	SMTP_USER: z.string().optional(),
	SMTP_PASS: z.string().optional(),
	SMTP_FROM: z.string().optional(),
	POLAR_ACCESS_TOKEN: z.string().min(1).optional(),
	POLAR_SERVER: z.enum(["sandbox", "production"]).default("sandbox"),
	POLAR_WEBHOOK_SECRET: z.string().min(1).optional(),
	POLAR_PRODUCT_PRO_ID: z.string().min(1).optional(),
	POLAR_SUCCESS_URL: z.string().url().optional(),
	POLAR_RETURN_URL: z.string().url().optional(),
	POSTHOG_PROJECT_TOKEN: z.string().min(1).optional(),
	POSTHOG_HOST: z.string().url().optional(),
	VERCEL_URL: z.string().min(1).optional(),
});

const parsed = schema.parse(process.env);

const configuredBaseURL = parsed.BETTER_AUTH_URL?.replace(/\/+$/, "");

export const authBaseURL =
	configuredBaseURL ??
	(parsed.VERCEL_URL
		? `https://${parsed.VERCEL_URL}`
		: "http://localhost:3003");

export const ENV = {
	...parsed,
	BETTER_AUTH_URL: authBaseURL,
};

export const corsOrigins = parsed.CORS_ORIGIN.split(",")
	.map((origin) => origin.trim())
	.filter(Boolean);

export const desktopOrigins = ["tauri://localhost", "http://tauri.localhost"];

export const trustedOrigins = [
	...new Set([
		...corsOrigins,
		...desktopOrigins,
		authBaseURL,
		"http://localhost:3001",
		"http://127.0.0.1:3001",
	]),
];
