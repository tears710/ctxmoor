import {
	effectiveGrant,
	type GrantMode,
	type GrantStatus,
	PACK_MAX_TTL_SECONDS,
	type Scope,
	type ToolGrant,
} from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject } from "../db/json";
import {
	agentGrants,
	contextPacks,
	credentialBindings,
	mcpServers,
	skillPacks,
	sourceConnections,
	toolGrants,
} from "../db/schema";
import { ContextError } from "./errors";
import { newId } from "./ids";

export const PACK_DEFAULT_TTL_SECONDS = 60 * 60;
export const PACK_DEFAULT_TOKEN_BUDGET = 4000;
/** Token estimate: ceil(chars / 4) plus fixed instruction overhead per ref. */
const TOKEN_CHARS_PER_TOKEN = 4;
const TOKEN_CAPABILITY_OVERHEAD = 200;
const TOKEN_UNKNOWN_CAPABILITY = 400;
/** Manifest-only sources cost an inventory line per entry, never bodies. */
const TOKEN_SOURCE_OVERHEAD = 50;
const TOKEN_MANIFEST_ENTRY = 6;

type PackRow = typeof contextPacks.$inferSelect;
type GrantRow = typeof agentGrants.$inferSelect;
type ToolGrantRow = typeof toolGrants.$inferSelect;

export interface PackPolicy {
	activatedAt?: number;
	expiresAt?: number;
	effectiveScopes?: Scope[];
	estimatedTokens?: number;
	previewedAt?: number;
}

export interface ToolEffective {
	toolGrantId: string;
	toolName: string;
	mode: GrantMode;
	allowed: boolean;
	scopes: Scope[];
	reasons: string[];
}

export interface CapabilityEffective {
	grantId: string;
	capabilityType: GrantRow["capabilityType"];
	capabilityId: string;
	mode: GrantMode | null;
	status: GrantStatus | null;
	allowed: boolean;
	scopes: Scope[];
	reasons: string[];
	tools: ToolEffective[];
}

export interface SourceEffective {
	sourceId: string;
	grantId: string | null;
	name: string;
	kind: string;
	client: string | null;
	scope: string | null;
	root: string | null;
	entryCount: number;
	totalBytes: number;
	contentIngested: boolean;
	allowed: boolean;
	scopes: Scope[];
	reasons: string[];
}

export interface EffectiveSummary {
	packScopes: Scope[];
	capabilities: CapabilityEffective[];
	sources: SourceEffective[];
	effectiveScopes: Scope[];
	allowed: boolean;
	estimatedTokens: number;
	tokenBudget: number;
	/** Set when `estimatedTokens` exceeds a positive `tokenBudget`. */
	budgetExceeded: boolean;
	ttlSeconds: number;
}

export interface PackPreview extends EffectiveSummary {
	packId: string;
	status: PackRow["status"];
	task: string;
}

export interface CreatePackInput {
	task: string;
	persona?: string | null;
	templateId?: string | null;
	scopes: Scope[];
	capabilityRefs?: string[];
	grantIds?: string[];
	sourceRefs?: string[];
	ttlSeconds?: number;
	tokenBudget?: number;
}

export interface PackDto {
	id: string;
	task: string;
	persona: string | null;
	templateId: string | null;
	scopes: Scope[];
	capabilityRefs: string[];
	grantIds: string[];
	sourceRefs: string[];
	ttlSeconds: number;
	tokenBudget: number;
	status: PackRow["status"];
	activatedAt: number | null;
	expiresAt: number | null;
	effectiveScopes: Scope[];
	estimatedTokens: number | null;
	createdAt: number;
	updatedAt: number;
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

function parsePolicy(text: string): PackPolicy {
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as PackPolicy)
			: {};
	} catch {
		return {};
	}
}

function unique<T>(items: T[]): T[] {
	return [...new Set(items)];
}

/**
 * Pack state machine draft → preview → active → expired/revoked (spec §6.2).
 * Preview computes the effective grant intersection and token estimate; the
 * activation timestamp lives in `policy_json` so the CTX-2 schema needs no
 * migration.
 */
export class PackCompiler {
	private readonly db: DaemonDatabase;
	private readonly now: () => number;

	constructor(db: DaemonDatabase, options: { now?: () => number } = {}) {
		this.db = db;
		this.now = options.now ?? Date.now;
	}

