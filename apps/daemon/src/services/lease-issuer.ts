import { createHash, randomBytes } from "node:crypto";
import {
	intersectScopes,
	LEASE_DEFAULT_TTL_SECONDS,
	LEASE_MAX_TTL_SECONDS,
	type Scope,
} from "@ctxmoor/core";
import { and, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { agentClients, runtimeLeases } from "../db/schema";
import type { AuditWriter } from "./audit";
import { ContextError, type ContextErrorCode } from "./errors";
import { newId } from "./ids";
import type { PackCompiler } from "./pack-compiler";

type LeaseRow = typeof runtimeLeases.$inferSelect;

export interface LeaseIssueInput {
	packId: string;
	agentId: string;
	ttlSeconds?: number;
	/**
	 * Restricts the lease to these grant ids. The MCP gateway passes the grants
	 * owned by the calling agent so a shared pack cannot leak another agent's
	 * grants into this lease.
	 */
	grantIds?: string[];
	/** Further narrows the lease scopes (digital twins intersect their scope). */
	scopes?: Scope[];
}

export interface IssuedLease {
	lease: LeaseRow;
	/** Returned once; only its SHA-256 hash is persisted. */
	token: string;
}

export interface LeaseUsableInput {
	leaseId: string;
	/** When present, the lease must belong to this agent (non-transferable). */
	agentId?: string;
}

export interface LeaseUsableResult {
	lease: LeaseRow;
	scopes: Scope[];
}

export interface LeaseListFilter {
	agentId?: string;
	packId?: string;
	status?: LeaseRow["status"];
}

export interface LeaseDto {
	id: string;
	agentId: string;
	packId: string;
	grantIds: string[];
	toolGrantIds: string[];
	credentialRefs: string[];
	scopes: Scope[];
	expiresAt: number;
	status: LeaseRow["status"];
	usedAt: number | null;
	createdAt: number;
}

function parseJsonArray(text: string): string[] {
	try {
		const parsed: unknown = JSON.parse(text);
		return Array.isArray(parsed)
			? parsed.filter((item): item is string => typeof item === "string")
			: [];
	} catch {
		return [];
	}
}

function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function unique<T>(items: T[]): T[] {
	return [...new Set(items)];
}

/**
 * Task-level short-lived lease (spec §6.3). A lease is bound to a grant set and
 * an agent, never outlives its pack, and is rejected when the underlying grants
 * are revoked. Refusals write deny evidence before throwing.
 */
export class LeaseIssuer {
	private readonly db: DaemonDatabase;
	private readonly compiler: PackCompiler;
	private readonly audit: AuditWriter;
	private readonly now: () => number;

	constructor(
		db: DaemonDatabase,
		deps: {
			compiler: PackCompiler;
			audit: AuditWriter;
			now?: () => number;
		},
	) {
		this.db = db;
		this.compiler = deps.compiler;
		this.audit = deps.audit;
		this.now = deps.now ?? Date.now;
	}

	issue(input: LeaseIssueInput): IssuedLease {
		const requested = input.ttlSeconds ?? LEASE_DEFAULT_TTL_SECONDS;
		if (
			!Number.isInteger(requested) ||
			requested < 1 ||
			requested > LEASE_MAX_TTL_SECONDS
		) {
			throw new ContextError(
				"INVALID_INPUT",
				`ttlSeconds must be an integer in [1, ${LEASE_MAX_TTL_SECONDS}]`,
			);
		}

		const agent = this.db
			.select()
			.from(agentClients)
			.where(eq(agentClients.id, input.agentId))
			.get();
		if (!agent) {
			throw new ContextError("NOT_FOUND", `agent not found: ${input.agentId}`);
		}

		const now = this.now();
		const pack = this.compiler.get(input.packId);
		if (pack.status === "expired") {
			this.deny("PACK_EXPIRED", `pack expired: ${pack.id}`, {
				packId: pack.id,
			});
		}
		if (pack.status === "revoked") {
			this.deny("PACK_REVOKED", `pack revoked: ${pack.id}`, {
				packId: pack.id,
			});
		}
		if (pack.status !== "active") {
			this.deny(
				"INVALID_STATE",
				`pack is ${pack.status}; leases require an active pack`,
				{ packId: pack.id },
			);
		}

		const summary = this.compiler.summaryForAgent(
			pack,
			input.agentId,
			input.grantIds,
		);
		if (summary.budgetExceeded) {
			this.deny(
				"TOKEN_BUDGET_EXCEEDED",
				`estimated ${summary.estimatedTokens} tokens exceeds budget ${summary.tokenBudget}`,
				{ packId: pack.id },
			);
		}
		const allowedCapabilities = summary.capabilities.filter(
			(capability) => capability.allowed,
		);
		const allowedSources = summary.sources.filter(
			(source) => source.allowed && source.grantId !== null,
		);
		const grantIds = [
			...allowedCapabilities.map((capability) => capability.grantId),
			...allowedSources.map((source) => source.grantId as string),
		];
		const toolGrantIds = allowedCapabilities.flatMap((capability) =>
			capability.tools
				.filter((tool) => tool.allowed)
				.map((tool) => tool.toolGrantId),
		);
		const credentialRefs = allowedCapabilities
			.filter((capability) => capability.capabilityType === "credential")
			.map((capability) => capability.capabilityId);
		const capabilityScopes = unique([
			...allowedCapabilities.flatMap((cap) => cap.scopes),
			...allowedSources.flatMap((source) => source.scopes),
		]);
		const scopes =
			input.scopes === undefined
				? capabilityScopes
				: intersectScopes([capabilityScopes, input.scopes]);

		if (grantIds.length === 0 || scopes.length === 0) {
			this.deny("DENIED", "pack has an empty effective grant intersection", {
				packId: pack.id,
			});
		}

		const { expiresAt: packExpiresAt } = this.compiler.validityOf(pack);
		if (packExpiresAt <= now) {
			this.deny("PACK_EXPIRED", `pack expired: ${pack.id}`, {
				packId: pack.id,
			});
		}
		const expiresAt = Math.min(now + requested * 1000, packExpiresAt);

		const token = `ctx_lease_${randomBytes(24).toString("hex")}`;
		const row: LeaseRow = {
			id: newId("lease", now),
			agentId: input.agentId,
			packId: pack.id,
			grantIdsJson: JSON.stringify(grantIds),
			toolGrantIdsJson: JSON.stringify(toolGrantIds),
			credentialRefsJson: JSON.stringify(credentialRefs),
			scopesJson: JSON.stringify(scopes),
			tokenHash: sha256(token),
			expiresAt,
			status: "active",
			usedAt: null,
			createdAt: now,
			updatedAt: now,
		};
		this.db.insert(runtimeLeases).values(row).run();
		return { lease: row, token };
	}

	/**
	 * Re-validates a lease before each use: pack state, hard expiry, agent
	 * binding, and the live grant set. Marks `used_at` on the first success.
	 */
	assertUsable(input: LeaseUsableInput): LeaseUsableResult {
		const now = this.now();
		const lease = this.db
			.select()
			.from(runtimeLeases)
			.where(eq(runtimeLeases.id, input.leaseId))
			.get();
		if (!lease) {
			throw new ContextError("NOT_FOUND", `lease not found: ${input.leaseId}`);
		}
		const denyContext = { packId: lease.packId, leaseId: lease.id };

		if (input.agentId && input.agentId !== lease.agentId) {
			this.deny(
				"LEASE_AGENT_MISMATCH",
				"lease belongs to a different agent",
				denyContext,
			);
		}
		if (lease.status === "revoked") {
			this.deny("LEASE_REVOKED", "lease revoked", denyContext);
		}
		if (lease.status === "expired" || lease.expiresAt <= now) {
			this.expire(lease, now);
			this.deny("LEASE_EXPIRED", "lease expired", denyContext);
		}

		const pack = this.compiler.get(lease.packId);
		if (pack.status === "expired") {
			this.deny("PACK_EXPIRED", `pack expired: ${pack.id}`, denyContext);
		}
		if (pack.status === "revoked") {
			this.deny("PACK_REVOKED", `pack revoked: ${pack.id}`, denyContext);
		}
		if (pack.status !== "active") {
			this.deny(
				"INVALID_STATE",
				`pack is ${pack.status}; lease is unusable`,
				denyContext,
			);
		}

		const summary = this.compiler.summaryForAgent(
			pack,
			lease.agentId,
			parseJsonArray(lease.grantIdsJson),
		);
		if (summary.budgetExceeded) {
			this.deny(
				"TOKEN_BUDGET_EXCEEDED",
				`estimated ${summary.estimatedTokens} tokens exceeds budget ${summary.tokenBudget}`,
				denyContext,
			);
		}
		const allowedGrantIds = new Set([
			...summary.capabilities
				.filter((capability) => capability.allowed)
				.map((capability) => capability.grantId),
			...summary.sources
				.filter((source) => source.allowed && source.grantId !== null)
				.map((source) => source.grantId as string),
		]);
		const leaseGrantIds = parseJsonArray(lease.grantIdsJson);
		if (
			leaseGrantIds.length === 0 ||
			!leaseGrantIds.every((id) => allowedGrantIds.has(id))
		) {
			this.deny(
				"DENIED",
				"the bound grant set is no longer authorized",
				denyContext,
			);
		}

		const leaseToolGrantIds = parseJsonArray(lease.toolGrantIdsJson);
		if (leaseToolGrantIds.length > 0) {
			const allowedToolIds = new Set(
				summary.capabilities.flatMap((capability) =>
					capability.tools
						.filter((tool) => tool.allowed)
						.map((tool) => tool.toolGrantId),
				),
			);
			if (!leaseToolGrantIds.every((id) => allowedToolIds.has(id))) {
				this.deny(
					"DENIED",
					"the bound tool grant set is no longer authorized",
					denyContext,
				);
			}
		}

		const scopes = intersectScopes([
			parseJsonArray(lease.scopesJson) as Scope[],
			summary.effectiveScopes,
		]);
		if (scopes.length === 0) {
			this.deny(
				"DENIED",
				"no scope intersection left for this lease",
				denyContext,
			);
		}

		let current = lease;
		if (lease.usedAt === null) {
			this.db
				.update(runtimeLeases)
				.set({ usedAt: now, updatedAt: now })
				.where(eq(runtimeLeases.id, lease.id))
				.run();
			current = { ...lease, usedAt: now, updatedAt: now };
		}
		return { lease: current, scopes };
	}

	/**
	 * Token-based resolution for the MCP surface: agents receive the plaintext
	 * token once (`context.pack`) and present it on every later call.
	 */
	assertUsableByToken(token: string, agentId?: string): LeaseUsableResult {
		if (!token.startsWith("ctx_lease_")) {
			this.deny("NOT_FOUND", "lease token format not recognised", {});
		}
		const lease = this.db
			.select()
			.from(runtimeLeases)
			.where(eq(runtimeLeases.tokenHash, sha256(token)))
			.get();
		if (!lease) {
			this.deny("NOT_FOUND", "lease token not found", {});
		}
		return this.assertUsable({ leaseId: lease.id, agentId });
	}

	revoke(leaseId: string): LeaseRow {
		const lease = this.db
			.select()
			.from(runtimeLeases)
			.where(eq(runtimeLeases.id, leaseId))
			.get();
		if (!lease) {
			throw new ContextError("NOT_FOUND", `lease not found: ${leaseId}`);
		}
		if (lease.status !== "revoked") {
			const at = this.now();
			this.db
				.update(runtimeLeases)
				.set({ status: "revoked", updatedAt: at })
				.where(eq(runtimeLeases.id, leaseId))
				.run();
			return { ...lease, status: "revoked", updatedAt: at };
		}
		return lease;
	}

	list(filter: LeaseListFilter = {}): LeaseRow[] {
		const conditions = [
			filter.agentId ? eq(runtimeLeases.agentId, filter.agentId) : undefined,
			filter.packId ? eq(runtimeLeases.packId, filter.packId) : undefined,
			filter.status ? eq(runtimeLeases.status, filter.status) : undefined,
		].filter((condition) => condition !== undefined);
		const query = this.db.select().from(runtimeLeases);
		if (conditions.length === 0) {
			return query.all();
		}
		return query.where(and(...conditions)).all();
	}

	private expire(lease: LeaseRow, at: number): void {
		if (lease.status === "expired") {
			return;
		}
		this.db
			.update(runtimeLeases)
			.set({ status: "expired", updatedAt: at })
			.where(eq(runtimeLeases.id, lease.id))
			.run();
	}

	/** Denial evidence is written synchronously; if it cannot be written, the call fails. */
	private deny(
		code: ContextErrorCode,
		message: string,
		context: { packId?: string | null; leaseId?: string | null; ref?: string },
	): never {
		this.audit.record({
			traceId: newId("trace"),
			actor: "daemon",
			kind: "deny",
			result: "denied",
			ref: context.ref ?? `${code}: ${message}`,
			packId: context.packId ?? null,
			leaseId: context.leaseId ?? null,
			policy: { code, message },
		});
		throw new ContextError(code, message);
	}
}

export function toLeaseDto(lease: LeaseRow): LeaseDto {
	return {
		id: lease.id,
		agentId: lease.agentId,
		packId: lease.packId,
		grantIds: parseJsonArray(lease.grantIdsJson),
		toolGrantIds: parseJsonArray(lease.toolGrantIdsJson),
		credentialRefs: parseJsonArray(lease.credentialRefsJson),
		scopes: parseJsonArray(lease.scopesJson) as Scope[],
		expiresAt: lease.expiresAt,
		status: lease.status,
		usedAt: lease.usedAt,
		createdAt: lease.createdAt,
	};
}
