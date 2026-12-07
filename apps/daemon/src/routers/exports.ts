import { z } from "zod";
import {
	buildPackExport,
	buildSourceExport,
	type ExportKind,
	listExportShares,
	recordExportShare,
} from "../services/export-service";
import { newId } from "../services/ids";
import { domainProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const exportKind = z.enum(["source", "pack"]) satisfies z.ZodType<ExportKind>;

const createInput = z.object({
	kind: exportKind,
	id: z.string().min(1),
});

const shareInput = z.object({
	kind: exportKind,
	targetId: z.string().min(1),
	exportHash: z.string().length(64),
	channel: z.string().max(80).optional(),
	recipient: z.string().max(200).optional(),
	note: z.string().max(500).optional(),
});

const listSharesInput = z
	.object({
		kind: exportKind.optional(),
		targetId: z.string().min(1).optional(),
		limit: z.number().int().min(1).max(200).optional(),
	})
	.default({});

export const exportsRouter = router({
	/** Redacted, preview-only package; bodies, ciphertext and keys never leave. */
	create: domainProcedure
		.input(createInput)
		.query(({ ctx, input }) =>
			guard(() =>
				input.kind === "source"
					? buildSourceExport(ctx.db, input.id)
					: buildPackExport(ctx.db, input.id),
			),
		),

	share: domainProcedure.input(shareInput).mutation(({ ctx, input }) =>
		guard(() => {
			const share = recordExportShare(ctx.db, {
				...input,
				actor: ctx.session?.userId ?? "owner",
			});
			const audit = ctx.services?.audit;
			if (audit) {
				audit.record({
					traceId: newId("trace"),
					actor: share.actor,
					kind: "writeback",
					result: "ok",
					ref: `export.share:${share.kind}:${share.targetId}:${share.id}`,
					policy: {
						kind: share.kind,
						targetId: share.targetId,
						exportHash: share.exportHash,
						channel: share.channel,
					},
				});
			}
			return share;
		}),
	),

	listShares: domainProcedure
		.input(listSharesInput)
		.query(({ ctx, input }) => guard(() => listExportShares(ctx.db, input))),
});
