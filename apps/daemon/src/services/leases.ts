import { createHash, randomBytes } from "node:crypto";
import {
	narrowScopes,
	type RuntimeLease,
	RuntimeLeaseSchema,
} from "@ctxmoor/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { agentClients, runtimeLeases } from "../db/schema";
import { AuditService, type ServiceDatabase, serviceTime } from "./audit";
import { newId } from "./ids";
import {
	activatedPreviewMatches,
	canonical,
	evaluatePack,
	intersectScopes,
	packExpiry,
	readPack,
} from "./packs";

type LeaseRow = typeof runtimeLeases.$inferSelect;
export type LeaseFilter = {
	agentId?: string;
	packId?: string;
	status?: RuntimeLease["status"];
};
const IssueSchema = z
	.object({
		packId: z.string().min(1),
		agentId: z.string().min(1),
		ttlSeconds: z.number().int().min(1).max(86400).default(1800),
	})
	.strict();
function hash(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}
function dto(row: LeaseRow): RuntimeLease {
	return RuntimeLeaseSchema.parse({
		id: row.id,
		agentId: row.agentId,
		packId: row.packId,
		packRevision: row.packRevision,
		grantIds: row.grantIdsJson,
		toolGrantIds: row.toolGrantIdsJson,
		credentialRefs: row.credentialRefsJson,
		dependencyVersions: row.dependencyVersionsJson,
		scopes: row.scopesJson,
		expiresAt: row.expiresAt,
		status: row.status,
		usedAt: row.usedAt,
	});
}

