import { describe, expect, test } from "bun:test";
import type { Session } from "@ctxmoor/auth";
import type { Database } from "@ctxmoor/db";
import type { SQL } from "drizzle-orm";

import { feedbackRouter } from "./feedback";

const requestId = "6f9619ff-8b86-4d01-b42d-00cf4fc964ff";

const diagnostics = {
	surface: "desktop" as const,
	productVersion: "0.1.0",
	protocolVersion: 1,
	platform: "MacIntel",
	locale: "zh-CN",
	timezone: "Asia/Shanghai",
	viewport: "1440x900",
	route: "/ai",
	userAgent: "ctxmoor-test",
};

type Row = { id: string };

function caller(
	userId: string | null,
	setup: {
		selects?: Row[][];
		inserted?: Row[];
		onInsert?: (value: Record<string, unknown>) => void;
	} = {},
) {
	const filters: SQL[] = [];
	const selects = [...(setup.selects ?? [])];
	const inserted: Record<string, unknown>[] = [];
	const db = {
		select: () => ({
			from: () => ({
				where: (condition: SQL) => ({
					limit: async () => {
						filters.push(condition);
						return selects.shift() ?? [];
					},
				}),
			}),
		}),
		insert: () => ({
			values: (value: Record<string, unknown>) => ({
				onConflictDoNothing: () => ({
					returning: async () => {
						inserted.push(value);
						setup.onInsert?.(value);
						return setup.inserted ?? [{ id: value.id as string }];
					},
				}),
			}),
		}),
	} as unknown as Database;
	const session = userId
		? ({ user: { id: userId }, session: { id: "session-a" } } as Session)
		: null;
	return {
		api: feedbackRouter.createCaller({ db, session }),
		filters,
		inserted,
	};
}

const validInput = {
	requestId,
	category: "bug" as const,
	message: "  The update card never closes after install.  ",
	contact: "  user@example.com  ",
	diagnostics,
};

describe("Feedback submission", () => {
	test("rejects anonymous callers before accessing the database", async () => {
		const { api, filters, inserted } = caller(null);
		await expect(api.submit(validInput)).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
		expect(filters).toHaveLength(0);
		expect(inserted).toHaveLength(0);
	});

	test("stores the session owner with trimmed content and returns an issue ID", async () => {
		const { api, inserted } = caller("user-a", {
			selects: [[], []],
		});
		const result = await api.submit(validInput);
		expect(result).toEqual({
			issueId: expect.stringMatching(/^FB-[0-9A-F]{8}$/),
			deduplicated: false,
		});
		expect(inserted).toHaveLength(1);
		const [row = {}] = inserted;
		expect(row.userId).toBe("user-a");
		expect(row.requestId).toBe(requestId);
		expect(row.message).toBe("The update card never closes after install.");
		expect(row.contact).toBe("user@example.com");
		expect(row.diagnostics).toEqual(diagnostics);
	});

	test("returns the existing issue for a repeated request ID", async () => {
		const existingId = "11111111-2222-4333-8444-555555555555";
		const { api, inserted } = caller("user-a", {
			selects: [[{ id: existingId }]],
		});
		const result = await api.submit(validInput);
		expect(result).toEqual({ issueId: "FB-11111111", deduplicated: true });
		expect(inserted).toHaveLength(0);
	});

	test("resolves a concurrent duplicate after the unique index rejects the insert", async () => {
		const winnerId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
		const { api } = caller("user-a", {
			selects: [[], [], [{ id: winnerId }]],
			inserted: [],
		});
		const result = await api.submit(validInput);
		expect(result).toEqual({ issueId: "FB-AAAAAAAA", deduplicated: true });
	});

	test("fails loudly when the race winner cannot be read back", async () => {
		const { api } = caller("user-a", {
			selects: [[], [], []],
			inserted: [],
		});
		await expect(api.submit(validInput)).rejects.toMatchObject({
			code: "INTERNAL_SERVER_ERROR",
		});
	});

	test("rate limits after ten submissions in an hour", async () => {
		const recent = Array.from({ length: 10 }, (_, index) => ({
			id: `row-${index}`,
		}));
		const { api, inserted } = caller("user-a", {
			selects: [[], recent],
		});
		await expect(api.submit(validInput)).rejects.toMatchObject({
			code: "TOO_MANY_REQUESTS",
		});
		expect(inserted).toHaveLength(0);
	});

	test("rejects short messages, invalid request IDs and unknown categories", async () => {
		const { api } = caller("user-a");
		await expect(
			api.submit({ ...validInput, message: "too short" }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(
			api.submit({ ...validInput, requestId: "not-a-uuid" }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(
			api.submit({ ...validInput, category: "praise" as "bug" }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	test("drops a blank contact instead of storing an empty string", async () => {
		const { api, inserted } = caller("user-a", { selects: [[], []] });
		await api.submit({ ...validInput, contact: "   " });
		expect(inserted[0]?.contact).toBeNull();
	});
});
