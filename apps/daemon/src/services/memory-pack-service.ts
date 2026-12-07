import { createHash } from "node:crypto";
import type { Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseArray, parseObject, parseStringArray } from "../db/json";
import {
	type MemoryPackStatus,
	type MemoryPackVersionStatus,
	memoryPacks,
	memoryPackVersions,
	sourceConnections,
} from "../db/schema";
import { createId } from "../ids";
import type { AuditWriter } from "./audit";
import { type ClaimService, claimScopeKey } from "./claim-service";
import { type ContentCipher, getDefaultCipher } from "./content-cipher";
import { evaluationGate } from "./pack-evaluation";
import { ContextError } from "./errors";
import { type GeneratedDocument, SourceService } from "./source-service";

type PackRow = typeof memoryPacks.$inferSelect;
type VersionRow = typeof memoryPackVersions.$inferSelect;

export interface MemoryPackDto {
	id: string;
	name: string;
	description: string | null;
	scopes: Scope[];
	scopeKey: string;
	status: MemoryPackStatus;
	currentVersionId: string | null;
	/** Set when the pack exposes a stable source that follows the current version. */
	channelSourceId: string | null;
	deletedAt: number | null;
	createdAt: number;
	updatedAt: number;
}

export interface MemoryPackPurgeReport {
	packId: string;
	versions: number;
	sources: number;
}

export interface MemoryPackFollowDto {
	packId: string;
	sourceId: string;
	versionId: string;
}

export interface MemoryPackVersionDto {
	id: string;
	packId: string;
	version: number;
	parentVersionId: string | null;
	status: MemoryPackVersionStatus;
	contentHash: string;
	claimCount: number;
	evidenceCount: number;
	tokenEstimate: number;
	derivedSourceId: string | null;
	note: string | null;
	publishedAt: number;
	createdAt: number;
}

export interface MemoryPackVersionDiff {
	fromVersionId: string | null;
	toVersionId: string;
	added: string[];
	removed: string[];
	changed: string[];
	unchanged: number;
}

interface ClaimDigest {
	id: string;
	hash: string;
}

interface FrozenClaim {
	id: string;
	subject: string;
	predicate: string;
	statement: string;
	confidence: number;
	evidence: Array<{ ref: string; contentHash: string }>;
}

interface FrozenManifest {
	schemaVersion: 1;
	pack: { id: string; name: string };
	scopes: Scope[];
	claims: FrozenClaim[];
}

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function renderMarkdown(manifest: FrozenManifest, version: number): string {
	const lines = [
		`# 记忆包：${manifest.pack.name}`,
		"",
		`版本 v${version}`,
		`范围：${manifest.scopes.join(", ")}`,
		`声明数：${manifest.claims.length}`,
		"",
	];
	let currentSubject: string | null = null;
	for (const claim of manifest.claims) {
		if (claim.subject !== currentSubject) {
			currentSubject = claim.subject;
			lines.push(`## ${claim.subject}`, "");
		}
		lines.push(
			`- **${claim.predicate}**：${claim.statement}（置信度 ${claim.confidence}）`,
		);
		for (const evidence of claim.evidence) {
			lines.push(`  - 证据：\`${evidence.ref}\``);
		}
	}
	return lines.join("\n");
}

function parseDigests(value: string): ClaimDigest[] {
	return parseArray(value).flatMap((item) => {
		if (!item || typeof item !== "object") {
			return [];
		}
		const id = (item as { id?: unknown }).id;
		const hash = (item as { hash?: unknown }).hash;
		return typeof id === "string" && typeof hash === "string"
			? [{ id, hash }]
			: [];
	});
}

/**
 * A memory pack is the distributable artifact: one scope group, immutable
 * published versions, each materialized as a `derived` source. Publishing
 * freezes claim text and evidence ids, so later claim edits never change what
 * an agent already received. Rollback republishes old content as a new version.
 */
export class MemoryPackService {
	private readonly db: DaemonDatabase;
	private readonly now: () => number;
	private readonly cipher: ContentCipher;
	private readonly audit: AuditWriter | null;
	private readonly claims: ClaimService;
	private readonly sources: SourceService;

