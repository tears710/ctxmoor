import { z } from "zod";
import {
	acceptPersonaVersion,
	approvePersonaVersion,
	listPersonaVersions,
	proposePersonaVersion,
	rejectPersonaVersion,
	rollbackPersonaVersion,
} from "../services/persona-version-service";
import { domainProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const twinInput = z.object({ twinId: z.string().min(1) });
const versionInput = z.object({ id: z.string().min(1) });

export const personasRouter = router({
	list: domainProcedure
		.input(twinInput)
		.query(({ ctx, input }) =>
			guard(() => listPersonaVersions(ctx.db, input.twinId)),
		),

	propose: domainProcedure
		.input(
			twinInput.extend({
				content: z.string().min(1).max(4000),
				note: z.string().max(500).optional(),
			}),
		)
		.mutation(({ ctx, input }) =>
			guard(() =>
				proposePersonaVersion(ctx.db, {
					...input,
					proposedBy: ctx.session?.userId ?? "owner",
				}),
			),
		),

	approve: domainProcedure
		.input(versionInput)
		.mutation(({ ctx, input }) =>
			guard(() =>
				approvePersonaVersion(ctx.db, input.id, ctx.session?.userId ?? "owner"),
			),
		),

	accept: domainProcedure
		.input(versionInput)
		.mutation(({ ctx, input }) =>
			guard(() =>
				acceptPersonaVersion(ctx.db, input.id, ctx.session?.userId ?? "owner"),
			),
		),

	reject: domainProcedure
		.input(versionInput)
		.mutation(({ ctx, input }) =>
			guard(() =>
				rejectPersonaVersion(ctx.db, input.id, ctx.session?.userId ?? "owner"),
			),
		),

	rollback: domainProcedure
		.input(twinInput)
		.mutation(({ ctx, input }) =>
			guard(() =>
				rollbackPersonaVersion(
					ctx.db,
					input.twinId,
					ctx.session?.userId ?? "owner",
				),
			),
		),
});
