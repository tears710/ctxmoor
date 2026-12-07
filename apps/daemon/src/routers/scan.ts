import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createScanService, ScanPendingError } from "../scanner/service";
import {
	type ImportSelector,
	importScanCandidates,
	onboardScanResult,
} from "../services/onboarding-service";
import { OntologyService } from "../services/ontology-service";
import { type DaemonContext, publicProcedure, router } from "../trpc/init";

const scanIdInput = z.object({ id: z.string().min(1) });

const importInput = z.object({
	id: z.string().min(1),
	candidates: z
		.array(
			z.object({
				kind: z.enum(["skill", "mcp", "memory", "knowledge"]),
				client: z.string().min(1),
				name: z.string().min(1),
				configPath: z.string().nullable(),
			}),
		)
		.min(1),
});

function scanner(ctx: DaemonContext) {
	return ctx.scan ?? createScanService({ db: ctx.db });
}

function notFound(id: string): TRPCError {
	return new TRPCError({
		code: "NOT_FOUND",
		message: `scan ${id} not found`,
	});
}

/** Control-plane scanner surface (spec §6.2 `scan.start/status/result`). */
export const scanRouter = router({
	start: publicProcedure.mutation(({ ctx }) => scanner(ctx).start()),
	status: publicProcedure.input(scanIdInput).query(({ ctx, input }) => {
		const view = scanner(ctx).status(input.id);
		if (!view) {
			throw notFound(input.id);
		}
		return view;
	}),
	result: publicProcedure.input(scanIdInput).query(({ ctx, input }) => {
		try {
			const view = scanner(ctx).result(input.id);
			if (!view) {
				throw notFound(input.id);
			}
			return view;
		} catch (error) {
			if (error instanceof ScanPendingError) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: error.message,
				});
			}
			throw error;
		}
	}),

	/**
	 * One-shot onboarding: register every scanned agent / skill / MCP server,
	 * then rebuild the ontology so the capabilities are immediately queryable.
	 */
	onboard: publicProcedure.input(scanIdInput).mutation(({ ctx, input }) => {
		let view: import("../scanner/service").ScanResultView | null | undefined;
		try {
			view = scanner(ctx).result(input.id);
		} catch (error) {
			if (error instanceof ScanPendingError) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: error.message,
				});
			}
			throw error;
		}
		if (!view) {
			throw notFound(input.id);
		}
		const report = onboardScanResult(ctx.db, view);
		const ontology = new OntologyService({ db: ctx.db }).rebuild();
		return { scanId: view.run.id, report, ontology };
	}),

	/** Import only the candidates a human selected on the skills/MCP screen. */
	import: publicProcedure.input(importInput).mutation(({ ctx, input }) => {
		let view: import("../scanner/service").ScanResultView | null | undefined;
		try {
			view = scanner(ctx).result(input.id);
		} catch (error) {
			if (error instanceof ScanPendingError) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: error.message,
				});
			}
			throw error;
		}
		if (!view) {
			throw notFound(input.id);
		}
		const report = importScanCandidates(
			ctx.db,
			view,
			input.candidates as ImportSelector[],
		);
		const ontology = new OntologyService({ db: ctx.db }).rebuild();
		return { scanId: view.run.id, report, ontology };
	}),
});
