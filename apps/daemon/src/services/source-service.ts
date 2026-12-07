import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, readdir, readFile, stat } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
import type { Scope } from "@ctxmoor/core";
import { redact } from "@ctxmoor/core";
import { and, eq, or } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject, parseStringArray } from "../db/json";
import {
	ontologyEntities,
	ontologyRelations,
	sourceConnections,
	sourceDocuments,
} from "../db/schema";
import { DomainError } from "../errors";
import { createId } from "../ids";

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
 * Inventory-only connection for agent memory/knowledge. Bodies stay on the
 * host until the encryption, versioned-snapshot and deletion chain exists
 * (roadmap §5.3); `contentIngested` records that gate explicitly.
 */
export interface ManifestConfig {
	root: string;
	scope: "user" | "project";
	client: string;
	entryCount: number;
	totalBytes: number;
	entries: Array<{ path: string; bytes: number; hash: string }>;
	contentIngested: false;
}

export interface SourceDto {
	id: string;
	kind: "local_file" | "cookie_http" | "agent_memory" | "agent_knowledge";
	name: string;
	scopes: Scope[];
	status: "active" | "paused" | "error";
	credentialId: string | null;
	lastSyncedAt: number | null;
	lastError: string | null;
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
	content: string;
	fetchedAt: number;
}

export interface SyncReport {
	sourceId: string;
	documents: number;
	removed: number;
	errors: string[];
}

export interface SourceServiceOptions {
	db: DaemonDatabase;
	now?: () => number;
	fetchImpl?: typeof fetch;
}

