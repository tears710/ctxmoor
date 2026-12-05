import { describe, expect, mock, test } from "bun:test";
import { spawnSync } from "node:child_process";
import type { Session } from "@ctxmoor/auth";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { initLogger } from "evlog";
import { type EvlogVariables, evlog } from "evlog/hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { AI_MAX_BODY_BYTES, aiRequestSchema, createAIHandler } from "./ai";
import { AI_MAX_OUTPUT_TOKENS } from "./ai-quota";

initLogger({ env: { service: "ai-tests" }, silent: true });

const session = {
	user: { id: "user-a" },
	session: { id: "session-a" },
} as Session;
const body = {
	messages: [
		{ id: "message-a", role: "user", parts: [{ type: "text", text: "Hello" }] },
	],
};
const usage = {
	inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
	outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function createApp(
	overrides: Partial<Parameters<typeof createAIHandler>[0]> = {},
) {
	const model = new MockLanguageModelV4({
		doStream: {
			stream: simulateReadableStream({
				initialDelayInMs: null,
				chunkDelayInMs: null,
				chunks: [
					{ type: "stream-start", warnings: [] },
					{ type: "text-start", id: "text-a" },
					{ type: "text-delta", id: "text-a", delta: "Hello back" },
					{ type: "text-end", id: "text-a" },
					{
						type: "finish",
						usage,
						finishReason: { unified: "stop", raw: "stop" },
					},
				],
			}),
		},
	});
	const reserveRequest = mock(async () => ({
		allowed: true as const,
		id: "request-a",
	}));
	const releaseRequest = mock(async () => {});
	const options = {
		getSession: async () => session,
		model,
		trustedOrigins: ["http://localhost:3001"],
		reserveRequest,
		releaseRequest,
		...overrides,
	};
	const app = new Hono<EvlogVariables>();
	app.use(evlog({ drain: async () => {} }));
	app.post(
		"/api/ai",
		bodyLimit({ maxSize: AI_MAX_BODY_BYTES }),
		createAIHandler(options),
	);
	return { app, model, reserveRequest, releaseRequest };
}

function request(
	app: Hono<EvlogVariables>,
	payload: unknown = body,
	headers: Record<string, string> = {},
) {
	return app.request("/api/ai", {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body: JSON.stringify(payload),
	});
}

describe("AI request boundaries", () => {
	test("anonymous calls never reserve quota or invoke the model", async () => {
		const { app, model, reserveRequest } = createApp({
			getSession: async () => null,
		});
		expect((await request(app)).status).toBe(401);
		expect(reserveRequest).not.toHaveBeenCalled();
		expect(model.doStreamCalls).toHaveLength(0);
	});

	test("rejects untrusted origins and non-JSON requests", async () => {
		const { app, reserveRequest } = createApp();
		expect(
			(await request(app, body, { origin: "https://untrusted.example" }))
				.status,
		).toBe(403);
		expect(
			(await request(app, body, { "content-type": "text/plain" })).status,
		).toBe(415);
		expect(reserveRequest).not.toHaveBeenCalled();
	});

	test("rejects malformed JSON and oversized requests", async () => {
		const { app } = createApp();
		expect(
			(
				await app.request("/api/ai", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: "{",
				})
			).status,
		).toBe(400);
		expect(
			(await request(app, { padding: "x".repeat(AI_MAX_BODY_BYTES) })).status,
		).toBe(413);
	});

	test("rejects remote attachments without calling a model", async () => {
		const { app, model, reserveRequest } = createApp();
		for (const url of [
			"http://public.example/file",
			"https://public.example/file",
			"http://127.0.0.1/file",
		]) {
			const payload = {
				messages: [
					{
						id: "file-a",
						role: "user",
						parts: [{ type: "file", mediaType: "image/png", url }],
					},
				],
			};
			expect((await request(app, payload)).status).toBe(400);
		}
		expect(reserveRequest).not.toHaveBeenCalled();
		expect(model.doStreamCalls).toHaveLength(0);
	});

	test("accepts inline files and bounds total conversation text", () => {
		expect(
			aiRequestSchema.safeParse({
				messages: [
					{
						id: "file-a",
						role: "user",
						parts: [
							{
								type: "file",
								mediaType: "image/png",
								url: "data:image/png;base64,aGVsbG8=",
							},
						],
					},
				],
			}).success,
		).toBe(true);
		expect(
			aiRequestSchema.safeParse({
				messages: [
					{
						id: "large-a",
						role: "user",
						parts: [
							{ type: "text", text: "x".repeat(20_000) },
							{ type: "text", text: "x" },
						],
					},
				],
			}).success,
		).toBe(false);
	});

	test("quota rejection returns retry information and does not invoke the model", async () => {
		const { app, model } = createApp({
			reserveRequest: async () => ({
				allowed: false,
				retryAfter: 60,
				message: "Limit reached",
			}),
		});
		const response = await request(app);
		expect(response.status).toBe(429);
		expect(response.headers.get("retry-after")).toBe("60");
		expect(model.doStreamCalls).toHaveLength(0);
	});

	test("streams successfully with bounded output and releases once", async () => {
		const { app, model, reserveRequest, releaseRequest } = createApp();
		const response = await request(app, body, {
			origin: "http://localhost:3001",
		});
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("Hello back");
		expect(reserveRequest).toHaveBeenCalledWith("user-a");
		expect(releaseRequest).toHaveBeenCalledTimes(1);
		expect(model.doStreamCalls[0]?.maxOutputTokens).toBe(AI_MAX_OUTPUT_TOKENS);
	});

	test("provider errors release the lease and redact backend error details", async () => {
		const model = new MockLanguageModelV4({
			doStream: async () => {
				throw new Error("private provider detail");
			},
		});
		const { app, releaseRequest } = createApp({ model });
		const response = await request(app);
		const output = await response.text();
		expect(output).toContain("AI service unavailable");
		expect(output).not.toContain("private provider detail");
		expect(releaseRequest).toHaveBeenCalledTimes(1);
	});

	test("non-terminal provider errors abort before releasing concurrency", async () => {
		let aborted = false;
		const model = new MockLanguageModelV4({
			doStream: async (options) => {
				options.abortSignal?.addEventListener("abort", () => {
					aborted = true;
				});
				return {
					stream: simulateReadableStream({
						initialDelayInMs: null,
						chunkDelayInMs: null,
						chunks: [
							{ type: "stream-start", warnings: [] },
							{ type: "text-start", id: "text-a" },
							{ type: "text-delta", id: "text-a", delta: "Before error" },
							{
								type: "error",
								error: new Error("non-terminal provider error"),
							},
							{ type: "text-delta", id: "text-a", delta: "After error" },
							{ type: "text-end", id: "text-a" },
							{
								type: "finish",
								usage,
								finishReason: { unified: "stop", raw: "stop" },
							},
						],
					}),
				};
			},
		});
		const releaseRequest = mock(async () => {
			expect(aborted).toBe(true);
		});
		const { app } = createApp({ model, releaseRequest });
		const response = await request(app);
		await response.text();
		expect(aborted).toBe(true);
		expect(releaseRequest).toHaveBeenCalledTimes(1);
	});

	test("client cancellation aborts generation and releases the lease once", async () => {
		let aborted = false;
		const model = new MockLanguageModelV4({
			doStream: async (options) => {
				aborted = Boolean(options.abortSignal?.aborted);
				options.abortSignal?.addEventListener("abort", () => {
					aborted = true;
				});
				return {
					stream: new ReadableStream({
						start(controller) {
							controller.enqueue({ type: "stream-start", warnings: [] });
							controller.enqueue({ type: "text-start", id: "text-a" });
							controller.enqueue({
								type: "text-delta",
								id: "text-a",
								delta: "Partial response",
							});
						},
					}),
				};
			},
		});
		const { app, releaseRequest } = createApp({ model });
		const response = await request(app);
		const reader = response.body?.getReader();
		let output = "";
		while (!output.includes("Partial response")) {
			const chunk = await reader?.read();
			if (!chunk || chunk.done) break;
			output += new TextDecoder().decode(chunk.value);
		}
		await reader?.cancel("Client stopped generation");
		expect(output).toContain("Partial response");
		expect(model.doStreamCalls).toHaveLength(1);
		expect(aborted).toBe(true);
		expect(releaseRequest).toHaveBeenCalledTimes(1);
	});

	test("production entry initializes without devtools and rejects anonymous AI", () => {
		const entry = new URL("./index.ts", import.meta.url).pathname;
		const result = spawnSync(
			process.execPath,
			[
				"-e",
				`import app from ${JSON.stringify(entry)};
				const response = await app.request('/api/ai', {method:'POST',headers:{'content-type':'application/json'},body:'{}'});
				console.log(response.status);
				for (const origin of ['http://localhost:3001', 'http://localhost:3002']) {
					const preflight = await app.request('/api/ai', {method:'OPTIONS', headers:{origin,'access-control-request-method':'POST'}});
					if (preflight.headers.get('access-control-allow-origin') !== origin) throw new Error('CORS origin missing');
				}`,
			],
			{
				env: {
					PATH: process.env.PATH,
					NODE_ENV: "production",
					BETTER_AUTH_SECRET: "offline-test-secret-with-at-least-32-characters",
					BETTER_AUTH_URL: "http://localhost:3000",
					CORS_ORIGIN: "http://localhost:3001,http://localhost:3002",
					DATABASE_URL: "postgresql://test:test@127.0.0.1:1/test",
				},
				timeout: 10_000,
				encoding: "utf8",
			},
		);
		expect(result.status).toBe(0);
		expect(result.stdout).toContain("401");
	});
});
