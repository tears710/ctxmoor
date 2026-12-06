import { z } from "zod";
import {
	idSchema,
	nullableTimestampMsSchema,
	scopesSchema,
	timestampMsSchema,
} from "./common";

export const leaseStatusSchema = z.enum(["active", "revoked", "expired"]);
export type LeaseStatus = z.infer<typeof leaseStatusSchema>;

export const LEASE_DEFAULT_TTL_SECONDS = 30 * 60;
export const LEASE_MAX_TTL_SECONDS = 24 * 60 * 60;

/** `runtime_leases`: bound to a grant set, not transferable, expires hard. */
export const runtimeLeaseSchema = z.object({
	id: idSchema,
	agentId: idSchema,
	packId: idSchema,
	grantIds: z.array(idSchema),
	toolGrantIds: z.array(idSchema),
	credentialRefs: z.array(idSchema),
	scopes: scopesSchema,
	tokenHash: z.string().min(1),
	expiresAt: timestampMsSchema,
	status: leaseStatusSchema,
	usedAt: nullableTimestampMsSchema,
});

export type RuntimeLease = z.infer<typeof runtimeLeaseSchema>;
