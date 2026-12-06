import { agentKindSchema, idSchema } from "@ctxmoor/core";
import { z } from "zod";
import {
	buildConnectSnippet,
	getAgentDto,
	issueAgentKey,
	listAgents,
	registerAgent,
	setAgentStatus,
} from "../services/agent-service";
import { domainProcedure, router } from "../trpc/init";

const agentIdInput = z.object({ agentId: idSchema });

const registerInput = z.object({
	kind: agentKindSchema,
	name: z.string().min(1),
	version: z.string().min(1).nullable().optional(),
	configPath: z.string().min(1).nullable().optional(),
});

/**
 * Agent onboarding. Key material leaves only through `issueKey`'s single
 * response; snippets are generated, never written into an agent's config file
 * (spec §7.1, §11).
 */
export const agentsRouter = router({
	list: domainProcedure.query(({ ctx }) => listAgents(ctx.db)),

	register: domainProcedure
		.input(registerInput)
		.mutation(({ ctx, input }) => registerAgent(ctx.db, input)),

	issueKey: domainProcedure.input(agentIdInput).mutation(({ ctx, input }) => {
		const issued = issueAgentKey(ctx.db, input.agentId);
		return {
			agent: issued.agent,
			key: issued.key,
			snippet: buildConnectSnippet(issued.agent, issued.key),
		};
	}),

	/** Masked snippet for display; the key itself is never echoed again. */
	snippet: domainProcedure
		.input(agentIdInput)
		.query(({ ctx, input }) =>
			buildConnectSnippet(getAgentDto(ctx.db, input.agentId), null),
		),

	pause: domainProcedure
		.input(agentIdInput)
		.mutation(({ ctx, input }) =>
			setAgentStatus(ctx.db, input.agentId, "paused"),
		),

	resume: domainProcedure
		.input(agentIdInput)
		.mutation(({ ctx, input }) =>
			setAgentStatus(ctx.db, input.agentId, "active"),
		),
});
