import { describe, expect, test } from "bun:test";

import {
	enqueueFeedback,
	flushFeedbackOutbox,
	pendingFeedbackCount,
	readFeedbackQueue,
	removeQueuedFeedback,
} from "./outbox";
import type { QueuedFeedback } from "./types";

const KEY = "ctxmoor.feedback.outbox";

function storage() {
	const data = new Map<string, string>();
	return {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
	};
}

function entry(requestId: string, userId = "user-a", at = 0): QueuedFeedback {
	return {
		userId,
		requestId,
		category: "bug",
		message: "Something went wrong in the updater.",
		diagnostics: {
			surface: "web",
			productVersion: "0.1.0",
			protocolVersion: 1,
		},
		queuedAt: at,
	};
}

describe("feedback outbox", () => {
	test("reads an empty or malformed queue as empty", () => {
		const store = storage();
		expect(readFeedbackQueue(store)).toEqual([]);
		store.setItem(KEY, "{not json");
		expect(readFeedbackQueue(store)).toEqual([]);
		store.setItem(KEY, JSON.stringify([{ requestId: 1 }]));
		expect(readFeedbackQueue(store)).toEqual([]);
	});

	test("deduplicates by request ID and keeps the newest ten", () => {
		const store = storage();
		for (let index = 0; index < 12; index += 1) {
			enqueueFeedback(entry(`request-${index}`, "user-a", index), store);
		}
		enqueueFeedback(entry("request-5", "user-a", 99), store);
		const queue = readFeedbackQueue(store);
		expect(queue).toHaveLength(10);
		expect(queue.map((item) => item.requestId)).toEqual([
			"request-2",
			"request-3",
			"request-4",
			"request-6",
			"request-7",
			"request-8",
			"request-9",
			"request-10",
			"request-11",
			"request-5",
		]);
		expect(queue.at(-1)?.requestId).toBe("request-5");
	});

	test("counts and removes entries per user", () => {
		const store = storage();
		enqueueFeedback(entry("a-1", "user-a"), store);
		enqueueFeedback(entry("a-2", "user-a"), store);
		enqueueFeedback(entry("b-1", "user-b"), store);
		expect(pendingFeedbackCount("user-a", store)).toBe(2);
		removeQueuedFeedback("a-1", store);
		expect(pendingFeedbackCount("user-a", store)).toBe(1);
		expect(pendingFeedbackCount("user-b", store)).toBe(1);
	});

	test("sends only the current user's entries and removes them", async () => {
		const store = storage();
		enqueueFeedback(entry("a-1", "user-a"), store);
		enqueueFeedback(entry("a-2", "user-a"), store);
		enqueueFeedback(entry("b-1", "user-b"), store);
		const sent: string[] = [];
		const result = await flushFeedbackOutbox({
			userId: "user-a",
			storage: store,
			send: async (submission) => {
				sent.push(submission.requestId);
			},
		});
		expect(sent.sort()).toEqual(["a-1", "a-2"]);
		expect(result).toMatchObject({ sent: 2, dropped: 0, remaining: 0 });
		expect(readFeedbackQueue(store).map((item) => item.requestId)).toEqual([
			"b-1",
		]);
	});

	test("stops at a retryable failure and keeps the remaining entries", async () => {
		const store = storage();
		enqueueFeedback(entry("a-1", "user-a", 1), store);
		enqueueFeedback(entry("a-2", "user-a", 2), store);
		const result = await flushFeedbackOutbox({
			userId: "user-a",
			storage: store,
			send: async () => {
				throw new TypeError("fetch failed");
			},
		});
		expect(result).toMatchObject({ sent: 0, dropped: 0, remaining: 2 });
	});

	test("drops entries the server rejects as invalid and continues", async () => {
		const store = storage();
		enqueueFeedback(entry("a-1", "user-a", 1), store);
		enqueueFeedback(entry("a-2", "user-a", 2), store);
		const sent: string[] = [];
		const result = await flushFeedbackOutbox({
			userId: "user-a",
			storage: store,
			send: async (submission) => {
				if (submission.requestId === "a-1") {
					throw new Error("BAD_REQUEST");
				}
				sent.push(submission.requestId);
			},
		});
		expect(result).toMatchObject({ sent: 1, dropped: 1, remaining: 0 });
		expect(sent).toEqual(["a-2"]);
	});

	test("stops without sending when the account changed mid-flush", async () => {
		const store = storage();
		enqueueFeedback(entry("a-1", "user-a"), store);
		const sent: string[] = [];
		const result = await flushFeedbackOutbox({
			userId: "user-a",
			storage: store,
			getUserId: async () => "user-b",
			send: async (submission) => {
				sent.push(submission.requestId);
			},
		});
		expect(sent).toEqual([]);
		expect(result.stoppedByAccountSwitch).toBe(true);
		expect(pendingFeedbackCount("user-a", store)).toBe(1);
	});
});
