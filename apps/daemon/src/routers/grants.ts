import {
	capabilityTypeSchema,
	grantModeSchema,
	idSchema,
	nullableTimestampMsSchema,
	scopesSchema,
} from "@ctxmoor/core";
import { z } from "zod";
import {
	diffGrant,
	grantMatrix,
	revokeGrant,
	upsertGrant,
} from "../services/grant-service";
import { domainProcedure, router } from "../trpc/init";

const toolGrantInput = z.object({
	serverId: idSchema,
	toolName: z.string().min(1),
	mode: grantModeSchema,
	scopes: scopesSchema,
	expiresAt: nullableTimestampMsSchema.optional(),
});

const upsertInput = z.object({
	agentId: idSchema,
	capabilityType: capabilityTypeSchema,
	capabilityId: idSchema,
	mode: grantModeSchema,
	scopes: scopesSchema,
	expiresAt: nullableTimestampMsSchema.optional(),
	toolGrants: z.array(toolGrantInput).optional(),
});

const diffInput = z.object({
	agentId: idSchema,
	capabilityType: capabilityTypeSchema,
	capabilityId: idSchema,
	scopes: scopesSchema,
});

const matrixInput = z
	.object({
		agentIds: z.array(idSchema).optional(),
		capabilityType: capabilityTypeSchema.optional(),
	})
	.optional();

export const grantsRouter = router({
	matrix: domainProcedure
		.input(matrixInput)
		.query(({ ctx, input }) => grantMatrix(ctx.db, input ?? {})),

	upsert: domainProcedure
		.input(upsertInput)
		.mutation(({ ctx, input }) => upsertGrant(ctx.db, input)),

	revoke: domainProcedure
		.input(z.object({ id: idSchema }))
		.mutation(({ ctx, input }) => revokeGrant(ctx.db, input.id)),

	diff: domainProcedure
		.input(diffInput)
		.query(({ ctx, input }) => diffGrant(ctx.db, input)),
});
