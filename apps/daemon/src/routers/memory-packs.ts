import { scopesSchema } from "@ctxmoor/core";
import { z } from "zod";
import { createServices } from "../services";
import type { DaemonContext } from "../trpc/init";
import { domainProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const packIdInput = z.object({ id: z.string().min(1) });

function services(ctx: DaemonContext) {
	return ctx.services ?? createServices(ctx.db, { cipher: ctx.contentCipher });
}

export const memoryPacksRouter = router({
	create: domainProcedure
		.input(
			z.object({
				name: z.string().trim().min(1).max(120),
				description: z.string().max(1000).nullish(),
				scopes: scopesSchema.min(1, "a pack needs at least one scope"),
			}),
		)
		.mutation(({ ctx, input }) =>
			guard(() =>
				services(ctx).memoryPacks.create({
					name: input.name,
					description: input.description,
					scopes: input.scopes,
				}),
			),
		),

	list: domainProcedure
		.input(z.object({ includeDeleted: z.boolean().optional() }).optional())
		.query(({ ctx, input }) =>
			guard(() =>
				services(ctx).memoryPacks.list(input?.includeDeleted === true),
			),
		),

	get: domainProcedure
		.input(packIdInput)
		.query(({ ctx, input }) =>
			guard(() => services(ctx).memoryPacks.get(input.id)),
		),

	versions: domainProcedure
		.input(packIdInput)
		.query(({ ctx, input }) =>
			guard(() => services(ctx).memoryPacks.versions(input.id)),
		),

	/** Freezes approved claims into an immutable, distributable version. */
	publish: domainProcedure
		.input(
			packIdInput.extend({
				note: z.string().max(500).nullable().optional(),
				claimIds: z.array(z.string().min(1)).optional(),
			}),
		)
		.mutation(({ ctx, input }) =>
			guard(() =>
				services(ctx).memoryPacks.publish(input.id, {
					note: input.note,
					claimIds: input.claimIds,
				}),
			),
		),

	diff: domainProcedure
		.input(
			packIdInput.extend({
				fromVersionId: z.string().min(1).optional(),
				toVersionId: z.string().min(1).optional(),
			}),
		)
		.query(({ ctx, input }) =>
			guard(() =>
				services(ctx).memoryPacks.diff(input.id, {
					fromVersionId: input.fromVersionId,
					toVersionId: input.toVersionId,
				}),
			),
		),

	/** Rollback helper: republish frozen content from an older version. */
	republish: domainProcedure
		.input(
			packIdInput.extend({
				versionId: z.string().min(1),
				note: z.string().max(500).nullable().optional(),
			}),
		)
		.mutation(({ ctx, input }) =>
			guard(() =>
				services(ctx).memoryPacks.republish(input.id, input.versionId, {
					note: input.note,
				}),
			),
		),

	archive: domainProcedure
		.input(packIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).memoryPacks.archive(input.id)),
		),

	/** Stable source that follows the current version for opted-in agents. */
	follow: domainProcedure
		.input(packIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).memoryPacks.enableFollow(input.id)),
		),

	delete: domainProcedure
		.input(packIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).memoryPacks.deletePack(input.id)),
		),

	purge: domainProcedure
		.input(packIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => services(ctx).memoryPacks.purgePack(input.id)),
		),

	cleanupVersion: domainProcedure
		.input(
			packIdInput.extend({
				versionId: z.string().min(1),
			}),
		)
		.mutation(({ ctx, input }) =>
			guard(() =>
				services(ctx).memoryPacks.cleanupVersion(input.id, input.versionId),
			),
		),
});
