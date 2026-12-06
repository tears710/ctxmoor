import { createServices } from "../services";
import { buildConsoleSnapshot } from "../services/console-snapshot";
import { type DaemonContext, publicProcedure, router } from "../trpc/init";

function services(ctx: DaemonContext) {
	return ctx.services ?? createServices(ctx.db);
}

/** Read-only projection for the `/context/*` console screens (spec §10). */
export const consoleRouter = router({
	snapshot: publicProcedure.query(({ ctx }) =>
		buildConsoleSnapshot(ctx.db, { scan: ctx.scan, services: services(ctx) }),
	),
});
