import { router } from "../trpc/init";
import { actionsRouter } from "./actions";
import { agentsRouter } from "./agents";
import { auditRouter } from "./audit";
import { authRouter } from "./auth";
import { capabilitiesRouter } from "./capabilities";
import { claimsRouter } from "./claims";
import { consoleRouter } from "./console";
import { credentialsRouter } from "./credentials";
import { evaluationsRouter } from "./evaluations";
import { exportsRouter } from "./exports";
import { feedbackRouter } from "./feedback";
import { grantsRouter } from "./grants";
import { imRouter } from "./im";
import { leasesRouter } from "./leases";
import { memoryPacksRouter } from "./memory-packs";
import { ontologyRouter } from "./ontology";
import { ownerRouter } from "./owner";
import { packsRouter } from "./packs";
import { personalTokensRouter } from "./personal-tokens";
import { personasRouter } from "./personas";
import { scanRouter } from "./scan";
import { sourcesRouter } from "./sources";
import { systemRouter } from "./system";
import { twinsRouter } from "./twins";

/**
 * Control-plane router. CTX-7 appends the MCP gateway wiring without changing
 * the transport wiring in app.ts.
 */
export const appRouter = router({
	auth: authRouter,
	owner: ownerRouter,
	console: consoleRouter,
	scan: scanRouter,
	system: systemRouter,
	agents: agentsRouter,
	packs: packsRouter,
	leases: leasesRouter,
	audit: auditRouter,
	actions: actionsRouter,
	capabilities: capabilitiesRouter,
	grants: grantsRouter,
	credentials: credentialsRouter,
	sources: sourcesRouter,
	claims: claimsRouter,
	memoryPacks: memoryPacksRouter,
	exports: exportsRouter,
	evaluations: evaluationsRouter,
	feedback: feedbackRouter,
	personas: personasRouter,
	im: imRouter,
	ontology: ontologyRouter,
	twins: twinsRouter,
	personalTokens: personalTokensRouter,
});

export type AppRouter = typeof appRouter;
