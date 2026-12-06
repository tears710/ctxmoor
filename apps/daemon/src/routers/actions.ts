import { actionStatusSchema } from "@ctxmoor/core";
import { z } from "zod";
import {
	decideActionRequest,
	listActionRequests,
} from "../services/action-service";
import { newId } from "../services/ids";
import { domainProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const listInput = z
	.object({
		status: actionStatusSchema.optional(),
		agentId: z.string().min(1).optional(),
		limit: z.number().int().min(1).max(200).optional(),
	})
	.default({});

const decideInput = z.object({
	id: z.string().min(1),
	decision: z.enum(["approved", "denied"]),
	decidedBy: z.string().min(1).max(64).default("owner"),
});

export const actionsRouter = router({
	list: domainProcedure
		.input(listInput)
		.query(({ ctx, input }) => guard(() => listActionRequests(ctx.db, input))),

	/** Owner decision; the queue is the only place G3 requests leave pending. */
	decide: domainProcedure.input(decideInput).mutation(({ ctx, input }) =>
		guard(() => {
			const decided = decideActionRequest(
				ctx.db,
				input.id,
				input.decision,
				input.decidedBy,
			);
			const services = ctx.services;
			if (services) {
				services.audit.record({
					traceId: newId("trace"),
					actor: input.decidedBy,
					kind: "writeback",
					result: input.decision === "approved" ? "ok" : "denied",
					ref: `action.decide:${decided.id}:${input.decision}`,
					requestId: decided.id,
					policy: {
						actionType: decided.actionType,
						riskLevel: decided.riskLevel,
						decision: input.decision,
					},
				});
			}
			return decided;
		}),
	),
});
