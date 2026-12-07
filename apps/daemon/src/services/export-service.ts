import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { sep } from "node:path";
import { redact } from "@ctxmoor/core";
import { desc, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject, parseStringArray } from "../db/json";
import {
	type ExportKind,
	exportShares,
	memoryPacks,
	memoryPackVersions,
	sourceConnections,
	sourceDocuments,
	sourceSnapshots,
} from "../db/schema";
import { ContextError } from "./errors";
import { newId } from "./ids";

export type { ExportKind } from "../db/schema";

export interface ExportPackage {
	schemaVersion: 1;
	kind: ExportKind;
	targetId: string;
	exportedAt: number;
	redaction: "preview-only";
	content: Record<string, unknown>;
	integrity: { algorithm: "sha256"; hash: string; bytes: number };
}

export interface ExportShareDto {
	id: string;
	kind: ExportKind;
	targetId: string;
	exportHash: string;
	actor: string;
	channel: string | null;
	recipient: string | null;
	note: string | null;
	createdAt: number;
}

export interface ExportShareInput {
	kind: ExportKind;
	targetId: string;
	exportHash: string;
	actor: string;
	channel?: string | null;
	recipient?: string | null;
	note?: string | null;
}

const HOME = homedir();
const SKIP_KEYS = new Set([
	"credentialid",
	"keylocator",
	"keyversion",
	"ciphertext",
	"apikey",
	"secret",
	"token",
	"cookies",
	"cookieheader",
]);

function safePath(value: string): string {
	const path =
		value === HOME || value.startsWith(`${HOME}${sep}`)
			? `~${value.slice(HOME.length)}`
			: value;
	return redact(path);
}

function sanitize(value: unknown, key = ""): unknown {
	if (typeof value === "string") {
		const lower = key.toLowerCase();
		if (lower === "path" || lower === "root" || lower === "file") {
			return safePath(value);
		}
		return redact(value);
	}
	if (Array.isArray(value)) {
		return value.map((item) => sanitize(item, key));
	}
	if (value !== null && typeof value === "object") {
		const output: Record<string, unknown> = {};
		for (const [entryKey, entry] of Object.entries(value)) {
			if (SKIP_KEYS.has(entryKey.toLowerCase())) continue;
			output[entryKey] = sanitize(entry, entryKey);
		}
		return output;
	}
	return value;
}

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function finish(
	kind: ExportKind,
	targetId: string,
	content: Record<string, unknown>,
	at: number,
): ExportPackage {
	const payload = {
		schemaVersion: 1 as const,
		kind,
		targetId,
		exportedAt: at,
		redaction: "preview-only" as const,
		content,
	};
	const canonical = JSON.stringify(payload);
	return {
		...payload,
		integrity: {
			algorithm: "sha256",
			hash: sha256(canonical),
			bytes: Buffer.byteLength(canonical, "utf8"),
		},
	};
}

export function buildSourceExport(
	db: DaemonDatabase,
	sourceId: string,
	now: () => number = Date.now,
): ExportPackage {
	const source = db
		.select()
		.from(sourceConnections)
		.where(eq(sourceConnections.id, sourceId))
		.get();
	if (!source || source.status === "deleted") {
		throw new ContextError("NOT_FOUND", `source not found: ${sourceId}`);
	}
	const documents = db
		.select()
		.from(sourceDocuments)
		.where(eq(sourceDocuments.sourceId, sourceId))
		.all()
		.sort((left, right) => left.path.localeCompare(right.path));
	const versions = db
		.select()
		.from(sourceSnapshots)
		.where(eq(sourceSnapshots.sourceId, sourceId))
		.all();
	const versionCount = new Map<string, number>();
	for (const version of versions) {
		versionCount.set(version.path, (versionCount.get(version.path) ?? 0) + 1);
	}
	const config = sanitize(parseObject(source.configJson)) as Record<
		string,
		unknown
	>;
	const content = {
		source: {
			id: source.id,
			name: source.name,
			kind: source.kind,
			scopes: parseStringArray(source.scopesJson),
			status: source.status,
			lastSyncedAt: source.lastSyncedAt,
			createdAt: source.createdAt,
		},
		config,
		documents: documents.map((document) => ({
			path: safePath(document.path),
			mime: document.mime,
			bytes: document.bytes,
			hash: document.hash,
			versions: versionCount.get(document.path) ?? 0,
			fetchedAt: document.fetchedAt,
		})),
		totals: {
			documents: documents.length,
			versions: versions.length,
			bytes: documents.reduce((sum, document) => sum + document.bytes, 0),
		},
	};
	return finish("source", sourceId, content, now());
}

