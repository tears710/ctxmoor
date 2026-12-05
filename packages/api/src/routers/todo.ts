import { todo } from "@ctxmoor/db/schema/todo";
import { and, eq } from "drizzle-orm";
import z from "zod";

import { protectedProcedure, router } from "../index";

export const todoRouter = router({
	getAll: protectedProcedure.query(async ({ ctx }) => {
		return await ctx.db
			.select()
			.from(todo)
			.where(eq(todo.userId, ctx.session.user.id));
	}),

	create: protectedProcedure
		.input(z.object({ text: z.string().trim().min(1).max(1000) }))
		.mutation(async ({ input, ctx }) => {
			return await ctx.db.insert(todo).values({
				text: input.text,
				userId: ctx.session.user.id,
			});
		}),

	toggle: protectedProcedure
		.input(
			z.object({ id: z.number().int().positive(), completed: z.boolean() }),
		)
		.mutation(async ({ input, ctx }) => {
			return await ctx.db
				.update(todo)
				.set({ completed: input.completed })
				.where(
					and(eq(todo.id, input.id), eq(todo.userId, ctx.session.user.id)),
				);
		}),

	delete: protectedProcedure
		.input(z.object({ id: z.number().int().positive() }))
		.mutation(async ({ input, ctx }) => {
			return await ctx.db
				.delete(todo)
				.where(
					and(eq(todo.id, input.id), eq(todo.userId, ctx.session.user.id)),
				);
		}),
});