	constructor(options: {
		db: DaemonDatabase;
		claims: ClaimService;
		now?: () => number;
		cipher?: ContentCipher;
		audit?: AuditWriter | null;
	}) {
		this.db = options.db;
		this.now = options.now ?? Date.now;
		this.cipher = options.cipher ?? getDefaultCipher();
		this.audit = options.audit ?? null;
		this.claims = options.claims;
		this.sources = new SourceService({
			db: options.db,
			now: this.now,
			cipher: this.cipher,
		});
	}

	create(input: {
		name: string;
		description?: string | null;
		scopes: Scope[];
	}): MemoryPackDto {
		const name = input.name.trim();
		if (!name || name.length > 120 || input.scopes.length === 0) {
			throw new ContextError("INVALID_INPUT", "a pack needs a name and scopes");
		}
		const existing = this.db
			.select()
			.from(memoryPacks)
			.where(eq(memoryPacks.name, name))
			.get();
		if (existing) {
			throw new ContextError("INVALID_INPUT", `pack name exists: ${name}`);
		}
		const at = this.now();
		const scopes = [...new Set(input.scopes)];
		const row: PackRow = {
			id: createId("mpack"),
			name,
			description: input.description?.trim() || null,
			scopeKey: claimScopeKey(scopes),
			scopesJson: JSON.stringify(scopes),
			status: "active",
			currentVersionId: null,
			channelSourceId: null,
			deletedAt: null,
			createdAt: at,
			updatedAt: at,
		};
		this.db.insert(memoryPacks).values(row).run();
		return this.toPackDto(row);
	}

	list(includeDeleted = false): MemoryPackDto[] {
		return this.db
			.select()
			.from(memoryPacks)
			.all()
			.filter((row) => includeDeleted || row.status !== "deleted")
			.sort((left, right) => right.updatedAt - left.updatedAt)
			.map((row) => this.toPackDto(row));
	}

	get(packId: string): MemoryPackDto {
		return this.toPackDto(this.packRow(packId));
	}

	versions(packId: string): MemoryPackVersionDto[] {
		this.packRow(packId);
		return this.db
			.select()
			.from(memoryPackVersions)
			.where(eq(memoryPackVersions.packId, packId))
			.all()
			.sort((left, right) => right.version - left.version)
			.map((row) => this.toVersionDto(row));
	}

