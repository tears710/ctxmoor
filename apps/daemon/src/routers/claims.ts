import { z } from "zod";
import { createServices } from "../services";
import type { DaemonContext } from "../trpc/init";
import { domainProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const claimIdInput = z.object({ id: z.string().min(1) });

const claimStatus = z.enum([
	"candidate",
	"approved",
	"rejected",
	"superseded",
	"stale",
]);

function services(ctx: DaemonContext) {
	return ctx.services ?? createServices(ctx.db, { cipher: ctx.contentCipher });
}

export const claimsRouter = router({
	/** Extract declared claims from ingested memory/knowledge JSON documents. */
	derive: domainProcedure
		.input(z.object({ sourceId: z.string().min(1).optional() }).optional())
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).claims.derive(input ?? {})),
		),

	list: domainProcedure
		.input(
			z
				.object({
					status: claimStatus.optional(),
					scopeKey: z.string().min(1).optional(),
					subject: z.string().min(1).optional(),
					limit: z.number().int().min(1).max(1000).optional(),
				})
				.optional(),
		)
		.query(({ ctx, input }) => guard(() => services(ctx).claims.list(input))),

	get: domainProcedure
		.input(claimIdInput)
		.query(({ ctx, input }) => guard(() => services(ctx).claims.get(input.id))),

	/** Near-duplicate pairs; merges stay owner-confirmed. */
	similar: domainProcedure
		.input(
			z
				.object({
					scopeKey: z.string().min(1).optional(),
					threshold: z.number().min(0.5).max(1).optional(),
					limit: z.number().int().min(1).max(200).optional(),
				})
				.optional(),
		)
		.query(({ ctx, input }) =>
			guard(() => services(ctx).claims.similar(input)),
		),

	/** Same subject/predicate/scope with different statements. */
	conflicts: domainProcedure
		.input(z.object({ scopeKey: z.string().min(1).optional() }).optional())
		.query(({ ctx, input }) =>
			guard(() => services(ctx).claims.conflicts(input)),
		),

	merge: domainProcedure
		.input(
			z.object({
				targetId: z.string().min(1),
				sourceId: z.string().min(1),
			}),
		)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).claims.merge(input.targetId, input.sourceId)),
		),

	approve: domainProcedure
		.input(
			claimIdInput.extend({
				supersedesId: z.string().min(1).nullable().optional(),
				note: z.string().max(500).nullable().optional(),
			}),
		)
		.mutation(({ ctx, input }) =>
			guard(() =>
				services(ctx).claims.approve(input.id, {
					supersedesId: input.supersedesId,
					note: input.note,
				}),
			),
		),

	reject: domainProcedure
		.input(
			claimIdInput.extend({ note: z.string().max(500).nullable().optional() }),
		)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).claims.reject(input.id, { note: input.note })),
		),

	retract: domainProcedure
		.input(
			claimIdInput.extend({ note: z.string().max(500).nullable().optional() }),
		)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).claims.retract(input.id, { note: input.note })),
		),

	reopen: domainProcedure
		.input(claimIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).claims.reopen(input.id)),
		),
});
