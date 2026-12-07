import { createHash } from "node:crypto";
import { redact, type Scope } from "@ctxmoor/core";
import { and, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseStringArray } from "../db/json";
import {
	type ClaimOrigin,
	type ClaimStatus,
	memoryClaimEvidence,
	memoryClaims,
	ontologyEntities,
	sourceConnections,
	sourceDocuments,
	sourceSnapshots,
} from "../db/schema";
import { createId } from "../ids";
import type { AuditWriter } from "./audit";
import { extractMarkdownClaims, isMarkdownDocument } from "./claim-extractors";
import type { ContentCipher } from "./content-cipher";
import { getDefaultCipher } from "./content-cipher";
import { ContextError } from "./errors";
import { parseAliasMatches } from "./ontology-service";

type ClaimRow = typeof memoryClaims.$inferSelect;
type EvidenceRow = typeof memoryClaimEvidence.$inferSelect;
type SourceRow = typeof sourceConnections.$inferSelect;
type DocumentRow = typeof sourceDocuments.$inferSelect;
type SnapshotRow = typeof sourceSnapshots.$inferSelect;

export interface ClaimEvidenceDto {
	id: string;
	sourceId: string;
	snapshotId: string;
	evidenceRef: string;
	contentHash: string;
	quotePreview: string | null;
}

