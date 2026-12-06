import { scopesSchema } from "@ctxmoor/core";
import { z } from "zod";
import { createServices, type Services } from "../services";
import { TwinService } from "../services/twin-service";
import { type DaemonContext, domainProcedure, router } from "../trpc/init";

const createInput = z.object({
	name: z.string().min(1).max(80),
	persona: z.string().max(4000).optional(),
	packId: z.string().min(1),
	scopes: scopesSchema.optional(),
	grantIds: z.array(z.string().min(1)).optional(),
});

const idInput = z.object({ id: z.string().min(1) });

function services(ctx: DaemonContext): Services {
	return ctx.services ?? createServices(ctx.db);
}

function twinService(ctx: DaemonContext): TwinService {
	return new TwinService({ db: ctx.db, compiler: services(ctx).compiler });
}

export const twinsRouter = router({
	list: domainProcedure.query(({ ctx }) => twinService(ctx).list()),

	get: domainProcedure.input(idInput).query(({ ctx, input }) => {
		const twin = twinService(ctx).get(input.id);
		return {
			id: twin.id,
			name: twin.name,
			persona: twin.persona,
			packId: twin.packId,
			status: twin.status,
		};
	}),

	create: domainProcedure
		.input(createInput)
		.mutation(({ ctx, input }) => twinService(ctx).create(input)),

	pause: domainProcedure
		.input(idInput)
		.mutation(({ ctx, input }) =>
			twinService(ctx).setStatus(input.id, "paused"),
		),

	resume: domainProcedure
		.input(idInput)
		.mutation(({ ctx, input }) =>
			twinService(ctx).setStatus(input.id, "active"),
		),

	/** Dry-run resolution for the console; the MCP path uses context.pack. */
	resolve: domainProcedure
		.input(idInput.extend({ agentId: z.string().min(1) }))
		.query(({ ctx, input }) => {
			const resolved = twinService(ctx).resolve(input.id, input.agentId);
			return {
				twinId: resolved.twin.id,
				name: resolved.twin.name,
				persona: resolved.twin.persona,
				packId: resolved.pack.id,
				scopes: resolved.scopes,
				grantIds: resolved.grantIds,
				capabilities: resolved.capabilities,
				estimatedTokens: resolved.summary.estimatedTokens,
				tokenBudget: resolved.summary.tokenBudget,
			};
		}),
});