export class LeaseService {
	private readonly now: () => number;
	constructor(
		private readonly db: ServiceDatabase,
		options: { now?: () => number } = {},
	) {
		this.now = options.now ?? Date.now;
	}
	issue(
		input: { packId: string; agentId: string; ttlSeconds?: number },
		actor: string,
	): { lease: RuntimeLease; token: string } {
		const parsed = IssueSchema.safeParse(input);
		if (!parsed.success) throw new Error("Invalid lease input");
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			const agent = tx
				.select({ status: agentClients.status })
				.from(agentClients)
				.where(eq(agentClients.id, input.agentId))
				.get();
			if (agent?.status !== "active") throw new Error("Agent inactive");
			const pack = readPack(tx, input.packId);
			const summary = evaluatePack(tx, pack, now, input.agentId);
			if (
				pack.status !== "active" ||
				!summary.allowed ||
				!activatedPreviewMatches(pack, summary, input.agentId)
			)
				throw new Error("Active authorized preview required");
			const expiresAt = Math.min(
				now + parsed.data.ttlSeconds * 1000,
				now + 86400_000,
				packExpiry(pack),
				summary.minExpiresAt,
			);
			if (expiresAt <= now) throw new Error("Lease dependencies expired");
			const token = `ctx_lease_${randomBytes(32).toString("hex")}`;
			const row = tx
				.insert(runtimeLeases)
				.values({
					id: newId("lease", now),
					agentId: input.agentId,
					packId: pack.id,
					packRevision: pack.revision,
					grantIdsJson: summary.grantIds,
					toolGrantIdsJson: summary.toolGrantIds,
					credentialRefsJson: summary.credentialRefs,
					dependencyVersionsJson: summary.dependencyVersions,
					scopesJson: summary.effectiveScopes,
					tokenHash: hash(token),
					expiresAt,
					status: "issued",
					createdAt: now,
					updatedAt: now,
				})
				.returning()
				.get();
			if (!row) throw new Error("Lease issue failed");
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				ref: row.id,
				policy: {
					operation: "lease.issue",
					packId: pack.id,
					agentId: input.agentId,
					expiresAt,
				},
			});
			return { lease: dto(row), token };
		});
	}
	get(id: string): RuntimeLease {
		const row = this.db
			.select()
			.from(runtimeLeases)
			.where(eq(runtimeLeases.id, id))
			.get();
		if (!row) throw new Error("Lease not found");
		return dto(row);
	}
	list(filter: LeaseFilter = {}): RuntimeLease[] {
		return this.db
			.select()
			.from(runtimeLeases)
			.where(
				and(
					filter.agentId === undefined
						? undefined
						: eq(runtimeLeases.agentId, filter.agentId),
					filter.packId === undefined
						? undefined
						: eq(runtimeLeases.packId, filter.packId),
					filter.status === undefined
						? undefined
						: eq(runtimeLeases.status, filter.status),
				),
			)
			.all()
			.map(dto);
	}
	revoke(id: string, actor: string): RuntimeLease {
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			const row = tx
				.update(runtimeLeases)
				.set({ status: "revoked", updatedAt: now })
				.where(eq(runtimeLeases.id, id))
				.returning()
				.get();
			if (!row) throw new Error("Lease not found");
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				ref: id,
				policy: { operation: "lease.revoke" },
			});
			return dto(row);
		});
	}
	validate(
		token: string,
		agentId: string,
	): { lease: RuntimeLease; scopes: RuntimeLease["scopes"] } {
		const now = serviceTime(this.now);
		const outcome = this.db.transaction((tx) => {
			const row =
				typeof token === "string" && /^ctx_lease_[a-f0-9]{64}$/.test(token)
					? tx
							.select()
							.from(runtimeLeases)
							.where(eq(runtimeLeases.tokenHash, hash(token)))
							.get()
					: undefined;
			let code: string | undefined;
			let summary: ReturnType<typeof evaluatePack> | undefined;
			let taskId: string | undefined;
			if (row?.agentId === agentId) {
				try {
					taskId = readPack(tx, row.packId).taskId;
				} catch {
					/* Deny still appends an audit if the Pack is unavailable. */
				}
			}
			if (!row) code = "lease_unknown";
			else if (row.agentId !== agentId) code = "lease_agent_mismatch";
			else if (!["issued", "active"].includes(row.status))
				code = "lease_inactive";
			else if (row.expiresAt <= now) code = "lease_expired";
			else {
				try {
					const agent = tx
						.select({ status: agentClients.status })
						.from(agentClients)
						.where(eq(agentClients.id, agentId))
						.get();
					const pack = readPack(tx, row.packId);
					taskId = pack.taskId;
					summary = evaluatePack(tx, pack, now, agentId);
					if (agent?.status !== "active") code = "agent_inactive";
					else if (
						pack.status !== "active" ||
						packExpiry(pack) <= now ||
						pack.revision !== row.packRevision
					)
						code = "pack_changed_or_inactive";
					else if (
						!summary.allowed ||
						!activatedPreviewMatches(pack, summary, agentId)
					)
						code = "authorization_changed";
					else if (
						canonical(row.dependencyVersionsJson) !==
							canonical(summary.dependencyVersions) ||
						canonical([...row.grantIdsJson].sort()) !==
							canonical([...summary.grantIds].sort()) ||
						canonical([...row.toolGrantIdsJson].sort()) !==
							canonical([...summary.toolGrantIds].sort()) ||
						canonical([...row.credentialRefsJson].sort()) !==
							canonical([...summary.credentialRefs].sort())
					)
						code = "dependency_version_changed";
					else {
						narrowScopes(summary.effectiveScopes, row.scopesJson);
						if (
							!intersectScopes(row.scopesJson, summary.effectiveScopes, now)
								.length
						)
							code = "lease_scopes_inactive";
					}
				} catch {
					code = "authorization_unavailable";
				}
			}
			if (code) {
				if (
					row &&
					row.agentId === agentId &&
					["issued", "active"].includes(row.status)
				) {
					tx.update(runtimeLeases)
						.set({
							status: row.expiresAt <= now ? "expired" : "revoked",
							updatedAt: now,
						})
						.where(eq(runtimeLeases.id, row.id))
						.run();
				}
				// A mismatch must not attach the attacker's event to another Agent's task.
				new AuditService(tx, { now: () => now }).record({
					actor: agentId || "anonymous",
					kind: "deny",
					result: "denied",
					...(row?.agentId === agentId
						? { taskId, packId: row.packId, leaseId: row.id }
						: {}),
					policy: { operation: "lease.validate", code },
				});
				return { denied: true as const };
			}
			if (!row || !summary) throw new Error("Lease validation failed");
			const scopes = intersectScopes(
				row.scopesJson,
				summary.effectiveScopes,
				now,
			);
			if (!scopes.length) throw new Error("Lease scopes unavailable");
			const updated = tx
				.update(runtimeLeases)
				.set({ status: "active", usedAt: now, updatedAt: now })
				.where(eq(runtimeLeases.id, row.id))
				.returning()
				.get();
			if (!updated) throw new Error("Lease validation failed");
			new AuditService(tx, { now: () => now }).record({
				actor: agentId,
				kind: "load",
				result: "allowed",
				taskId,
				packId: row.packId,
				leaseId: row.id,
				policy: { operation: "lease.validate" },
			});
			return { denied: false as const, lease: dto(updated), scopes };
		});
		if (outcome.denied) throw new Error("Lease authorization denied");
		return { lease: outcome.lease, scopes: outcome.scopes };
	}
}
