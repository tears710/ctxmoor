import { createHash } from "node:crypto";
import type { Scope } from "@ctxmoor/core";
import { scopeVisible } from "@ctxmoor/core";
import { and, eq, like, or } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject, parseStringArray } from "../db/json";
import {
	agentClients,
	mcpServers,
	ontologyEntities,
	ontologyRelations,
	ontologyTerms,
	skillPacks,
	sourceConnections,
	sourceDocuments,
	sourceSnapshots,
} from "../db/schema";
import { DomainError } from "../errors";
import { createId } from "../ids";
import {
	BUSINESS_ENTITY_TYPES,
	BUSINESS_RELATION_TYPES,
	businessModel,
	findBusinessEntityType,
	findBusinessRelationType,
} from "../ontology/business-model";
import { type ContentCipher, getDefaultCipher } from "./content-cipher";

type EntityRow = typeof ontologyEntities.$inferSelect;
type RelationRow = typeof ontologyRelations.$inferSelect;
type TermRow = typeof ontologyTerms.$inferSelect;
type DocumentRow = typeof sourceDocuments.$inferSelect;
type SourceRow = typeof sourceConnections.$inferSelect;

export interface EntityDto {
	id: string;
	type: string;
	name: string;
	aliases: string[];
	aliasMatches: AliasMatch[];
	attributes: Record<string, unknown>;
	scopes: Scope[];
	evidenceRef: string | null;
	sourceId: string | null;
	documentId: string | null;
	origin: "auto" | "manual";
	createdAt: number;
	updatedAt: number;
}

export interface RelationDto {
	id: string;
	type: string;
	fromEntityId: string;
	toEntityId: string;
	attributes: Record<string, unknown>;
	evidenceRef: string | null;
	origin: "auto" | "manual";
}

export interface EntityDetail extends EntityDto {
	outgoing: Array<RelationDto & { to: EntityDto | null }>;
	incoming: Array<RelationDto & { from: EntityDto | null }>;
}

export interface OntologyStats {
	entities: number;
	relations: number;
	terms: number;
	byType: Record<string, number>;
	documentsScanned: number;
	businessEntities: number;
	businessRelations: number;
	lastBuiltAt: number;
}

export interface RebuildReport extends OntologyStats {
	errors: string[];
}

/** Content fingerprint so consumers can detect ontology changes without diffing. */
export interface OntologyVersion {
	version: string;
	generatedAt: number;
	entities: number;
	relations: number;
}

export interface EntityQuery {
	type?: string;
	query?: string;
	limit?: number;
}

export type AliasMatchType = "exact" | "close" | "broad" | "narrow";

export const ALIAS_MATCH_TYPES: readonly AliasMatchType[] = [
	"exact",
	"close",
	"broad",
	"narrow",
];

export interface AliasMatch {
	name: string;
	matchType: AliasMatchType;
}

const ALIAS_MATCH_SET = new Set<string>(ALIAS_MATCH_TYPES);

/**
 * Aliases live in one JSON array that may mix legacy strings (treated as exact)
 * with `{name, matchType}` objects. Later entries win on a name collision.
 */
export function parseAliasMatches(
	value: string | null | undefined,
): AliasMatch[] {
	if (!value) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	const byName = new Map<string, AliasMatch>();
	const put = (name: string, matchType: AliasMatchType) => {
		const trimmed = name.trim();
		if (!trimmed) return;
		byName.set(trimmed.toLowerCase(), { name: trimmed, matchType });
	};
	for (const item of parsed) {
		if (typeof item === "string") {
			put(item, "exact");
			continue;
		}
		if (!item || typeof item !== "object") continue;
		const name = (item as { name?: unknown }).name;
		const matchType = (item as { matchType?: unknown }).matchType;
		if (typeof name !== "string") continue;
		put(
			name,
			typeof matchType === "string" && ALIAS_MATCH_SET.has(matchType)
				? (matchType as AliasMatchType)
				: "exact",
		);
	}
	return [...byName.values()];
}

/** Explicit matches override existing ones; legacy strings default to exact. */
export function mergeAliasMatches(
	existingJson: string | null | undefined,
	aliases: string[] = [],
	aliasMatches: AliasMatch[] = [],
): AliasMatch[] {
	const merged = new Map(
		parseAliasMatches(existingJson).map((match) => [
			match.name.toLowerCase(),
			match,
		]),
	);
	for (const alias of aliases) {
		const name = alias.trim();
		if (name && !merged.has(name.toLowerCase())) {
			merged.set(name.toLowerCase(), { name, matchType: "exact" });
		}
	}
	for (const match of aliasMatches) {
		const name = match.name.trim();
		if (!name) continue;
		const matchType = ALIAS_MATCH_SET.has(match.matchType)
			? match.matchType
			: "exact";
		merged.set(name.toLowerCase(), { name, matchType });
	}
	return [...merged.values()];
}

