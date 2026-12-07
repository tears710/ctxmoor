import type { Scope } from "@ctxmoor/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseObject, parseStringArray } from "../db/json";
import {
	citationFeedback,
	type EvaluationVerdict,
	memoryClaimEvidence,
	memoryClaims,
	memoryPacks,
	memoryPackVersions,
	packEvaluations,
	sourceConnections,
	sourceSnapshots,
} from "../db/schema";
import { ContextError } from "./errors";
import { newId } from "./ids";

export interface EvaluationIssue {
	kind:
		| "stale_claim"
		| "conflict"
		| "deleted_source"
		| "stale_evidence"
		| "scope_escape"
		| "feedback_conflict"
		| "feedback_insufficient";
	claimId?: string;
	sourceId?: string;
	ref?: string;
}

export interface EvaluationMetrics {
	versionId: string;
	version: number;
	claimCount: number;
	approvedCount: number;
	evidenceCovered: number;
	evidenceCoverage: number;
	staleClaims: number;
	conflictGroups: number;
	deletedSources: number;
	staleEvidence: number;
	scopeEscapes: number;
	tokenEstimate: number;
	feedback: {
		reported: number;
		adopted: number;
		conflict: number;
		insufficient: number;
		confirmed: number;
		disputed: number;
		confirmedConflicts: number;
		confirmedInsufficient: number;
	};
	issues: EvaluationIssue[];
}

export interface EvaluationDto {
	id: string;
	packId: string;
	versionId: string;
	baselineVersionId: string | null;
	verdict: EvaluationVerdict;
	metrics: EvaluationMetrics;
	comparison: {
		baselineVersionId: string;
		deltas: Record<string, number>;
		regressions: string[];
	} | null;
	createdBy: string;
	createdAt: number;
}

const DEFAULT_MIN_CLAIMS = 3;
const ISSUE_LIMIT = 20;

function scopeCovered(packScopes: Scope[], claimScopes: Scope[]): boolean {
	return claimScopes.every((claimScope) =>
		packScopes.some(
			(packScope) =>
				claimScope === packScope || claimScope.startsWith(`${packScope}:`),
		),
	);
}

