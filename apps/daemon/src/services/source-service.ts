import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import type { Scope } from "@ctxmoor/core";
import { redact } from "@ctxmoor/core";
import { and, eq, or } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject, parseStringArray } from "../db/json";
import {
	agentGrants,
	contextPacks,
	memoryClaimEvidence,
	memoryClaims,
	memoryPacks,
	memoryPackVersions,
	ontologyEntities,
	ontologyRelations,
	sourceConnections,
	sourceDocuments,
	sourceSnapshots,
} from "../db/schema";
import { DomainError } from "../errors";
import { createId } from "../ids";
import { type ContentCipher, getDefaultCipher } from "./content-cipher";
import {
	collectKnowledgeBase,
	isKnowledgeProvider,
	type KnowledgeBaseConfig,
	type KnowledgeDeps,
} from "./knowledge-adapters";

export const MAX_DOCUMENT_CHARS = 200_000;
export const MAX_FETCH_BYTES = 1_000_000;
export const MAX_DIRECTORY_FILES = 200;
const MAX_DIRECTORY_DEPTH = 4;
const FETCH_TIMEOUT_MS = 10_000;

export const DEFAULT_EXTENSIONS = [
	".md",
	".markdown",
	".txt",
	".json",
	".jsonl",
	".csv",
	".tsv",
	".yaml",
	".yml",
	".html",
	".htm",
	".xml",
];

/** Basenames that commonly hold secrets; never ingested as documents. */
const SENSITIVE_BASENAMES =
	/^(\.env(\.|$)|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|credentials?|secrets?|cookies?|.*\.(pem|key|p12|pfx|keystore))$/i;

const MIME_BY_EXT: Record<string, string> = {
	".md": "text/markdown",
	".markdown": "text/markdown",
	".txt": "text/plain",
	".json": "application/json",
	".jsonl": "application/x-ndjson",
	".csv": "text/csv",
	".tsv": "text/tab-separated-values",
	".yaml": "application/yaml",
	".yml": "application/yaml",
	".html": "text/html",
	".htm": "text/html",
	".xml": "application/xml",
};

export interface LocalFileConfig {
	path: string;
	extensions?: string[];
}

export interface CookieHttpConfig {
	url: string;
	headers?: Record<string, string>;
	/** Tests only: allow loopback/private targets. Rejected in production. */
	allowPrivate?: boolean;
}

/**
 * Inventory-only connection for agent memory/knowledge. Until the first sync,
 * bodies stay on the host; `contentIngested` flips to true once ciphertext
 * versions are stored.
 */
export interface ManifestConfig {
	root: string;
	scope: "user" | "project";
	client: string;
	entryCount: number;
	totalBytes: number;
	entries: Array<{ path: string; bytes: number; hash: string }>;
	contentIngested: boolean;
}

export interface SourceDto {
	id: string;
	kind:
		| "local_file"
		| "cookie_http"
		| "agent_memory"
		| "agent_knowledge"
		| "knowledge_base"
		| "derived";
	name: string;
	scopes: Scope[];
	status: "active" | "paused" | "error" | "deleted";
	credentialId: string | null;
	lastSyncedAt: number | null;
	lastError: string | null;
	deletedAt: number | null;
	documentCount: number;
	configSummary: Record<string, unknown>;
	createdAt: number;
}

export interface SourceDocumentDto {
	id: string;
	sourceId: string;
	path: string;
	mime: string | null;
	bytes: number;
	hash: string;
	currentVersionId: string | null;
	content: string;
	fetchedAt: number;
	/** Content skipped because the remote document is unchanged since the cursor. */
	unchanged?: boolean;
}

export interface SourceVersionDto {
	id: string;
	sourceId: string;
	documentId: string | null;
	path: string;
	version: number;
	hash: string;
	bytes: number;
	mime: string | null;
	keyLocator: string;
	keyVersion: number;
	status: "active" | "pending_delete";
	createdAt: number;
	isCurrent: boolean;
}

export interface GeneratedDocument {
	path: string;
	mime: string | null;
	content: string;
}

export interface MaterializeReport {
	sourceId: string;
	created: boolean;
	documents: number;
	removed: number;
	versions: number;
}

export interface SyncReport {
	sourceId: string;
	documents: number;
	removed: number;
	versions: number;
	errors: string[];
}

export interface DeleteReport {
	sourceId: string;
	deletedAt: number;
	revokedGrants: number;
}

export interface PurgeReport {
	sourceId: string;
	documents: number;
	versions: number;
	detachedPacks: number;
	/** True when the raw connection was available and VACUUM ran after purge. */
	vacuumed: boolean;
	pageCount: number | null;
}

export interface SourceServiceOptions {
	db: DaemonDatabase;
	now?: () => number;
	fetchImpl?: typeof fetch;
	cipher?: ContentCipher;
	/** Raw handle used only to reclaim freed pages after a physical purge. */
	sqlite?: Database;
	/** Test seams for knowledge adapters (command runner, fetch, env). */
	knowledge?: KnowledgeDeps;
}

type SourceRow = typeof sourceConnections.$inferSelect;
type DocumentRow = typeof sourceDocuments.$inferSelect;
type SnapshotRow = typeof sourceSnapshots.$inferSelect;
type Transaction = Parameters<Parameters<DaemonDatabase["transaction"]>[0]>[0];

interface CollectedDocument {
	path: string;
	mime: string | null;
	bytes: number;
	hash: string;
	content: string;
	fetchedAt: number;
	/** Content skipped because the remote document is unchanged since the cursor. */
	unchanged?: boolean;
}

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

export function isSensitiveBasename(name: string): boolean {
	return SENSITIVE_BASENAMES.test(name);
}

/**
 * SSRF guard for cookie-backed reads: http(s) only, no redirects, and no
 * loopback / link-local / private literals unless explicitly allowed for tests.
 * Hostnames are not resolved here, so DNS-rebinding remains out of scope; the
 * cookie source is meant for known internal endpoints.
 */
