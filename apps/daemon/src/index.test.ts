import { describe, expect, test } from "bun:test";
import type { DaemonConfig } from "./config";
import { startDaemon } from "./index";

describe("daemon lifecycle", () => {
	test("starts on loopback with an ephemeral port and stops cleanly", async () => {
		const daemon = await startDaemon({
			hostname: "127.0.0.1",
			port: 0,
			databasePath: ":memory:",
			environment: "test",
		});
		try {
			expect(daemon.server.hostname).toBe("127.0.0.1");
			expect(daemon.server.port).toBeGreaterThan(0);
			const health = await fetch(new URL("/healthz", daemon.server.url));
			expect(health.status).toBe(200);
			const control = await fetch(
				new URL("/trpc/system.status", daemon.server.url),
			);
			expect(control.status).toBe(401);
		} finally {
			await daemon.stop();
		}
		expect(() => daemon.database.$client.query("SELECT 1").get()).toThrow();
		await daemon.stop();
	});

	test("rejects public binding before creating a database or server", async () => {
		await expect(
			startDaemon({
				hostname: "0.0.0.0",
				port: 0,
				databasePath: ":memory:",
				environment: "test",
			} as unknown as DaemonConfig),
		).rejects.toThrow();
	});
});
