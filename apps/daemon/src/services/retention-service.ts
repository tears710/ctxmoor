import type { Database } from "bun:sqlite";
import { and, eq, isNotNull, lte } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { sourceConnections } from "../db/schema";
import { AuditWriter } from "./audit";
import { SourceService } from "./source-service";

export const DEFAULT_QUARANTINE_DAYS = 30;
export const MAX_QUARANTINE_DAYS = 90;
const DAY_MS = 86_400_000;

export interface RetentionEntry {
	sourceId: string;
	documents: number;
	versions: number;
	vacuumed: boolean;
	pageCount: number | null;
}

export interface RetentionSweepReport {
	sweptAt: number;
	retentionDays: number;
	purged: RetentionEntry[];
	failed: Array<{ sourceId: string; message: string }>;
}

export interface RetentionServiceOptions {
	db: DaemonDatabase;
	sqlite?: Database;
	now?: () => number;
	retentionDays?: number;
}

/**
 * Purges sources that have stayed in the deleted quarantine past the retention
 * window. Live sources and their snapshots are never touched here.
 */
export class RetentionService {
	private readonly db: DaemonDatabase;
	private readonly sqlite: Database | null;
	private readonly now: () => number;
	private readonly retentionDays: number;

	constructor(options: RetentionServiceOptions) {
		this.db = options.db;
		this.sqlite = options.sqlite ?? null;
		this.now = options.now ?? Date.now;
		const requested = Math.trunc(
			options.retentionDays ?? DEFAULT_QUARANTINE_DAYS,
		);
		this.retentionDays = Math.min(MAX_QUARANTINE_DAYS, Math.max(1, requested));
	}

	sweep(): RetentionSweepReport {
		const at = this.now();
		const cutoff = at - this.retentionDays * DAY_MS;
		const rows = this.db
			.select({ id: sourceConnections.id })
			.from(sourceConnections)
			.where(
				and(
					eq(sourceConnections.status, "deleted"),
					isNotNull(sourceConnections.deletedAt),
					lte(sourceConnections.deletedAt, cutoff),
				),
			)
			.all();
		const sources = new SourceService({
			db: this.db,
			sqlite: this.sqlite ?? undefined,
			now: this.now,
		});
		const audit = new AuditWriter(this.db, { now: this.now });
		const report: RetentionSweepReport = {
			sweptAt: at,
			retentionDays: this.retentionDays,
			purged: [],
			failed: [],
		};
		for (const row of rows) {
			const traceId = `retention:${row.id}:${at}`;
			try {
				const result = sources.purge(row.id);
				report.purged.push({
					sourceId: row.id,
					documents: result.documents,
					versions: result.versions,
					vacuumed: result.vacuumed,
					pageCount: result.pageCount,
				});
				audit.record({
					traceId,
					actor: "system:retention",
					kind: "writeback",
					result: "ok",
					ref: `source.purge:${row.id}`,
					policy: {
						action: "retention.purge",
						retentionDays: this.retentionDays,
						documents: result.documents,
						versions: result.versions,
						vacuumed: result.vacuumed,
						pageCount: result.pageCount,
					},
				});
			} catch (cause) {
				const message = cause instanceof Error ? cause.message : String(cause);
				report.failed.push({ sourceId: row.id, message });
				audit.record({
					traceId,
					actor: "system:retention",
					kind: "writeback",
					result: "error",
					ref: `source.purge:${row.id}`,
					policy: { action: "retention.purge", message },
				});
			}
		}
		return report;
	}
}
