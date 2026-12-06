import { idSchema, LEASE_MAX_TTL_SECONDS } from "@ctxmoor/core";
import { z } from "zod";
import { createServices, toLeaseDto } from "../services";
import type { DaemonContext } from "../trpc/init";
import { publicProcedure, router } from "../trpc/init";
import { guard } from "./errors";

const issueLeaseInput = z.object({
	packId: idSchema,
	agentId: idSchema,
	ttlSeconds: z.number().int().min(1).max(LEASE_MAX_TTL_SECONDS).optional(),
});

const leaseIdInput = z.object({ leaseId: idSchema });

const listLeasesInput = z
	.object({
		agentId: idSchema.optional(),
		packId: idSchema.optional(),
		status: z.enum(["active", "revoked", "expired"]).optional(),
	})
	.default({});

function services(ctx: DaemonContext) {
	return ctx.services ?? createServices(ctx.db);
}

export const leasesRouter = router({
	issue: publicProcedure.input(issueLeaseInput).mutation(({ ctx, input }) =>
		guard(() => {
			const issued = services(ctx).leases.issue(input);
			return { lease: toLeaseDto(issued.lease), token: issued.token };
		}),
	),

	/** Re-validates a lease; `agentId` enforces the non-transferable binding. */
	assertUsable: publicProcedure
		.input(
			z.object({
				leaseId: idSchema,
				agentId: idSchema.optional(),
			}),
		)
		.query(({ ctx, input }) =>
			guard(() => {
				const result = services(ctx).leases.assertUsable(input);
				return { lease: toLeaseDto(result.lease), scopes: result.scopes };
			}),
		),

	revoke: publicProcedure
		.input(leaseIdInput)
		.mutation(({ ctx, input }) =>
			guard(() => toLeaseDto(services(ctx).leases.revoke(input.leaseId))),
		),

	list: publicProcedure
		.input(listLeasesInput)
		.query(({ ctx, input }) =>
			guard(() => services(ctx).leases.list(input).map(toLeaseDto)),
		),
});
