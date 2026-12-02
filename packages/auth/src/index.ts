import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import type { Database } from "@open-workbench/db";
import * as schema from "@open-workbench/db/schema/auth";
import { checkout, polar, portal, webhooks } from "@polar-sh/better-auth";
import { createPolarCore } from "@polar-sh/sdk/2026-10";
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins/admin";

export type AuthConfig = {
	BETTER_AUTH_URL: string;
	BETTER_AUTH_SECRET: string;
	CORS_ORIGIN: string;
	GITHUB_CLIENT_ID?: string;
	GITHUB_CLIENT_SECRET?: string;
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	OAUTH_CALLBACK_BASE_URL?: string;
	POLAR_ACCESS_TOKEN?: string;
	POLAR_SERVER?: "sandbox" | "production";
	POLAR_WEBHOOK_SECRET?: string;
	POLAR_SUCCESS_URL?: string;
	POLAR_PRODUCT_PRO_ID?: string;
	POLAR_RETURN_URL?: string;
};

export type PolarWebhookHandlers = Omit<
	Parameters<typeof webhooks>[0],
	"secret"
>;

function createPolarPlugins(
	env: AuthConfig,
	webhookHandlers: PolarWebhookHandlers = {},
) {
	if (!env.POLAR_ACCESS_TOKEN) return [];
	const client = createPolarCore({
		accessToken: env.POLAR_ACCESS_TOKEN,
		environment: env.POLAR_SERVER ?? "sandbox",
	});
	const products = env.POLAR_PRODUCT_PRO_ID
		? [{ productId: env.POLAR_PRODUCT_PRO_ID, slug: "pro" }]
		: [];
	return [
		polar({
			client,
			createCustomerOnSignUp: true,
			use: [
				checkout({
					products,
					successUrl:
						env.POLAR_SUCCESS_URL ??
						`${env.CORS_ORIGIN}/billing?checkout_id={CHECKOUT_ID}`,
					returnUrl: env.POLAR_RETURN_URL ?? `${env.CORS_ORIGIN}/billing`,
					authenticatedUsersOnly: true,
				}),
				portal(),
				...(env.POLAR_WEBHOOK_SECRET
					? [webhooks({ secret: env.POLAR_WEBHOOK_SECRET, ...webhookHandlers })]
					: []),
			],
		}),
	];
}

export function createAuth(
	env: AuthConfig,
	database: Database,
	desktopOrigins: readonly string[] = [],
	webhookHandlers: PolarWebhookHandlers = {},
	extraTrustedOrigins: readonly string[] = [],
) {
	const corsOrigins = env.CORS_ORIGIN.split(",")
		.map((origin) => origin.trim())
		.filter(Boolean);
	const primaryOrigin = corsOrigins[0] ?? env.CORS_ORIGIN;
	const secureCookies = env.BETTER_AUTH_URL.startsWith("https://");
	const oauthCallbackBaseURL = (
		env.OAUTH_CALLBACK_BASE_URL ?? env.BETTER_AUTH_URL
	).replace(/\/+$/, "");
	const oauthRedirectURI = (provider: "github" | "google") =>
		`${oauthCallbackBaseURL}/api/auth/callback/${provider}`;

	const socialProviders = {
		...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
			? {
					github: {
						clientId: env.GITHUB_CLIENT_ID,
						clientSecret: env.GITHUB_CLIENT_SECRET,
						redirectURI: oauthRedirectURI("github"),
					},
				}
			: {}),
		...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
			? {
					google: {
						clientId: env.GOOGLE_CLIENT_ID,
						clientSecret: env.GOOGLE_CLIENT_SECRET,
						redirectURI: oauthRedirectURI("google"),
					},
				}
			: {}),
	};

	return betterAuth({
		database: drizzleAdapter(database, {
			provider: "pg",
			schema,
		}),
		trustedOrigins: [...corsOrigins, ...desktopOrigins, ...extraTrustedOrigins],
		emailAndPassword: { enabled: true },
		socialProviders,
		account: {
			accountLinking: {
				enabled: true,
				trustedProviders: ["github", "google"],
			},
		},
		secret: env.BETTER_AUTH_SECRET,
		baseURL: env.BETTER_AUTH_URL,
		advanced: {
			defaultCookieAttributes: {
				sameSite: secureCookies ? "none" : "lax",
				secure: secureCookies,
				httpOnly: true,
			},
		},
		plugins: [
			...createPolarPlugins(
				{ ...env, CORS_ORIGIN: primaryOrigin },
				webhookHandlers,
			),
			admin(),
		],
	});
}

export type Session = ReturnType<typeof createAuth>["$Infer"]["Session"];