	publish(
		packId: string,
		input: { note?: string | null; claimIds?: string[] } = {},
	): MemoryPackVersionDto {
		const pack = this.packRow(packId);
		if (pack.status !== "active") {
			throw new ContextError(
				"INVALID_STATE",
				"only an active pack can publish new versions",
			);
		}
		const requested = input.claimIds ? new Set(input.claimIds) : null;
		let approved = this.claims.approvedForScope(pack.scopeKey);
		if (requested) {
			const known = new Set(approved.map((claim) => claim.id));
			for (const id of requested) {
				if (!known.has(id)) {
					throw new ContextError(
						"INVALID_INPUT",
						`claim is not approved for this scope group: ${id}`,
					);
				}
			}
			approved = approved.filter((claim) => requested.has(claim.id));
		}

		const live: typeof approved = [];
		for (const claim of approved) {
			if (this.claims.hasLiveEvidence(claim.id)) {
				live.push(claim);
			} else {
				this.claims.markStale(claim.id);
			}
		}
		if (live.length === 0) {
			throw new ContextError(
				"INVALID_STATE",
				"no approved claims with live evidence for this pack",
			);
		}

		const byKey = new Map<string, Set<string>>();
		for (const claim of live) {
			const key = `${claim.subject}\u0000${claim.predicate}`;
			const hashes = byKey.get(key) ?? new Set<string>();
			hashes.add(claim.normalizedHash);
			byKey.set(key, hashes);
		}
		for (const [key, hashes] of byKey) {
			if (hashes.size > 1) {
				const [subject, predicate] = key.split("\u0000");
				throw new ContextError(
					"INVALID_STATE",
					"conflicting approved claims must be superseded before publishing",
					{ subject, predicate, scopeKey: pack.scopeKey },
				);
			}
		}

		const current = this.currentVersion(pack);
		const nextVersion = this.nextVersionNumber(packId);
		const at = this.now();
		const frozen: FrozenClaim[] = live
			.slice()
			.sort((left, right) =>
				left.subject === right.subject
					? left.predicate === right.predicate
						? left.id < right.id
							? -1
							: 1
						: left.predicate < right.predicate
							? -1
							: 1
					: left.subject < right.subject
						? -1
						: 1,
			)
			.map((claim) => ({
				id: claim.id,
				subject: claim.subject,
				predicate: claim.predicate,
				statement: this.claims.decryptedStatement(claim),
				confidence: claim.confidence,
				evidence: this.claims
					.evidenceOf(claim.id)
					.map((evidence) => ({
						ref: evidence.evidenceRef,
						contentHash: evidence.contentHash,
					}))
					.sort((left, right) => (left.ref < right.ref ? -1 : 1)),
			}));

		const scopes = parseStringArray(pack.scopesJson) as Scope[];
		const manifest: FrozenManifest = {
			schemaVersion: 1,
			pack: { id: pack.id, name: pack.name },
			scopes,
			claims: frozen,
		};
		const manifestJson = JSON.stringify(manifest, null, 2);
		const manifestMd = renderMarkdown(manifest, nextVersion);
		const contentHash = sha256(manifestJson);
		if (current && current.contentHash === contentHash) {
			throw new ContextError(
				"INVALID_STATE",
				"published content is unchanged; nothing to publish",
			);
		}

		const docs: GeneratedDocument[] = [
			{
				path: "memory-pack.json",
				mime: "application/json",
				content: manifestJson,
			},
			{ path: "memory-pack.md", mime: "text/markdown", content: manifestMd },
		];
		const versionId = createId("mpv");
		const materialized = this.materialize(versionId, pack, nextVersion, docs, {
			claimCount: frozen.length,
			evidenceCount: frozen.reduce(
				(sum, claim) => sum + claim.evidence.length,
				0,
			),
		});

		const digests: ClaimDigest[] = live.map((claim) => ({
			id: claim.id,
			hash: claim.normalizedHash,
		}));
		const stats = {
			claimCount: frozen.length,
			evidenceCount: frozen.reduce(
				(sum, claim) => sum + claim.evidence.length,
				0,
			),
			tokenEstimate: Math.ceil(
				(Buffer.byteLength(manifestJson, "utf8") +
					Buffer.byteLength(manifestMd, "utf8")) /
					4,
			),
			scopeKey: pack.scopeKey,
		};
		const row: VersionRow = {
			id: versionId,
			packId: pack.id,
			version: nextVersion,
			parentVersionId: current?.id ?? null,
			status: "published",
			contentHash,
			claimIdsJson: JSON.stringify(frozen.map((claim) => claim.id)),
			claimDigestsJson: JSON.stringify(digests),
			evidenceSnapshotIdsJson: JSON.stringify(
				unique(
					live.flatMap((claim) =>
						this.claims.evidenceOf(claim.id).map((item) => item.snapshotId),
					),
				),
			),
			statsJson: JSON.stringify(stats),
			derivedSourceId: materialized.sourceId,
			note: input.note?.trim() || null,
			publishedAt: at,
			createdAt: at,
			updatedAt: at,
		};
		try {
			this.db.transaction((tx) => {
				if (current) {
					tx.update(memoryPackVersions)
						.set({ status: "superseded", updatedAt: at })
						.where(eq(memoryPackVersions.id, current.id))
						.run();
				}
				tx.insert(memoryPackVersions).values(row).run();
				tx.update(memoryPacks)
					.set({ currentVersionId: versionId, updatedAt: at })
					.where(eq(memoryPacks.id, pack.id))
					.run();
			});
		} catch (error) {
			this.discardSource(materialized.sourceId);
			throw error;
		}
		this.record("memorypack.publish", pack.id, {
			version: nextVersion,
			versionId,
			derivedSourceId: materialized.sourceId,
			scopeKey: pack.scopeKey,
		});
		this.syncChannel(pack, nextVersion, docs);
		return this.toVersionDto(row);
	}

