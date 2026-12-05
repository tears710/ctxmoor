import { feedback } from "@ctxmoor/db/schema/feedback";
import { TRPCError } from "@trpc/server";
import { and, eq, gte } from "drizzle-orm";
import z from "zod";

import { protectedProcedure, router } from "../index";

const MAX_FEEDBACK_PER_HOUR = 10;

const diagnosticsSchema = z.object({
	surface: z.enum(["web", "desktop"]),
	productVersion: z.string().trim().min(1).max(64),
	protocolVersion: z.number().int().nonnegative().max(10_000),
	platform: z.string().trim().max(120).optional(),
	locale: z.string().trim().max(35).optional(),
	timezone: z.string().trim().max(64).optional(),
	viewport: z.string().trim().max(32).optional(),
	route: z.string().trim().max(300).optional(),
	userAgent: z.string().trim().max(500).optional(),
});

const submitSchema = z.object({
	requestId: z.uuid(),
	category: z.enum(["bug", "idea", "other"]),
	message: z.string().trim().min(10).max(4000),
	contact: z.string().trim().max(320).optional(),
	diagnostics: diagnosticsSchema,
});

export function feedbackIssueId(id: string): string {
	return `FB-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export const feedbackRouter = router({
	submit: protectedProcedure
		.input(submitSchema)
		.mutation(async ({ input, ctx }) => {
			const userId = ctx.session.user.id;
			const owner = and(
				eq(feedback.userId, userId),
				eq(feedback.requestId, input.requestId),
			);

			const existing = await ctx.db
				.select({ id: feedback.id })
				.from(feedback)
				.where(owner)
				.limit(1);
			if (existing[0]) {
				return {
					issueId: feedbackIssueId(existing[0].id),
					deduplicated: true,
				};
			}

			const since = new Date(Date.now() - 60 * 60_000);
			const recent = await ctx.db
				.select({ id: feedback.id })
				.from(feedback)
				.where(and(eq(feedback.userId, userId), gte(feedback.createdAt, since)))
				.limit(MAX_FEEDBACK_PER_HOUR);
			if (recent.length >= MAX_FEEDBACK_PER_HOUR) {
				throw new TRPCError({
					code: "TOO_MANY_REQUESTS",
					message: "Too many feedback submissions. Try again later.",
				});
			}

			const id = crypto.randomUUID();
			const inserted = await ctx.db
				.insert(feedback)
				.values({
					id,
					userId,
					requestId: input.requestId,
					category: input.category,
					message: input.message,
					contact: input.contact?.trim() || null,
					diagnostics: input.diagnostics,
				})
				.onConflictDoNothing({
					target: [feedback.userId, feedback.requestId],
				})
				.returning({ id: feedback.id });

			const stored = inserted[0];
			if (stored) {
				return { issueId: feedbackIssueId(stored.id), deduplicated: false };
			}
			const winner = await ctx.db
				.select({ id: feedback.id })
				.from(feedback)
				.where(owner)
				.limit(1);
			if (!winner[0]) {
				throw new TRPCError({
					code: "INTERNAL_SERVER_ERROR",
					message: "Feedback could not be stored",
				});
			}
			return { issueId: feedbackIssueId(winner[0].id), deduplicated: true };
		}),
});
