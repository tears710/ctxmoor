import { z } from "zod";
import {
	decideCitationFeedback,
	listCitationFeedback,
} from "../services/citation-feedback";
import { newId } from "../services/ids";
import { domainProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const listInput = z
	.object({
		packId: z.string().min(1).optional(),
		claimId: z.string().min(1).optional(),
		status: z.enum(["reported", "confirmed", "disputed"]).optional(),
		limit: z.number().int().min(1).max(200).optional(),
	})
	.default({});

const decideInput = z.object({
	id: z.string().min(1),
	decision: z.enum(["confirmed", "disputed"]),
});

export const feedbackRouter = router({
	list: domainProcedure
		.input(listInput)
		.query(({ ctx, input }) =>
			guard(() => listCitationFeedback(ctx.db, input)),
		),

	decide: domainProcedure.input(decideInput).mutation(({ ctx, input }) =>
		guard(() => {
			const decided = decideCitationFeedback(
				ctx.db,
				input.id,
				input.decision,
				ctx.session?.userId ?? "owner",
			);
			const audit = ctx.services?.audit;
			if (audit) {
				audit.record({
					traceId: newId("trace"),
					actor: decided.decidedBy ?? "owner",
					kind: "writeback",
					result: input.decision === "confirmed" ? "ok" : "denied",
					ref: `citation.feedback:${decided.id}:${input.decision}`,
					policy: {
						packId: decided.packId,
						outcome: decided.outcome,
						decision: input.decision,
					},
				});
			}
			return decided;
		}),
	),
});