	/**
	 * Re-publishes a frozen version as a new version. Used for rollback: the
	 * content is copied byte-for-byte from the old derived source, history stays
	 * intact, and agents pinned to older versions are unaffected.
	 */
	republish(
		packId: string,
		versionId: string,
		input: { note?: string | null } = {},
	): MemoryPackVersionDto {
		const pack = this.packRow(packId);
		if (pack.status !== "active") {
			throw new ContextError(
				"INVALID_STATE",
				"only an active pack can publish new versions",
			);
		}
		const source = this.versionRow(packId, versionId);
		if (!source.derivedSourceId) {
			throw new ContextError(
				"INVALID_STATE",
				"the version has no derived source to republish",
			);
		}
		let docs: GeneratedDocument[];
		try {
			docs = this.sources.documents(source.derivedSourceId).map((document) => ({
				path: document.path,
				mime: document.mime,
				content: document.content,
			}));
		} catch {
			throw new ContextError(
				"INVALID_STATE",
				"the version source is deleted or unreadable",
			);
		}
		const jsonDoc = docs.find((doc) => doc.path === "memory-pack.json");
		if (!jsonDoc || docs.length === 0) {
			throw new ContextError(
				"INVALID_STATE",
				"the version source has no pack manifest",
			);
		}
		const contentHash = sha256(jsonDoc.content);
		const current = this.currentVersion(pack);
		if (current && current.contentHash === contentHash) {
			throw new ContextError(
				"INVALID_STATE",
				"this version already matches the current content",
			);
		}
		const nextVersion = this.nextVersionNumber(packId);
		const newVersionId = createId("mpv");
		const at = this.now();
		const stats = parseObject(source.statsJson);
		const materialized = this.materialize(
			newVersionId,
			pack,
			nextVersion,
			docs,
			{
				claimCount: typeof stats.claimCount === "number" ? stats.claimCount : 0,
				evidenceCount:
					typeof stats.evidenceCount === "number" ? stats.evidenceCount : 0,
				republishedFrom: versionId,
			},
		);
		const row: VersionRow = {
			id: newVersionId,
			packId: pack.id,
			version: nextVersion,
			parentVersionId: current?.id ?? null,
			status: "published",
			contentHash,
			claimIdsJson: source.claimIdsJson,
			claimDigestsJson: source.claimDigestsJson,
			evidenceSnapshotIdsJson: source.evidenceSnapshotIdsJson,
			statsJson: JSON.stringify({
				...(stats as Record<string, unknown>),
				republishedFromVersionId: versionId,
			}),
			derivedSourceId: materialized.sourceId,
			note: input.note?.trim() || `republished v${source.version} (rollback)`,
			publishedAt: at,
			createdAt: at,
			updatedAt: at,
		};
		try {
			this.db.transaction((tx) => {
				if (current) {
					tx.update(memoryPackVersions)
						.set({ status: "superseded", updatedAt: at })
						.where(eq(memoryPackVersions.id, current.id))
						.run();
				}
				tx.insert(memoryPackVersions).values(row).run();
				tx.update(memoryPacks)
					.set({ currentVersionId: newVersionId, updatedAt: at })
					.where(eq(memoryPacks.id, pack.id))
					.run();
			});
		} catch (error) {
			this.discardSource(materialized.sourceId);
			throw error;
		}
		this.record("memorypack.republish", pack.id, {
			version: nextVersion,
			versionId: newVersionId,
			republishedFrom: versionId,
		});
		this.syncChannel(pack, nextVersion, docs);
		return this.toVersionDto(row);
	}

	diff(
		packId: string,
		input: { fromVersionId?: string; toVersionId?: string } = {},
	): MemoryPackVersionDiff {
		this.packRow(packId);
		const to = input.toVersionId
			? this.versionRow(packId, input.toVersionId)
			: this.currentVersion(this.packRow(packId));
		if (!to) {
			throw new ContextError("NOT_FOUND", "pack has no published version");
		}
		const from = input.fromVersionId
			? this.versionRow(packId, input.fromVersionId)
			: to.parentVersionId
				? this.versionRow(packId, to.parentVersionId)
				: null;
		const fromDigests = from ? parseDigests(from.claimDigestsJson) : [];
		const toDigests = parseDigests(to.claimDigestsJson);
		const fromMap = new Map(fromDigests.map((item) => [item.id, item.hash]));
		const toMap = new Map(toDigests.map((item) => [item.id, item.hash]));
		const added: string[] = [];
		const changed: string[] = [];
		let unchanged = 0;
		for (const [id, hash] of toMap) {
			if (!fromMap.has(id)) {
				added.push(id);
			} else if (fromMap.get(id) !== hash) {
				changed.push(id);
			} else {
				unchanged += 1;
			}
		}
		const removed = [...fromMap.keys()].filter((id) => !toMap.has(id));
		return {
			fromVersionId: from?.id ?? null,
			toVersionId: to.id,
			added,
			removed,
			changed,
			unchanged,
		};
	}

