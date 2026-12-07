import { DAEMON_VERSION } from "../daemon-env";
import { probeDatabase } from "../db/client";
import { publicProcedure, router } from "../trpc/init";

/** Minimal control-plane probe; real routers are added by CTX-3/4/5. */
export const systemRouter = router({
	ping: publicProcedure.query(({ ctx }) => ({
		ok: true,
		service: "ctxmoor-daemon",
		version: DAEMON_VERSION,
		db: probeDatabase(ctx.sqlite) ? "ok" : "error",
		now: Date.now(),
	})),
});
