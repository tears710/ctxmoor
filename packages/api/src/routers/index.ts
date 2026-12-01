import { protectedProcedure, publicProcedure, router } from "../index";
import { todoRouter } from "./todo";
import { workbenchRouter } from "./workbench";

export const appRouter = router({
	healthCheck: publicProcedure.query(() => {
		return "OK";
	}),
	privateData: protectedProcedure.query(({ ctx }) => {
		return {
			message: "This is private",
			user: ctx.session.user,
		};
	}),
	todo: todoRouter,
	workbench: workbenchRouter,
});
export type AppRouter = typeof appRouter;