	archive(packId: string): MemoryPackDto {
		const pack = this.packRow(packId);
		if (pack.status === "deleted") {
			throw new ContextError(
				"INVALID_STATE",
				"a deleted pack cannot be archived",
			);
		}
		if (pack.status === "archived") {
			return this.toPackDto(pack);
		}
		const at = this.now();
		this.db
			.update(memoryPacks)
			.set({ status: "archived", updatedAt: at })
			.where(eq(memoryPacks.id, pack.id))
			.run();
		this.record("memorypack.archive", pack.id, {});
		return this.toPackDto({ ...pack, status: "archived", updatedAt: at });
	}

	/** Soft delete: hides the pack, revokes distribution, keeps ciphertext. */
	deletePack(packId: string): MemoryPackDto {
		const pack = this.packRow(packId);
		if (pack.status === "deleted") {
			return this.toPackDto(pack);
		}
		const at = this.now();
		for (const sourceId of this.sourceIdsOf(pack)) {
			try {
				this.sources.delete(sourceId);
			} catch {
				// Already missing; quarantine still records the pack.
			}
		}
		this.db
			.update(memoryPacks)
			.set({ status: "deleted", deletedAt: at, updatedAt: at })
			.where(eq(memoryPacks.id, pack.id))
			.run();
		this.record("memorypack.delete", pack.id, {
			versions: this.versions(pack.id).length,
		});
		return this.toPackDto({
			...pack,
			status: "deleted",
			deletedAt: at,
			updatedAt: at,
		});
	}

	/** Physical purge after soft delete: sources, versions and the pack row go. */
	purgePack(packId: string): MemoryPackPurgeReport {
		const pack = this.packRow(packId);
		if (pack.status !== "deleted") {
			throw new ContextError(
				"INVALID_STATE",
				"only a quarantined pack can be purged",
			);
		}
		const sourceIds = this.sourceIdsOf(pack);
		const versions = this.db
			.select()
			.from(memoryPackVersions)
			.where(eq(memoryPackVersions.packId, pack.id))
			.all();
		// Clear the FK before purging the channel source row.
		this.db
			.update(memoryPacks)
			.set({ channelSourceId: null, updatedAt: this.now() })
			.where(eq(memoryPacks.id, pack.id))
			.run();
		let sources = 0;
		for (const sourceId of sourceIds) {
			const row = this.db
				.select()
				.from(sourceConnections)
				.where(eq(sourceConnections.id, sourceId))
				.get();
			if (!row) {
				continue;
			}
			try {
				if (row.status !== "deleted") {
					this.sources.delete(sourceId);
				}
				this.sources.purge(sourceId);
				sources += 1;
			} catch {
				// Best effort: an unreachable source must not block the purge.
			}
		}
		this.db.transaction((tx) => {
			tx.delete(memoryPackVersions)
				.where(eq(memoryPackVersions.packId, pack.id))
				.run();
			tx.delete(memoryPacks).where(eq(memoryPacks.id, pack.id)).run();
		});
		this.record("memorypack.purge", pack.id, {
			versions: versions.length,
			sources,
		});
		return { packId: pack.id, versions: versions.length, sources };
	}

