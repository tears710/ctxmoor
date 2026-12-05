import { describe, expect, test } from "bun:test";
import type { Session } from "@ctxmoor/auth";
import type { Database } from "@ctxmoor/db";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { todoRouter } from "./todo";

function caller(userId: string | null) {
	const filters: SQL[] = [];
	const inserts: Record<string, unknown>[] = [];
	const writes: Record<string, unknown>[] = [];
	const finish = async (condition: SQL) => {
		filters.push(condition);
		return [];
	};
	const db = {
		select: () => ({ from: () => ({ where: finish }) }),
		insert: () => ({
			values: async (value: Record<string, unknown>) => {
				inserts.push(value);
				return [];
			},
		}),
		update: () => ({
			set: (value: Record<string, unknown>) => {
				writes.push(value);
				return { where: finish };
			},
		}),
		delete: () => ({ where: finish }),
	} as unknown as Database;
	const session = userId
		? ({ user: { id: userId }, session: { id: "session-a" } } as Session)
		: null;
	return {
		api: todoRouter.createCaller({ db, session }),
		filters,
		inserts,
		writes,
	};
}

describe("Todo authorization", () => {
	test("all operations reject anonymous callers before accessing the database", async () => {
		const { api, filters, inserts, writes } = caller(null);
		for (const operation of [
			() => api.getAll(),
			() => api.create({ text: "todo" }),
			() => api.toggle({ id: 1, completed: true }),
			() => api.delete({ id: 1 }),
		]) {
			await expect(operation()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		}
		expect(filters).toHaveLength(0);
		expect(inserts).toHaveLength(0);
		expect(writes).toHaveLength(0);
	});

	test("queries require the authenticated owner, hiding unassigned legacy rows", async () => {
		const { api, filters } = caller("user-a");
		await api.getAll();
		const query = new PgDialect().sqlToQuery(filters[0]!);
		expect(query.sql).toContain('"todo"."user_id" =');
		expect(query.params).toEqual(["user-a"]);
	});

	test("new rows use the session owner and ignore an injected owner", async () => {
		const { api, inserts } = caller("user-a");
		await api.create({ text: "  todo  ", userId: "user-b" } as {
			text: string;
		});
		expect(inserts).toEqual([{ text: "todo", userId: "user-a" }]);
	});

	test("updates and deletes require both record ID and authenticated owner", async () => {
		const { api, filters } = caller("user-a");
		await api.toggle({ id: 7, completed: true });
		await api.delete({ id: 8 });
		for (const [index, condition] of filters.entries()) {
			const query = new PgDialect().sqlToQuery(condition);
			expect(query.sql).toContain(" and ");
			expect(query.sql).toContain('"todo"."user_id" =');
			expect(query.params).toEqual([7 + index, "user-a"]);
		}
	});

	test("rejects empty text and invalid record IDs", async () => {
		const { api } = caller("user-a");
		await expect(api.create({ text: " " })).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		await expect(api.delete({ id: -1 })).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		await expect(
			api.toggle({ id: 1.5, completed: true }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});
});