export function assertFetchableUrl(url: string, allowPrivate = false): URL {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new DomainError("INVALID_INPUT");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new DomainError("INVALID_INPUT");
	}
	if (allowPrivate) {
		return parsed;
	}
	const host = parsed.hostname.toLowerCase();
	const blocked =
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local") ||
		host.endsWith(".internal") ||
		/^\d{1,3}(\.\d{1,3}){3}$/.test(host)
			? isPrivateIpv4(host) || host === "0.0.0.0"
			: /^\[.*\]$/.test(host) ||
				host === "::1" ||
				host.startsWith("fc") ||
				host.startsWith("fd") ||
				host.startsWith("fe80");
	if (blocked) {
		throw new DomainError("INVALID_INPUT");
	}
	return parsed;
}

function isPrivateIpv4(host: string): boolean {
	const parts = host.split(".").map(Number);
	if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
		return true;
	}
	const [a, b] = parts;
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 169 && b === 254) ||
		(a === 172 && b !== undefined && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 100 && b !== undefined && b >= 64 && b <= 127)
	);
}

function truncate(content: string): string {
	return content.length > MAX_DOCUMENT_CHARS
		? content.slice(0, MAX_DOCUMENT_CHARS)
		: content;
}

/** Normalises array-of-cookies or Netscape cookies.txt into a Cookie header. */
export function parseCookiePayload(raw: string): {
	header: string;
	count: number;
	domains: string[];
} {
	const text = raw.trim();
	if (!text) {
		throw new DomainError("INVALID_INPUT");
	}
	const pairs: Array<{ name: string; value: string; domain?: string }> = [];
	if (text.startsWith("[") || text.startsWith("{")) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			throw new DomainError("INVALID_INPUT");
		}
		const list = Array.isArray(parsed)
			? parsed
			: ((parsed as { cookies?: unknown }).cookies ?? []);
		if (!Array.isArray(list)) {
			throw new DomainError("INVALID_INPUT");
		}
		for (const item of list) {
			if (item === null || typeof item !== "object") {
				continue;
			}
			const name = (item as { name?: unknown }).name;
			const value = (item as { value?: unknown }).value;
			if (typeof name !== "string" || typeof value !== "string") {
				continue;
			}
			const domain = (item as { domain?: unknown }).domain;
			pairs.push({
				name,
				value,
				domain: typeof domain === "string" ? domain : undefined,
			});
		}
	} else if (text.includes("\t")) {
		for (const line of text.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#")) {
				continue;
			}
			const fields = trimmed.split("\t");
			if (fields.length < 7) {
				continue;
			}
			const name = fields[5];
			const value = fields[6];
			if (name) {
				pairs.push({ name, value: value ?? "", domain: fields[0] });
			}
		}
	} else {
		for (const segment of text.split(";")) {
			const index = segment.indexOf("=");
			if (index <= 0) {
				continue;
			}
			pairs.push({
				name: segment.slice(0, index).trim(),
				value: segment.slice(index + 1).trim(),
			});
		}
	}
	const usable = pairs.filter((pair) => pair.name.length > 0);
	if (usable.length === 0) {
		throw new DomainError("INVALID_INPUT");
	}
	const domains = [
		...new Set(
			usable
				.map((pair) => pair.domain?.replace(/^\./, ""))
				.filter((domain): domain is string => Boolean(domain)),
		),
	];
	return {
		header: usable.map((pair) => `${pair.name}=${pair.value}`).join("; "),
		count: usable.length,
		domains,
	};
}

export class SourceService {
	private readonly db: DaemonDatabase;
	private readonly now: () => number;
	private readonly fetchImpl: typeof fetch;
	private readonly cipher: ContentCipher;
	private readonly sqlite: Database | null;
	private readonly knowledge: KnowledgeDeps;

	constructor(options: SourceServiceOptions) {
		this.db = options.db;
		this.now = options.now ?? Date.now;
		this.fetchImpl = options.fetchImpl ?? fetch;
		this.cipher = options.cipher ?? getDefaultCipher();
		this.sqlite = options.sqlite ?? null;
		this.knowledge = options.knowledge ?? {};
	}

	create(input: {
		kind: SourceRow["kind"];
		name: string;
		config: LocalFileConfig | CookieHttpConfig | KnowledgeBaseConfig;
		scopes: Scope[];
		credentialId?: string | null;
	}): SourceDto {
		if (input.scopes.length === 0) {
			throw new DomainError("INVALID_INPUT");
		}
		if (
			input.kind === "agent_memory" ||
			input.kind === "agent_knowledge" ||
			input.kind === "derived"
		) {
			throw new DomainError("INVALID_INPUT");
		}
		if (input.kind === "local_file") {
			const config = input.config as LocalFileConfig;
			if (!config.path) {
				throw new DomainError("INVALID_INPUT");
			}
		} else if (input.kind === "knowledge_base") {
			const config = input.config as KnowledgeBaseConfig;
			if (!isKnowledgeProvider(config.provider)) {
				throw new DomainError("INVALID_INPUT");
			}
			if (
				(config.provider === "obsidian" || config.provider === "ima") &&
				!config.path?.trim()
			) {
				throw new DomainError("INVALID_INPUT");
			}
			if (
				(config.provider === "dingtalk_doc" ||
					config.provider === "feishu_doc" ||
					config.provider === "bailian") &&
				!config.workspaceId?.trim()
			) {
				throw new DomainError("INVALID_INPUT");
			}
			if (config.provider === "bailian" && !config.agentId?.trim()) {
				throw new DomainError("INVALID_INPUT");
			}
		} else {
			const config = input.config as CookieHttpConfig;
			if (!config.url) {
				throw new DomainError("INVALID_INPUT");
			}
			assertFetchableUrl(config.url, config.allowPrivate === true);
		}
		const existing = this.db
			.select()
			.from(sourceConnections)
			.where(eq(sourceConnections.name, input.name))
			.get();
		if (existing) {
			throw new DomainError("SOURCE_NAME_EXISTS");
		}
		const at = this.now();
		const row: SourceRow = {
			id: createId("src"),
			kind: input.kind,
			name: input.name,
			configJson: JSON.stringify(input.config),
			credentialId: input.credentialId ?? null,
			scopesJson: JSON.stringify(input.scopes),
			status: "active",
			lastSyncedAt: null,
			lastError: null,
			deletedAt: null,
			createdAt: at,
			updatedAt: at,
		};
		this.db.insert(sourceConnections).values(row).run();
		return this.toDto(row);
	}

