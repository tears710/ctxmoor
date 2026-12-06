import { idSchema } from "@ctxmoor/core";
import { z } from "zod";
import {
	createPersonalToken,
	listPersonalTokens,
	revokePersonalToken,
} from "../services/personal-token-service";
import { domainProcedure, router } from "../trpc/init";

const createInput = z.object({
	name: z.string().trim().min(1, "令牌名称不能为空").max(40),
	scope: z.enum(["read", "write", "govern"]).default("read"),
	expiryDays: z
		.union([z.literal(30), z.literal(90), z.literal(365)])
		.default(90),
});

/**
 * Personal MCP tokens. The plaintext secret is returned only by `create`;
 * every other read exposes the display prefix and usage metadata.
 */
export const personalTokensRouter = router({
	list: domainProcedure.query(({ ctx }) => listPersonalTokens(ctx.db)),

	create: domainProcedure
		.input(createInput)
		.mutation(({ ctx, input }) => createPersonalToken(ctx.db, input)),

	revoke: domainProcedure
		.input(z.object({ id: idSchema }))
		.mutation(({ ctx, input }) => revokePersonalToken(ctx.db, input.id)),
});