export function buildPackExport(
	db: DaemonDatabase,
	packId: string,
	now: () => number = Date.now,
): ExportPackage {
	const pack = db
		.select()
		.from(memoryPacks)
		.where(eq(memoryPacks.id, packId))
		.get();
	if (!pack || pack.deletedAt !== null) {
		throw new ContextError("NOT_FOUND", `memory pack not found: ${packId}`);
	}
	const versions = db
		.select()
		.from(memoryPackVersions)
		.where(eq(memoryPackVersions.packId, packId))
		.all()
		.sort((left, right) => right.version - left.version);
	const content = {
		pack: {
			id: pack.id,
			name: pack.name,
			description: pack.description,
			scopes: parseStringArray(pack.scopesJson),
			status: pack.status,
			currentVersionId: pack.currentVersionId,
			createdAt: pack.createdAt,
		},
		versions: versions.map((version) => {
			const stats = parseObject(version.statsJson);
			let claims: Array<{ id: string; hash: string }> = [];
			try {
				const parsed: unknown = JSON.parse(version.claimDigestsJson);
				if (Array.isArray(parsed)) {
					claims = parsed
						.filter(
							(entry): entry is { id: string; hash: string } =>
								entry !== null &&
								typeof entry === "object" &&
								typeof (entry as { id?: unknown }).id === "string" &&
								typeof (entry as { hash?: unknown }).hash === "string",
						)
						.map((entry) => ({ id: entry.id, hash: entry.hash }));
				}
			} catch {
				claims = [];
			}
			return {
				id: version.id,
				version: version.version,
				status: version.status,
				contentHash: version.contentHash,
				claimCount: (stats.claimCount as number) ?? claims.length,
				evidenceCount: (stats.evidenceCount as number) ?? 0,
				stats: sanitize(stats),
				note: version.note ? redact(version.note) : null,
				publishedAt: version.publishedAt,
				claims,
			};
		}),
	};
	return finish("pack", packId, content, now());
}

export function recordExportShare(
	db: DaemonDatabase,
	input: ExportShareInput,
	now: () => number = Date.now,
): ExportShareDto {
	if (!/^[a-f0-9]{64}$/i.test(input.exportHash)) {
		throw new ContextError("INVALID_INPUT", "exportHash must be sha256 hex");
	}
	const at = now();
	const row = {
		id: newId("share", at),
		kind: input.kind,
		targetId: input.targetId,
		exportHash: input.exportHash.toLowerCase(),
		actor: input.actor,
		channel: input.channel ? redact(input.channel) : null,
		recipient: input.recipient ? redact(input.recipient) : null,
		note: input.note ? redact(input.note) : null,
		createdAt: at,
	};
	db.insert(exportShares).values(row).run();
	return row;
}

export function listExportShares(
	db: DaemonDatabase,
	filter: { kind?: ExportKind; targetId?: string; limit?: number } = {},
): ExportShareDto[] {
	return db
		.select()
		.from(exportShares)
		.orderBy(desc(exportShares.createdAt))
		.all()
		.filter(
			(row) =>
				(filter.kind === undefined || row.kind === filter.kind) &&
				(filter.targetId === undefined || row.targetId === filter.targetId),
		)
		.slice(0, filter.limit ?? 100);
}