function computeMetrics(
	db: DaemonDatabase,
	versionId: string,
): EvaluationMetrics {
	const version = db
		.select()
		.from(memoryPackVersions)
		.where(eq(memoryPackVersions.id, versionId))
		.get();
	if (!version) {
		throw new ContextError("NOT_FOUND", `version not found: ${versionId}`);
	}
	const pack = db
		.select()
		.from(memoryPacks)
		.where(eq(memoryPacks.id, version.packId))
		.get();
	if (!pack) {
		throw new ContextError("NOT_FOUND", `pack not found: ${version.packId}`);
	}
	const claimIds = parseStringArray(version.claimIdsJson);
	const claims = claimIds.length
		? db
				.select()
				.from(memoryClaims)
				.where(inArray(memoryClaims.id, claimIds))
				.all()
		: [];
	const evidence = claimIds.length
		? db
				.select()
				.from(memoryClaimEvidence)
				.where(inArray(memoryClaimEvidence.claimId, claimIds))
				.all()
		: [];
	const covered = new Set(evidence.map((row) => row.claimId));
	const sourceIds = [...new Set(evidence.map((row) => row.sourceId))];
	const sources = sourceIds.length
		? db
				.select()
				.from(sourceConnections)
				.where(inArray(sourceConnections.id, sourceIds))
				.all()
		: [];
	const snapshotIds = [...new Set(evidence.map((row) => row.snapshotId))];
	const snapshots = snapshotIds.length
		? db
				.select()
				.from(sourceSnapshots)
				.where(inArray(sourceSnapshots.id, snapshotIds))
				.all()
		: [];
	const packScopes = parseStringArray(pack.scopesJson) as Scope[];
	const issues: EvaluationIssue[] = [];
	const staleClaims = claims.filter((claim) => claim.status === "stale");
	for (const claim of staleClaims.slice(0, ISSUE_LIMIT)) {
		issues.push({ kind: "stale_claim", claimId: claim.id });
	}
	const conflictKeys = new Map<string, Set<string>>();
	for (const claim of claims) {
		const key = `${claim.subject}\n${claim.predicate}\n${claim.scopeKey}`;
		const hashes = conflictKeys.get(key) ?? new Set<string>();
		hashes.add(claim.normalizedHash);
		conflictKeys.set(key, hashes);
	}
	const conflicts = [...conflictKeys.entries()].filter(
		([, hashes]) => hashes.size > 1,
	);
	for (const [key] of conflicts.slice(0, ISSUE_LIMIT)) {
		issues.push({ kind: "conflict", ref: key.replace(/\n/g, " · ") });
	}
	const deleted = sources.filter(
		(source) => source.status === "deleted" || source.deletedAt !== null,
	);
	for (const source of deleted.slice(0, ISSUE_LIMIT)) {
		issues.push({ kind: "deleted_source", sourceId: source.id });
	}
	const staleEvidence = snapshots.filter(
		(snapshot) => snapshot.status !== "active",
	);
	for (const snapshot of staleEvidence.slice(0, ISSUE_LIMIT)) {
		issues.push({ kind: "stale_evidence", ref: snapshot.id });
	}
	const scopeEscapeClaims = claims.filter(
		(claim) =>
			!scopeCovered(packScopes, parseStringArray(claim.scopesJson) as Scope[]),
	);
	for (const claim of scopeEscapeClaims.slice(0, ISSUE_LIMIT)) {
		issues.push({ kind: "scope_escape", claimId: claim.id });
	}
	const stats = parseObject(version.statsJson);
	const tokenEstimate =
		typeof stats.tokenEstimate === "number"
			? stats.tokenEstimate
			: Math.ceil(
					claims.reduce(
						(sum, claim) => sum + claim.statementPreview.length / 4,
						0,
					),
				);
	const evidenceCovered = claims.filter((claim) =>
		covered.has(claim.id),
	).length;
	const claimIdSet = new Set(claimIds);
	const snapshotIdSet = new Set(
		parseStringArray(version.evidenceSnapshotIdsJson),
	);
	const feedbackRows = db
		.select()
		.from(citationFeedback)
		.all()
		.filter(
			(row) =>
				(row.claimId !== null && claimIdSet.has(row.claimId)) ||
				(row.snapshotId !== null && snapshotIdSet.has(row.snapshotId)),
		);
	const confirmedConflicts = feedbackRows.filter(
		(row) => row.status === "confirmed" && row.outcome === "conflict",
	);
	const confirmedInsufficient = feedbackRows.filter(
		(row) => row.status === "confirmed" && row.outcome === "insufficient",
	);
	for (const row of confirmedConflicts.slice(0, ISSUE_LIMIT)) {
		issues.push({
			kind: "feedback_conflict",
			claimId: row.claimId ?? undefined,
		});
	}
	for (const row of confirmedInsufficient.slice(0, ISSUE_LIMIT)) {
		issues.push({
			kind: "feedback_insufficient",
			claimId: row.claimId ?? undefined,
		});
	}
	const feedback = {
		reported: feedbackRows.filter((row) => row.status === "reported").length,
		adopted: feedbackRows.filter((row) => row.outcome === "adopted").length,
		conflict: feedbackRows.filter((row) => row.outcome === "conflict").length,
		insufficient: feedbackRows.filter((row) => row.outcome === "insufficient")
			.length,
		confirmed: feedbackRows.filter((row) => row.status === "confirmed").length,
		disputed: feedbackRows.filter((row) => row.status === "disputed").length,
		confirmedConflicts: confirmedConflicts.length,
		confirmedInsufficient: confirmedInsufficient.length,
	};
	return {
		versionId,
		version: version.version,
		claimCount: claims.length,
		approvedCount: claims.filter((claim) => claim.status === "approved").length,
		evidenceCovered,
		evidenceCoverage: claims.length === 0 ? 0 : evidenceCovered / claims.length,
		staleClaims: staleClaims.length,
		conflictGroups: conflicts.length,
		deletedSources: deleted.length,
		staleEvidence: staleEvidence.length,
		scopeEscapes: scopeEscapeClaims.length,
		tokenEstimate,
		feedback,
		issues,
	};
}

