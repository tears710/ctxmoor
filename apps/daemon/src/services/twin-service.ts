import { intersectScopes, narrowScopes, type Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseStringArray } from "../db/json";
import { type contextPacks, twins } from "../db/schema";
import { DomainError } from "../errors";
import { createId } from "../ids";
import { ContextError } from "./errors";
import type { CapabilityEffective, PackCompiler } from "./pack-compiler";

type TwinRow = typeof twins.$inferSelect;
type PackRow = typeof contextPacks.$inferSelect;

export interface TwinDto {
	id: string;
	name: string;
	persona: string | null;
	packId: string | null;
	scopes: Scope[];
	grantIds: string[];
	status: TwinRow["status"];
	createdAt: number;
	updatedAt: number;
}

export interface CreateTwinInput {
	name: string;
	persona?: string | null;
	packId: string;
	scopes?: Scope[];
	grantIds?: string[];
}

export interface ResolvedTwin {
	twin: TwinRow;
	pack: PackRow;
	summary: {
		capabilities: CapabilityEffective[];
		effectiveScopes: Scope[];
		estimatedTokens: number;
		tokenBudget: number;
	};
	scopes: Scope[];
	grantIds: string[];
	capabilities: Array<{
		id: string;
		type: CapabilityEffective["capabilityType"];
		mode: CapabilityEffective["mode"];
		scopes: Scope[];
		tools: string[];
	}>;
}

function toDto(row: TwinRow): TwinDto {
	return {
		id: row.id,
		name: row.name,
		persona: row.persona,
		packId: row.packId,
		scopes: parseStringArray(row.scopesJson) as Scope[],
		grantIds: parseStringArray(row.grantIdsJson),
		status: row.status,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

/**
 * A digital twin is a named persona over one context pack: a fixed subset of
 * grants and a scope ceiling the runtime may never exceed. Resolution reuses
 * the pack compiler and lease pipeline, so revocation and expiry behave
 * exactly like a normal task lease.
 */
export class TwinService {
	private readonly db: DaemonDatabase;
	private readonly compiler: PackCompiler;
	private readonly now: () => number;

	constructor(options: {
		db: DaemonDatabase;
		compiler: PackCompiler;
		now?: () => number;
	}) {
		this.db = options.db;
		this.compiler = options.compiler;
		this.now = options.now ?? Date.now;
	}

	create(input: CreateTwinInput): TwinDto {
		const name = input.name.trim();
		if (!name) {
			throw new DomainError("INVALID_INPUT");
		}
		const existing = this.db
			.select()
			.from(twins)
			.where(eq(twins.name, name))
			.get();
		if (existing) {
			throw new DomainError("TWIN_EXISTS");
		}
		const pack = this.compiler.get(input.packId);
		const packGrants = parseStringArray(pack.grantIdsJson);
		const grantIds = input.grantIds ?? [];
		if (grantIds.some((id) => !packGrants.includes(id))) {
			throw new DomainError("INVALID_INPUT");
		}
		const packScopes = parseStringArray(pack.scopesJson) as Scope[];
		let scopes: Scope[] = input.scopes ?? [];
		try {
			scopes = scopes.length > 0 ? narrowScopes(packScopes, scopes) : [];
		} catch {
			throw new DomainError("INVALID_INPUT");
		}
		const at = this.now();
		const row: TwinRow = {
			id: createId("twin"),
			name,
			persona: input.persona ?? null,
			packId: pack.id,
			scopesJson: JSON.stringify(scopes),
			grantIdsJson: JSON.stringify(grantIds),
			status: "active",
			createdAt: at,
			updatedAt: at,
		};
		this.db.insert(twins).values(row).run();
		return toDto(row);
	}

	list(): TwinDto[] {
		return this.db.select().from(twins).all().map(toDto);
	}

	get(idOrName: string): TwinRow {
		const row =
			this.db.select().from(twins).where(eq(twins.id, idOrName)).get() ??
			this.db.select().from(twins).where(eq(twins.name, idOrName)).get();
		if (!row) {
			throw new DomainError("TWIN_NOT_FOUND");
		}
		return row;
	}

	setStatus(idOrName: string, status: TwinRow["status"]): TwinDto {
		const row = this.get(idOrName);
		const at = this.now();
		this.db
			.update(twins)
			.set({ status, updatedAt: at })
			.where(eq(twins.id, row.id))
			.run();
		return toDto({ ...row, status, updatedAt: at });
	}

	/**
	 * Resolves a twin for one agent: `twin.scopes ∩ live effective scopes`, and
	 * only the twin's grant subset. Default deny when either side is empty.
	 */
	resolve(idOrName: string, agentId: string): ResolvedTwin {
		const twin = this.get(idOrName);
		if (twin.status !== "active") {
			throw new DomainError("INVALID_INPUT");
		}
		if (!twin.packId) {
			throw new ContextError("INVALID_STATE", "twin has no pack");
		}
		const pack = this.compiler.get(twin.packId);
		if (pack.status !== "active") {
			throw new ContextError(
				pack.status === "revoked" ? "PACK_REVOKED" : "INVALID_STATE",
				`pack is ${pack.status}; twin runtime needs an active pack`,
			);
		}
		const twinGrants = parseStringArray(twin.grantIdsJson);
		const summary = this.compiler.summaryForAgent(
			pack,
			agentId,
			twinGrants.length > 0 ? twinGrants : undefined,
		);
		const twinScopes = parseStringArray(twin.scopesJson) as Scope[];
		const scopes =
			twinScopes.length > 0
				? intersectScopes([twinScopes, summary.effectiveScopes])
				: summary.effectiveScopes;
		if (!summary.allowed || scopes.length === 0) {
			throw new ContextError(
				"DENIED",
				"the twin authorizes no scope for this agent",
				{ reasons: summary.capabilities.flatMap((cap) => cap.reasons) },
			);
		}
		const capabilities = summary.capabilities
			.filter((capability) => capability.allowed)
			.flatMap((capability) => {
				const narrowed = intersectScopes([capability.scopes, scopes]);
				if (narrowed.length === 0) {
					return [];
				}
				return [
					{
						id: capability.capabilityId,
						type: capability.capabilityType,
						mode: capability.mode,
						scopes: narrowed,
						tools: capability.tools
							.filter((tool) => tool.allowed)
							.map((tool) => tool.toolName),
					},
				];
			});
		if (capabilities.length === 0) {
			throw new ContextError(
				"DENIED",
				"the twin authorizes no capability for this agent",
			);
		}
		return {
			twin,
			pack,
			summary: {
				capabilities: summary.capabilities,
				effectiveScopes: summary.effectiveScopes,
				estimatedTokens: summary.estimatedTokens,
				tokenBudget: summary.tokenBudget,
			},
			scopes,
			grantIds: summary.capabilities
				.filter((capability) => capability.allowed)
				.map((capability) => capability.grantId),
			capabilities,
		};
	}
}

export { toDto as toTwinDto };
