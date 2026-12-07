import { redact } from "@ctxmoor/core";
import { and, desc, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import {
	type CitationFeedbackStatus,
	type CitationOutcome,
	citationFeedback,
} from "../db/schema";
import { ContextError } from "./errors";
import { newId } from "./ids";

export interface CitationFeedbackDto {
	id: string;
	agentId: string;
	packId: string;
	leaseId: string | null;
	sourceId: string | null;
	snapshotId: string | null;
	claimId: string | null;
	path: string | null;
	query: string | null;
	outcome: CitationOutcome;
	note: string | null;
	status: CitationFeedbackStatus;
	decidedBy: string | null;
	decidedAt: number | null;
	createdAt: number;
}

export interface RecordCitationFeedbackInput {
	agentId: string;
	packId: string;
	leaseId?: string | null;
	sourceId?: string | null;
	snapshotId?: string | null;
	claimId?: string | null;
	path?: string | null;
	query?: string | null;
	outcome: CitationOutcome;
	note?: string | null;
}

const OUTCOMES = new Set<CitationOutcome>([
	"adopted",
	"conflict",
	"insufficient",
]);

export function recordCitationFeedback(
	db: DaemonDatabase,
	input: RecordCitationFeedbackInput,
	now: () => number = Date.now,
): CitationFeedbackDto {
	if (!OUTCOMES.has(input.outcome)) {
		throw new ContextError("INVALID_INPUT", "unknown citation outcome");
	}
	if (!input.claimId && !input.snapshotId && !input.sourceId) {
		throw new ContextError(
			"INVALID_INPUT",
			"citation feedback needs claimId, snapshotId or sourceId",
		);
	}
	const row = {
		id: newId("cfb", now()),
		agentId: input.agentId,
		packId: input.packId,
		leaseId: input.leaseId ?? null,
		sourceId: input.sourceId ?? null,
		snapshotId: input.snapshotId ?? null,
		claimId: input.claimId ?? null,
		path: input.path ? redact(input.path) : null,
		query: input.query ? redact(input.query) : null,
		outcome: input.outcome,
		note: input.note ? redact(input.note) : null,
		status: "reported" as const,
		decidedBy: null,
		decidedAt: null,
		createdAt: now(),
	};
	db.insert(citationFeedback).values(row).run();
	return row;
}

export function listCitationFeedback(
	db: DaemonDatabase,
	filter: {
		packId?: string;
		claimId?: string;
		status?: CitationFeedbackStatus;
		limit?: number;
	} = {},
): CitationFeedbackDto[] {
	const conditions = [
		filter.packId === undefined
			? undefined
			: eq(citationFeedback.packId, filter.packId),
		filter.claimId === undefined
			? undefined
			: eq(citationFeedback.claimId, filter.claimId),
		filter.status === undefined
			? undefined
			: eq(citationFeedback.status, filter.status),
	].filter((condition) => condition !== undefined);
	return db
		.select()
		.from(citationFeedback)
		.where(and(...conditions))
		.orderBy(desc(citationFeedback.createdAt))
		.limit(filter.limit ?? 100)
		.all();
}

export function decideCitationFeedback(
	db: DaemonDatabase,
	id: string,
	decision: "confirmed" | "disputed",
	decidedBy: string,
	now: () => number = Date.now,
): CitationFeedbackDto {
	const row = db
		.select()
		.from(citationFeedback)
		.where(eq(citationFeedback.id, id))
		.get();
	if (!row) {
		throw new ContextError("NOT_FOUND", `citation feedback not found: ${id}`);
	}
	if (row.status !== "reported") {
		throw new ContextError(
			"INVALID_STATE",
			"only reported feedback can be decided",
		);
	}
	const at = now();
	db.update(citationFeedback)
		.set({ status: decision, decidedBy, decidedAt: at })
		.where(eq(citationFeedback.id, id))
		.run();
	return { ...row, status: decision, decidedBy, decidedAt: at };
}
