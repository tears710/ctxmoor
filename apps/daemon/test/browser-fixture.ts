import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { createAuthEndpoint } from "../../../packages/auth/node_modules/better-auth/dist/api/index.mjs";
import { getMigrations } from "../../../packages/auth/node_modules/better-auth/dist/db/get-migration.mjs";
// Reuse the already installed library, not @ctxmoor/auth's production config.
// This also works before the daemon's new devDependency symlink is installed.
import { betterAuth } from "../../../packages/auth/node_modules/better-auth/dist/index.mjs";
import type { SecretStore } from "../src/broker/secret-store";
import { startDaemon } from "../src/index";
import type { ScanOptions } from "../src/services/scan";

const HOST = "127.0.0.1";
const AUTH_URL = "http://127.0.0.1:4343";
const DAEMON_URL = "http://127.0.0.1:4344";
const WEB_ORIGINS = ["http://127.0.0.1:4345", "http://localhost:4345"];
const CONFIRMATION_CODE = "synthetic-local-confirmation";
const IDENTITY = {
	name: "Synthetic Browser Owner",
	email: "synthetic-browser-owner@example.test",
	password: "Synthetic-fixture-only-4343!",
};
const HOME = "/synthetic-browser-fixture";
const SCAN_SECRET = "synthetic-scanner-secret-never-persist";
const paths = {
	qoder: `${HOME}/.qoder/settings.json`,
	claude_code: `${HOME}/.claude.json`,
	codex: `${HOME}/.codex/config.json`,
};
const files = new Map(
	Object.entries(paths).map(([kind, path]) => [
		path,
		JSON.stringify({
			version: "synthetic-1.0.0",
			mcpServers: {
				[`synthetic-${kind}-mcp`]: {
					command: "/synthetic-tools/fixture-mcp",
					args: ["synthetic-metadata-only"],
					env: { SYNTHETIC_API_KEY: SCAN_SECRET },
				},
			},
		}),
	]),
);
const directories = new Map([
	[`${HOME}/.qoder/skills`, "synthetic-qoder-notes"],
	[`${HOME}/.claude/skills`, "synthetic-claude-notes"],
	[`${HOME}/.codex/skills`, "synthetic-codex-notes"],
]);
const scan: ScanOptions = {
	homeDirectory: HOME,
	paths,
	async readFile(path) {
		const text = files.get(path);
		if (text === undefined)
			throw Object.assign(new Error("Outside synthetic config whitelist"), {
				code: "ENOENT",
			});
		return text;
	},
	async readDirectory(path) {
		const name = directories.get(path);
		return name === undefined
			? []
			: [{ name, isDirectory: true, isSymbolicLink: false }];
	},
};

class MemorySecretStore implements SecretStore {
	#values = new Map<string, string>();
	#key(service: string, account: string) {
		return JSON.stringify([service, account]);
	}
	async set(service: string, account: string, value: string) {
		this.#values.set(this.#key(service, account), value);
	}
	async get(service: string, account: string) {
		const value = this.#values.get(this.#key(service, account));
		if (value === undefined) throw new Error("Synthetic secret not found");
		return value;
	}
	async remove(service: string, account: string) {
		this.#values.delete(this.#key(service, account));
	}
	clear() {
		this.#values.clear();
	}
}

