import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ActionAdapterRegistry,
	ActionExecutionError,
	executeActionRequest,
} from "../src/services/action-executor";
import {
	createActionRequest,
	decideActionRequest,
} from "../src/services/action-service";
import { createHarness, type Harness, QODER } from "./fixtures/ctx5";

const harnesses: Harness[] = [];
const dirs: string[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) current.close();
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

describe("action execution", () => {
	test("executes an auto-approved file write once and stores the receipt", async () => {
		const h = harness();
		const dir = tempDir("ctxmoor-actions-");
		const request = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "file.write",
				payload: { path: "notes/hello.md", content: "hello action" },
				approval: "auto",
			},
			h.clock.now,
		);
		expect(request.status).toBe("approved");

		const executed = await executeActionRequest(h.db, request.id, {
			env: { CTXMOOR_ACTION_DIR: dir },
			now: h.clock.now,
		});
		expect(executed.status).toBe("executed");
		expect(executed.receipt).toMatchObject({
			kind: "file.write",
			path: "notes/hello.md",
		});
		expect(executed.executedAt).not.toBeNull();
		expect(readFileSync(join(dir, "notes/hello.md"), "utf8")).toBe(
			"hello action",
		);

		const again = await executeActionRequest(h.db, request.id, {
			env: { CTXMOOR_ACTION_DIR: dir },
			now: h.clock.now,
		});
		expect(again.receipt).toEqual(executed.receipt);
	});

	test("a terminal unknown is never retried", async () => {
		const h = harness();
		let calls = 0;
		const adapters: ActionAdapterRegistry = {
			"test.unknown": {
				execute: async () => {
					calls += 1;
					throw new ActionExecutionError("remote state unknown", true);
				},
			},
		};
		const request = createActionRequest(
			h.db,
			{ agentId: QODER, actionType: "test.unknown", approval: "auto" },
			h.clock.now,
		);
		const first = await executeActionRequest(h.db, request.id, {
			adapters,
			now: h.clock.now,
		});
		expect(first.status).toBe("unknown");
		expect(first.executionError).toContain("unknown");
		const second = await executeActionRequest(h.db, request.id, {
			adapters,
			now: h.clock.now,
		});
		expect(second.status).toBe("unknown");
		expect(calls).toBe(1);
	});

	test("idempotent adapters run only once for repeated execution", async () => {
		const h = harness();
		let calls = 0;
		const adapters: ActionAdapterRegistry = {
			"test.echo": {
				execute: async () => {
					calls += 1;
					return { value: calls };
				},
			},
		};
		const request = createActionRequest(
			h.db,
			{ agentId: QODER, actionType: "test.echo", approval: "auto" },
			h.clock.now,
		);
		const first = await executeActionRequest(h.db, request.id, {
			adapters,
			now: h.clock.now,
		});
		const second = await executeActionRequest(h.db, request.id, {
			adapters,
			now: h.clock.now,
		});
		expect(first.status).toBe("executed");
		expect(second.receipt).toEqual({ value: 1 });
		expect(calls).toBe(1);
	});

	test("webhook.post delivers once after approval and stores a receipt", async () => {
		const h = harness();
		const request = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "webhook.post",
				target: "http://127.0.0.1:9/hook",
				payload: { body: { hello: "world" } },
				approval: "auto",
			},
			h.clock.now,
		);
		expect(request.status).toBe("pending");
		decideActionRequest(h.db, request.id, "approved", "owner", h.clock.now);
		let calls = 0;
		const executed = await executeActionRequest(h.db, request.id, {
			env: { CTXMOOR_ACTION_ALLOW_PRIVATE: "1" },
			now: h.clock.now,
			fetchImpl: (async (_url: string, init?: RequestInit) => {
				calls += 1;
				expect(String(init?.body)).toContain('"hello":"world"');
				return new Response("accepted", { status: 202 });
			}) as unknown as typeof fetch,
		});
		expect(executed.status).toBe("executed");
		expect(executed.receipt).toMatchObject({
			kind: "webhook.post",
			status: 202,
			ok: true,
		});
		expect(calls).toBe(1);
	});

	test("webhook rejects private resolution and plain http without the dev flag", async () => {
		const h = harness();
		const privateTarget = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "webhook.post",
				target: "https://hooks.example.com/x",
				payload: { body: {} },
				approval: "auto",
			},
			h.clock.now,
		);
		decideActionRequest(
			h.db,
			privateTarget.id,
			"approved",
			"owner",
			h.clock.now,
		);
		const blocked = await executeActionRequest(h.db, privateTarget.id, {
			now: h.clock.now,
			lookupImpl: (async () => [{ address: "10.0.0.8", family: 4 }]) as never,
			fetchImpl: (async () => new Response()) as unknown as typeof fetch,
		});
		expect(blocked.status).toBe("failed");
		expect(blocked.executionError).toContain("private");

		const httpTarget = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "webhook.post",
				target: "http://example.com/hook",
				payload: { body: {} },
				approval: "auto",
			},
			h.clock.now,
		);
		decideActionRequest(h.db, httpTarget.id, "approved", "owner", h.clock.now);
		const insecure = await executeActionRequest(h.db, httpTarget.id, {
			now: h.clock.now,
			fetchImpl: (async () => new Response()) as unknown as typeof fetch,
		});
		expect(insecure.status).toBe("failed");
		expect(insecure.executionError).toContain("https");
	});

	test("webhook network failure is unknown, not failed", async () => {
		const h = harness();
		const request = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "webhook.post",
				target: "http://127.0.0.1:9/hook",
				payload: { body: {} },
				approval: "auto",
			},
			h.clock.now,
		);
		decideActionRequest(h.db, request.id, "approved", "owner", h.clock.now);
		const result = await executeActionRequest(h.db, request.id, {
			env: { CTXMOOR_ACTION_ALLOW_PRIVATE: "1" },
			now: h.clock.now,
			fetchImpl: (async () => {
				throw new Error("connection reset");
			}) as unknown as typeof fetch,
		});
		expect(result.status).toBe("unknown");
	});

	test("email.send delivers after approval and rejects header injection", async () => {
		const h = harness();
		const request = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "email.send",
				target: "owner@example.com",
				payload: { subject: "ctxmoor report", body: "hello" },
				approval: "auto",
			},
			h.clock.now,
		);
		expect(request.status).toBe("pending");
		decideActionRequest(h.db, request.id, "approved", "owner", h.clock.now);
		let sent: { to: string[]; subject: string; body: string } | null = null;
		const executed = await executeActionRequest(h.db, request.id, {
			now: h.clock.now,
			mailSender: async (message) => {
				sent = message;
				return { code: 0 };
			},
		});
		expect(executed.status).toBe("executed");
		expect(executed.receipt).toMatchObject({
			kind: "email.send",
			recipients: 1,
		});
		expect(sent).toMatchObject({
			to: ["owner@example.com"],
			subject: "ctxmoor report",
			body: "hello",
		});

		const injected = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "email.send",
				target: "owner@example.com",
				payload: { subject: "hello\nBcc: evil@example.com", body: "x" },
				approval: "auto",
			},
			h.clock.now,
		);
		decideActionRequest(h.db, injected.id, "approved", "owner", h.clock.now);
		const blocked = await executeActionRequest(h.db, injected.id, {
			now: h.clock.now,
			mailSender: async () => ({ code: 0 }),
		});
		expect(blocked.status).toBe("failed");
		expect(blocked.executionError).toContain("newline");
	});

	test("email.send takes recipients from target, never payload.to", async () => {
		const h = harness();
		const request = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "email.send",
				target: null,
				payload: {
					to: "owner@example.com",
					subject: "x",
					body: "hello",
				},
				approval: "auto",
			},
			h.clock.now,
		);
		decideActionRequest(h.db, request.id, "approved", "owner", h.clock.now);
		const rejected = await executeActionRequest(h.db, request.id, {
			now: h.clock.now,
			mailSender: async () => {
				throw new Error("mail must not be sent");
			},
		});
		expect(rejected.status).toBe("failed");
		expect(rejected.executionError).toContain("1-5 recipients");
	});

	test("email.send fails clearly without a mail bridge and treats spawn errors as unknown", async () => {
		const h = harness();
		const request = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "email.send",
				target: "owner@example.com",
				payload: { subject: "x", body: "" },
				approval: "auto",
			},
			h.clock.now,
		);
		decideActionRequest(h.db, request.id, "approved", "owner", h.clock.now);
		const unconfigured = await executeActionRequest(h.db, request.id, {
			now: h.clock.now,
			env: {},
		});
		expect(unconfigured.status).toBe("failed");
		expect(unconfigured.executionError).toContain("not configured");

		const second = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "email.send",
				target: "owner@example.com",
				payload: { subject: "y", body: "" },
				approval: "auto",
			},
			h.clock.now,
		);
		decideActionRequest(h.db, second.id, "approved", "owner", h.clock.now);
		const unknown = await executeActionRequest(h.db, second.id, {
			now: h.clock.now,
			mailSender: async () => {
				throw new Error("spawn failed");
			},
		});
		expect(unknown.status).toBe("unknown");
	});

	test("pending, unsupported and escaping actions never run", async () => {
		const h = harness();
		const dir = tempDir("ctxmoor-actions-deny-");
		const pending = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "delete.remote",
				targetScope: "external",
				approval: "always",
			},
			h.clock.now,
		);
		expect(pending.status).toBe("pending");
		await expect(
			executeActionRequest(h.db, pending.id, { now: h.clock.now }),
		).rejects.toThrow("approved");

		const unsupported = createActionRequest(
			h.db,
			{ agentId: QODER, actionType: "no.adapter", approval: "auto" },
			h.clock.now,
		);
		const failed = await executeActionRequest(h.db, unsupported.id, {
			now: h.clock.now,
		});
		expect(failed.status).toBe("failed");
		expect(failed.executionError).toContain("unsupported");

		const escaping = createActionRequest(
			h.db,
			{
				agentId: QODER,
				actionType: "file.write",
				payload: { path: "../escape.md", content: "no" },
				approval: "auto",
			},
			h.clock.now,
		);
		const escaped = await executeActionRequest(h.db, escaping.id, {
			env: { CTXMOOR_ACTION_DIR: dir },
			now: h.clock.now,
		});
		expect(escaped.status).toBe("failed");
		expect(escaped.executionError).toContain("sandbox");
	});
});
