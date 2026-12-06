import { describe, expect, test } from "bun:test";
import { createAuthProxy } from "./proxy";

function request(input: string, init?: RequestInit) {
	return new Request(`http://127.0.0.1:8787${input}`, init);
}

describe("createAuthProxy", () => {
	test("uses the configured identity request timeout", async () => {
		let receivedSignal: AbortSignal | undefined;
		function setReceivedSignal(init: RequestInit | undefined) {
			receivedSignal = init?.signal ?? undefined;
		}

		const proxy = createAuthProxy("http://127.0.0.1:3003", {
			timeoutMs: 5,
			fetch: async (_input, init) => {
				setReceivedSignal(init);
				return new Response("{}");
			},
		});
		const response = await proxy(request("/api/auth/session"));
		expect(response.status).toBe(200);
		expect(receivedSignal).toBeInstanceOf(AbortSignal);
	});

	test("returns a generic 503 when identity requests abort", async () => {
		let receivedSignal: AbortSignal | undefined;
		function setReceivedSignal(init: RequestInit | undefined) {
			receivedSignal = init?.signal ?? undefined;
		}

		const proxy = createAuthProxy("http://127.0.0.1:3003", {
			timeoutMs: 5,
			fetch: async (_input, init) => {
				setReceivedSignal(init);
				await Bun.sleep(30);
				if (receivedSignal?.aborted) {
					receivedSignal.throwIfAborted();
				}
				return new Response("{}");
			},
		});
		const response = await proxy(request("/api/auth/session"));
		const body = (await response.json()) as { error?: string };
		expect(receivedSignal?.aborted).toBe(true);
		expect(response.status).toBe(503);
		expect(body.error).toBe("Identity service unavailable");
	});
});