export async function startBrowserFixture(signal?: AbortSignal) {
	const secretStore = new MemorySecretStore();
	let identityDatabase: Database | undefined;
	let authServer: Bun.Server<undefined> | undefined;
	let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
	let stopping: Promise<void> | undefined;
	const stop = () =>
		(stopping ??= (async () => {
			// Terminate idle/in-flight connections before closing either memory DB.
			const results = await Promise.allSettled([
				(async () => {
					try {
						await daemon?.server.stop(true);
					} finally {
						daemon?.database.$client.close();
					}
				})(),
				(async () => {
					try {
						await authServer?.stop(true);
					} finally {
						identityDatabase?.close();
					}
				})(),
			]);
			secretStore.clear();
			if (results.some((result) => result.status === "rejected"))
				throw new Error("Fixture shutdown failed");
		})());
	let stage = "identity database";
	try {
		signal?.throwIfAborted();
		identityDatabase = new Database(":memory:");
		const auth = betterAuth({
			appName: "Synthetic Browser Fixture",
			baseURL: AUTH_URL,
			basePath: "/api/auth",
			secret: randomBytes(32).toString("hex"),
			database: identityDatabase,
			trustedOrigins: WEB_ORIGINS,
			emailAndPassword: { enabled: true, requireEmailVerification: false },
			socialProviders: {},
			advanced: {
				useSecureCookies: false,
				disableCSRFCheck: false,
				disableOriginCheck: false,
			},
			session: { cookieCache: { enabled: false } },
			telemetry: { enabled: false },
			logger: { disabled: true },
			plugins: [
				{
					id: "synthetic-provider-metadata",
					endpoints: {
						providers: createAuthEndpoint(
							"/providers",
							{ method: "GET" },
							async (ctx) => ctx.json({ providers: [] }),
						),
					},
				},
			],
		});
		stage = "Better Auth schema migration";
		await (await getMigrations(auth.options)).runMigrations();
		await auth.$context;
		signal?.throwIfAborted();
		stage = "auth listen 127.0.0.1:4343";
		authServer = Bun.serve({
			hostname: HOST,
			port: 4343,
			reusePort: false,
			async fetch(request) {
				const url = new URL(request.url);
				if (
					!/^(127\.0\.0\.1|localhost)(?::4343)?$/.test(
						request.headers.get("host") ?? "",
					) ||
					!["127.0.0.1", "localhost"].includes(url.hostname)
				)
					return new Response("Untrusted host", { status: 403 });
				const origin = request.headers.get("origin");
				if (origin !== null && !WEB_ORIGINS.includes(origin))
					return new Response("Untrusted origin", { status: 403 });
				const headers = new Headers({ "Cache-Control": "no-store" });
				if (origin !== null) {
					headers.set("Access-Control-Allow-Origin", origin);
					headers.set("Access-Control-Allow-Credentials", "true");
					headers.set("Vary", "Origin");
				}
				if (request.method === "OPTIONS") {
					headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
					headers.set("Access-Control-Allow-Headers", "Content-Type");
					return new Response(null, { status: 204, headers });
				}
				const response = await auth.handler(request);
				for (const [name, value] of headers) response.headers.set(name, value);
				return response;
			},
			error() {
				return new Response("Synthetic identity request failed", {
					status: 500,
				});
			},
		});
		stage = "daemon listen 127.0.0.1:4344";
		daemon = await startDaemon(
			{
				hostname: HOST,
				port: 4344,
				databasePath: ":memory:",
				environment: "test",
			},
			{
				authURL: AUTH_URL,
				trustedOrigins: WEB_ORIGINS,
				confirmationCode: CONFIRMATION_CODE,
				secretStore,
				scan,
			},
		);
		signal?.throwIfAborted();
		stage = "local readiness checks";
		for (const url of [`${AUTH_URL}/api/auth/ok`, `${DAEMON_URL}/healthz`]) {
			const response = await fetch(url, {
				redirect: "error",
				signal: AbortSignal.timeout(5000),
			});
			if (!response.ok) throw new Error("Readiness check failed");
			await response.arrayBuffer();
		}
		signal?.throwIfAborted();
		return {
			authURL: authServer.url.origin,
			daemonURL: daemon.server.url.origin,
			stop,
		};
	} catch (error) {
		await stop();
		if (signal?.aborted) throw signal.reason;
		// Never serialize SDK errors/requests, session tokens or the random signing key.
		const code = (error as { code?: unknown } | null)?.code;
		throw new Error(
			`Browser fixture failed during ${stage}${code === "EADDRINUSE" ? " (port already in use; no process was killed)" : ""}`,
		);
	}
}

type OwnerStatus = {
	bound: boolean;
	isOwner: boolean;
	requiresConfirmation: boolean;
};
function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(`Fixture probe: ${message}`);
}