type SourceRow = typeof sourceConnections.$inferSelect;
type DocumentRow = typeof sourceDocuments.$inferSelect;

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

	constructor(options: SourceServiceOptions) {
		this.db = options.db;
		this.now = options.now ?? Date.now;
		this.fetchImpl = options.fetchImpl ?? fetch;
	}

	create(input: {
		kind: SourceRow["kind"];
		name: string;
		config: LocalFileConfig | CookieHttpConfig;
		scopes: Scope[];
		credentialId?: string | null;
	}): SourceDto {
		if (input.scopes.length === 0) {
			throw new DomainError("INVALID_INPUT");
		}
		if (input.kind === "agent_memory" || input.kind === "agent_knowledge") {
			throw new DomainError("INVALID_INPUT");
		}
		if (input.kind === "local_file") {
			const config = input.config as LocalFileConfig;
			if (!config.path) {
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
			throw new DomainError("INVALID_INPUT");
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
			this.db
				.update(sourceConnections)
				.set({ configJson, updatedAt: at })
				.where(eq(sourceConnections.id, existing.id))
				.run();
			return this.toDto({ ...existing, configJson, updatedAt: at });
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
			createdAt: at,
			updatedAt: at,
		};
		this.db.insert(sourceConnections).values(row).run();
		return this.toDto(row);
	}

	list(): SourceDto[] {
		return this.db
			.select()
			.from(sourceConnections)
			.all()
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
		this.get(sourceId);
		const at = this.now();
		this.db
			.update(sourceConnections)
			.set({ status, updatedAt: at })
			.where(eq(sourceConnections.id, sourceId))
			.run();
		return this.getDto(sourceId);
	}

	documents(sourceId: string): SourceDocumentDto[] {
		this.get(sourceId);
		return this.db
			.select()
			.from(sourceDocuments)
			.where(eq(sourceDocuments.sourceId, sourceId))
			.all()
			.map(toDocumentDto);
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
		return toDocumentDto(row);
	}

	/**
	 * Pulls every document for one source. Local paths may be files or
	 * directories; cookie sources fetch exactly one URL with the brokered
	 * Cookie header. Failures are recorded on the source and re-thrown.
	 */
	async sync(
		sourceId: string,
		options: { cookieHeader?: string | null } = {},
	): Promise<SyncReport> {
		const source = this.get(sourceId);
		if (source.kind === "agent_memory" || source.kind === "agent_knowledge") {
			throw new DomainError("CONTENT_INGESTION_GATED");
		}
		if (source.status === "paused") {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		const errors: string[] = [];
		let docs: Array<
			Omit<DocumentRow, "id" | "sourceId" | "createdAt" | "updatedAt">
		> = [];
		try {
			if (source.kind === "local_file") {
				docs = await this.collectLocal(
					parseObject(source.configJson) as unknown as LocalFileConfig,
					errors,
				);
			} else {
				docs = await this.collectHttp(
					parseObject(source.configJson) as unknown as CookieHttpConfig,
					options.cookieHeader ?? null,
				);
			}
		} catch (error) {
			const message = redact(
				error instanceof Error ? error.message : String(error),
			);
			this.db
				.update(sourceConnections)
				.set({ status: "error", lastError: message, updatedAt: this.now() })
				.where(eq(sourceConnections.id, sourceId))
				.run();
			throw error instanceof DomainError
				? error
				: new DomainError("SOURCE_SYNC_FAILED");
		}

		const at = this.now();
		const seen: string[] = [];
		let stored = 0;
		for (const doc of docs) {
			seen.push(doc.path);
			const existing = this.db
				.select()
				.from(sourceDocuments)
				.where(
					and(
						eq(sourceDocuments.sourceId, sourceId),
						eq(sourceDocuments.path, doc.path),
					),
				)
				.get();
			if (existing) {
				if (existing.hash !== doc.hash) {
					this.db
						.update(sourceDocuments)
						.set({ ...doc, updatedAt: at })
						.where(eq(sourceDocuments.id, existing.id))
						.run();
				}
				stored += 1;
				continue;
			}
			this.db
				.insert(sourceDocuments)
				.values({
					id: createId("doc"),
					sourceId,
					createdAt: at,
					updatedAt: at,
					...doc,
				})
				.run();
			stored += 1;
		}

		let removed = 0;
		if (source.kind === "local_file") {
			const stale = this.db
				.select()
				.from(sourceDocuments)
				.where(eq(sourceDocuments.sourceId, sourceId))
				.all()
				.filter((row) => !seen.includes(row.path));
			for (const row of stale) {
				// Evidence deletion cascades: ontology rows derived from this
				// document must disappear before the document row can be removed.
				const staleEntities = this.db
					.select()
					.from(ontologyEntities)
					.where(eq(ontologyEntities.documentId, row.id))
					.all();
				for (const entity of staleEntities) {
					this.db
						.delete(ontologyRelations)
						.where(
							or(
								eq(ontologyRelations.fromEntityId, entity.id),
								eq(ontologyRelations.toEntityId, entity.id),
							),
						)
						.run();
					this.db
						.delete(ontologyEntities)
						.where(eq(ontologyEntities.id, entity.id))
						.run();
				}
				this.db
					.delete(ontologyRelations)
					.where(eq(ontologyRelations.documentId, row.id))
					.run();
				this.db
					.delete(sourceDocuments)
					.where(eq(sourceDocuments.id, row.id))
					.run();
				removed += 1;
			}
		}

		this.db
			.update(sourceConnections)
			.set({
				status: "active",
				lastSyncedAt: at,
				lastError: errors.length > 0 ? errors.join("; ") : null,
				updatedAt: at,
			})
			.where(eq(sourceConnections.id, sourceId))
			.run();
		return { sourceId, documents: stored, removed, errors };
	}

	private async collectLocal(
		config: LocalFileConfig,
		errors: string[],
	): Promise<
		Array<Omit<DocumentRow, "id" | "sourceId" | "createdAt" | "updatedAt">>
	> {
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
		const docs: Array<
			Omit<DocumentRow, "id" | "sourceId" | "createdAt" | "updatedAt">
		> = [];
		const at = this.now();
		for (const file of files.slice(0, MAX_DIRECTORY_FILES)) {
			try {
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

	private async collectHttp(
		config: CookieHttpConfig,
		cookieHeader: string | null,
	): Promise<
		Array<Omit<DocumentRow, "id" | "sourceId" | "createdAt" | "updatedAt">>
	> {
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
				entryCount:
					typeof config.entryCount === "number" ? config.entryCount : undefined,
				totalBytes:
					typeof config.totalBytes === "number" ? config.totalBytes : undefined,
				contentIngested: config.contentIngested === true,
			},
			createdAt: row.createdAt,
		};
	}
}

function toDocumentDto(row: DocumentRow): SourceDocumentDto {
	return {
		id: row.id,
		sourceId: row.sourceId,
		path: row.path,
		mime: row.mime,
		bytes: row.bytes,
		hash: row.hash,
		content: row.content,
		fetchedAt: row.fetchedAt,
	};
}

/** Best-effort check that a local source path is readable before creation. */
export async function assertReadablePath(path: string): Promise<void> {
	try {
		await access(resolve(path), constants.R_OK);
	} catch {
		throw new DomainError("INVALID_INPUT");
	}
}