	create(input: CreatePackInput): PackRow {
		const ttlSeconds = input.ttlSeconds ?? PACK_DEFAULT_TTL_SECONDS;
		if (
			!Number.isInteger(ttlSeconds) ||
			ttlSeconds < 1 ||
			ttlSeconds > PACK_MAX_TTL_SECONDS
		) {
			throw new ContextError(
				"INVALID_INPUT",
				`ttlSeconds must be an integer in [1, ${PACK_MAX_TTL_SECONDS}]`,
			);
		}
		const tokenBudget = input.tokenBudget ?? PACK_DEFAULT_TOKEN_BUDGET;
		if (!Number.isInteger(tokenBudget) || tokenBudget < 0) {
			throw new ContextError(
				"INVALID_INPUT",
				"tokenBudget must be a non-negative integer",
			);
		}
		const scopes = unique(input.scopes);
		if (scopes.length === 0) {
			throw new ContextError(
				"INVALID_INPUT",
				"a pack needs at least one scope",
			);
		}

		const at = this.now();
		const row: PackRow = {
			id: newId("pack", at),
			task: input.task,
			persona: input.persona ?? null,
			templateId: input.templateId ?? null,
			scopesJson: JSON.stringify(scopes),
			capabilityRefsJson: JSON.stringify(input.capabilityRefs ?? []),
			grantIdsJson: JSON.stringify(input.grantIds ?? []),
			sourceRefsJson: JSON.stringify(input.sourceRefs ?? []),
			policyJson: JSON.stringify({}),
			ttlSeconds,
			tokenBudget,
			status: "draft",
			createdAt: at,
			updatedAt: at,
		};
		this.db.insert(contextPacks).values(row).run();
		return row;
	}

	preview(packId: string): PackPreview {
		const pack = this.get(packId);
		if (pack.status === "expired" || pack.status === "revoked") {
			throw new ContextError("INVALID_STATE", `pack is ${pack.status}`);
		}
		const summary = this.summaryOf(pack);
		const policy = parsePolicy(pack.policyJson);
		const nextPolicy: PackPolicy = {
			...policy,
			effectiveScopes: summary.effectiveScopes,
			estimatedTokens: summary.estimatedTokens,
			previewedAt: this.now(),
		};
		const nextStatus = pack.status === "draft" ? "preview" : pack.status;
		this.db
			.update(contextPacks)
			.set({
				status: nextStatus,
				policyJson: JSON.stringify(nextPolicy),
				updatedAt: this.now(),
			})
			.where(eq(contextPacks.id, pack.id))
			.run();
		return {
			...summary,
			packId: pack.id,
			status: nextStatus,
			task: pack.task,
		};
	}

	activate(packId: string): PackRow {
		const pack = this.get(packId);
		if (pack.status === "expired") {
			throw new ContextError("PACK_EXPIRED", `pack expired: ${packId}`);
		}
		if (pack.status === "revoked") {
			throw new ContextError("PACK_REVOKED", `pack revoked: ${packId}`);
		}
		if (pack.status !== "preview") {
			throw new ContextError(
				"INVALID_STATE",
				"pack must be previewed before activation",
			);
		}
		const summary = this.summaryOf(pack);
		if (summary.budgetExceeded) {
			throw new ContextError(
				"TOKEN_BUDGET_EXCEEDED",
				`estimated ${summary.estimatedTokens} tokens exceeds budget ${summary.tokenBudget}`,
				{
					estimatedTokens: summary.estimatedTokens,
					tokenBudget: summary.tokenBudget,
				},
			);
		}
		if (!summary.allowed || summary.effectiveScopes.length === 0) {
			throw new ContextError(
				"DENIED",
				"pack has an empty effective grant intersection",
				{ reasons: summary.capabilities.flatMap((cap) => cap.reasons) },
			);
		}

		const at = this.now();
		const policy: PackPolicy = {
			...parsePolicy(pack.policyJson),
			activatedAt: at,
			expiresAt: at + pack.ttlSeconds * 1000,
			effectiveScopes: summary.effectiveScopes,
			estimatedTokens: summary.estimatedTokens,
		};
		this.db
			.update(contextPacks)
			.set({
				status: "active",
				policyJson: JSON.stringify(policy),
				updatedAt: at,
			})
			.where(eq(contextPacks.id, pack.id))
			.run();
		return {
			...pack,
			status: "active",
			policyJson: JSON.stringify(policy),
			updatedAt: at,
		};
	}

