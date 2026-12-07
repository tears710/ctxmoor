import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DAEMON_HOST,
	DAEMON_VERSION,
	type DaemonEnv,
	DEFAULT_AUTH_TIMEOUT_MS,
	loadEnv,
} from "../src/daemon-env";
import { type RunningDaemon, startDaemon } from "../src/index";

const SESSION = {
	userId: "human-http-test",
	sessionId: "session-http-test",
	expiresAt: Date.now() + 3_600_000,
};
const OWNER_CODE = "test-owner-code-0123456789";

describe("daemon http surface", () => {
	let dir: string;
	let daemon: RunningDaemon;

	beforeAll(async () => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-http-"));
		const env: DaemonEnv = {
			host: DAEMON_HOST,
			port: 0,
			dbPath: join(dir, "ctxmoor.db"),
			dataDir: dir,
			nodeEnv: "test",
			mcpRateLimitPerMinute: 60,
			authTimeoutMs: DEFAULT_AUTH_TIMEOUT_MS,
			allowedOrigins: [],
			allowedHosts: [],
		};
		daemon = startDaemon(env, {
			verifier: async (headers) =>
				headers.get("cookie")?.includes("session_token") ? SESSION : null,
			confirmationCode: OWNER_CODE,
		});
		const session = await daemon.ownerAuth.resolveSession(
			new Headers({ cookie: "better-auth.session_token=test" }),
		);
		if (!session) throw new Error("test session missing");
		daemon.ownerAuth.bind(session, OWNER_CODE);
	});

	afterAll(() => {
		daemon.stop();
		rmSync(dir, { recursive: true, force: true });
	});

	test("binds loopback only", () => {
		expect(daemon.server.hostname).toBe("127.0.0.1");
		expect(daemon.url.startsWith("http://127.0.0.1:")).toBe(true);
	});

	test("GET /healthz reports version and db state", async () => {
		const response = await fetch(`${daemon.url}/healthz`);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			status: "ok",
			service: "ctxmoor-daemon",
			version: DAEMON_VERSION,
			db: "ok",
		});
	});

	test("tRPC rejects requests without a session cookie", async () => {
		const response = await fetch(`${daemon.url}/trpc/system.ping`, {
			headers: { "content-type": "application/json" },
		});
		expect(response.status).toBe(401);
	});

	test("tRPC system.ping answers through the Hono transport", async () => {
		const response = await fetch(`${daemon.url}/trpc/system.ping`, {
			headers: {
				"content-type": "application/json",
				cookie: "better-auth.session_token=test",
			},
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			result: { data: { ok: boolean; db: string; version: string } };
		};
		expect(body.result.data.ok).toBe(true);
		expect(body.result.data.db).toBe("ok");
		expect(body.result.data.version).toBe(DAEMON_VERSION);
	});

	test("unknown routes return 404", async () => {
		const response = await fetch(`${daemon.url}/nope`);
		expect(response.status).toBe(404);
	});
});

describe("env loading", () => {
	test("defaults to 127.0.0.1:8787 and ~/.ctxmoor", () => {
		const env = loadEnv({});
		expect(env.host).toBe("127.0.0.1");
		expect(env.port).toBe(8787);
		expect(env.dbPath.endsWith(join(".ctxmoor", "ctxmoor.db"))).toBe(true);
	});

	test("honours explicit port and db path", () => {
		const env = loadEnv({
			CTXMOOR_DAEMON_PORT: "9001",
			CTXMOOR_DAEMON_DB_PATH: "/tmp/custom.db",
			CTXMOOR_DAEMON_AUTH_TIMEOUT_MS: "15000",
			NODE_ENV: "test",
		});
		expect(env.port).toBe(9001);
		expect(env.dbPath).toBe("/tmp/custom.db");
		expect(env.nodeEnv).toBe("test");
		expect(env.authTimeoutMs).toBe(15000);
	});

	test("rejects invalid ports and auth timeouts", () => {
		expect(() => loadEnv({ CTXMOOR_DAEMON_PORT: "0" })).toThrow();
		expect(() => loadEnv({ CTXMOOR_DAEMON_PORT: "70000" })).toThrow();
		expect(() => loadEnv({ CTXMOOR_DAEMON_AUTH_TIMEOUT_MS: "999" })).toThrow();
		expect(() =>
			loadEnv({ CTXMOOR_DAEMON_AUTH_TIMEOUT_MS: "121000" }),
		).toThrow();
	});
});