/** Local HTTP only; no direct service calls or fabricated session responses. */
async function probe() {
	const origin = WEB_ORIGINS[0]!;
	let cookie = "";
	const request = async (url: string, method = "GET", body?: unknown) => {
		const response = await fetch(url, {
			method,
			redirect: "error",
			signal: AbortSignal.timeout(5000),
			headers: {
				origin,
				...(cookie ? { cookie } : {}),
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		return response;
	};
	const rpc = async <T>(procedure: string, body?: unknown): Promise<T> => {
		const response = await request(
			`${DAEMON_URL}/trpc/${procedure}`,
			body === undefined ? "GET" : "POST",
			body,
		);
		const result = (await response.json()) as { result?: { data: T } };
		check(response.ok && result.result, `${procedure} failed`);
		return result.result.data;
	};
	const anonymous = await request(`${DAEMON_URL}/trpc/owner.status`);
	check(anonymous.status === 401, "anonymous owner access must fail");
	await anonymous.arrayBuffer();
	const signup = await request(
		`${AUTH_URL}/api/auth/sign-up/email`,
		"POST",
		IDENTITY,
	);
	check(signup.ok, "real signup failed");
	const sessionCookie = signup.headers
		.getSetCookie()
		.find((value) => value.startsWith("better-auth.session_token="));
	check(
		sessionCookie &&
			/httponly/i.test(sessionCookie) &&
			!/;\s*secure(?:;|$)/i.test(sessionCookie),
		"expected signed HTTP-only, non-Secure session cookie",
	);
	cookie = sessionCookie.split(";")[0]!;
	await signup.arrayBuffer();
	const sessionResponse = await request(
		`${AUTH_URL}/api/auth/get-session?disableCookieCache=true`,
	);
	const session = (await sessionResponse.json()) as {
		user?: { id: string; email: string };
		session?: { userId: string };
	};
	check(
		sessionResponse.ok &&
			session.user?.email === IDENTITY.email &&
			session.user.id === session.session?.userId,
		"real get-session failed",
	);
	const validCookie = cookie;
	cookie = "better-auth.session_token=synthetic-forged.invalid-signature";
	const forged = await request(`${DAEMON_URL}/trpc/owner.status`);
	check(forged.status === 401, "forged cookie must fail");
	await forged.arrayBuffer();
	cookie = validCookie;
	const before = await rpc<OwnerStatus>("owner.status");
	check(
		!before.bound && !before.isOwner && before.requiresConfirmation,
		"owner must start unbound",
	);
	const wrongCode = await request(`${DAEMON_URL}/trpc/owner.bind`, "POST", {
		code: "synthetic-wrong-confirmation",
	});
	check(wrongCode.status === 403, "wrong confirmation must fail");
	await wrongCode.arrayBuffer();
	const bound = await rpc<OwnerStatus>("owner.bind", {
		code: CONFIRMATION_CODE,
	});
	check(
		bound.bound && bound.isOwner && !bound.requiresConfirmation,
		"real owner binding failed",
	);
	check(
		(await rpc<OwnerStatus>("owner.status")).isOwner,
		"bound owner status failed",
	);
	const scanResult = await rpc<{
		run: {
			status: string;
			agentsFound: number;
			mcpFound: number;
			skillsFound: number;
		};
	}>("scan.start", {});
	check(
		scanResult.run.status === "completed" &&
			scanResult.run.agentsFound === 3 &&
			scanResult.run.mcpFound === 3 &&
			scanResult.run.skillsFound === 3,
		"three-client synthetic scan failed",
	);
	check(
		!JSON.stringify(scanResult).includes(SCAN_SECRET),
		"scanner retained synthetic secret",
	);
	check(
		(await rpc<unknown[]>("grants.list")).length === 0 &&
			(await rpc<unknown[]>("packs.list")).length === 0,
		"fixture must not seed grants/packs",
	);
	const providers = await request(`${AUTH_URL}/api/auth/providers`);
	check(
		providers.ok &&
			JSON.stringify(await providers.json()) === '{"providers":[]}',
		"OAuth providers must be empty",
	);
	const logout = await request(`${DAEMON_URL}/api/auth/sign-out`, "POST", {});
	check(logout.ok, "real proxied logout failed");
	await logout.arrayBuffer();
	const expired = await request(`${DAEMON_URL}/trpc/owner.status`);
	check(expired.status === 401, "revoked session must fail");
	await expired.arrayBuffer();
	cookie = "";
	const login = await request(`${AUTH_URL}/api/auth/sign-in/email`, "POST", {
		email: IDENTITY.email,
		password: IDENTITY.password,
	});
	check(login.ok, "real password login failed");
	const loginCookie = login.headers
		.getSetCookie()
		.find((value) => value.startsWith("better-auth.session_token="));
	check(loginCookie, "login session cookie missing");
	cookie = loginCookie.split(";")[0]!;
	await login.arrayBuffer();
	check(
		(await rpc<OwnerStatus>("owner.status")).isOwner,
		"owner binding must survive real relogin",
	);
}

if (import.meta.main) {
	const controller = new AbortController();
	let fixture: Awaited<ReturnType<typeof startBrowserFixture>> | undefined;
	const shutdown = () => {
		controller.abort();
		void fixture?.stop().catch(() => {
			process.exitCode = 1;
		});
	};
	process.once("SIGINT", shutdown);
	process.once("SIGTERM", shutdown);
	try {
		check(
			process.argv.slice(2).every((argument) => argument === "--probe"),
			"only --probe is supported",
		);
		fixture = await startBrowserFixture(controller.signal);
		console.log(`Auth: ${fixture.authURL}\nDaemon: ${fixture.daemonURL}`);
		console.log(
			`Synthetic signup identity: ${IDENTITY.name} / ${IDENTITY.email} / ${IDENTITY.password}`,
		);
		console.log(
			`Synthetic local confirmation (expires after 5 minutes): ${CONFIRMATION_CODE}`,
		);
		if (process.argv.includes("--probe")) {
			try {
				await probe();
			} finally {
				await fixture.stop();
			}
		}
	} catch (error) {
		if (!controller.signal.aborted) {
			console.error(
				error instanceof Error ? error.message : "Browser fixture failed",
			);
			process.exitCode = 1;
		}
		await fixture?.stop();
	}
}