	revoke(packId: string): PackRow {
		const pack = this.get(packId);
		if (pack.status === "revoked") {
			return pack;
		}
		if (pack.status === "expired") {
			throw new ContextError("INVALID_STATE", "an expired pack is terminal");
		}
		const at = this.now();
		this.db
			.update(contextPacks)
			.set({ status: "revoked", updatedAt: at })
			.where(eq(contextPacks.id, pack.id))
			.run();
		return { ...pack, status: "revoked", updatedAt: at };
	}

	get(packId: string): PackRow {
		const row = this.db
			.select()
			.from(contextPacks)
			.where(eq(contextPacks.id, packId))
			.get();
		if (!row) {
			throw new ContextError("NOT_FOUND", `pack not found: ${packId}`);
		}
		return this.expireIfDue(row);
	}

	policyOf(pack: PackRow): PackPolicy {
		return parsePolicy(pack.policyJson);
	}

	/** Pack validity window; falls back to updatedAt when activation data is absent. */
	validityOf(pack: PackRow): { activatedAt: number; expiresAt: number } {
		const policy = this.policyOf(pack);
		const activatedAt = policy.activatedAt ?? pack.updatedAt;
		const expiresAt = policy.expiresAt ?? activatedAt + pack.ttlSeconds * 1000;
		return { activatedAt, expiresAt };
	}

	/** Recomputes the effective grant intersection from live grant rows. */
	summaryOf(pack: PackRow): EffectiveSummary {
		return this.summarize(pack, parseJsonArray(pack.grantIdsJson));
	}

	/**
	 * Same intersection, restricted to the grants owned by one agent. The MCP
	 * gateway uses this so a pack shared between agents never hands one agent
	 * another agent's grants (spec §7.1). `grantIds` optionally narrows further
	 * (digital twins bind a subset of the pack's grants).
	 */
	summaryForAgent(
		pack: PackRow,
		agentId: string,
		grantIds?: string[],
	): EffectiveSummary {
		const packed = parseJsonArray(pack.grantIdsJson);
		const filtered = grantIds
			? packed.filter((id) => grantIds.includes(id))
			: packed;
		return this.summarize(pack, filtered, agentId);
	}

	private summarize(
		pack: PackRow,
		grantIds: string[],
		agentId?: string,
	): EffectiveSummary {
		const now = this.now();
		const packScopes = parseJsonArray(pack.scopesJson) as Scope[];
		const capabilities: CapabilityEffective[] = [];

		for (const grantId of grantIds) {
			const grant = this.db
				.select()
				.from(agentGrants)
				.where(eq(agentGrants.id, grantId))
				.get();
			if (!grant) {
				capabilities.push({
					grantId,
					capabilityType: "skill",
					capabilityId: grantId,
					mode: null,
					status: null,
					allowed: false,
					scopes: [],
					reasons: ["grant_not_found"],
					tools: [],
				});
				continue;
			}
			if (agentId !== undefined && grant.agentId !== agentId) {
				continue;
			}
			// Source grants are adjudicated by sourcesFor, not as capabilities.
			if (grant.capabilityType === "source") {
				continue;
			}
			capabilities.push(this.effectiveForGrant(grant, packScopes, now));
		}

		const sources = this.sourcesFor(pack, grantIds, now, agentId);

		const effectiveScopes = unique([
			...capabilities.flatMap((cap) => cap.scopes),
			...sources.flatMap((source) => source.scopes),
		]) as Scope[];
		const estimatedTokens =
			this.estimateTokens(parseJsonArray(pack.capabilityRefsJson)) +
			sources
				.filter((source) => source.allowed)
				.reduce((sum, source) => {
					// Derived pack documents are distilled bodies; estimate from
					// their size instead of a manifest entry count.
					if (source.kind === "derived") {
						return sum + Math.ceil(source.totalBytes / TOKEN_CHARS_PER_TOKEN);
					}
					return (
						sum +
						TOKEN_SOURCE_OVERHEAD +
						source.entryCount * TOKEN_MANIFEST_ENTRY
					);
				}, 0);
		const budgetExceeded =
			pack.tokenBudget > 0 && estimatedTokens > pack.tokenBudget;
		return {
			packScopes,
			capabilities,
			sources,
			effectiveScopes,
			allowed: effectiveScopes.length > 0 && !budgetExceeded,
			estimatedTokens,
			tokenBudget: pack.tokenBudget,
			budgetExceeded,
			ttlSeconds: pack.ttlSeconds,
		};
	}