/** Seed vocabulary: entity/relation types the platform understands by default. */
const SEED_TERMS: Array<{
	kind: "entity" | "relation";
	name: string;
	label: string;
	description: string;
}> = [
	{
		kind: "entity",
		name: "agent",
		label: "Agent 客户端",
		description: "接入的 Agent（Qoder / Claude Code / Codex）",
	},
	{
		kind: "entity",
		name: "skill",
		label: "Skill",
		description: "扫描到的 Agent Skill",
	},
	{
		kind: "entity",
		name: "mcp_server",
		label: "MCP Server",
		description: "扫描到的 MCP 服务",
	},
	{
		kind: "entity",
		name: "document",
		label: "文档",
		description: "本地文件或 Cookie 桥接抓取的文档",
	},
	{
		kind: "entity",
		name: "source",
		label: "数据来源",
		description: "文件目录或外部系统连接",
	},
	{
		kind: "entity",
		name: "person",
		label: "人员",
		description: "文档中抽取的人员",
	},
	{
		kind: "entity",
		name: "organization",
		label: "组织",
		description: "文档中抽取的组织/客户",
	},
	{
		kind: "entity",
		name: "project",
		label: "项目",
		description: "文档中抽取的项目",
	},
	{
		kind: "relation",
		name: "uses",
		label: "使用",
		description: "Agent 使用 Skill",
	},
	{
		kind: "relation",
		name: "provides",
		label: "提供",
		description: "Agent 提供 MCP 服务",
	},
	{
		kind: "relation",
		name: "mentions",
		label: "提及",
		description: "文档提及实体",
	},
	{
		kind: "relation",
		name: "member_of",
		label: "隶属",
		description: "人员隶属组织",
	},
];

