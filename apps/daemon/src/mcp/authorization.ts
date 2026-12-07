import { intersectScopes, type Scope } from "@ctxmoor/core";
import { desc, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseStringArray } from "../db/json";
import { contextPacks } from "../db/schema";
import type { Services } from "../services";
import { listCapabilities } from "../services/capability-registry";
import { ContextError } from "../services/errors";
import type { EffectiveSummary } from "../services/pack-compiler";

type PackRow = typeof contextPacks.$inferSelect;
type LeaseRow = Awaited<
	ReturnType<Services["leases"]["assertUsable"]>
>["lease"];

export interface AuthorizedCapability {
	id: string;
	type: "skill" | "mcp" | "credential" | "source";
	name: string;
	version: string;
	/** Scopes actually usable in this call (lease ∩ live grant). */
	scopes: Scope[];
	tools: string[];
}

export interface PackForAgent {
	pack: PackRow;
	summary: EffectiveSummary;
	scopes: Scope[];
	capabilities: AuthorizedCapability[];
}

export interface UsableLease extends PackForAgent {
	lease: LeaseRow;
}

function capabilityViews(
	db: DaemonDatabase,
	summary: EffectiveSummary,
	boundScopes: Scope[],
): AuthorizedCapability[] {
	const registry = new Map(
		listCapabilities(db).map((capability) => [capability.id, capability]),
	);
	return summary.capabilities
		.filter((capability) => capability.allowed)
		.flatMap((capability) => {
			const scopes = intersectScopes([capability.scopes, boundScopes]);
			if (scopes.length === 0) {
				return [];
			}
			const view = registry.get(capability.capabilityId);
			return [
				{
					id: capability.capabilityId,
					type: capability.capabilityType,
					name: view?.name ?? capability.capabilityId,
					version: view?.version ?? "unknown",
					scopes,
					tools: capability.tools
						.filter((tool) => tool.allowed)
						.map((tool) => tool.toolName),
				},
			];
		});
}

/**
 * Recomputes the agent's authorization on every call (spec §7.1): lease state,
 * pack state and the live grant set are all re-read, never cached. The lease's
 * scopes bound the result on top of the capability grant.
 */
export function resolveLease(
	db: DaemonDatabase,
	services: Services,
	leaseToken: string,
	agentId: string,
): UsableLease {
	const usable = services.leases.assertUsableByToken(leaseToken, agentId);
	const pack = services.compiler.get(usable.lease.packId);
	const summary = services.compiler.summaryForAgent(
		pack,
		agentId,
		parseStringArray(usable.lease.grantIdsJson),
	);
	const capabilities = capabilityViews(db, summary, usable.scopes);
	const sources = summary.sources.filter(
		(source) =>
			source.allowed &&
			intersectScopes([source.scopes, usable.scopes]).length > 0,
	);
	if (capabilities.length === 0 && sources.length === 0) {
		throw new ContextError(
			"DENIED",
			"the lease has no usable capability for this agent",
		);
	}
	return {
		lease: usable.lease,
		pack,
		summary,
		scopes: usable.scopes,
		capabilities,
	};
}

export interface PackLookup {
	packId?: string;
	task?: string;
}

/** Resolves the pack for `context.pack`; task lookup only sees active packs. */
export function resolvePackForAgent(
	db: DaemonDatabase,
	services: Services,
	lookup: PackLookup,
	agentId: string,
): PackForAgent {
	let pack: PackRow;
	if (lookup.packId) {
		pack = services.compiler.get(lookup.packId);
	} else if (lookup.task) {
		const row = db
			.select()
			.from(contextPacks)
			.where(eq(contextPacks.task, lookup.task))
			.orderBy(desc(contextPacks.updatedAt))
			.get();
		if (!row) {
			throw new ContextError("NOT_FOUND", `no pack for task: ${lookup.task}`);
		}
		pack = services.compiler.get(row.id);
	} else {
		throw new ContextError(
			"INVALID_INPUT",
			"context.pack needs a packId or a task",
		);
	}

	if (pack.status === "expired") {
		throw new ContextError("PACK_EXPIRED", `pack expired: ${pack.id}`);
	}
	if (pack.status === "revoked") {
		throw new ContextError("PACK_REVOKED", `pack revoked: ${pack.id}`);
	}
	if (pack.status !== "active") {
		throw new ContextError(
			"INVALID_STATE",
			`pack is ${pack.status}; only active packs issue leases`,
		);
	}

	const summary = services.compiler.summaryForAgent(pack, agentId);
	const capabilities = capabilityViews(db, summary, summary.packScopes);
	const hasSources = summary.sources.some((source) => source.allowed);
	if (!summary.allowed || (capabilities.length === 0 && !hasSources)) {
		throw new ContextError(
			"DENIED",
			"the pack authorizes no capability for this agent",
		);
	}
	return { pack, summary, scopes: summary.effectiveScopes, capabilities };
}