	/**
	 * Registers a scanned memory/knowledge inventory. Idempotent by name: a
	 * rescan refreshes the manifest without touching status or documents.
	 */
	createManifest(input: {
		kind: "agent_memory" | "agent_knowledge";
		name: string;
		config: ManifestConfig;
		scopes: Scope[];
	}): SourceDto {
		if (input.scopes.length === 0) {
			throw new DomainError("INVALID_INPUT");
		}
		const at = this.now();
		const configJson = JSON.stringify(input.config);
		const existing = this.db
			.select()
			.from(sourceConnections)
			.where(eq(sourceConnections.name, input.name))
			.get();
		if (existing) {
			if (existing.kind === "derived") {
				// A scan must never overwrite a materialized pack version.
				return this.toDto(existing);
			}
			const previous = parseObject(existing.configJson);
			const mergedJson = JSON.stringify({
				...input.config,
				contentIngested:
					previous.contentIngested === true ||
					input.config.contentIngested === true,
			});
			this.db
				.update(sourceConnections)
				.set({ configJson: mergedJson, updatedAt: at })
				.where(eq(sourceConnections.id, existing.id))
				.run();
			return this.toDto({ ...existing, configJson: mergedJson, updatedAt: at });
		}
		// Same root scanned under another client name: merge, keep one source.
		const sameRoot = this.db
			.select()
			.from(sourceConnections)
			.all()
			.find((row) => {
				if (row.kind !== "agent_memory" && row.kind !== "agent_knowledge") {
					return false;
				}
				const config = parseObject(row.configJson);
				return config.root === input.config.root;
			});
		if (sameRoot) {
			const old = parseObject(sameRoot.configJson);
			const clients = [
				...new Set([
					...(Array.isArray(old.clients) ? old.clients : [old.client]),
					input.config.client,
				]),
			].filter((client): client is string => typeof client === "string");
			const mergedJson = JSON.stringify({
				...input.config,
				client: old.client ?? input.config.client,
				clients,
				contentIngested:
					old.contentIngested === true || input.config.contentIngested === true,
			});
			this.db
				.update(sourceConnections)
				.set({ configJson: mergedJson, updatedAt: at })
				.where(eq(sourceConnections.id, sameRoot.id))
				.run();
			return this.toDto({ ...sameRoot, configJson: mergedJson, updatedAt: at });
		}
		const row: SourceRow = {
			id: createId("src"),
			kind: input.kind,
			name: input.name,
			configJson,
			credentialId: null,
			scopesJson: JSON.stringify(input.scopes),
			status: "paused",
			lastSyncedAt: null,
			lastError: null,
			deletedAt: null,
			createdAt: at,
			updatedAt: at,
		};
		this.db.insert(sourceConnections).values(row).run();
		return this.toDto(row);
	}

	list(includeDeleted = false): SourceDto[] {
		return this.db
			.select()
			.from(sourceConnections)
			.all()
			.filter((row) => includeDeleted || row.status !== "deleted")
			.map((row) => this.toDto(row));
	}