function verdictFor(
	metrics: EvaluationMetrics,
	minClaims: number,
): EvaluationVerdict {
	if (metrics.claimCount < minClaims) return "insufficient";
	if (
		metrics.staleClaims > 0 ||
		metrics.deletedSources > 0 ||
		metrics.staleEvidence > 0 ||
		metrics.scopeEscapes > 0
	) {
		return "blocked";
	}
	if (
		metrics.evidenceCoverage < 0.8 ||
		metrics.conflictGroups > 0 ||
		metrics.feedback.confirmedConflicts > 0 ||
		metrics.feedback.confirmedInsufficient > 0
	) {
		return "warn";
	}
	return "pass";
}

function compare(
	baseline: EvaluationMetrics,
	candidate: EvaluationMetrics,
): { deltas: Record<string, number>; regressions: string[] } {
	const deltas = {
		claimCount: candidate.claimCount - baseline.claimCount,
		evidenceCoverage:
			Math.round(
				(candidate.evidenceCoverage - baseline.evidenceCoverage) * 1000,
			) / 1000,
		conflictGroups: candidate.conflictGroups - baseline.conflictGroups,
		staleClaims: candidate.staleClaims - baseline.staleClaims,
		deletedSources: candidate.deletedSources - baseline.deletedSources,
		tokenEstimate: candidate.tokenEstimate - baseline.tokenEstimate,
	};
	const regressions: string[] = [];
	if (deltas.evidenceCoverage < -0.05)
		regressions.push("evidence_coverage_down");
	if (deltas.conflictGroups > 0) regressions.push("conflicts_up");
	if (deltas.staleClaims > 0) regressions.push("stale_claims_up");
	if (deltas.deletedSources > 0) regressions.push("deleted_sources_up");
	if (
		baseline.tokenEstimate > 0 &&
		deltas.tokenEstimate / baseline.tokenEstimate > 0.2
	) {
		regressions.push("token_cost_up");
	}
	return { deltas, regressions };
}

export function evaluatePackVersion(
	db: DaemonDatabase,
	input: {
		versionId: string;
		baselineVersionId?: string;
		minClaims?: number;
		createdBy: string;
	},
	now: () => number = Date.now,
): EvaluationDto {
	const version = db
		.select()
		.from(memoryPackVersions)
		.where(eq(memoryPackVersions.id, input.versionId))
		.get();
	if (!version) {
		throw new ContextError(
			"NOT_FOUND",
			`version not found: ${input.versionId}`,
		);
	}
	const minClaims = Math.min(
		100,
		Math.max(1, Math.trunc(input.minClaims ?? DEFAULT_MIN_CLAIMS)),
	);
	const metrics = computeMetrics(db, input.versionId);
	const verdict = verdictFor(metrics, minClaims);
	let comparison: EvaluationDto["comparison"] = null;
	if (input.baselineVersionId) {
		const baselineVersion = db
			.select()
			.from(memoryPackVersions)
			.where(eq(memoryPackVersions.id, input.baselineVersionId))
			.get();
		if (
			!baselineVersion ||
			baselineVersion.packId !== version.packId ||
			baselineVersion.version >= version.version
		) {
			throw new ContextError(
				"INVALID_INPUT",
				"baseline must be an older version of the same pack",
			);
		}
		const baselineMetrics = computeMetrics(db, input.baselineVersionId);
		comparison = {
			baselineVersionId: input.baselineVersionId,
			...compare(baselineMetrics, metrics),
		};
	}
	const at = now();
	const id = newId("eval", at);
	db.insert(packEvaluations)
		.values({
			id,
			packId: version.packId,
			versionId: version.id,
			baselineVersionId: input.baselineVersionId ?? null,
			verdict,
			metricsJson: JSON.stringify(metrics),
			comparisonJson: comparison ? JSON.stringify(comparison) : null,
			createdBy: input.createdBy,
			createdAt: at,
		})
		.run();
	return {
		id,
		packId: version.packId,
		versionId: version.id,
		baselineVersionId: input.baselineVersionId ?? null,
		verdict,
		metrics,
		comparison,
		createdBy: input.createdBy,
		createdAt: at,
	};
}

