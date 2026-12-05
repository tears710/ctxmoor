import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PROTOCOL_VERSION } from "@ctxmoor/core/protocol";
import {
	DAEMON_SCHEMA_VERSION,
	PRODUCT_VERSION,
} from "@ctxmoor/core/version.generated";
import { createDaemonApp, daemonRouter } from "./app";
import { createDatabase, type DaemonDatabase } from "./db";
import { migrateDatabase } from "./db/migrate";

let database: DaemonDatabase;
let app: ReturnType<typeof createDaemonApp>;

beforeEach(async () => {
	database = createDatabase(":memory:");
	await migrateDatabase(database);
	app = createDaemonApp(database);
});
afterEach(() => database.$client.close());

describe("daemon HTTP boundary", () => {
	test("exposes only minimal health metadata without paths or credentials", async () => {
		const response = await app.request("/healthz");
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			service: "ctxmoor-daemon",
			version: PRODUCT_VERSION,
			database: "ready",
		});
		expect(response.headers.get("cache-control")).toBe("no-store");
	});

	test("reports version, protocol and schema for the local database", async () => {
		const response = await app.request("/version");
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			service: "ctxmoor-daemon",
			surface: "daemon",
			productVersion: PRODUCT_VERSION,
			protocolVersion: PROTOCOL_VERSION,
			schemaVersion: DAEMON_SCHEMA_VERSION,
			dbSchemaVersion: DAEMON_SCHEMA_VERSION,
			capabilities: ["system.status"],
		});
	});

	test("control calls reject missing identity, Agent keys and Owner tokens", async () => {
		const cases: Record<string, string>[] = [
			{},
			{ Authorization: "Bearer ctx_agent_synthetic" },
			{ Authorization: "Bearer ctx_owner_synthetic" },
			{ Cookie: "synthetic-session=value" },
		];
		for (const headers of cases) {
			const response = await app.request("/trpc/system.status", { headers });
			expect(response.status).toBe(401);
			const result = await response.json();
			expect(result).toMatchObject({
				error: { data: { code: "UNAUTHORIZED" } },
			});
			expect(JSON.stringify(result)).not.toContain('"stack"');
			expect(JSON.stringify(result)).not.toContain("synthetic");
		}
	});

	test("the tRPC caller also fails closed", async () => {
		await expect(
			daemonRouter.createCaller({ database }).system.status(),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
	});

	test("does not enable Agent MCP or an identity proxy before their contracts are implemented", async () => {
		const mcp = await app.request("/mcp", {
			method: "POST",
			headers: { Authorization: "Bearer ctx_agent_synthetic" },
		});
		expect(mcp.status).toBe(401);
		expect((await app.request("/api/auth/get-session")).status).toBe(503);
	});

	test("rejects DNS-rebinding hosts", async () => {
		const response = await app.request("http://untrusted.invalid/healthz");
		expect(response.status).toBe(403);
	});

	test("limits request bodies before processing", async () => {
		const response = await app.request("/mcp", {
			method: "POST",
			body: "a".repeat(1024 * 1024 + 1),
		});
		expect(response.status).toBe(413);
	});

	test("does not expose internal errors when the database is unavailable", async () => {
		database.$client.close();
		const response = await app.request("/healthz");
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({
			service: "ctxmoor-daemon",
			version: PRODUCT_VERSION,
			database: "unavailable",
		});
	});

	test("unknown paths do not reveal stored assets", async () => {
		expect((await app.request("/credentials")).status).toBe(404);
	});
});
