import { z } from "zod";
import { AuthError } from "../auth/session";
import { publicProcedure, router } from "../trpc/init";

/**
 * Owner gate procedures. The HTTP layer already verified the Better Auth
 * session and only lets `owner.*` through while the daemon is unbound.
 */
export const ownerRouter = router({
	status: publicProcedure.query(({ ctx }) => {
		if (!ctx.ownerAuth) throw new AuthError("AUTH_UNAVAILABLE");
		return ctx.ownerAuth.status(ctx.session ?? null);
	}),
	bind: publicProcedure
		.input(z.object({ code: z.string().min(1) }).strict())
		.mutation(async ({ ctx, input }) => {
			if (!ctx.ownerAuth) throw new AuthError("AUTH_UNAVAILABLE");
			if (!ctx.session) throw new AuthError("AUTH_REQUIRED");
			const status = ctx.ownerAuth.bind(ctx.session, input.code);
			await ctx.afterBind?.(ctx.session.userId);
			return status;
		}),
});