export interface EvaluationGate {
	versionId: string;
	verdict: EvaluationVerdict | "unverified";
	allowed: boolean;
	hardBlocked: boolean;
	reasons: string[];
	evaluationId: string | null;
}

function latestEvaluationRow(
	db: DaemonDatabase,
	versionId: string,
): typeof packEvaluations.$inferSelect | undefined {
	return db
		.select()
		.from(packEvaluations)
		.where(eq(packEvaluations.versionId, versionId))
		.orderBy(desc(packEvaluations.createdAt))
		.all()[0];
}

export function evaluationGate(
	db: DaemonDatabase,
	versionId: string,
): EvaluationGate {
	const latest = latestEvaluationRow(db, versionId);
	if (!latest) {
		return {
			versionId,
			verdict: "unverified",
			allowed: false,
			hardBlocked: false,
			reasons: ["no_evaluation"],
			evaluationId: null,
		};
	}
	const hardBlocked = latest.verdict === "blocked";
	const allowed = latest.verdict === "pass" || latest.verdict === "warn";
	return {
		versionId,
		verdict: latest.verdict,
		allowed,
		hardBlocked,
		reasons: hardBlocked
			? ["quality_blocked"]
			: allowed
				? []
				: ["not_verified"],
		evaluationId: latest.id,
	};
}

/** Hard-blocked derived sources must not be read through MCP. */
export function blockedDerivedSourceIds(
	db: DaemonDatabase,
	sourceIds: string[],
): Set<string> {
	if (sourceIds.length === 0) return new Set();
	const blocked = new Set<string>();
	const versions = db
		.select()
		.from(memoryPackVersions)
		.where(inArray(memoryPackVersions.derivedSourceId, sourceIds))
		.all();
	for (const version of versions) {
		if (!version.derivedSourceId) continue;
		if (evaluationGate(db, version.id).hardBlocked) {
			blocked.add(version.derivedSourceId);
		}
	}
	// The follow channel reuses one source across versions, so it is gated by
	// the pack's current version instead of a frozen version row.
	const channelPacks = db
		.select()
		.from(memoryPacks)
		.where(inArray(memoryPacks.channelSourceId, sourceIds))
		.all();
	for (const pack of channelPacks) {
		if (!pack.channelSourceId || !pack.currentVersionId) continue;
		if (evaluationGate(db, pack.currentVersionId).hardBlocked) {
			blocked.add(pack.channelSourceId);
		}
	}
	return blocked;
}

export function listPackEvaluations(
	db: DaemonDatabase,
	filter: { packId?: string; versionId?: string; limit?: number } = {},
): EvaluationDto[] {
	const rows = db
		.select()
		.from(packEvaluations)
		.where(
			and(
				filter.packId === undefined
					? undefined
					: eq(packEvaluations.packId, filter.packId),
				filter.versionId === undefined
					? undefined
					: eq(packEvaluations.versionId, filter.versionId),
			),
		)
		.orderBy(desc(packEvaluations.createdAt))
		.limit(filter.limit ?? 50)
		.all();
	return rows.map((row) => ({
		id: row.id,
		packId: row.packId,
		versionId: row.versionId,
		baselineVersionId: row.baselineVersionId,
		verdict: row.verdict,
		metrics: parseObject(row.metricsJson) as unknown as EvaluationMetrics,
		comparison: row.comparisonJson
			? (parseObject(row.comparisonJson) as unknown as NonNullable<
					EvaluationDto["comparison"]
				>)
			: null,
		createdBy: row.createdBy,
		createdAt: row.createdAt,
	}));
}
