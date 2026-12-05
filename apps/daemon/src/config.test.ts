import { describe, expect, test } from "bun:test";
import { resolveDaemonConfig } from "./config";

describe("daemon configuration", () => {
	test("defaults to loopback without requiring cloud or credential configuration", () => {
		const config = resolveDaemonConfig({});
		expect(config.hostname).toBe("127.0.0.1");
		expect(config.port).toBe(8787);
		expect(config.databasePath.endsWith("/.ctxmoor/ctxmoor.db")).toBe(true);
	});

	test("accepts an explicit test database and ephemeral port", () => {
		expect(
			resolveDaemonConfig({
				NODE_ENV: "test",
				CTXMOOR_DAEMON_PORT: "0",
				CTXMOOR_DAEMON_DATABASE_PATH: ":memory:",
			}),
		).toMatchObject({ port: 0, databasePath: ":memory:", environment: "test" });
	});

	test("rejects non-loopback hosts", () => {
		for (const hostname of ["0.0.0.0", "::", "localhost", "example.invalid"]) {
			expect(() =>
				resolveDaemonConfig({ CTXMOOR_DAEMON_HOST: hostname }),
			).toThrow();
		}
	});

	test("rejects invalid ports and empty database paths", () => {
		for (const port of ["-1", "65536", "1.5", "invalid"]) {
			expect(() =>
				resolveDaemonConfig({ CTXMOOR_DAEMON_PORT: port }),
			).toThrow();
		}
		expect(() =>
			resolveDaemonConfig({ CTXMOOR_DAEMON_DATABASE_PATH: "" }),
		).toThrow();
		expect(() => resolveDaemonConfig({ NODE_ENV: "invalid" })).toThrow();
	});
});