	/**
	 * Manual cleanup of one non-current version: ciphertext and rows go, while
	 * version metadata and claim digests stay for history and diffs.
	 */
	cleanupVersion(packId: string, versionId: string): MemoryPackVersionDto {
		const pack = this.packRow(packId);
		if (pack.status === "deleted") {
			throw new ContextError(
				"INVALID_STATE",
				"a deleted pack cannot be cleaned",
			);
		}
		const version = this.versionRow(packId, versionId);
		if (version.id === pack.currentVersionId) {
			throw new ContextError(
				"INVALID_STATE",
				"the current version cannot be cleaned",
			);
		}
		if (version.status === "archived") {
			return this.toVersionDto(version);
		}
		const at = this.now();
		if (version.derivedSourceId) {
			try {
				this.sources.delete(version.derivedSourceId);
				this.sources.purge(version.derivedSourceId);
			} catch {
				// The source may already be gone.
			}
		}
		this.db
			.update(memoryPackVersions)
			.set({ status: "archived", derivedSourceId: null, updatedAt: at })
			.where(eq(memoryPackVersions.id, version.id))
			.run();
		this.record("memorypack.version.cleanup", pack.id, {
			versionId: version.id,
			version: version.version,
		});
		return this.toVersionDto({
			...version,
			status: "archived",
			derivedSourceId: null,
			updatedAt: at,
		});
	}

	/**
	 * Creates or refreshes a stable distribution source that follows the current
	 * version. Grants on this source keep working across future publishes.
	 */
	enableFollow(packId: string): MemoryPackFollowDto {
		const pack = this.packRow(packId);
		if (pack.status !== "active") {
			throw new ContextError(
				"INVALID_STATE",
				"only an active pack can enable following",
			);
		}
		const current = this.currentVersion(pack);
		if (!current?.derivedSourceId) {
			throw new ContextError(
				"INVALID_STATE",
				"publish a version before enabling follow",
			);
		}
		if (evaluationGate(this.db, current.id).hardBlocked) {
			throw new ContextError(
				"INVALID_STATE",
				"current version is blocked by its quality evaluation",
			);
		}
		let docs: GeneratedDocument[];
		try {
			docs = this.sources
				.documents(current.derivedSourceId)
				.map((document) => ({
					path: document.path,
					mime: document.mime,
					content: document.content,
				}));
		} catch {
			throw new ContextError(
				"INVALID_STATE",
				"the current version source is unreadable",
			);
		}
		let sourceId: string;
		try {
			sourceId = this.sources.materializeGenerated({
				name: this.channelName(pack.name),
				scopes: parseStringArray(pack.scopesJson) as Scope[],
				config: {
					origin: "memory_pack_channel",
					memoryPackId: pack.id,
					channel: true,
					version: current.version,
				},
				docs,
			}).sourceId;
		} catch (error) {
			throw new ContextError(
				"INVALID_STATE",
				error instanceof Error ? error.message : "follow channel failed",
			);
		}
		const at = this.now();
		this.db
			.update(memoryPacks)
			.set({ channelSourceId: sourceId, updatedAt: at })
			.where(eq(memoryPacks.id, pack.id))
			.run();
		this.record("memorypack.follow", pack.id, {
			sourceId,
			versionId: current.id,
		});
		return { packId: pack.id, sourceId, versionId: current.id };
	}

	private syncChannel(
		pack: PackRow,
		version: number,
		docs: GeneratedDocument[],
	): void {
		if (!pack.channelSourceId) {
			return;
		}
		const channel = this.db
			.select()
			.from(sourceConnections)
			.where(eq(sourceConnections.id, pack.channelSourceId))
			.get();
		if (!channel || channel.status === "deleted") {
			this.db
				.update(memoryPacks)
				.set({ channelSourceId: null, updatedAt: this.now() })
				.where(eq(memoryPacks.id, pack.id))
				.run();
			return;
		}
		try {
			this.sources.materializeGenerated({
				name: channel.name,
				scopes: parseStringArray(pack.scopesJson) as Scope[],
				config: {
					origin: "memory_pack_channel",
					memoryPackId: pack.id,
					channel: true,
					version,
				},
				docs,
			});
		} catch {
			this.audit?.record({
				traceId: createId("trace"),
				actor: "owner",
				kind: "writeback",
				result: "error",
				ref: `memorypack.channel:${pack.id}`,
				policy: { version, failed: true },
			});
		}
	}

	private sourceIdsOf(pack: PackRow): string[] {
		const ids = this.db
			.select()
			.from(memoryPackVersions)
			.where(eq(memoryPackVersions.packId, pack.id))
			.all()
			.map((row) => row.derivedSourceId)
			.filter((id): id is string => typeof id === "string");
		if (pack.channelSourceId) {
			ids.push(pack.channelSourceId);
		}
		return unique(ids);
	}