	/**
	 * Manifest sources ride the same grant intersection as capabilities. Only
	 * inventory metadata is assembled; bodies stay gated (roadmap §5.3).
	 */
	private sourcesFor(
		pack: PackRow,
		grantIds: string[],
		now: number,
		agentId?: string,
	): SourceEffective[] {
		const packScopes = parseJsonArray(pack.scopesJson) as Scope[];
		const grants = grantIds
			.map((id) =>
				this.db.select().from(agentGrants).where(eq(agentGrants.id, id)).get(),
			)
			.filter((grant): grant is GrantRow => !!grant)
			.filter(
				(grant) =>
					grant.capabilityType === "source" &&
					(agentId === undefined || grant.agentId === agentId),
			);
		return parseJsonArray(pack.sourceRefsJson).map((ref) => {
			const row = this.db
				.select()
				.from(sourceConnections)
				.where(eq(sourceConnections.id, ref))
				.get();
			const config = row ? parseObject(row.configJson) : {};
			const base = {
				sourceId: ref,
				name: row?.name ?? ref,
				kind: row?.kind ?? "unknown",
				client: typeof config.client === "string" ? config.client : null,
				scope: typeof config.scope === "string" ? config.scope : null,
				root: typeof config.root === "string" ? config.root : null,
				entryCount:
					typeof config.entryCount === "number" ? config.entryCount : 0,
				totalBytes:
					typeof config.totalBytes === "number" ? config.totalBytes : 0,
				contentIngested: config.contentIngested === true,
			};
			if (!row) {
				return {
					...base,
					grantId: null,
					allowed: false,
					scopes: [],
					reasons: ["source_not_found"],
				};
			}
			const grant = grants.find((item) => item.capabilityId === ref);
			if (!grant) {
				return {
					...base,
					grantId: null,
					allowed: false,
					scopes: [],
					reasons: ["grant_not_found"],
				};
			}
			if (row.status !== "active") {
				return {
					...base,
					grantId: grant.id,
					allowed: false,
					scopes: [],
					reasons: [`source_${row.status}`],
				};
			}
			const result = effectiveGrant({
				packScopes,
				capabilityGrant: {
					mode: grant.mode,
					scopes: parseJsonArray(grant.scopesJson) as Scope[],
					status: grant.status,
					expiresAt: grant.expiresAt,
				},
				credentialScope: undefined,
				actionPolicy: { scopes: packScopes },
				now,
			});
			return {
				...base,
				grantId: grant.id,
				allowed: result.allowed,
				scopes: result.scopes,
				reasons: result.reasons,
			};
		});
	}

	private effectiveForGrant(
		grant: GrantRow,
		packScopes: Scope[],
		now: number,
	): CapabilityEffective {
		const capabilityGrant = {
			mode: grant.mode,
			scopes: parseJsonArray(grant.scopesJson) as Scope[],
			status: grant.status,
			expiresAt: grant.expiresAt,
		};
		const credentialScope = this.credentialScopeOf(grant);
		const toolRows = this.db
			.select()
			.from(toolGrants)
			.where(eq(toolGrants.grantId, grant.id))
			.all();

		if (toolRows.length === 0) {
			const result = effectiveGrant({
				packScopes,
				capabilityGrant,
				credentialScope,
				actionPolicy: { scopes: packScopes },
				now,
			});
			return {
				grantId: grant.id,
				capabilityType: grant.capabilityType,
				capabilityId: grant.capabilityId,
				mode: grant.mode,
				status: grant.status,
				allowed: result.allowed,
				scopes: result.scopes,
				reasons: result.reasons,
				tools: [],
			};
		}

		const tools = toolRows.map((tool) =>
			this.effectiveForTool(tool, {
				packScopes,
				capabilityGrant,
				credentialScope,
				now,
			}),
		);
		const allowedTools = tools.filter((tool) => tool.allowed);
		return {
			grantId: grant.id,
			capabilityType: grant.capabilityType,
			capabilityId: grant.capabilityId,
			mode: grant.mode,
			status: grant.status,
			allowed: allowedTools.length > 0,
			scopes: unique(allowedTools.flatMap((tool) => tool.scopes)) as Scope[],
			reasons: unique(tools.flatMap((tool) => tool.reasons)),
			tools,
		};
	}

