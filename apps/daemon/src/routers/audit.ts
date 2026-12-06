import { traceIdSchema } from "@ctxmoor/core";
import { z } from "zod";
import { createServices } from "../services";
import type { DaemonContext } from "../trpc/init";
import { publicProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const queryInput = z
	.object({
		traceId: traceIdSchema.optional(),
		limit: z.number().int().min(1).max(1000).optional(),
	})
	.default({});

const replayInput = z.object({ traceId: traceIdSchema });

function services(ctx: DaemonContext) {
	return ctx.services ?? createServices(ctx.db);
}

export const auditRouter = router({
	query: publicProcedure
		.input(queryInput)
		.query(({ ctx, input }) => guard(() => services(ctx).audit.query(input))),

	/** Chronological replay of one trace, denials included. */
	replay: publicProcedure.input(replayInput).query(({ ctx, input }) =>
		guard(() => ({
			traceId: input.traceId,
			events: services(ctx).audit.replay(input.traceId),
		})),
	),

	/** Redacted evidence package (audit rows + evidence) for offline review. */
	export: publicProcedure
		.input(queryInput)
		.query(({ ctx, input }) =>
			guard(() => services(ctx).audit.exportSnapshot(input)),
		),
});