	private channelName(packName: string): string {
		const base = `记忆包·${packName}`.slice(0, 96);
		return `${base}·自动跟随`;
	}

	private materialize(
		versionId: string,
		pack: PackRow,
		version: number,
		docs: GeneratedDocument[],
		extra: Record<string, unknown>,
	): { sourceId: string } {
		const scopes = parseStringArray(pack.scopesJson) as Scope[];
		try {
			const report = this.sources.materializeGenerated({
				name: this.sourceName(pack.name, version),
				scopes,
				config: {
					origin: "memory_pack",
					memoryPackId: pack.id,
					memoryPackVersionId: versionId,
					version,
					...extra,
				},
				docs,
			});
			return { sourceId: report.sourceId };
		} catch (error) {
			throw new ContextError(
				"INVALID_STATE",
				error instanceof Error ? error.message : "materialization failed",
			);
		}
	}

	private sourceName(packName: string, version: number): string {
		const base = `记忆包·${packName}`.slice(0, 100);
		return `${base}·v${version}`;
	}

	private discardSource(sourceId: string): void {
		try {
			this.sources.delete(sourceId);
			this.sources.purge(sourceId);
		} catch {
			// Best effort: an orphan derived source is unreachable without a grant.
		}
	}

	private packRow(packId: string): PackRow {
		const row = this.db
			.select()
			.from(memoryPacks)
			.where(eq(memoryPacks.id, packId))
			.get();
		if (!row) {
			throw new ContextError("NOT_FOUND", `memory pack not found: ${packId}`);
		}
		return row;
	}

	private versionRow(packId: string, versionId: string): VersionRow {
		const row = this.db
			.select()
			.from(memoryPackVersions)
			.where(eq(memoryPackVersions.id, versionId))
			.get();
		if (!row || row.packId !== packId) {
			throw new ContextError(
				"NOT_FOUND",
				`pack version not found: ${versionId}`,
			);
		}
		return row;
	}

	private currentVersion(pack: PackRow): VersionRow | null {
		if (!pack.currentVersionId) {
			return null;
		}
		return (
			this.db
				.select()
				.from(memoryPackVersions)
				.where(eq(memoryPackVersions.id, pack.currentVersionId))
				.get() ?? null
		);
	}

	private nextVersionNumber(packId: string): number {
		const versions = this.db
			.select({ version: memoryPackVersions.version })
			.from(memoryPackVersions)
			.where(eq(memoryPackVersions.packId, packId))
			.all();
		return versions.reduce((max, row) => Math.max(max, row.version), 0) + 1;
	}

	private record(
		action: string,
		packId: string,
		policy: Record<string, unknown>,
	): void {
		this.audit?.record({
			traceId: createId("trace"),
			actor: "owner",
			kind: "writeback",
			result: "ok",
			ref: `${action}:${packId}`,
			packId: null,
			policy,
		});
	}

	private toPackDto(row: PackRow): MemoryPackDto {
		return {
			id: row.id,
			name: row.name,
			description: row.description,
			scopes: parseStringArray(row.scopesJson) as Scope[],
			scopeKey: row.scopeKey,
			status: row.status,
			currentVersionId: row.currentVersionId,
			channelSourceId: row.channelSourceId,
			deletedAt: row.deletedAt,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt,
		};
	}

	private toVersionDto(row: VersionRow): MemoryPackVersionDto {
		const stats = parseObject(row.statsJson);
		return {
			id: row.id,
			packId: row.packId,
			version: row.version,
			parentVersionId: row.parentVersionId,
			status: row.status,
			contentHash: row.contentHash,
			claimCount: typeof stats.claimCount === "number" ? stats.claimCount : 0,
			evidenceCount:
				typeof stats.evidenceCount === "number" ? stats.evidenceCount : 0,
			tokenEstimate:
				typeof stats.tokenEstimate === "number" ? stats.tokenEstimate : 0,
			derivedSourceId: row.derivedSourceId,
			note: row.note,
			publishedAt: row.publishedAt,
			createdAt: row.createdAt,
		};
	}
}

function unique<T>(items: T[]): T[] {
	return [...new Set(items)];
}
