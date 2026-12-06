import { publicProcedure, router } from "../trpc/init";

/**
 * Reaching this procedure already proves the caller presented the console
 * token: `app.ts` rejects unauthenticated /trpc requests before tRPC runs.
 */
export const authRouter = router({
	check: publicProcedure.query(() => ({
		ok: true as const,
		owner: "local-owner" as const,
	})),
});