	private effectiveForTool(
		tool: ToolGrantRow,
		input: {
			packScopes: Scope[];
			capabilityGrant: {
				mode: GrantMode;
				scopes: Scope[];
				status: GrantStatus;
				expiresAt: number | null;
			};
			credentialScope: Scope[] | undefined;
			now: number;
		},
	): ToolEffective {
		const toolGrant: ToolGrant = {
			id: tool.id,
			grantId: tool.grantId,
			serverId: tool.serverId,
			toolName: tool.toolName,
			mode: tool.mode,
			scopes: parseJsonArray(tool.scopesJson) as Scope[],
			expiresAt: tool.expiresAt,
		};
		const result = effectiveGrant({
			packScopes: input.packScopes,
			capabilityGrant: input.capabilityGrant,
			toolGrant,
			credentialScope: input.credentialScope,
			actionPolicy: { scopes: input.packScopes },
			now: input.now,
		});
		return {
			toolGrantId: tool.id,
			toolName: tool.toolName,
			mode: tool.mode,
			allowed: result.allowed,
			scopes: result.scopes,
			reasons: result.reasons,
		};
	}

	private credentialScopeOf(grant: GrantRow): Scope[] | undefined {
		if (grant.capabilityType !== "credential") {
			return undefined;
		}
		const binding = this.db
			.select()
			.from(credentialBindings)
			.where(eq(credentialBindings.id, grant.capabilityId))
			.get();
		if (binding?.status !== "active") {
			return [];
		}
		return parseJsonArray(binding.scopesJson) as Scope[];
	}

	estimateTokens(capabilityRefs: string[]): number {
		let total = 0;
		for (const ref of capabilityRefs) {
			const skill = this.db
				.select()
				.from(skillPacks)
				.where(eq(skillPacks.id, ref))
				.get();
			if (skill) {
				total +=
					Math.ceil(skill.manifestJson.length / TOKEN_CHARS_PER_TOKEN) +
					TOKEN_CAPABILITY_OVERHEAD;
				continue;
			}
			const server = this.db
				.select()
				.from(mcpServers)
				.where(eq(mcpServers.id, ref))
				.get();
			if (server) {
				total +=
					Math.ceil(server.toolsJson.length / TOKEN_CHARS_PER_TOKEN) +
					TOKEN_CAPABILITY_OVERHEAD;
				continue;
			}
			total += TOKEN_UNKNOWN_CAPABILITY;
		}
		return total;
	}

	private expireIfDue(pack: PackRow): PackRow {
		if (pack.status !== "active") {
			return pack;
		}
		const { expiresAt } = this.validityOf(pack);
		const at = this.now();
		if (at < expiresAt) {
			return pack;
		}
		this.db
			.update(contextPacks)
			.set({ status: "expired", updatedAt: at })
			.where(eq(contextPacks.id, pack.id))
			.run();
		return { ...pack, status: "expired", updatedAt: at };
	}
}

export function toPackDto(pack: PackRow): PackDto {
	const policy = parsePolicy(pack.policyJson);
	return {
		id: pack.id,
		task: pack.task,
		persona: pack.persona,
		templateId: pack.templateId,
		scopes: parseJsonArray(pack.scopesJson) as Scope[],
		capabilityRefs: parseJsonArray(pack.capabilityRefsJson),
		grantIds: parseJsonArray(pack.grantIdsJson),
		sourceRefs: parseJsonArray(pack.sourceRefsJson),
		ttlSeconds: pack.ttlSeconds,
		tokenBudget: pack.tokenBudget,
		status: pack.status,
		activatedAt: policy.activatedAt ?? null,
		expiresAt: policy.expiresAt ?? null,
		effectiveScopes: policy.effectiveScopes ?? [],
		estimatedTokens: policy.estimatedTokens ?? null,
		createdAt: pack.createdAt,
		updatedAt: pack.updatedAt,
	};
}
