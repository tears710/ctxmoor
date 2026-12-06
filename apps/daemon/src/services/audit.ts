import type { EvidenceKind, EvidenceResult } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { activationEvidence, auditEvents } from "../db/schema";
import { ContextError, isContextError } from "./errors";
import { newId } from "./ids";

export interface AuditRecordInput {
	traceId: string;
	actor: string;
	kind: EvidenceKind;
	result: EvidenceResult;
	ref?: string | null;
	packId?: string | null;
	leaseId?: string | null;
	requestId?: string | null;
	policy?: Record<string, unknown>;
}

export interface AuditRecordResult {
	evidenceId: string;
	auditId: string;
}

export interface ReplayEvent {
	at: number;
	source: "evidence" | "audit";
	id: string;
	traceId: string;
	kind: EvidenceKind | null;
	result: string;
	ref: string | null;
	packId: string | null;
	leaseId: string | null;
	requestId: string | null;
	actor: string;
	policy: Record<string, unknown> | null;
}

export interface AuditEventDto {
	id: string;
	requestId: string | null;
	actor: string;
	policy: Record<string, unknown>;
	evidenceRef: string | null;
	result: string;
	traceId: string;
	occurredAt: number;
}

export interface AuditQueryFilter {
	traceId?: string;
	limit?: number;
}

const DEFAULT_QUERY_LIMIT = 100;

function parsePolicy(text: string): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

/**
 * Synchronous append-only audit writer (spec §6.3). Evidence and audit rows are
 * written in one transaction; any failure aborts the caller — a call without an
 * audit trail must not proceed.
 */
export class AuditWriter {
	private readonly db: DaemonDatabase;
	private readonly now: () => number;

	constructor(db: DaemonDatabase, options: { now?: () => number } = {}) {
		this.db = db;
		this.now = options.now ?? Date.now;
	}

	record(input: AuditRecordInput): AuditRecordResult {
		const at = this.now();
		try {
			return this.db.transaction((tx) => {
				const evidenceId = newId("ev", at);
				const auditId = newId("audit", at);
				tx.insert(activationEvidence)
					.values({
						id: evidenceId,
						traceId: input.traceId,
						packId: input.packId ?? null,
						leaseId: input.leaseId ?? null,
						kind: input.kind,
						ref: input.ref ?? null,
						result: input.result,
						occurredAt: at,
						createdAt: at,
						updatedAt: at,
					})
					.run();
				tx.insert(auditEvents)
					.values({
						id: auditId,
						requestId: input.requestId ?? null,
						actor: input.actor,
						policyJson: JSON.stringify(
							input.policy ?? { kind: input.kind, ref: input.ref ?? null },
						),
						evidenceRef: evidenceId,
						result: `${input.kind}:${input.result}`,
						traceId: input.traceId,
						occurredAt: at,
						createdAt: at,
						updatedAt: at,
					})
					.run();
				return { evidenceId, auditId };
			});
		} catch (error) {
			if (isContextError(error)) {
				throw error;
			}
			throw new ContextError(
				"AUDIT_WRITE_FAILED",
				"audit write failed; the call is refused",
				{ cause: error instanceof Error ? error.message : String(error) },
			);
		}
	}

	/** Chronological replay of one trace, denials included (spec §6.2 audit.replay). */
	replay(traceId: string): ReplayEvent[] {
		const evidence = this.db
			.select()
			.from(activationEvidence)
			.where(eq(activationEvidence.traceId, traceId))
			.all();
		const audits = this.db
			.select()
			.from(auditEvents)
			.where(eq(auditEvents.traceId, traceId))
			.all();

		const events: ReplayEvent[] = [
			...evidence.map((row) => ({
				at: row.occurredAt,
				source: "evidence" as const,
				id: row.id,
				traceId: row.traceId,
				kind: row.kind,
				result: row.result,
				ref: row.ref,
				packId: row.packId,
				leaseId: row.leaseId,
				requestId: null,
				actor: "evidence",
				policy: null,
			})),
			...audits.map((row) => ({
				at: row.occurredAt,
				source: "audit" as const,
				id: row.id,
				traceId: row.traceId,
				kind: null,
				result: row.result,
				ref: row.evidenceRef,
				packId: null,
				leaseId: null,
				requestId: row.requestId,
				actor: row.actor,
				policy: parsePolicy(row.policyJson),
			})),
		];

		return events.sort((a, b) => {
			if (a.at !== b.at) {
				return a.at - b.at;
			}
			// Same millisecond: the evidence row is the cause of its audit row.
			if (a.source !== b.source) {
				return a.source === "evidence" ? -1 : 1;
			}
			return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
		});
	}

	query(filter: AuditQueryFilter = {}): AuditEventDto[] {
		const limit = Math.min(
			Math.max(filter.limit ?? DEFAULT_QUERY_LIMIT, 1),
			1000,
		);
		const rows = filter.traceId
			? this.db
					.select()
					.from(auditEvents)
					.where(eq(auditEvents.traceId, filter.traceId))
					.all()
			: this.db.select().from(auditEvents).all();
		return rows
			.sort((a, b) => b.occurredAt - a.occurredAt)
			.slice(0, limit)
			.map((row) => ({
				id: row.id,
				requestId: row.requestId,
				actor: row.actor,
				policy: parsePolicy(row.policyJson),
				evidenceRef: row.evidenceRef,
				result: row.result,
				traceId: row.traceId,
				occurredAt: row.occurredAt,
			}));
	}

	/** Portable evidence package for US-18: audit rows plus their evidence. */
	exportSnapshot(filter: AuditQueryFilter = {}): {
		schemaVersion: number;
		exportedAt: number;
		audit: AuditEventDto[];
		evidence: Array<{
			id: string;
			traceId: string;
			packId: string | null;
			leaseId: string | null;
			kind: EvidenceKind;
			ref: string | null;
			result: EvidenceResult;
			occurredAt: number;
		}>;
	} {
		const audit = this.query(filter);
		const traceIds = new Set(audit.map((event) => event.traceId));
		const evidenceRows = this.db
			.select()
			.from(activationEvidence)
			.all()
			.filter((row) => traceIds.has(row.traceId))
			.sort((left, right) => left.occurredAt - right.occurredAt);
		return {
			schemaVersion: 1,
			exportedAt: this.now(),
			audit,
			evidence: evidenceRows.map((row) => ({
				id: row.id,
				traceId: row.traceId,
				packId: row.packId,
				leaseId: row.leaseId,
				kind: row.kind,
				ref: row.ref,
				result: row.result,
				occurredAt: row.occurredAt,
			})),
		};
	}
}
