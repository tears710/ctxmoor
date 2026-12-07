import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ActionAdapterRegistry,
	ActionExecutionError,
	executeActionRequest,
} from "../src/services/action-executor";
import { createActionRequest } from "../src/services/action-service";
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