export interface ClaimDto {
	id: string;
	subject: string;
	predicate: string;
	scopes: Scope[];
	scopeKey: string;
	statementPreview: string;
	confidence: number;
	origin: ClaimOrigin;
	status: ClaimStatus;
	supersedesId: string | null;
	supersededById: string | null;
	evidenceCount: number;
	decidedAt: number | null;
	decidedBy: string | null;
	decisionNote: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface ClaimDetailDto extends ClaimDto {
	statement: string;
	evidence: ClaimEvidenceDto[];
}

export interface DeriveReport {
	sources: number;
	extracted: number;
	created: number;
	merged: number;
	skipped: number;
	errors: string[];
}

export interface SimilarClaimDto {
	id: string;
	subject: string;
	predicate: string;
	scopeKey: string;
	statementPreview: string;
	status: ClaimStatus;
	evidenceCount: number;
}

export interface SimilarClaimPairDto {
	score: number;
	left: SimilarClaimDto;
	right: SimilarClaimDto;
}

export interface ConflictClaimDto {
	id: string;
	statementPreview: string;
	status: ClaimStatus;
	evidenceCount: number;
}

export interface ClaimConflictGroupDto {
	subject: string;
	predicate: string;
	scopeKey: string;
	claims: ConflictClaimDto[];
}

export interface ClaimListFilter {
	status?: ClaimStatus;
	scopeKey?: string;
	subject?: string;
	limit?: number;
}

const CLAIM_LIST_LIMIT = 500;
const PREVIEW_CHARS = 120;
/** Only these kinds carry owner memory; derived packs are never re-derived. */
const DERIVABLE_KINDS = new Set([
	"agent_memory",
	"agent_knowledge",
	"knowledge_base",
	"local_file",
]);

/** Canonical scope group; claims never merge across groups. */
export function claimScopeKey(scopes: Scope[]): string {
	return [...new Set(scopes)].sort().join("|");
}

function normalizeText(value: string): string {
	return value.normalize("NFKC").trim().replace(/\s+/g, " ");
}

function normalizedHash(
	subject: string,
	predicate: string,
	statement: string,
): string {
	return createHash("sha256")
		.update(
			`${subject}\n${predicate}\n${normalizeText(statement).toLowerCase()}`,
		)
		.digest("hex");
}

function preview(text: string): string {
	return redact(text).trim().slice(0, PREVIEW_CHARS);
}

function stringField(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isJsonDocument(path: string, mime: string | null): boolean {
	return (mime ?? "").includes("json") || path.toLowerCase().endsWith(".json");
}

/**
 * Claims are the merge/dedupe layer between raw memory sources and pack
 * versions. Extraction is deterministic: JSON documents may declare a
 * `claims` array. Nothing is ever distributed from this table directly; only
 * approved claims can be frozen into a memory pack version.
 */
export class ClaimService {
	private readonly db: DaemonDatabase;
	private readonly now: () => number;
	private readonly cipher: ContentCipher;
	private readonly audit: AuditWriter | null;

	constructor(options: {
		db: DaemonDatabase;
		now?: () => number;
		cipher?: ContentCipher;
		audit?: AuditWriter | null;
	}) {
		this.db = options.db;
		this.now = options.now ?? Date.now;
		this.cipher = options.cipher ?? getDefaultCipher();
		this.audit = options.audit ?? null;
	}

	derive(input: { sourceId?: string } = {}): DeriveReport {
		const sources = this.derivableSources(input.sourceId);
		const aliases = this.aliasIndex();
		const at = this.now();
		const report: DeriveReport = {
			sources: sources.length,
			extracted: 0,
			created: 0,
			merged: 0,
			skipped: 0,
			errors: [],
		};

		for (const source of sources) {
			const scopes = parseStringArray(source.scopesJson) as Scope[];
			if (scopes.length === 0) {
				continue;
			}
			const scopeKey = claimScopeKey(scopes);
			const documents = this.db
				.select()
				.from(sourceDocuments)
				.where(eq(sourceDocuments.sourceId, source.id))
				.all();
			for (const document of documents) {
				const isJson = isJsonDocument(document.path, document.mime);
				const isMarkdown = isMarkdownDocument(document.path, document.mime);
				if (!document.currentVersionId || (!isJson && !isMarkdown)) {
					continue;
				}
				const snapshot = this.db
					.select()
					.from(sourceSnapshots)
					.where(eq(sourceSnapshots.id, document.currentVersionId))
					.get();
				if (snapshot?.status !== "active") {
					continue;
				}
				let content: string;
				try {
					content = this.cipher.decrypt(snapshot.cipherText);
				} catch {
					report.errors.push(`${document.path}: unreadable body`);
					continue;
				}
				if (isMarkdown) {
					for (const claim of extractMarkdownClaims(content)) {
						this.ingestClaim({
							...claim,
							scopes,
							scopeKey,
							aliases,
							source,
							document,
							snapshot,
							at,
							report,
						});
					}
					continue;
				}
				let parsed: unknown;
				try {
					parsed = JSON.parse(content);
				} catch {
					report.errors.push(`${document.path}: unreadable JSON body`);
					continue;
				}
				const rawClaims =
					parsed && typeof parsed === "object"
						? (parsed as { claims?: unknown }).claims
						: undefined;
				if (!Array.isArray(rawClaims)) {
					continue;
				}
				for (const raw of rawClaims) {
					if (!raw || typeof raw !== "object") {
						continue;
					}
					const subject = stringField((raw as { subject?: unknown }).subject);
					const predicate = stringField(
						(raw as { predicate?: unknown }).predicate,
					);
					const statement = stringField(
						(raw as { statement?: unknown }).statement,
					);
					if (!subject || !predicate || !statement) {
						report.skipped += 1;
						report.errors.push(
							`${document.path}: claim needs subject, predicate and statement`,
						);
						continue;
					}
					const declaredScopes = (raw as { scopes?: unknown }).scopes;
					if (
						Array.isArray(declaredScopes) &&
						declaredScopes.some(
							(scope) =>
								typeof scope !== "string" ||
								!scopes.some(
									(granted) =>
										scope === granted || scope.startsWith(`${granted}:`),
								),
						)
					) {
						report.skipped += 1;
						report.errors.push(
							`${document.path}: claim scopes exceed the source scopes`,
						);
						continue;
					}
					const declaredConfidence = Number(
						(raw as { confidence?: unknown }).confidence ?? 50,
					);
					this.ingestClaim({
						subject,
						predicate,
						statement,
						confidence: Number.isFinite(declaredConfidence)
							? Math.min(100, Math.max(0, Math.round(declaredConfidence)))
							: 50,
						scopes,
						scopeKey,
						aliases,
						source,
						document,
						snapshot,
						at,
						report,
					});
				}
			}
		}
		return report;
	}

	private ingestClaim(input: {
		subject: string;
		predicate: string;
		statement: string;
		confidence: number;
		scopes: Scope[];
		scopeKey: string;
		aliases: Map<string, string>;
		source: SourceRow;
		document: DocumentRow;
		snapshot: SnapshotRow;
		at: number;
		report: DeriveReport;
	}): void {
		const { report } = input;
		report.extracted += 1;
		const canonicalSubject =
			input.aliases.get(normalizeText(input.subject).toLowerCase()) ??
			normalizeText(input.subject).toLowerCase();
		const normalizedPredicate = normalizeText(input.predicate).toLowerCase();
		const hash = normalizedHash(
			canonicalSubject,
			normalizedPredicate,
			input.statement,
		);
		const siblings = this.db
			.select()
			.from(memoryClaims)
			.where(
				and(
					eq(memoryClaims.normalizedHash, hash),
					eq(memoryClaims.scopeKey, input.scopeKey),
				),
			)
			.all();
		const live = siblings.find(
			(row) => row.status !== "rejected" && row.status !== "stale",
		);
		if (live) {
			const added = this.addEvidence(live.id, {
				sourceId: input.source.id,
				documentId: input.document.id,
				snapshotId: input.snapshot.id,
				contentHash: input.snapshot.contentHash,
				quotePreview: preview(input.statement),
			});
			if (added) {
				report.merged += 1;
			} else {
				report.skipped += 1;
			}
			return;
		}
		if (siblings.some((row) => row.status === "rejected")) {
			// An explicit owner rejection is not resurrected by re-derivation.
			report.skipped += 1;
			return;
		}
		const id = createId("clm");
		this.db
			.insert(memoryClaims)
			.values({
				id,
				subject: canonicalSubject,
				predicate: normalizedPredicate,
				scopeKey: input.scopeKey,
				scopesJson: JSON.stringify(input.scopes),
				statementCipher: this.cipher.encrypt(input.statement.trim()),
				statementPreview: preview(input.statement),
				normalizedHash: hash,
				confidence: input.confidence,
				origin: "document",
				status: "candidate",
				supersedesId: null,
				supersededById: null,
				decidedAt: null,
				decidedBy: null,
				decisionNote: null,
				createdAt: input.at,
				updatedAt: input.at,
			})
			.run();
		this.addEvidence(id, {
			sourceId: input.source.id,
			documentId: input.document.id,
			snapshotId: input.snapshot.id,
			contentHash: input.snapshot.contentHash,
			quotePreview: preview(input.statement),
		});
		report.created += 1;
	}

	/**
	 * Local, explainable near-duplicate candidates: same subject/predicate/scope
	 * group and trigram similarity above the threshold. Merges always require an
	 * explicit owner action; nothing is merged automatically.
	 */
	similar(
		input: { scopeKey?: string; threshold?: number; limit?: number } = {},
	): SimilarClaimPairDto[] {
		const threshold = Math.min(1, Math.max(0.5, input.threshold ?? 0.8));
		const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
		const rows = this.db
			.select()
			.from(memoryClaims)
			.all()
			.filter(
				(row) =>
					(row.status === "candidate" || row.status === "approved") &&
					(!input.scopeKey || row.scopeKey === input.scopeKey),
			);
		const statements = new Map<string, string>();
		for (const row of rows) {
			statements.set(row.id, this.decryptedStatement(row));
		}
		const groups = new Map<string, ClaimRow[]>();
		for (const row of rows) {
			const key = `${row.subject}\u0000${row.predicate}\u0000${row.scopeKey}`;
			const group = groups.get(key) ?? [];
			group.push(row);
			groups.set(key, group);
		}
		const pairs: SimilarClaimPairDto[] = [];
		for (const group of groups.values()) {
			for (let left = 0; left < group.length; left += 1) {
				for (let right = left + 1; right < group.length; right += 1) {
					const a = group[left];
					const b = group[right];
					if (!a || !b || a.normalizedHash === b.normalizedHash) {
						continue;
					}
					const score = claimSimilarity(
						statements.get(a.id) ?? "",
						statements.get(b.id) ?? "",
					);
					if (score >= threshold) {
						pairs.push({
							score,
							left: this.toSimilarDto(a),
							right: this.toSimilarDto(b),
						});
					}
				}
			}
		}
		return pairs.sort((a, b) => b.score - a.score).slice(0, limit);
	}

	/** Same subject/predicate/scope with different statements: owner must choose. */
	conflicts(input: { scopeKey?: string } = {}): ClaimConflictGroupDto[] {
		const rows = this.db
			.select()
			.from(memoryClaims)
			.all()
			.filter(
				(row) =>
					(row.status === "candidate" || row.status === "approved") &&
					(!input.scopeKey || row.scopeKey === input.scopeKey),
			);
		const groups = new Map<string, ClaimRow[]>();
		for (const row of rows) {
			const key = `${row.subject}\u0000${row.predicate}\u0000${row.scopeKey}`;
			const group = groups.get(key) ?? [];
			group.push(row);
			groups.set(key, group);
		}
		const conflicts: ClaimConflictGroupDto[] = [];
		for (const group of groups.values()) {
			const hashes = new Set(group.map((row) => row.normalizedHash));
			if (hashes.size <= 1) {
				continue;
			}
			const first = group[0];
			if (!first) {
				continue;
			}
			conflicts.push({
				subject: first.subject,
				predicate: first.predicate,
				scopeKey: first.scopeKey,
				claims: group.map((row) => ({
					id: row.id,
					statementPreview: row.statementPreview,
					status: row.status,
					evidenceCount: this.evidenceOf(row.id).length,
				})),
			});
		}
		return conflicts.sort((a, b) =>
			a.subject === b.subject
				? a.predicate.localeCompare(b.predicate)
				: a.subject.localeCompare(b.subject),
		);
	}

	/**
	 * Owner-confirmed merge of two near-duplicates. Evidence moves to the target,
	 * the source stays as history (`superseded`, note says merged), and the target
	 * inherits approval if the source was the approved one.
	 */
	merge(targetId: string, sourceId: string): ClaimDto {
		if (targetId === sourceId) {
			throw new ContextError(
				"INVALID_INPUT",
				"cannot merge a claim into itself",
			);
		}
		const target = this.rowOf(targetId);
		const source = this.rowOf(sourceId);
		for (const row of [target, source]) {
			if (row.status !== "candidate" && row.status !== "approved") {
				throw new ContextError(
					"INVALID_STATE",
					`claim is ${row.status}; only candidate or approved claims can merge`,
				);
			}
		}
		if (
			target.subject !== source.subject ||
			target.predicate !== source.predicate ||
			target.scopeKey !== source.scopeKey
		) {
			throw new ContextError(
				"INVALID_INPUT",
				"merged claims must share subject, predicate and scope group",
			);
		}
		const at = this.now();
		this.db.transaction((tx) => {
			const existing = tx
				.select()
				.from(memoryClaimEvidence)
				.where(eq(memoryClaimEvidence.claimId, targetId))
				.all();
			const seen = new Set(existing.map((row) => row.snapshotId));
			const sourceEvidence = tx
				.select()
				.from(memoryClaimEvidence)
				.where(eq(memoryClaimEvidence.claimId, sourceId))
				.all();
			for (const evidence of sourceEvidence) {
				if (seen.has(evidence.snapshotId)) {
					tx.delete(memoryClaimEvidence)
						.where(eq(memoryClaimEvidence.id, evidence.id))
						.run();
					continue;
				}
				tx.update(memoryClaimEvidence)
					.set({ claimId: targetId })
					.where(eq(memoryClaimEvidence.id, evidence.id))
					.run();
				seen.add(evidence.snapshotId);
			}
			tx.update(memoryClaims)
				.set({
					status: "superseded",
					supersededById: targetId,
					decidedAt: source.decidedAt ?? at,
					decidedBy: source.decidedBy ?? "owner",
					decisionNote: `merged into ${targetId}`,
					updatedAt: at,
				})
				.where(eq(memoryClaims.id, sourceId))
				.run();
			if (source.status === "approved") {
				tx.update(memoryClaims)
					.set({
						status: "approved",
						decidedAt: target.decidedAt ?? at,
						decidedBy: target.decidedBy ?? "owner",
						updatedAt: at,
					})
					.where(eq(memoryClaims.id, targetId))
					.run();
			} else {
				tx.update(memoryClaims)
					.set({ updatedAt: at })
					.where(eq(memoryClaims.id, targetId))
					.run();
			}
		});
		this.record("claim.merge", targetId, {
			sourceId,
			scopeKey: target.scopeKey,
		});
		return this.toDto(this.rowOf(targetId));
	}

	private toSimilarDto(row: ClaimRow): SimilarClaimDto {
		return {
			id: row.id,
			subject: row.subject,
			predicate: row.predicate,
			scopeKey: row.scopeKey,
			statementPreview: row.statementPreview,
			status: row.status,
			evidenceCount: this.evidenceOf(row.id).length,
		};
	}

	list(filter: ClaimListFilter = {}): ClaimDto[] {
		const rows = this.db
			.select()
			.from(memoryClaims)
			.all()
			.filter((row) => {
				if (filter.status && row.status !== filter.status) {
					return false;
				}
				if (filter.scopeKey && row.scopeKey !== filter.scopeKey) {
					return false;
				}
				if (
					filter.subject &&
					!row.subject.includes(normalizeText(filter.subject).toLowerCase())
				) {
					return false;
				}
				return true;
			})
			.sort((left, right) => right.updatedAt - left.updatedAt)
			.slice(0, Math.min(Math.max(filter.limit ?? CLAIM_LIST_LIMIT, 1), 1000));
		return rows.map((row) => this.toDto(row));
	}

	get(id: string): ClaimDetailDto {
		const row = this.rowOf(id);
		return {
			...this.toDto(row),
			statement: this.decryptedStatement(row),
			evidence: this.evidenceOf(id).map((evidence) => ({
				id: evidence.id,
				sourceId: evidence.sourceId,
				snapshotId: evidence.snapshotId,
				evidenceRef: evidence.evidenceRef,
				contentHash: evidence.contentHash,
				quotePreview: evidence.quotePreview,
			})),
		};
	}

	/** Decrypted statement; only owner-facing routes and the publisher call this. */
	decryptedStatement(row: ClaimRow): string {
		return this.cipher.decrypt(row.statementCipher);
	}

	rowOf(id: string): ClaimRow {
		const row = this.db
			.select()
			.from(memoryClaims)
			.where(eq(memoryClaims.id, id))
			.get();
		if (!row) {
			throw new ContextError("NOT_FOUND", `claim not found: ${id}`);
		}
		return row;
	}

	approvedForScope(scopeKey: string): ClaimRow[] {
		return this.db
			.select()
			.from(memoryClaims)
			.where(
				and(
					eq(memoryClaims.scopeKey, scopeKey),
					eq(memoryClaims.status, "approved"),
				),
			)
			.all();
	}

	evidenceOf(claimId: string): EvidenceRow[] {
		return this.db
			.select()
			.from(memoryClaimEvidence)
			.where(eq(memoryClaimEvidence.claimId, claimId))
			.all()
			.sort((left, right) => (left.id < right.id ? -1 : 1));
	}

	/** A claim is live while at least one evidence snapshot is still active. */
	hasLiveEvidence(claimId: string): boolean {
		return this.evidenceOf(claimId).some((evidence) => {
			const snapshot = this.db
				.select()
				.from(sourceSnapshots)
				.where(eq(sourceSnapshots.id, evidence.snapshotId))
				.get();
			return snapshot?.status === "active";
		});
	}

	markStale(id: string): void {
		const row = this.rowOf(id);
		if (row.status === "stale") {
			return;
		}
		this.db
			.update(memoryClaims)
			.set({ status: "stale", updatedAt: this.now() })
			.where(eq(memoryClaims.id, id))
			.run();
	}

	approve(
		id: string,
		input: { supersedesId?: string | null; note?: string | null } = {},
	): ClaimDto {
		const claim = this.rowOf(id);
		if (claim.status !== "candidate") {
			throw new ContextError(
				"INVALID_STATE",
				`claim is ${claim.status}; only candidates can be approved`,
			);
		}
		const supersedesId = input.supersedesId ?? null;
		if (supersedesId) {
			const old = this.rowOf(supersedesId);
			if (old.status !== "approved") {
				throw new ContextError(
					"INVALID_STATE",
					`claim to supersede is ${old.status}, not approved`,
				);
			}
			if (
				old.subject !== claim.subject ||
				old.predicate !== claim.predicate ||
				old.scopeKey !== claim.scopeKey
			) {
				throw new ContextError(
					"INVALID_INPUT",
					"a superseding claim must share subject, predicate and scope group",
				);
			}
		} else {
			const existing = this.db
				.select()
				.from(memoryClaims)
				.where(
					and(
						eq(memoryClaims.subject, claim.subject),
						eq(memoryClaims.predicate, claim.predicate),
						eq(memoryClaims.scopeKey, claim.scopeKey),
						eq(memoryClaims.status, "approved"),
					),
				)
				.get();
			if (existing) {
				throw new ContextError(
					"INVALID_STATE",
					"an approved claim already exists for this key; pass supersedesId",
					{ existingClaimId: existing.id },
				);
			}
		}

		const at = this.now();
		this.db.transaction((tx) => {
			if (supersedesId) {
				tx.update(memoryClaims)
					.set({
						status: "superseded",
						supersededById: claim.id,
						updatedAt: at,
					})
					.where(eq(memoryClaims.id, supersedesId))
					.run();
			}
			tx.update(memoryClaims)
				.set({
					status: "approved",
					supersedesId,
					decidedAt: at,
					decidedBy: "owner",
					decisionNote: input.note ?? null,
					updatedAt: at,
				})
				.where(eq(memoryClaims.id, id))
				.run();
		});
		this.record("claim.approve", id, {
			supersedesId,
			scopeKey: claim.scopeKey,
		});
		return this.toDto(this.rowOf(id));
	}

	reject(id: string, input: { note?: string | null } = {}): ClaimDto {
		const claim = this.rowOf(id);
		if (claim.status !== "candidate") {
			throw new ContextError(
				"INVALID_STATE",
				`claim is ${claim.status}; only candidates can be rejected`,
			);
		}
		this.transition(id, "rejected", input.note ?? null);
		this.record("claim.reject", id, { scopeKey: claim.scopeKey });
		return this.toDto(this.rowOf(id));
	}

	/** Withdraw an approved claim; pack versions already published keep their copy. */
	retract(id: string, input: { note?: string | null } = {}): ClaimDto {
		const claim = this.rowOf(id);
		if (claim.status !== "approved") {
			throw new ContextError(
				"INVALID_STATE",
				`claim is ${claim.status}; only approved claims can be retracted`,
			);
		}
		this.transition(id, "rejected", input.note ?? null);
		this.record("claim.retract", id, { scopeKey: claim.scopeKey });
		return this.toDto(this.rowOf(id));
	}

	/** Re-open a rejected candidate after new evidence or an owner correction. */
	reopen(id: string): ClaimDto {
		const claim = this.rowOf(id);
		if (claim.status !== "rejected") {
			throw new ContextError(
				"INVALID_STATE",
				`claim is ${claim.status}; only rejected claims can be reopened`,
			);
		}
		this.transition(id, "candidate", null);
		this.record("claim.reopen", id, { scopeKey: claim.scopeKey });
		return this.toDto(this.rowOf(id));
	}

	private transition(
		id: string,
		status: ClaimStatus,
		note: string | null,
	): void {
		const at = this.now();
		this.db
			.update(memoryClaims)
			.set({
				status,
				decidedAt: status === "candidate" ? null : at,
				decidedBy: status === "candidate" ? null : "owner",
				decisionNote: note,
				updatedAt: at,
			})
			.where(eq(memoryClaims.id, id))
			.run();
	}

	private addEvidence(
		claimId: string,
		input: {
			sourceId: string;
			documentId: string;
			snapshotId: string;
			contentHash: string;
			quotePreview: string;
		},
	): boolean {
		const existing = this.db
			.select()
			.from(memoryClaimEvidence)
			.where(
				and(
					eq(memoryClaimEvidence.claimId, claimId),
					eq(memoryClaimEvidence.snapshotId, input.snapshotId),
				),
			)
			.get();
		if (existing) {
			return false;
		}
		this.db
			.insert(memoryClaimEvidence)
			.values({
				id: createId("cev"),
				claimId,
				sourceId: input.sourceId,
				documentId: input.documentId,
				snapshotId: input.snapshotId,
				evidenceRef: `source:${input.sourceId}/doc:${input.documentId}/snapshot:${input.snapshotId}`,
				contentHash: input.contentHash,
				quotePreview: input.quotePreview,
				createdAt: this.now(),
			})
			.run();
		return true;
	}

	private derivableSources(sourceId?: string): SourceRow[] {
		if (sourceId) {
			const row = this.db
				.select()
				.from(sourceConnections)
				.where(eq(sourceConnections.id, sourceId))
				.get();
			if (!row || row.status === "deleted") {
				throw new ContextError("NOT_FOUND", `source not found: ${sourceId}`);
			}
			if (!DERIVABLE_KINDS.has(row.kind)) {
				throw new ContextError(
					"INVALID_INPUT",
					`source kind ${row.kind} cannot be derived`,
				);
			}
			return [row];
		}
		return this.db
			.select()
			.from(sourceConnections)
			.all()
			.filter(
				(row) =>
					DERIVABLE_KINDS.has(row.kind) &&
					row.status === "active" &&
					parseStringArray(row.scopesJson).length > 0,
			);
	}

	/**
	 * Ontology names and aliases collapse to one canonical subject. This is the
	 * P0 entity-resolution rule; it does not attempt semantic matching.
	 */
	private aliasIndex(): Map<string, string> {
		const index = new Map<string, string>();
		for (const entity of this.db.select().from(ontologyEntities).all()) {
			const canonical = `${entity.type}:${normalizeText(entity.name).toLowerCase()}`;
			index.set(normalizeText(entity.name).toLowerCase(), canonical);
			for (const alias of parseAliasMatches(entity.aliasesJson)) {
				const key = normalizeText(alias.name).toLowerCase();
				if (key) {
					index.set(key, canonical);
				}
			}
		}
		return index;
	}

	private record(
		action: string,
		id: string,
		policy: Record<string, unknown>,
	): void {
		this.audit?.record({
			traceId: createId("trace"),
			actor: "owner",
			kind: "writeback",
			result: "ok",
			ref: `${action}:${id}`,
			policy,
		});
	}

	private toDto(row: ClaimRow): ClaimDto {
		return {
			id: row.id,
			subject: row.subject,
			predicate: row.predicate,
			scopes: parseStringArray(row.scopesJson) as Scope[],
			scopeKey: row.scopeKey,
			statementPreview: row.statementPreview,
			confidence: row.confidence,
			origin: row.origin,
			status: row.status,
			supersedesId: row.supersedesId,
			supersededById: row.supersededById,
			evidenceCount: this.evidenceOf(row.id).length,
			decidedAt: row.decidedAt,
			decidedBy: row.decidedBy,
			decisionNote: row.decisionNote,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt,
		};
	}
}

function similarityNormalize(text: string): string {
	return normalizeText(text)
		.toLowerCase()
		.replace(/[\p{P}\p{S}\s]+/gu, "");
}

function ngrams(text: string): Set<string> {
	const chars = [...similarityNormalize(text)];
	const grams = new Set<string>();
	if (chars.length === 0) {
		return grams;
	}
	if (chars.length < 2) {
		grams.add(chars.join(""));
		return grams;
	}
	for (const size of [2, 3]) {
		if (chars.length < size) {
			continue;
		}
		for (let index = 0; index + size <= chars.length; index += 1) {
			grams.add(chars.slice(index, index + size).join(""));
		}
	}
	return grams;
}

/** Jaccard similarity over character bigrams/trigrams; local and deterministic. */
export function claimSimilarity(left: string, right: string): number {
	const a = ngrams(left);
	const b = ngrams(right);
	if (a.size === 0 || b.size === 0) {
		return 0;
	}
	let intersection = 0;
	for (const gram of a) {
		if (b.has(gram)) {
			intersection += 1;
		}
	}
	return intersection / (a.size + b.size - intersection);
}
