import { idSchema, scopesSchema } from "@ctxmoor/core";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createCredentialBroker } from "../broker/credential-broker";
import { type DaemonContext, domainProcedure, router } from "../trpc/init";

function secretStore(ctx: DaemonContext) {
	if (!ctx.secrets) {
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message: "KEYCHAIN_UNAVAILABLE",
		});
	}
	return ctx.secrets;
}

const createInput = z.object({
	provider: z.string().min(1).max(64),
	secret: z.string().min(1),
	scopes: scopesSchema.min(1),
	ttlSeconds: z.number().int().positive(),
});

const rotateInput = z.object({
	id: idSchema,
	secret: z.string().min(1),
});

const revokeInput = z.object({ id: idSchema });

export const credentialsRouter = router({
	create: domainProcedure
		.input(createInput)
		.mutation(({ ctx, input }) =>
			createCredentialBroker({ db: ctx.db, store: secretStore(ctx) }).create(
				input,
			),
		),

	rotate: domainProcedure
		.input(rotateInput)
		.mutation(({ ctx, input }) =>
			createCredentialBroker({ db: ctx.db, store: secretStore(ctx) }).rotate(
				input.id,
				input.secret,
			),
		),

	revoke: domainProcedure
		.input(revokeInput)
		.mutation(({ ctx, input }) =>
			createCredentialBroker({ db: ctx.db, store: secretStore(ctx) }).revoke(
				input.id,
			),
		),

	list: domainProcedure.query(({ ctx }) =>
		createCredentialBroker({ db: ctx.db, store: secretStore(ctx) }).list(),
	),
});
