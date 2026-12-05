import { TRPCClientError } from "@trpc/client";

import type { FeedbackSubmission, QueuedFeedback } from "./types";

const STORAGE_KEY = "ctxmoor.feedback.outbox";
const MAX_QUEUED = 10;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
	return typeof localStorage === "undefined" ? null : localStorage;
}

export function readFeedbackQueue(
	storage: StorageLike | null = defaultStorage(),
): QueuedFeedback[] {
	if (!storage) return [];
	const raw = storage.getItem(STORAGE_KEY);
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(entry): entry is QueuedFeedback =>
				typeof entry === "object" &&
				entry !== null &&
				typeof entry.requestId === "string" &&
				typeof entry.userId === "string" &&
				typeof entry.queuedAt === "number",
		);
	} catch {
		return [];
	}
}

function writeFeedbackQueue(
	queue: QueuedFeedback[],
	storage: StorageLike | null,
): void {
	storage?.setItem(STORAGE_KEY, JSON.stringify(queue));
}

export function enqueueFeedback(
	entry: QueuedFeedback,
	storage: StorageLike | null = defaultStorage(),
): QueuedFeedback[] {
	const queue = readFeedbackQueue(storage).filter(
		(item) => item.requestId !== entry.requestId,
	);
	queue.push(entry);
	const bounded = queue
		.sort((a, b) => a.queuedAt - b.queuedAt)
		.slice(-MAX_QUEUED);
	writeFeedbackQueue(bounded, storage);
	return bounded;
}

export function removeQueuedFeedback(
	requestId: string,
	storage: StorageLike | null = defaultStorage(),
): QueuedFeedback[] {
	const queue = readFeedbackQueue(storage).filter(
		(item) => item.requestId !== requestId,
	);
	writeFeedbackQueue(queue, storage);
	return queue;
}

export function pendingFeedbackCount(
	userId: string,
	storage: StorageLike | null = defaultStorage(),
): number {
	return readFeedbackQueue(storage).filter((item) => item.userId === userId)
		.length;
}

export function isRetryableFeedbackError(error: unknown): boolean {
	if (error instanceof TRPCClientError) {
		const status = error.data?.httpStatus;
		if (typeof status === "number") return status >= 500;
		return error.data?.code === undefined || error.data.code === "TIMEOUT";
	}
	return error instanceof TypeError;
}

export interface FlushFeedbackOptions {
	userId: string;
	send: (submission: FeedbackSubmission) => Promise<unknown>;
	getUserId?: () => Promise<string | null>;
	storage?: StorageLike | null;
}

export interface FlushFeedbackResult {
	sent: number;
	dropped: number;
	remaining: number;
	stoppedByAccountSwitch: boolean;
}

let flushing = false;

export async function flushFeedbackOutbox({
	userId,
	send,
	getUserId,
	storage = defaultStorage(),
}: FlushFeedbackOptions): Promise<FlushFeedbackResult> {
	const result: FlushFeedbackResult = {
		sent: 0,
		dropped: 0,
		remaining: 0,
		stoppedByAccountSwitch: false,
	};
	if (flushing) {
		result.remaining = pendingFeedbackCount(userId, storage);
		return result;
	}
	flushing = true;
	try {
		const queue = readFeedbackQueue(storage).filter(
			(item) => item.userId === userId,
		);
		for (const item of queue) {
			if (getUserId) {
				const activeUserId = await getUserId();
				if (activeUserId !== userId) {
					result.stoppedByAccountSwitch = true;
					break;
				}
			}
			try {
				await send(item);
				removeQueuedFeedback(item.requestId, storage);
				result.sent += 1;
			} catch (error) {
				if (isRetryableFeedbackError(error)) break;
				removeQueuedFeedback(item.requestId, storage);
				result.dropped += 1;
			}
		}
		result.remaining = pendingFeedbackCount(userId, storage);
		return result;
	} finally {
		flushing = false;
	}
}
