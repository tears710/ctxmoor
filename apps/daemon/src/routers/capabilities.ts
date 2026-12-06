import {
	capabilityTypeSchema,
	evalStatusSchema,
	idSchema,
	jsonObjectSchema,
	mcpToolSchema,
	mcpTransportSchema,
} from "@ctxmoor/core";
import { z } from "zod";
import {
	activateCapability,
	deprecateCapability,
	evaluateCapability,
	listCapabilities,
	registerMcp,
	registerSkill,
} from "../services/capability-registry";
import { domainProcedure, router } from "../trpc/init";

const registerSkillInput = z.object({
	type: z.literal("skill"),
	name: z.string().min(1),
	version: z.string().min(1),
	sourcePath: z.string().min(1),
	manifest: jsonObjectSchema.default({}),
	compatibleAgents: z.array(z.string().min(1)).default([]),
	evalStatus: evalStatusSchema.optional(),
});

const registerMcpInput = z.object({
	type: z.literal("mcp"),
	name: z.string().min(1),
	version: z.string().min(1),
	transport: mcpTransportSchema,
	endpoint: z.string().min(1).nullable().optional(),
	command: jsonObjectSchema.nullable().optional(),
	tools: z.array(mcpToolSchema).default([]),
	credentialId: idSchema.nullable().optional(),
	ownerAgentId: idSchema.nullable().optional(),
});

const registerInput = z.discriminatedUnion("type", [
	registerSkillInput,
	registerMcpInput,
]);

const evaluateInput = z.object({
	capabilityType: z.enum(["skill", "mcp"]),
	capabilityId: idSchema,
	passed: z.boolean(),
});

const deprecateInput = z.object({
	capabilityType: capabilityTypeSchema,
	capabilityId: idSchema,
});

export const capabilitiesRouter = router({
	list: domainProcedure.query(({ ctx }) => listCapabilities(ctx.db)),

	register: domainProcedure.input(registerInput).mutation(({ ctx, input }) => {
		if (input.type === "skill") {
			return registerSkill(ctx.db, {
				name: input.name,
				version: input.version,
				sourcePath: input.sourcePath,
				manifest: input.manifest,
				compatibleAgents: input.compatibleAgents,
				evalStatus: input.evalStatus,
			});
		}
		return registerMcp(ctx.db, {
			name: input.name,
			version: input.version,
			transport: input.transport,
			endpoint: input.endpoint ?? null,
			command: input.command ?? null,
			tools: input.tools,
			credentialId: input.credentialId ?? null,
			ownerAgentId: input.ownerAgentId ?? null,
		});
	}),

	evaluate: domainProcedure
		.input(evaluateInput)
		.mutation(({ ctx, input }) =>
			evaluateCapability(
				ctx.db,
				input.capabilityType,
				input.capabilityId,
				input.passed,
			),
		),

	deprecate: domainProcedure
		.input(deprecateInput)
		.mutation(({ ctx, input }) =>
			deprecateCapability(ctx.db, input.capabilityType, input.capabilityId),
		),

	activate: domainProcedure
		.input(deprecateInput)
		.mutation(({ ctx, input }) =>
			activateCapability(ctx.db, input.capabilityType, input.capabilityId),
		),
});
