import { actionStatusSchema } from "@ctxmoor/core";
import { z } from "zod";
import { executeActionRequest } from "../services/action-executor";
import {
	type ActionRequestDto,
	decideActionRequest,
	listActionRequests,
} from "../services/action-service";
import { newId } from "../services/ids";
import { type DaemonContext, domainProcedure, router } from "../trpc/init";
import { guard, guardAsync } from "./errors";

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
		guardAsync(async () => {
			const decided = decideActionRequest(
				ctx.db,
				input.id,
				input.decision,
				input.decidedBy,
			);
			recordDecisionAudit(ctx, decided, input.decision, input.decidedBy);
			if (input.decision !== "approved") {
				return decided;
			}
			return runExecution(ctx, input.id);
		}),
	),

	/** Manual execution for an already approved request (idempotent). */
	execute: domainProcedure
		.input(z.object({ id: z.string().min(1) }))
		.mutation(({ ctx, input }) =>
			guardAsync(() => runExecution(ctx, input.id)),
		),
});

function recordDecisionAudit(
	ctx: DaemonContext,
	decided: ActionRequestDto,
	decision: "approved" | "denied",
	decidedBy: string,
): void {
	const audit = ctx.services?.audit;
	if (!audit) return;
	audit.record({
		traceId: newId("trace"),
		actor: decidedBy,
		kind: "writeback",
		result: decision === "approved" ? "ok" : "denied",
		ref: `action.decide:${decided.id}:${decision}`,
		requestId: decided.id,
		policy: {
			actionType: decided.actionType,
			riskLevel: decided.riskLevel,
			decision,
		},
	});
}

async function runExecution(
	ctx: DaemonContext,
	requestId: string,
): Promise<ActionRequestDto> {
	const executed = await executeActionRequest(ctx.db, requestId);
	const audit = ctx.services?.audit;
	if (audit) {
		audit.record({
			traceId: newId("trace"),
			actor: "system:action-executor",
			kind: "writeback",
			result: executed.status === "executed" ? "ok" : "error",
			ref: `action.execute:${executed.id}:${executed.status}`,
			requestId: executed.id,
			policy: {
				actionType: executed.actionType,
				riskLevel: executed.riskLevel,
				status: executed.status,
				error: executed.executionError,
			},
		});
	}
	return executed;
}
