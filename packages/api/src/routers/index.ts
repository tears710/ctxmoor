import { protectedProcedure, publicProcedure, router } from "../index";
import { feedbackRouter } from "./feedback";
import { todoRouter } from "./todo";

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
	feedback: feedbackRouter,
	todo: todoRouter,
});
export type AppRouter = typeof appRouter;