function toEntityDto(row: EntityRow): EntityDto {
	const aliasMatches = parseAliasMatches(row.aliasesJson);
	return {
		id: row.id,
		type: row.type,
		name: row.name,
		aliases: aliasMatches.map((match) => match.name),
		aliasMatches,
		attributes: parseObject(row.attributesJson),
		scopes: parseStringArray(row.scopesJson) as Scope[],
		evidenceRef: row.evidenceRef,
		sourceId: row.sourceId,
		documentId: row.documentId,
		origin: row.origin,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

function toRelationDto(row: RelationRow): RelationDto {
	return {
		id: row.id,
		type: row.type,
		fromEntityId: row.fromEntityId,
		toEntityId: row.toEntityId,
		attributes: parseObject(row.attributesJson),
		evidenceRef: row.evidenceRef,
		origin: row.origin,
	};
}

function stringField(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Deterministic ontology built from registered capabilities and ingested
 * documents. There is no reasoning engine: entities are rows, relations are
 * edges, and every row keeps its evidence reference (source id / document id).
 */
export class OntologyService {
	private readonly db: DaemonDatabase;
	private readonly now: () => number;
	private readonly cipher: ContentCipher;
	private pausedSourcesCache: Set<string> | null = null;
	private documentIdsCache: Set<string> | null = null;

	constructor(options: {
		db: DaemonDatabase;
		now?: () => number;
		cipher?: ContentCipher;
	}) {
		this.db = options.db;
		this.now = options.now ?? Date.now;
		this.cipher = options.cipher ?? getDefaultCipher();
	}

	rebuild(): RebuildReport {
		const errors: string[] = [];
		// Manual business rows are authored by the owner and survive rebuilds.
		this.db
			.delete(ontologyRelations)
			.where(eq(ontologyRelations.origin, "auto"))
			.run();
		this.db
			.delete(ontologyEntities)
			.where(eq(ontologyEntities.origin, "auto"))
			.run();
		this.seedTerms();

		const at = this.now();
		const entityByName = new Map<string, EntityRow>();
		for (const row of this.db
			.select()
			.from(ontologyEntities)
			.where(eq(ontologyEntities.origin, "manual"))
			.all()) {
			entityByName.set(`${row.type}\u0000${row.name.toLowerCase()}`, row);
		}

		const upsert = (input: {
			type: string;
			name: string;
			aliases?: string[];
			aliasMatches?: AliasMatch[];
			attributes?: Record<string, unknown>;
			scopes?: Scope[];
			sourceId?: string | null;
			documentId?: string | null;
			evidenceRef?: string | null;
		}): EntityRow => {
			const key = `${input.type}\u0000${input.name.toLowerCase()}`;
			const existing = entityByName.get(key);
			if (existing?.origin === "manual") {
				return existing;
			}
			if (existing) {
				const merged: EntityRow = {
					...existing,
					aliasesJson: JSON.stringify(
						mergeAliasMatches(
							existing.aliasesJson,
							input.aliases,
							input.aliasMatches,
						),
					),
					attributesJson: JSON.stringify({
						...parseObject(existing.attributesJson),
						...(input.attributes ?? {}),
					}),
					scopesJson: JSON.stringify([
						...new Set([
							...parseStringArray(existing.scopesJson),
							...(input.scopes ?? []),
						]),
					]),
					updatedAt: at,
				};
				this.db
					.update(ontologyEntities)
					.set({
						aliasesJson: merged.aliasesJson,
						attributesJson: merged.attributesJson,
						scopesJson: merged.scopesJson,
						updatedAt: at,
					})
					.where(eq(ontologyEntities.id, existing.id))
					.run();
				entityByName.set(key, merged);
				return merged;
			}
			const row: EntityRow = {
				id: createId("ent"),
				type: input.type,
				name: input.name,
				aliasesJson: JSON.stringify(
					mergeAliasMatches(null, input.aliases, input.aliasMatches),
				),
				attributesJson: JSON.stringify(input.attributes ?? {}),
				scopesJson: JSON.stringify(input.scopes ?? []),
				sourceId: input.sourceId ?? null,
				documentId: input.documentId ?? null,
				evidenceRef: input.evidenceRef ?? null,
				origin: "auto",
				createdAt: at,
				updatedAt: at,
			};
			this.db.insert(ontologyEntities).values(row).run();
			entityByName.set(key, row);
			return row;
		};

		const link = (
			type: string,
			fromEntityId: string,
			toEntityId: string,
			input: {
				attributes?: Record<string, unknown>;
				evidenceRef?: string | null;
				sourceId?: string | null;
				documentId?: string | null;
			} = {},
		): void => {
			const exists = this.db
				.select()
				.from(ontologyRelations)
				.where(
					and(
						eq(ontologyRelations.type, type),
						eq(ontologyRelations.fromEntityId, fromEntityId),
						eq(ontologyRelations.toEntityId, toEntityId),
					),
				)
				.get();
			if (exists) {
				return;
			}
			this.db
				.insert(ontologyRelations)
				.values({
					id: createId("rel"),
					type,
					fromEntityId,
					toEntityId,
					attributesJson: JSON.stringify(input.attributes ?? {}),
					sourceId: input.sourceId ?? null,
					documentId: input.documentId ?? null,
					evidenceRef: input.evidenceRef ?? null,
					origin: "auto",
					createdAt: at,
					updatedAt: at,
				})
				.run();
		};

		const agents = this.db.select().from(agentClients).all();
		const agentEntityByKind = new Map<string, EntityRow>();
		for (const agent of agents) {
			const row = upsert({
				type: "agent",
				name: agent.name,
				attributes: { kind: agent.kind, status: agent.status },
				evidenceRef: agent.configPath ?? undefined,
			});
			agentEntityByKind.set(agent.kind, row);
		}

		for (const skill of this.db.select().from(skillPacks).all()) {
			const row = upsert({
				type: "skill",
				name: skill.name,
				attributes: {
					version: skill.version,
					evalStatus: skill.evalStatus,
					sourcePath: skill.sourcePath,
				},
				evidenceRef: skill.sourcePath,
			});
			for (const kind of parseStringArray(skill.compatibleAgentsJson)) {
				const agent = agentEntityByKind.get(kind);
				if (agent) {
					link("uses", agent.id, row.id, {
						evidenceRef: skill.sourcePath,
					});
				}
			}
		}

		for (const server of this.db.select().from(mcpServers).all()) {
			const row = upsert({
				type: "mcp_server",
				name: server.name,
				attributes: {
					transport: server.transport,
					endpoint: server.endpoint,
					health: server.health,
				},
				evidenceRef: server.endpoint ?? undefined,
			});
			if (server.ownerAgentId) {
				const owner = this.db
					.select()
					.from(agentClients)
					.where(eq(agentClients.id, server.ownerAgentId))
					.get();
				const agentRow = owner ? agentEntityByKind.get(owner.kind) : undefined;
				if (agentRow) {
					link("provides", agentRow.id, row.id, {
						evidenceRef: server.endpoint ?? undefined,
					});
				}
			}
		}

		const sources = new Map(
			this.db
				.select()
				.from(sourceConnections)
				.all()
				.map((row) => [row.id, row] as const),
		);
		let documentsScanned = 0;
		for (const document of this.db.select().from(sourceDocuments).all()) {
			documentsScanned += 1;
			const source = sources.get(document.sourceId);
			const documentEntity = upsert({
				type: "document",
				name: document.path,
				attributes: {
					mime: document.mime,
					bytes: document.bytes,
					sourceId: document.sourceId,
				},
				scopes: source ? (parseStringArray(source.scopesJson) as Scope[]) : [],
				sourceId: document.sourceId,
				documentId: document.id,
				evidenceRef: `source:${document.sourceId}/doc:${document.id}`,
			});
			this.extractDocument(
				document,
				source,
				documentEntity,
				upsert,
				link,
				errors,
			);
		}

		const stats = this.stats();
		return { ...stats, documentsScanned, errors };
	}

	private documentContent(document: DocumentRow): string {
		if (!document.currentVersionId) {
			return "";
		}
		const snapshot = this.db
			.select()
			.from(sourceSnapshots)
			.where(eq(sourceSnapshots.id, document.currentVersionId))
			.get();
		if (!snapshot || snapshot.status !== "active") {
			return "";
		}
		try {
			return this.cipher.decrypt(snapshot.cipherText);
		} catch {
			return "";
		}
	}

	private extractDocument(
		document: DocumentRow,
		source: SourceRow | undefined,
		documentEntity: EntityRow,
		upsert: (input: {
			type: string;
			name: string;
			aliases?: string[];
			aliasMatches?: AliasMatch[];
			attributes?: Record<string, unknown>;
			scopes?: Scope[];
			sourceId?: string | null;
			documentId?: string | null;
			evidenceRef?: string | null;
		}) => EntityRow,
		link: (
			type: string,
			fromEntityId: string,
			toEntityId: string,
			input?: {
				attributes?: Record<string, unknown>;
				evidenceRef?: string | null;
				sourceId?: string | null;
				documentId?: string | null;
			},
		) => void,
		errors: string[],
	): void {
		const isJson =
			(document.mime ?? "").includes("json") ||
			document.path.toLowerCase().endsWith(".json");
		if (!isJson) {
			return;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(this.documentContent(document));
		} catch {
			return;
		}
		const root = parsed as {
			entities?: unknown;
			relations?: unknown;
		};
		if (!root || typeof root !== "object") {
			return;
		}
		const sourceScopes = source
			? (parseStringArray(source.scopesJson) as Scope[])
			: [];
		const evidenceRef = `source:${document.sourceId}/doc:${document.id}`;
		const byName = new Map<string, EntityRow>();

		if (Array.isArray(root.entities)) {
			for (const raw of root.entities) {
				if (raw === null || typeof raw !== "object") {
					continue;
				}
				const type = stringField((raw as { type?: unknown }).type);
				const name = stringField((raw as { name?: unknown }).name);
				if (!type || !name) {
					errors.push(`document ${document.id}: entity needs type and name`);
					continue;
				}
				const aliasesRaw = (raw as { aliases?: unknown }).aliases;
				const scopesRaw = (raw as { scopes?: unknown }).scopes;
				const attributesRaw = (raw as { attributes?: unknown }).attributes;
				const row = upsert({
					type,
					name,
					aliasMatches: Array.isArray(aliasesRaw)
						? parseAliasMatches(JSON.stringify(aliasesRaw))
						: [],
					attributes:
						attributesRaw &&
						typeof attributesRaw === "object" &&
						!Array.isArray(attributesRaw)
							? (attributesRaw as Record<string, unknown>)
							: {},
					scopes: Array.isArray(scopesRaw)
						? [
								...new Set([
									...sourceScopes,
									...scopesRaw.filter(
										(scope): scope is string => typeof scope === "string",
									),
								]),
							]
						: sourceScopes,
					sourceId: document.sourceId,
					documentId: document.id,
					evidenceRef,
				});
				byName.set(name.toLowerCase(), row);
				link("mentions", documentEntity.id, row.id, {
					evidenceRef,
					sourceId: document.sourceId,
					documentId: document.id,
				});
			}
		}

		if (Array.isArray(root.relations)) {
			for (const raw of root.relations) {
				if (raw === null || typeof raw !== "object") {
					continue;
				}
				const type = stringField((raw as { type?: unknown }).type);
				const from = stringField((raw as { from?: unknown }).from);
				const to = stringField((raw as { to?: unknown }).to);
				if (!type || !from || !to) {
					errors.push(`document ${document.id}: relation needs type/from/to`);
					continue;
				}
				const fromRow = byName.get(from.toLowerCase());
				const toRow = byName.get(to.toLowerCase());
				if (!fromRow || !toRow) {
					errors.push(
						`document ${document.id}: relation ${type} references unknown entity`,
					);
					continue;
				}
				const attributesRaw = (raw as { attributes?: unknown }).attributes;
				link(type, fromRow.id, toRow.id, {
					attributes:
						attributesRaw &&
						typeof attributesRaw === "object" &&
						!Array.isArray(attributesRaw)
							? (attributesRaw as Record<string, unknown>)
							: {},
					evidenceRef,
					sourceId: document.sourceId,
					documentId: document.id,
				});
			}
		}
	}

	private seedTerms(): void {
		const at = this.now();
		const terms = [
			...SEED_TERMS,
			...BUSINESS_ENTITY_TYPES.map((entry) => ({
				kind: "entity" as const,
				name: entry.type,
				label: entry.label,
				description: entry.description,
			})),
			...BUSINESS_RELATION_TYPES.map((entry) => ({
				kind: "relation" as const,
				name: entry.type,
				label: entry.label,
				description: entry.description,
			})),
		];
		for (const term of terms) {
			const existing = this.db
				.select()
				.from(ontologyTerms)
				.where(
					and(
						eq(ontologyTerms.kind, term.kind),
						eq(ontologyTerms.name, term.name),
					),
				)
				.get();
			if (existing) {
				continue;
			}
			this.db
				.insert(ontologyTerms)
				.values({
					id: createId("term"),
					kind: term.kind,
					name: term.name,
					label: term.label,
					description: term.description,
					scopesJson: JSON.stringify([]),
					createdAt: at,
					updatedAt: at,
				})
				.run();
		}
	}

	terms(): TermRow[] {
		return this.db.select().from(ontologyTerms).all();
	}

	/** Blueprint of business types and relations; static and versioned in code. */
	businessModel() {
		return businessModel();
	}

	/** Owner-authored business graph; rebuilds never delete these rows. */
	businessList(): { entities: EntityDto[]; relations: RelationDto[] } {
		const entities = this.db
			.select()
			.from(ontologyEntities)
			.where(eq(ontologyEntities.origin, "manual"))
			.all()
			.sort((left, right) => left.name.localeCompare(right.name))
			.map(toEntityDto);
		const ids = new Set(entities.map((entity) => entity.id));
		const relations = this.db
			.select()
			.from(ontologyRelations)
			.where(eq(ontologyRelations.origin, "manual"))
			.all()
			.filter((row) => ids.has(row.fromEntityId) && ids.has(row.toEntityId))
			.map(toRelationDto);
		return { entities, relations };
	}

	createBusinessEntity(input: {
		type: string;
		name: string;
		aliases?: string[];
		aliasMatches?: AliasMatch[];
		attributes?: Record<string, unknown>;
		scopes?: Scope[];
	}): EntityDto {
		const type = findBusinessEntityType(input.type);
		if (!type) {
			throw new DomainError("INVALID_INPUT");
		}
		const name = input.name.trim();
		if (!name) {
			throw new DomainError("INVALID_INPUT");
		}
		const at = this.now();
		const scopes = [...new Set(input.scopes ?? [])];
		const existing = this.db
			.select()
			.from(ontologyEntities)
			.where(
				and(
					eq(ontologyEntities.type, type.type),
					eq(ontologyEntities.name, name),
				),
			)
			.get();
		const aliasMatches = mergeAliasMatches(
			existing?.aliasesJson ?? null,
			input.aliases,
			input.aliasMatches,
		);
		if (existing) {
			const merged: EntityRow = {
				...existing,
				aliasesJson: JSON.stringify(aliasMatches),
				attributesJson: JSON.stringify({
					...parseObject(existing.attributesJson),
					...(input.attributes ?? {}),
				}),
				scopesJson: JSON.stringify([
					...new Set([...parseStringArray(existing.scopesJson), ...scopes]),
				]),
				origin: "manual",
				sourceId: null,
				documentId: null,
				evidenceRef: `manual:${existing.id}`,
				updatedAt: at,
			};
			this.db
				.update(ontologyEntities)
				.set({
					aliasesJson: merged.aliasesJson,
					attributesJson: merged.attributesJson,
					scopesJson: merged.scopesJson,
					origin: "manual",
					sourceId: null,
					documentId: null,
					evidenceRef: merged.evidenceRef,
					updatedAt: at,
				})
				.where(eq(ontologyEntities.id, existing.id))
				.run();
			return toEntityDto(merged);
		}
		const row: EntityRow = {
			id: createId("ent"),
			type: type.type,
			name,
			aliasesJson: JSON.stringify(aliasMatches),
			attributesJson: JSON.stringify(input.attributes ?? {}),
			scopesJson: JSON.stringify(scopes),
			sourceId: null,
			documentId: null,
			evidenceRef: null,
			origin: "manual",
			createdAt: at,
			updatedAt: at,
		};
		row.evidenceRef = `manual:${row.id}`;
		this.db.insert(ontologyEntities).values(row).run();
		return toEntityDto(row);
	}

	deleteBusinessEntity(id: string): void {
		const row = this.db
			.select()
			.from(ontologyEntities)
			.where(eq(ontologyEntities.id, id))
			.get();
		if (!row) {
			throw new DomainError("ONTOLOGY_NOT_FOUND");
		}
		if (row.origin !== "manual") {
			throw new DomainError("INVALID_INPUT");
		}
		this.db
			.delete(ontologyRelations)
			.where(
				or(
					eq(ontologyRelations.fromEntityId, id),
					eq(ontologyRelations.toEntityId, id),
				),
			)
			.run();
		this.db.delete(ontologyEntities).where(eq(ontologyEntities.id, id)).run();
	}

	createBusinessRelation(input: {
		type: string;
		from: string;
		to: string;
		attributes?: Record<string, unknown>;
	}): RelationDto {
		const type = findBusinessRelationType(input.type);
		if (!type) {
			throw new DomainError("INVALID_INPUT");
		}
		const fromRow = this.db
			.select()
			.from(ontologyEntities)
			.where(eq(ontologyEntities.id, input.from))
			.get();
		const toRow = this.db
			.select()
			.from(ontologyEntities)
			.where(eq(ontologyEntities.id, input.to))
			.get();
		if (!fromRow || !toRow) {
			throw new DomainError("ONTOLOGY_NOT_FOUND");
		}
		if (!type.from.includes(fromRow.type) || !type.to.includes(toRow.type)) {
			throw new DomainError("INVALID_INPUT");
		}
		const at = this.now();
		const existing = this.db
			.select()
			.from(ontologyRelations)
			.where(
				and(
					eq(ontologyRelations.type, type.type),
					eq(ontologyRelations.fromEntityId, input.from),
					eq(ontologyRelations.toEntityId, input.to),
				),
			)
			.get();
		if (existing) {
			if (existing.origin === "manual") {
				return toRelationDto(existing);
			}
			const merged: RelationRow = {
				...existing,
				attributesJson: JSON.stringify({
					...parseObject(existing.attributesJson),
					...(input.attributes ?? {}),
				}),
				origin: "manual",
				evidenceRef: `manual:${existing.id}`,
				updatedAt: at,
			};
			this.db
				.update(ontologyRelations)
				.set({
					attributesJson: merged.attributesJson,
					origin: "manual",
					evidenceRef: merged.evidenceRef,
					updatedAt: at,
				})
				.where(eq(ontologyRelations.id, existing.id))
				.run();
			return toRelationDto(merged);
		}
		const row: RelationRow = {
			id: createId("rel"),
			type: type.type,
			fromEntityId: input.from,
			toEntityId: input.to,
			attributesJson: JSON.stringify(input.attributes ?? {}),
			sourceId: null,
			documentId: null,
			evidenceRef: null,
			origin: "manual",
			createdAt: at,
			updatedAt: at,
		};
		row.evidenceRef = `manual:${row.id}`;
		this.db.insert(ontologyRelations).values(row).run();
		return toRelationDto(row);
	}

	deleteBusinessRelation(id: string): void {
		const row = this.db
			.select()
			.from(ontologyRelations)
			.where(eq(ontologyRelations.id, id))
			.get();
		if (!row) {
			throw new DomainError("ONTOLOGY_NOT_FOUND");
		}
		if (row.origin !== "manual") {
			throw new DomainError("INVALID_INPUT");
		}
		this.db.delete(ontologyRelations).where(eq(ontologyRelations.id, id)).run();
	}

	version(scope?: Scope[] | null): OntologyVersion {
		const rows = this.db
			.select()
			.from(ontologyEntities)
			.all()
			.filter((row) => this.visible(row, scope ?? null));
		const ids = new Set(rows.map((row) => row.id));
		const relations = this.db
			.select()
			.from(ontologyRelations)
			.all()
			.filter((row) => ids.has(row.fromEntityId) && ids.has(row.toEntityId));
		const fingerprint = JSON.stringify({
			entities: rows
				.map((row) => [row.id, row.updatedAt])
				.sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
			relations: relations
				.map((row) => [row.id, row.updatedAt])
				.sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
		});
		return {
			version: createHash("sha256")
				.update(fingerprint)
				.digest("hex")
				.slice(0, 16),
			generatedAt: this.now(),
			entities: rows.length,
			relations: relations.length,
		};
	}

	stats(scope?: Scope[] | null): OntologyStats {
		const rows = this.db.select().from(ontologyEntities).all();
		const visible = scope
			? rows.filter((row) => this.visible(row, scope))
			: rows;
		const byType: Record<string, number> = {};
		for (const row of visible) {
			byType[row.type] = (byType[row.type] ?? 0) + 1;
		}
		const relationRows = this.db.select().from(ontologyRelations).all();
		const visibleIds = new Set(visible.map((row) => row.id));
		const relations = scope
			? relationRows.filter(
					(row) =>
						visibleIds.has(row.fromEntityId) && visibleIds.has(row.toEntityId),
				)
			: relationRows;
		const manualRelations = this.db
			.select()
			.from(ontologyRelations)
			.where(eq(ontologyRelations.origin, "manual"))
			.all();
		return {
			entities: visible.length,
			relations: relations.length,
			terms: this.db.select().from(ontologyTerms).all().length,
			byType,
			documentsScanned: this.db.select().from(sourceDocuments).all().length,
			businessEntities: visible.filter((row) => row.origin === "manual").length,
			businessRelations: scope
				? manualRelations.filter(
						(row) =>
							visibleIds.has(row.fromEntityId) &&
							visibleIds.has(row.toEntityId),
					).length
				: manualRelations.length,
			lastBuiltAt:
				rows.reduce((latest, row) => Math.max(latest, row.updatedAt), 0) ||
				this.now(),
		};
	}

	search(query: EntityQuery, scope: Scope[] | null): EntityDto[] {
		const needle = query.query?.trim();
		const conditions = [
			query.type ? eq(ontologyEntities.type, query.type) : undefined,
			needle
				? or(
						like(ontologyEntities.name, `%${needle}%`),
						like(ontologyEntities.aliasesJson, `%${needle}%`),
					)
				: undefined,
		].filter((condition) => condition !== undefined);
		let rows =
			conditions.length === 0
				? this.db.select().from(ontologyEntities).all()
				: this.db
						.select()
						.from(ontologyEntities)
						.where(and(...conditions))
						.all();
		rows = rows.filter((row) => this.visible(row, scope));
		return rows
			.sort((left, right) => left.name.localeCompare(right.name))
			.slice(0, query.limit ?? 50)
			.map(toEntityDto);
	}

	get(id: string, scope: Scope[] | null): EntityDetail {
		const row = this.db
			.select()
			.from(ontologyEntities)
			.where(eq(ontologyEntities.id, id))
			.get();
		if (!row || !this.visible(row, scope)) {
			throw new DomainError("ONTOLOGY_NOT_FOUND");
		}
		const outgoing = this.db
			.select()
			.from(ontologyRelations)
			.where(eq(ontologyRelations.fromEntityId, id))
			.all();
		const incoming = this.db
			.select()
			.from(ontologyRelations)
			.where(eq(ontologyRelations.toEntityId, id))
			.all();
		const resolve = (entityId: string): EntityDto | null => {
			const target = this.db
				.select()
				.from(ontologyEntities)
				.where(eq(ontologyEntities.id, entityId))
				.get();
			return target && this.visible(target, scope) ? toEntityDto(target) : null;
		};
		return {
			...toEntityDto(row),
			outgoing: outgoing
				.map((relation) => ({
					...toRelationDto(relation),
					to: resolve(relation.toEntityId),
				}))
				.filter((relation) => relation.to !== null),
			incoming: incoming
				.map((relation) => ({
					...toRelationDto(relation),
					from: resolve(relation.fromEntityId),
				}))
				.filter((relation) => relation.from !== null),
		};
	}

	neighbors(id: string, scope: Scope[] | null, depth = 1): EntityDto[] {
		this.get(id, scope);
		const visited = new Set<string>([id]);
		let frontier = [id];
		for (let round = 0; round < Math.max(1, Math.min(depth, 3)); round++) {
			const next: string[] = [];
			for (const current of frontier) {
				const rows = this.db
					.select()
					.from(ontologyRelations)
					.where(
						or(
							eq(ontologyRelations.fromEntityId, current),
							eq(ontologyRelations.toEntityId, current),
						),
					)
					.all();
				for (const relation of rows) {
					for (const candidate of [
						relation.fromEntityId,
						relation.toEntityId,
					]) {
						if (!visited.has(candidate)) {
							visited.add(candidate);
							next.push(candidate);
						}
					}
				}
			}
			frontier = next;
			if (frontier.length === 0) {
				break;
			}
		}
		visited.delete(id);
		return [...visited]
			.flatMap((entityId) => {
				const row = this.db
					.select()
					.from(ontologyEntities)
					.where(eq(ontologyEntities.id, entityId))
					.get();
				return row && this.visible(row, scope) ? [toEntityDto(row)] : [];
			})
			.sort((left, right) => left.name.localeCompare(right.name));
	}

	/** JSON-LD graph plus a SHACL-lite node-shape document for interchange. */
	exportJsonLd(scope: Scope[] | null): {
		version: string;
		generatedAt: number;
		jsonld: Record<string, unknown>;
		shacl: Record<string, unknown>;
	} {
		const rows = this.db
			.select()
			.from(ontologyEntities)
			.all()
			.filter((row) => this.visible(row, scope));
		const ids = new Set(rows.map((row) => row.id));
		const relations = this.db
			.select()
			.from(ontologyRelations)
			.all()
			.filter((row) => ids.has(row.fromEntityId) && ids.has(row.toEntityId));

		const jsonld = {
			businessModel: businessModel(),
			"@context": {
				ctx: "urn:ctxmoor:",
				name: "ctx:name",
				aliases: "ctx:aliases",
				aliasMatches: "ctx:aliasMatches",
				scopes: "ctx:scopes",
				attributes: "ctx:attributes",
				from: { "@type": "@id", "@id": "ctx:from" },
				to: { "@type": "@id", "@id": "ctx:to" },
			},
			"@graph": [
				...rows.map((row) => {
					const aliasMatches = parseAliasMatches(row.aliasesJson);
					return {
						"@id": `urn:ctxmoor:entity:${row.id}`,
						"@type": `urn:ctxmoor:type:${row.type}`,
						name: row.name,
						aliases: aliasMatches.map((match) => match.name),
						aliasMatches,
						scopes: parseStringArray(row.scopesJson),
						attributes: parseObject(row.attributesJson),
						evidence: row.evidenceRef,
						origin: row.origin,
					};
				}),
				...relations.map((row) => ({
					"@id": `urn:ctxmoor:relation:${row.id}`,
					"@type": `urn:ctxmoor:relation:${row.type}`,
					from: { "@id": `urn:ctxmoor:entity:${row.fromEntityId}` },
					to: { "@id": `urn:ctxmoor:entity:${row.toEntityId}` },
					attributes: parseObject(row.attributesJson),
				})),
			],
		};

		const types = [...new Set(rows.map((row) => row.type))];
		const shacl = {
			"@context": {
				sh: "http://www.w3.org/ns/shacl#",
				ctx: "urn:ctxmoor:",
				xsd: "http://www.w3.org/2001/XMLSchema#",
			},
			"@graph": types.map((type) => ({
				"@id": `urn:ctxmoor:shape:${type}`,
				"@type": "sh:NodeShape",
				targetClass: `urn:ctxmoor:type:${type}`,
				property: [
					{
						path: "ctx:name",
						minCount: 1,
						maxCount: 1,
						datatype: "xsd:string",
					},
					{
						path: "ctx:scopes",
						minCount: 0,
						nodeKind: "sh:Literal",
					},
				],
			})),
		};
		return { ...this.version(scope), jsonld, shacl };
	}

	private pausedSources(): Set<string> {
		if (this.pausedSourcesCache === null) {
			this.pausedSourcesCache = new Set(
				this.db
					.select()
					.from(sourceConnections)
					.where(eq(sourceConnections.status, "paused"))
					.all()
					.map((row) => row.id),
			);
		}
		return this.pausedSourcesCache;
	}

	private documentIds(): Set<string> {
		if (this.documentIdsCache === null) {
			this.documentIdsCache = new Set(
				this.db
					.select()
					.from(sourceDocuments)
					.all()
					.map((row) => row.id),
			);
		}
		return this.documentIdsCache;
	}

	private visible(row: EntityRow, scope: Scope[] | null): boolean {
		if (row.sourceId && this.pausedSources().has(row.sourceId)) {
			return false;
		}
		// A deleted source document invalidates the evidence behind its rows.
		if (row.documentId && !this.documentIds().has(row.documentId)) {
			return false;
		}
		if (scope === null) {
			return true;
		}
		return scopeVisible(scope, parseStringArray(row.scopesJson) as Scope[]);
	}
}

export type { EntityRow };
