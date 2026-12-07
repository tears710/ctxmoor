import { z } from "zod";
import {
	evaluatePackVersion,
	evaluationGate,
	listPackEvaluations,
} from "../services/pack-evaluation";
import { domainProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const runInput = z.object({
	versionId: z.string().min(1),
	baselineVersionId: z.string().min(1).optional(),
	minClaims: z.number().int().min(1).max(100).optional(),
});

const listInput = z
	.object({
		packId: z.string().min(1).optional(),
		versionId: z.string().min(1).optional(),
		limit: z.number().int().min(1).max(100).optional(),
	})
	.default({});

export const evaluationsRouter = router({
	run: domainProcedure.input(runInput).mutation(({ ctx, input }) =>
		guard(() =>
			evaluatePackVersion(ctx.db, {
				...input,
				createdBy: ctx.session?.userId ?? "owner",
			}),
		),
	),

	list: domainProcedure
		.input(listInput)
		.query(({ ctx, input }) => guard(() => listPackEvaluations(ctx.db, input))),

	gate: domainProcedure
		.input(z.object({ versionId: z.string().min(1) }))
		.query(({ ctx, input }) =>
			guard(() => evaluationGate(ctx.db, input.versionId)),
		),
});
