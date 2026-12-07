import { idSchema, PACK_MAX_TTL_SECONDS, scopeSchema } from "@ctxmoor/core";
import { z } from "zod";
import {
	createServices,
	PACK_DEFAULT_TOKEN_BUDGET,
	PACK_DEFAULT_TTL_SECONDS,
	toPackDto,
} from "../services";
import type { DaemonContext } from "../trpc/init";
import { publicProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const nullableId = idSchema.nullable().optional();

const createPackInput = z.object({
	task: z.string().trim().min(1).max(512),
	persona: z.string().trim().min(1).max(128).nullish(),
	templateId: nullableId,
	scopes: z.array(scopeSchema).min(1, "a pack needs at least one scope"),
	capabilityRefs: z.array(idSchema).default([]),
	grantIds: z.array(idSchema).default([]),
	sourceRefs: z.array(idSchema).default([]),
	ttlSeconds: z
		.number()
		.int()
		.min(1)
		.max(PACK_MAX_TTL_SECONDS)
		.default(PACK_DEFAULT_TTL_SECONDS),
	tokenBudget: z.number().int().min(0).default(PACK_DEFAULT_TOKEN_BUDGET),
});

const packIdInput = z.object({ packId: idSchema });

function services(ctx: DaemonContext) {
	return ctx.services ?? createServices(ctx.db);
}

export const packsRouter = router({
	create: publicProcedure.input(createPackInput).mutation(({ ctx, input }) =>
		guard(() => {
			const { compiler } = services(ctx);
			const created = compiler.create(input);
			return toPackDto(compiler.get(created.id));
		}),
	),

	/** Computes the effective grant intersection and token estimate. */
	preview: publicProcedure
		.input(packIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).compiler.preview(input.packId)),
		),

	activate: publicProcedure
		.input(packIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => toPackDto(services(ctx).compiler.activate(input.packId))),
		),

	revoke: publicProcedure
		.input(packIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => toPackDto(services(ctx).compiler.revoke(input.packId))),
		),

	get: publicProcedure
		.input(packIdInput)
		.query(({ ctx, input }) =>
			guard(() => toPackDto(services(ctx).compiler.get(input.packId))),
		),

	/** What one agent would actually receive from this pack (grant intersection). */
	forAgent: publicProcedure
		.input(z.object({ packId: idSchema, agentId: idSchema }))
		.query(({ ctx, input }) =>
			guard(() =>
				services(ctx).compiler.summaryForAgent(
					services(ctx).compiler.get(input.packId),
					input.agentId,
				),
			),
		),
});
