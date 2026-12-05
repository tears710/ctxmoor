import { describe, expect, test } from "bun:test";
import type { Database } from "@ctxmoor/db";
import { aiRequest } from "@ctxmoor/db/schema/ai-request";
import { user } from "@ctxmoor/db/schema/auth";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import {
	AI_REQUEST_TIMEOUT_MS,
	releaseAIRequest,
	reserveAIRequest,
} from "./ai-quota";

function quotaDatabase(daily: number, active: number) {
	const calls: string[] = [];
	const writes: Record<string, unknown>[] = [];
	const filters: SQL[] = [];
	const tx = {
		select: () => ({
			from: (table: unknown) => ({
				where: (condition: SQL) => {
					filters.push(condition);
					if (table === user)
						return {
							for: async (mode: string) => {
								calls.push(`lock:${mode}`);
								return [{ id: "user-a" }];
							},
						};
					calls.push("usage");
					return Promise.resolve([{ daily, active }]);
				},
			}),
		}),
		insert: (table: unknown) => ({
			values: async (value: Record<string, unknown>) => {
				expect(table).toBe(aiRequest);
				calls.push("insert");
				writes.push(value);
			},
		}),
	};
	const database = {
		transaction: async (run: (transaction: typeof tx) => Promise<unknown>) =>
			run(tx),
		update: (table: unknown) => ({
			set: (value: Record<string, unknown>) => ({
				where: async (condition: SQL) => {
					expect(table).toBe(aiRequest);
					writes.push(value);
					filters.push(condition);
				},
			}),
		}),
	} as unknown as Database;
	return { database, calls, writes, filters };
}

describe("persistent AI quota", () => {
	test("locks the authenticated user before checking and reserving quota", async () => {
		const { database, calls, writes, filters } = quotaDatabase(49, 1);
		const now = new Date("2026-12-05T12:30:00Z");
		const reservation = await reserveAIRequest(database, "user-a", now);
		expect(reservation.allowed).toBe(true);
		expect(calls).toEqual(["lock:update", "usage", "insert"]);
		expect(writes[0]?.userId).toBe("user-a");
		expect(writes[0]?.createdAt).toEqual(now);
		expect(writes[0]?.expiresAt).toEqual(
			new Date(now.getTime() + AI_REQUEST_TIMEOUT_MS + 30_000),
		);
		const query = new PgDialect().sqlToQuery(filters[1]!);
		expect(query.params).toContain("user-a");
		expect(query.params).toContainEqual(
			new Date("2026-12-05T00:00:00Z").toISOString(),
		);
		expect(query.sql).toContain('"finished_at" is null');
	});

	test("rejects the daily limit without writing and retries at UTC midnight", async () => {
		const { database, writes } = quotaDatabase(50, 0);
		expect(
			await reserveAIRequest(
				database,
				"user-a",
				new Date("2026-12-05T23:59:00Z"),
			),
		).toEqual({
			allowed: false,
			retryAfter: 60,
			message: "Daily AI request limit reached",
		});
		expect(writes).toHaveLength(0);
	});

	test("rejects two live requests without writing", async () => {
		const { database, writes } = quotaDatabase(10, 2);
		expect((await reserveAIRequest(database, "user-a")).allowed).toBe(false);
		expect(writes).toHaveLength(0);
	});

	test("completed and expired leases do not block a new reservation", async () => {
		const { database } = quotaDatabase(10, 0);
		expect((await reserveAIRequest(database, "user-a")).allowed).toBe(true);
	});

	test("release updates only the reserved request", async () => {
		const { database, writes, filters } = quotaDatabase(0, 0);
		await releaseAIRequest(database, "request-a");
		expect(writes[0]?.finishedAt).toBeInstanceOf(Date);
		expect(new PgDialect().sqlToQuery(filters[0]!).params).toEqual([
			"request-a",
		]);
	});
});