	get(sourceId: string): SourceRow {
		const row = this.db
			.select()
			.from(sourceConnections)
			.where(eq(sourceConnections.id, sourceId))
			.get();
		if (!row) {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		return row;
	}

	getDto(sourceId: string): SourceDto {
		return this.toDto(this.get(sourceId));
	}

	setStatus(sourceId: string, status: SourceRow["status"]): SourceDto {
		const row = this.get(sourceId);
		if (row.status === "deleted") {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		if (status === "deleted") {
			throw new DomainError("INVALID_INPUT");
		}
		const at = this.now();
		this.db
			.update(sourceConnections)
			.set({ status, updatedAt: at })
			.where(eq(sourceConnections.id, sourceId))
			.run();
		return this.getDto(sourceId);
	}

	documents(sourceId: string): SourceDocumentDto[] {
		const source = this.get(sourceId);
		if (source.status === "deleted") {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		return this.db
			.select()
			.from(sourceDocuments)
			.where(eq(sourceDocuments.sourceId, sourceId))
			.all()
			.map((row) => this.toDocumentDto(row));
	}

	getDocument(documentId: string): SourceDocumentDto {
		const row = this.db
			.select()
			.from(sourceDocuments)
			.where(eq(sourceDocuments.id, documentId))
			.get();
		if (!row) {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		const source = this.get(row.sourceId);
		if (source.status === "deleted") {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		return this.toDocumentDto(row);
	}

	versions(sourceId: string, path?: string): SourceVersionDto[] {
		this.get(sourceId);
		const documents = this.db
			.select()
			.from(sourceDocuments)
			.where(eq(sourceDocuments.sourceId, sourceId))
			.all();
		const currentByPath = new Map(
			documents.map((row) => [row.path, row.currentVersionId]),
		);
		return this.db
			.select()
			.from(sourceSnapshots)
			.where(eq(sourceSnapshots.sourceId, sourceId))
			.all()
			.filter((row) => !path || row.path === path)
			.sort(
				(left, right) =>
					left.path.localeCompare(right.path) || right.version - left.version,
			)
			.map((row) => ({
				id: row.id,
				sourceId: row.sourceId,
				documentId: row.documentId,
				path: row.path,
				version: row.version,
				hash: row.contentHash,
				bytes: row.bytes,
				mime: row.mime,
				keyLocator: row.keyLocator,
				keyVersion: row.keyVersion,
				status: row.status,
				createdAt: row.createdAt,
				isCurrent: currentByPath.get(row.path) === row.id,
			}));
	}

	versionContent(versionId: string): {
		version: SourceVersionDto;
		content: string;
	} {
		const row = this.db
			.select()
			.from(sourceSnapshots)
			.where(eq(sourceSnapshots.id, versionId))
			.get();
		if (!row) {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		const current = this.db
			.select()
			.from(sourceDocuments)
			.where(
				and(
					eq(sourceDocuments.sourceId, row.sourceId),
					eq(sourceDocuments.path, row.path),
				),
			)
			.get();
		return {
			version: {
				id: row.id,
				sourceId: row.sourceId,
				documentId: row.documentId,
				path: row.path,
				version: row.version,
				hash: row.contentHash,
				bytes: row.bytes,
				mime: row.mime,
				keyLocator: row.keyLocator,
				keyVersion: row.keyVersion,
				status: row.status,
				createdAt: row.createdAt,
				isCurrent: current?.currentVersionId === row.id,
			},
			content: this.decryptSnapshot(row),
		};
	}

	restoreVersion(sourceId: string, versionId: string): SourceDocumentDto {
		const source = this.get(sourceId);
		if (source.status === "deleted") {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		if (source.kind === "derived") {
			// Published pack versions are immutable; rollback republishes a copy.
			throw new DomainError("INVALID_INPUT");
		}
		const snapshot = this.db
			.select()
			.from(sourceSnapshots)
			.where(eq(sourceSnapshots.id, versionId))
			.get();
		if (!snapshot || snapshot.sourceId !== sourceId) {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		if (snapshot.status !== "active") {
			throw new DomainError("INVALID_INPUT");
		}
		const document = this.db
			.select()
			.from(sourceDocuments)
			.where(
				and(
					eq(sourceDocuments.sourceId, sourceId),
					eq(sourceDocuments.path, snapshot.path),
				),
			)
			.get();
		if (!document) {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		const at = this.now();
		this.db
			.update(sourceDocuments)
			.set({
				hash: snapshot.contentHash,
				bytes: snapshot.bytes,
				mime: snapshot.mime,
				currentVersionId: snapshot.id,
				fetchedAt: at,
				updatedAt: at,
			})
			.where(eq(sourceDocuments.id, document.id))
			.run();
		return this.getDocument(document.id);
	}

	/**
	 * Pulls every document for one source. Local paths may be files or
	 * directories, agent memory/knowledge sources read their inventoried
	 * entries, and cookie sources fetch exactly one URL with the brokered
	 * Cookie header. Bodies are encrypted before any row is written.
	 */
	async sync(
		sourceId: string,
		options: { cookieHeader?: string | null } = {},
	): Promise<SyncReport> {
		const source = this.get(sourceId);
		if (source.status === "deleted") {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		if (source.kind === "derived") {
			// Derived sources are written only by the memory-pack materializer.
			throw new DomainError("INVALID_INPUT");
		}
		if (source.status === "paused") {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		const errors: string[] = [];
		let docs: CollectedDocument[] = [];
		let knowledgeCursor = 0;
		try {
			const config = parseObject(source.configJson);
			if (source.kind === "local_file") {
				docs = await this.collectLocal(
					config as unknown as LocalFileConfig,
					errors,
				);
			} else if (
				source.kind === "agent_memory" ||
				source.kind === "agent_knowledge"
			) {
				docs = await this.collectManifest(
					config as unknown as ManifestConfig,
					errors,
				);
			} else if (source.kind === "knowledge_base") {
				const knownPaths = new Set(
					this.db
						.select({ path: sourceDocuments.path })
						.from(sourceDocuments)
						.where(eq(sourceDocuments.sourceId, sourceId))
						.all()
						.map((row) => row.path),
				);
				const cursor =
					typeof config.syncCursor === "number" &&
					Number.isFinite(config.syncCursor)
						? config.syncCursor
						: 0;
				const collected = await collectKnowledgeBase(
					config as unknown as KnowledgeBaseConfig,
					{
						...this.knowledge,
						fetchImpl: this.fetchImpl,
						known: { paths: knownPaths, cursor },
					},
				);
				knowledgeCursor = Math.max(cursor, collected.cursor ?? 0);
				docs = collected.docs.flatMap((doc) => {
					if (doc.content === undefined) {
						if (!knownPaths.has(doc.path)) {
							errors.push(`${doc.path}: remote body unavailable`);
							return [];
						}
						return [
							{
								path: doc.path,
								mime: doc.mime,
								bytes: 0,
								hash: "",
								content: "",
								fetchedAt: this.now(),
								unchanged: true,
							},
						];
					}
					return [
						{
							path: doc.path,
							mime: doc.mime,
							bytes: Buffer.byteLength(doc.content, "utf8"),
							hash: sha256(doc.content),
							content: truncate(doc.content),
							fetchedAt: this.now(),
						},
					];
				});
				errors.push(...collected.errors);
			} else {
				docs = await this.collectHttp(
					config as unknown as CookieHttpConfig,
					options.cookieHeader ?? null,
				);
			}
		} catch (error) {
			const message = redact(
				error instanceof Error ? error.message : String(error),
			);
			this.markSyncError(sourceId, message);
			throw error instanceof DomainError
				? error
				: new DomainError("SOURCE_SYNC_FAILED");
		}

		const at = this.now();
		let stored = 0;
		let removed = 0;
		let versions = 0;
		try {
			this.db.transaction((tx) => {
				const live = tx
					.select()
					.from(sourceConnections)
					.where(eq(sourceConnections.id, sourceId))
					.get();
				if (!live || live.status === "deleted") {
					throw new DomainError("SOURCE_NOT_FOUND");
				}
				const seen: string[] = [];
				for (const doc of docs) {
					seen.push(doc.path);
					if (doc.unchanged) {
						continue;
					}
					const existing = tx
						.select()
						.from(sourceDocuments)
						.where(
							and(
								eq(sourceDocuments.sourceId, sourceId),
								eq(sourceDocuments.path, doc.path),
							),
						)
						.get();
					if (!existing) {
						const documentId = createId("doc");
						tx.insert(sourceDocuments)
							.values({
								id: documentId,
								sourceId,
								path: doc.path,
								mime: doc.mime,
								bytes: doc.bytes,
								hash: doc.hash,
								currentVersionId: null,
								fetchedAt: at,
								createdAt: at,
								updatedAt: at,
							})
							.run();
						const snapshot = this.insertSnapshot(tx, {
							sourceId,
							documentId,
							doc,
							version: 1,
							at,
						});
						tx.update(sourceDocuments)
							.set({ currentVersionId: snapshot.id })
							.where(eq(sourceDocuments.id, documentId))
							.run();
						versions += 1;
						stored += 1;
						continue;
					}
					if (existing.hash !== doc.hash) {
						const snapshot = this.insertSnapshot(tx, {
							sourceId,
							documentId: existing.id,
							doc,
							version: this.nextVersion(tx, sourceId, doc.path),
							at,
						});
						tx.update(sourceDocuments)
							.set({
								mime: doc.mime,
								bytes: doc.bytes,
								hash: doc.hash,
								currentVersionId: snapshot.id,
								fetchedAt: at,
								updatedAt: at,
							})
							.where(eq(sourceDocuments.id, existing.id))
							.run();
						versions += 1;
					} else if (!existing.currentVersionId) {
						const latest = tx
							.select()
							.from(sourceSnapshots)
							.where(
								and(
									eq(sourceSnapshots.sourceId, sourceId),
									eq(sourceSnapshots.path, doc.path),
								),
							)
							.all()
							.sort((left, right) => right.version - left.version)[0];
						const snapshot =
							latest && latest.contentHash === doc.hash
								? latest
								: this.insertSnapshot(tx, {
										sourceId,
										documentId: existing.id,
										doc,
										version: this.nextVersion(tx, sourceId, doc.path),
										at,
									});
						tx.update(sourceDocuments)
							.set({
								currentVersionId: snapshot.id,
								fetchedAt: at,
								updatedAt: at,
							})
							.where(eq(sourceDocuments.id, existing.id))
							.run();
						if (snapshot !== latest) {
							versions += 1;
						}
					}
					stored += 1;
				}

				if (source.kind !== "cookie_http") {
					const stale = tx
						.select()
						.from(sourceDocuments)
						.where(eq(sourceDocuments.sourceId, sourceId))
						.all()
						.filter((row) => !seen.includes(row.path));
					for (const row of stale) {
						this.clearDerived(tx, row.id);
						tx.update(sourceSnapshots)
							.set({
								documentId: null,
								status: "pending_delete",
								updatedAt: at,
							})
							.where(eq(sourceSnapshots.documentId, row.id))
							.run();
						tx.delete(sourceDocuments)
							.where(eq(sourceDocuments.id, row.id))
							.run();
						removed += 1;
					}
				}

				const previous = parseObject(source.configJson);
				const nextConfig: Record<string, unknown> = {
					...previous,
					contentIngested:
						previous.contentIngested === true || stored > 0 || versions > 0,
				};
				if (
					source.kind === "agent_memory" ||
					source.kind === "agent_knowledge"
				) {
					nextConfig.entries = docs.map((doc) => ({
						path: doc.path,
						bytes: doc.bytes,
						hash: doc.hash,
					}));
					nextConfig.entryCount = docs.length;
					nextConfig.totalBytes = docs.reduce((sum, doc) => sum + doc.bytes, 0);
				}
				if (source.kind === "knowledge_base") {
					const currentDocs = tx
						.select()
						.from(sourceDocuments)
						.where(eq(sourceDocuments.sourceId, sourceId))
						.all();
					nextConfig.entries = currentDocs.map((doc) => ({
						path: doc.path,
						bytes: doc.bytes,
						hash: doc.hash,
					}));
					nextConfig.entryCount = currentDocs.length;
					nextConfig.totalBytes = currentDocs.reduce(
						(sum, doc) => sum + doc.bytes,
						0,
					);
					nextConfig.syncCursor = knowledgeCursor;
				}
				tx.update(sourceConnections)
					.set({
						status: "active",
						lastSyncedAt: at,
						lastError: errors.length > 0 ? errors.join("; ") : null,
						configJson: JSON.stringify(nextConfig),
						updatedAt: at,
					})
					.where(eq(sourceConnections.id, sourceId))
					.run();
			});
		} catch (error) {
			const message = redact(
				error instanceof Error ? error.message : String(error),
			);
			this.markSyncError(sourceId, message);
			throw error instanceof DomainError
				? error
				: new DomainError("SOURCE_SYNC_FAILED");
		}
		return { sourceId, documents: stored, removed, versions, errors };
	}

	/**
	 * Writes generated documents into a `derived` source. This is the only write
	 * path for derived content: it reuses the encrypted snapshot/version logic
	 * and is idempotent for identical bodies, so republishing the same frozen
	 * pack content does not create a new version.
	 */
	materializeGenerated(input: {
		name: string;
		scopes: Scope[];
		config: Record<string, unknown>;
		docs: GeneratedDocument[];
	}): MaterializeReport {
		if (input.scopes.length === 0 || input.docs.length === 0) {
			throw new DomainError("INVALID_INPUT");
		}
		const name = input.name.trim().slice(0, 120);
		if (!name) {
			throw new DomainError("INVALID_INPUT");
		}
		const at = this.now();
		const byPath = new Map<string, CollectedDocument>();
		for (const doc of input.docs) {
			const content = truncate(doc.content);
			byPath.set(doc.path, {
				path: doc.path,
				mime: doc.mime,
				bytes: Buffer.byteLength(content, "utf8"),
				hash: sha256(content),
				content,
				fetchedAt: at,
			});
		}
		const docs = [...byPath.values()];
		const configJson = JSON.stringify({
			...input.config,
			entryCount: docs.length,
			totalBytes: docs.reduce((sum, doc) => sum + doc.bytes, 0),
			totalChars: docs.reduce((sum, doc) => sum + doc.content.length, 0),
			contentIngested: true,
			materializedAt: at,
		});

		let source = this.db
			.select()
			.from(sourceConnections)
			.where(eq(sourceConnections.name, name))
			.get();
		if (source && (source.kind !== "derived" || source.status === "deleted")) {
			throw new DomainError("INVALID_INPUT");
		}
		const created = !source;
		if (!source) {
			source = {
				id: createId("src"),
				kind: "derived",
				name,
				configJson,
				credentialId: null,
				scopesJson: JSON.stringify(input.scopes),
				status: "active",
				lastSyncedAt: at,
				lastError: null,
				deletedAt: null,
				createdAt: at,
				updatedAt: at,
			};
			this.db.insert(sourceConnections).values(source).run();
		}
		const sourceId = source.id;

		let documents = 0;
		let removed = 0;
		let versions = 0;
		this.db.transaction((tx) => {
			const live = tx
				.select()
				.from(sourceConnections)
				.where(eq(sourceConnections.id, sourceId))
				.get();
			if (live?.kind !== "derived" || live.status === "deleted") {
				throw new DomainError("INVALID_INPUT");
			}
			const seen: string[] = [];
			for (const doc of docs) {
				seen.push(doc.path);
				documents += 1;
				const existing = tx
					.select()
					.from(sourceDocuments)
					.where(
						and(
							eq(sourceDocuments.sourceId, sourceId),
							eq(sourceDocuments.path, doc.path),
						),
					)
					.get();
				if (!existing) {
					const documentId = createId("doc");
					tx.insert(sourceDocuments)
						.values({
							id: documentId,
							sourceId,
							path: doc.path,
							mime: doc.mime,
							bytes: doc.bytes,
							hash: doc.hash,
							currentVersionId: null,
							fetchedAt: at,
							createdAt: at,
							updatedAt: at,
						})
						.run();
					const snapshot = this.insertSnapshot(tx, {
						sourceId,
						documentId,
						doc,
						version: 1,
						at,
					});
					tx.update(sourceDocuments)
						.set({ currentVersionId: snapshot.id })
						.where(eq(sourceDocuments.id, documentId))
						.run();
					versions += 1;
					continue;
				}
				if (existing.hash !== doc.hash) {
					const snapshot = this.insertSnapshot(tx, {
						sourceId,
						documentId: existing.id,
						doc,
						version: this.nextVersion(tx, sourceId, doc.path),
						at,
					});
					tx.update(sourceDocuments)
						.set({
							mime: doc.mime,
							bytes: doc.bytes,
							hash: doc.hash,
							currentVersionId: snapshot.id,
							fetchedAt: at,
							updatedAt: at,
						})
						.where(eq(sourceDocuments.id, existing.id))
						.run();
					versions += 1;
				}
			}

			const stale = tx
				.select()
				.from(sourceDocuments)
				.where(eq(sourceDocuments.sourceId, sourceId))
				.all()
				.filter((row) => !seen.includes(row.path));
			for (const row of stale) {
				this.clearDerived(tx, row.id);
				tx.update(sourceSnapshots)
					.set({ documentId: null, status: "pending_delete", updatedAt: at })
					.where(eq(sourceSnapshots.documentId, row.id))
					.run();
				tx.delete(sourceDocuments).where(eq(sourceDocuments.id, row.id)).run();
				removed += 1;
			}

			tx.update(sourceConnections)
				.set({
					configJson,
					status: "active",
					lastSyncedAt: at,
					lastError: null,
					updatedAt: at,
				})
				.where(eq(sourceConnections.id, sourceId))
				.run();
		});
		return { sourceId, created, documents, removed, versions };
	}

	private markSyncError(sourceId: string, message: string): void {
		const live = this.db
			.select()
			.from(sourceConnections)
			.where(eq(sourceConnections.id, sourceId))
			.get();
		if (!live || live.status === "deleted") {
			return;
		}
		this.db
			.update(sourceConnections)
			.set({ status: "error", lastError: message, updatedAt: this.now() })
			.where(eq(sourceConnections.id, sourceId))
			.run();
	}

	/** Soft delete: hide the source, revoke its grants, retain ciphertext. */
	delete(sourceId: string): DeleteReport {
		const source = this.get(sourceId);
		if (source.status === "deleted") {
			return {
				sourceId,
				deletedAt: source.deletedAt ?? this.now(),
				revokedGrants: 0,
			};
		}
		const at = this.now();
		const revoked = this.db
			.select()
			.from(agentGrants)
			.where(
				and(
					eq(agentGrants.capabilityType, "source"),
					eq(agentGrants.capabilityId, sourceId),
					eq(agentGrants.status, "active"),
				),
			)
			.all().length;
		this.db.transaction((tx) => {
			tx.update(sourceConnections)
				.set({ status: "deleted", deletedAt: at, updatedAt: at })
				.where(eq(sourceConnections.id, sourceId))
				.run();
			tx.update(sourceSnapshots)
				.set({ status: "pending_delete", updatedAt: at })
				.where(eq(sourceSnapshots.sourceId, sourceId))
				.run();
			tx.update(agentGrants)
				.set({ status: "revoked", updatedAt: at })
				.where(
					and(
						eq(agentGrants.capabilityType, "source"),
						eq(agentGrants.capabilityId, sourceId),
					),
				)
				.run();
		});
		return { sourceId, deletedAt: at, revokedGrants: revoked };
	}

	/** Physical purge after soft delete: ciphertext, rows and pack refs go. */
	purge(sourceId: string): PurgeReport {
		const source = this.get(sourceId);
		if (source.status !== "deleted") {
			throw new DomainError("INVALID_INPUT");
		}
		let documents = 0;
		let versions = 0;
		let detachedPacks = 0;
		const at = this.now();
		this.db.transaction((tx) => {
			const docs = tx
				.select()
				.from(sourceDocuments)
				.where(eq(sourceDocuments.sourceId, sourceId))
				.all();
			for (const doc of docs) {
				this.clearDerived(tx, doc.id);
			}
			this.clearSourceOntology(tx, sourceId);

			// Evidence rows and version pointers would block the FK deletes below.
			const evidence = tx
				.select()
				.from(memoryClaimEvidence)
				.where(eq(memoryClaimEvidence.sourceId, sourceId))
				.all();
			const affectedClaims = [...new Set(evidence.map((row) => row.claimId))];
			tx.delete(memoryClaimEvidence)
				.where(eq(memoryClaimEvidence.sourceId, sourceId))
				.run();
			for (const claimId of affectedClaims) {
				const remaining = tx
					.select()
					.from(memoryClaimEvidence)
					.where(eq(memoryClaimEvidence.claimId, claimId))
					.all();
				if (remaining.length === 0) {
					tx.update(memoryClaims)
						.set({ status: "stale", updatedAt: at })
						.where(eq(memoryClaims.id, claimId))
						.run();
				}
			}
			tx.update(memoryPackVersions)
				.set({ derivedSourceId: null, updatedAt: at })
				.where(eq(memoryPackVersions.derivedSourceId, sourceId))
				.run();
			tx.update(memoryPacks)
				.set({ channelSourceId: null, updatedAt: at })
				.where(eq(memoryPacks.channelSourceId, sourceId))
				.run();

			versions = tx
				.select()
				.from(sourceSnapshots)
				.where(eq(sourceSnapshots.sourceId, sourceId))
				.all().length;
			tx.delete(sourceSnapshots)
				.where(eq(sourceSnapshots.sourceId, sourceId))
				.run();
			tx.delete(sourceDocuments)
				.where(eq(sourceDocuments.sourceId, sourceId))
				.run();
			documents = docs.length;

			const packs = tx.select().from(contextPacks).all();
			for (const pack of packs) {
				const refs = parseStringArray(pack.sourceRefsJson);
				if (!refs.includes(sourceId)) {
					continue;
				}
				tx.update(contextPacks)
					.set({
						sourceRefsJson: JSON.stringify(
							refs.filter((ref) => ref !== sourceId),
						),
						updatedAt: this.now(),
					})
					.where(eq(contextPacks.id, pack.id))
					.run();
				detachedPacks += 1;
			}

			tx.delete(sourceConnections)
				.where(eq(sourceConnections.id, sourceId))
				.run();
		});
		// Purge already committed; VACUUM is best-effort evidence, not a gate.
		let vacuumed = false;
		let pageCount: number | null = null;
		if (this.sqlite) {
			try {
				this.sqlite.exec("VACUUM");
				const row = this.sqlite.query("PRAGMA page_count").get() as {
					page_count?: number;
				} | null;
				pageCount = typeof row?.page_count === "number" ? row.page_count : null;
				vacuumed = true;
			} catch {
				// A busy connection keeps the purge result; pages are reclaimed later.
			}
		}
		return {
			sourceId,
			documents,
			versions,
			detachedPacks,
			vacuumed,
			pageCount,
		};
	}

	private insertSnapshot(
		tx: Transaction,
		input: {
			sourceId: string;
			documentId: string;
			doc: CollectedDocument;
			version: number;
			at: number;
		},
	): SnapshotRow {
		const snapshot: SnapshotRow = {
			id: createId("snap"),
			sourceId: input.sourceId,
			documentId: input.documentId,
			path: input.doc.path,
			version: input.version,
			contentHash: input.doc.hash,
			keyLocator: this.cipher.keyLocator,
			keyVersion: this.cipher.keyVersion,
			cipherText: this.cipher.encrypt(input.doc.content),
			bytes: input.doc.bytes,
			mime: input.doc.mime,
			status: "active",
			createdAt: input.at,
			updatedAt: input.at,
		};
		tx.insert(sourceSnapshots).values(snapshot).run();
		return snapshot;
	}

	private nextVersion(tx: Transaction, sourceId: string, path: string): number {
		const latest = tx
			.select({ version: sourceSnapshots.version })
			.from(sourceSnapshots)
			.where(
				and(
					eq(sourceSnapshots.sourceId, sourceId),
					eq(sourceSnapshots.path, path),
				),
			)
			.all()
			.reduce((max, row) => Math.max(max, row.version), 0);
		return latest + 1;
	}

	private clearDerived(tx: Transaction, documentId: string): void {
		const staleEntities = tx
			.select()
			.from(ontologyEntities)
			.where(eq(ontologyEntities.documentId, documentId))
			.all();
		for (const entity of staleEntities) {
			tx.delete(ontologyRelations)
				.where(
					or(
						eq(ontologyRelations.fromEntityId, entity.id),
						eq(ontologyRelations.toEntityId, entity.id),
					),
				)
				.run();
			tx.delete(ontologyEntities)
				.where(eq(ontologyEntities.id, entity.id))
				.run();
		}
		tx.delete(ontologyRelations)
			.where(eq(ontologyRelations.documentId, documentId))
			.run();
	}

	/** Removes any remaining rows tied to the source itself, not a document. */
	private clearSourceOntology(tx: Transaction, sourceId: string): void {
		const entities = tx
			.select()
			.from(ontologyEntities)
			.where(eq(ontologyEntities.sourceId, sourceId))
			.all();
		for (const entity of entities) {
			tx.delete(ontologyRelations)
				.where(
					or(
						eq(ontologyRelations.fromEntityId, entity.id),
						eq(ontologyRelations.toEntityId, entity.id),
					),
				)
				.run();
		}
		tx.delete(ontologyRelations)
			.where(eq(ontologyRelations.sourceId, sourceId))
			.run();
		tx.delete(ontologyEntities)
			.where(eq(ontologyEntities.sourceId, sourceId))
			.run();
	}

	private async collectLocal(
		config: LocalFileConfig,
		errors: string[],
	): Promise<CollectedDocument[]> {
		const root = resolve(config.path);
		const extensions = (config.extensions ?? DEFAULT_EXTENSIONS).map((ext) =>
			ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`,
		);
		let info: Awaited<ReturnType<typeof stat>>;
		try {
			info = await stat(root);
		} catch {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		const files: string[] = [];
		if (info.isFile()) {
			files.push(root);
		} else if (info.isDirectory()) {
			await this.walk(root, root, extensions, 0, files, errors);
		} else {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		const docs: CollectedDocument[] = [];
		const at = this.now();
		for (const file of files.slice(0, MAX_DIRECTORY_FILES)) {
			try {
				const fileInfo = await stat(file);
				if (fileInfo.size > MAX_FETCH_BYTES) {
					errors.push(`${file}: too large (limit 1 MB) skipped`);
					continue;
				}
				const content = await readFile(file, "utf8");
				if (content.includes("\u0000")) {
					errors.push(`${file}: binary file skipped`);
					continue;
				}
				const clipped = truncate(content);
				const ext = extname(file).toLowerCase();
				docs.push({
					path: file,
					mime: MIME_BY_EXT[ext] ?? "text/plain",
					bytes: Buffer.byteLength(content, "utf8"),
					hash: sha256(content),
					content: clipped,
					fetchedAt: at,
				});
			} catch (error) {
				errors.push(
					`${file}: ${redact(error instanceof Error ? error.message : String(error))}`,
				);
			}
		}
		return docs;
	}

	private async walk(
		root: string,
		dir: string,
		extensions: string[],
		depth: number,
		files: string[],
		errors: string[],
	): Promise<void> {
		if (depth > MAX_DIRECTORY_DEPTH || files.length >= MAX_DIRECTORY_FILES) {
			return;
		}
		let entries: Array<{
			name: string;
			isDirectory(): boolean;
			isFile(): boolean;
		}>;
		try {
			entries = (await readdir(dir, {
				withFileTypes: true,
			})) as unknown as typeof entries;
		} catch (error) {
			errors.push(
				`${dir}: ${redact(error instanceof Error ? error.message : String(error))}`,
			);
			return;
		}
		for (const entry of entries) {
			if (files.length >= MAX_DIRECTORY_FILES) {
				return;
			}
			if (entry.name.startsWith(".") || isSensitiveBasename(entry.name)) {
				continue;
			}
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				await this.walk(root, full, extensions, depth + 1, files, errors);
				continue;
			}
			if (!entry.isFile()) {
				continue;
			}
			if (!extensions.includes(extname(entry.name).toLowerCase())) {
				continue;
			}
			if (relative(root, full).startsWith("..")) {
				continue;
			}
			files.push(full);
		}
	}

	/** Reads the files an agent memory/knowledge manifest inventoried. */
	private async collectManifest(
		config: ManifestConfig,
		errors: string[],
	): Promise<CollectedDocument[]> {
		const entries = Array.isArray(config.entries) ? config.entries : [];
		let root: string;
		try {
			root = await realpath(resolve(config.root));
		} catch {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		const at = this.now();
		const seen = new Set<string>();
		const docs: CollectedDocument[] = [];
		for (const entry of entries.slice(0, MAX_DIRECTORY_FILES)) {
			if (typeof entry?.path !== "string" || seen.has(entry.path)) {
				continue;
			}
			seen.add(entry.path);
			let file: string;
			try {
				file = await realpath(resolve(entry.path));
			} catch {
				errors.push(`${entry.path}: missing or unreadable`);
				continue;
			}
			if (file !== root && !file.startsWith(`${root}${sep}`)) {
				errors.push(`${file}: outside the manifest root`);
				continue;
			}
			if (isSensitiveBasename(basename(file))) {
				errors.push(`${file}: sensitive file skipped`);
				continue;
			}
			try {
				const info = await stat(file);
				if (!info.isFile()) {
					errors.push(`${file}: not a regular file skipped`);
					continue;
				}
				if (info.size > MAX_FETCH_BYTES) {
					errors.push(`${file}: too large (limit 1 MB) skipped`);
					continue;
				}
				const content = await readFile(file, "utf8");
				if (content.includes("\u0000")) {
					errors.push(`${file}: binary file skipped`);
					continue;
				}
				const ext = extname(file).toLowerCase();
				docs.push({
					path: file,
					mime: MIME_BY_EXT[ext] ?? "text/plain",
					bytes: Buffer.byteLength(content, "utf8"),
					hash: sha256(content),
					content: truncate(content),
					fetchedAt: at,
				});
			} catch (error) {
				errors.push(
					`${file}: ${redact(error instanceof Error ? error.message : String(error))}`,
				);
			}
		}
		return docs;
	}

	private async collectHttp(
		config: CookieHttpConfig,
		cookieHeader: string | null,
	): Promise<CollectedDocument[]> {
		const url = assertFetchableUrl(config.url, config.allowPrivate === true);
		const headers: Record<string, string> = {
			accept: "text/markdown, application/json, text/plain;q=0.8, */*;q=0.1",
			...Object.fromEntries(
				Object.entries(config.headers ?? {}).filter(
					([name]) => name.toLowerCase() !== "cookie",
				),
			),
		};
		if (cookieHeader) {
			headers.cookie = cookieHeader;
		}
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
		let response: Response;
		try {
			response = await this.fetchImpl(url, {
				headers,
				redirect: "manual",
				signal: controller.signal,
			});
		} catch {
			throw new DomainError("SOURCE_SYNC_FAILED");
		} finally {
			clearTimeout(timer);
		}
		if (response.status < 200 || response.status >= 300) {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		const declared = Number(response.headers.get("content-length") ?? "0");
		if (declared > MAX_FETCH_BYTES) {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		const text = await response.text();
		if (Buffer.byteLength(text, "utf8") > MAX_FETCH_BYTES) {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		const at = this.now();
		return [
			{
				path: url.toString(),
				mime: response.headers.get("content-type")?.split(";")[0] ?? null,
				bytes: Buffer.byteLength(text, "utf8"),
				hash: sha256(text),
				content: truncate(text),
				fetchedAt: at,
			},
		];
	}

	private toDto(row: SourceRow): SourceDto {
		const config = parseObject(row.configJson);
		const count = this.db
			.select()
			.from(sourceDocuments)
			.where(eq(sourceDocuments.sourceId, row.id))
			.all().length;
		return {
			id: row.id,
			kind: row.kind,
			name: row.name,
			scopes: parseStringArray(row.scopesJson) as Scope[],
			status: row.status,
			credentialId: row.credentialId,
			lastSyncedAt: row.lastSyncedAt,
			lastError: row.lastError,
			deletedAt: row.deletedAt,
			documentCount: count,
			configSummary: {
				path: typeof config.path === "string" ? config.path : undefined,
				url: typeof config.url === "string" ? config.url : undefined,
				extensions: Array.isArray(config.extensions)
					? config.extensions
					: undefined,
				root: typeof config.root === "string" ? config.root : undefined,
				scope: typeof config.scope === "string" ? config.scope : undefined,
				client: typeof config.client === "string" ? config.client : undefined,
				provider:
					typeof config.provider === "string" ? config.provider : undefined,
				workspaceId:
					typeof config.workspaceId === "string"
						? config.workspaceId
						: undefined,
				agentId:
					typeof config.agentId === "string" ? config.agentId : undefined,
				entryCount:
					typeof config.entryCount === "number" ? config.entryCount : undefined,
				totalBytes:
					typeof config.totalBytes === "number" ? config.totalBytes : undefined,
				contentIngested: config.contentIngested === true,
			},
			createdAt: row.createdAt,
		};
	}

	private toDocumentDto(row: DocumentRow): SourceDocumentDto {
		const snapshot = row.currentVersionId
			? this.db
					.select()
					.from(sourceSnapshots)
					.where(eq(sourceSnapshots.id, row.currentVersionId))
					.get()
			: undefined;
		return {
			id: row.id,
			sourceId: row.sourceId,
			path: row.path,
			mime: row.mime,
			bytes: row.bytes,
			hash: row.hash,
			currentVersionId: row.currentVersionId,
			content: snapshot ? this.decryptSnapshot(snapshot) : "",
			fetchedAt: row.fetchedAt,
		};
	}

	private decryptSnapshot(snapshot: SnapshotRow): string {
		if (snapshot.status !== "active") {
			return "";
		}
		try {
			return this.cipher.decrypt(snapshot.cipherText);
		} catch {
			throw new DomainError("CONTENT_KEY_UNAVAILABLE");
		}
	}
}

/** Best-effort check that a local source path is readable before creation. */
export async function assertReadablePath(path: string): Promise<void> {
	try {
		await access(resolve(path), constants.R_OK);
	} catch {
		throw new DomainError("INVALID_INPUT");
	}
}
