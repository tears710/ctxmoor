import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import {
	auditEvents,
	sourceConnections,
	sourceDocuments,
	sourceSnapshots,
} from "../src/db/schema";
import {
	MAX_QUARANTINE_DAYS,
	RetentionService,
} from "../src/services/retention-service";
import { SourceService } from "../src/services/source-service";
import { createHarness, type Harness } from "./fixtures/ctx5";

const DAY_MS = 86_400_000;
const harnesses: Harness[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) {
		current.close();
	}
});

describe("quarantine retention", () => {
	test("holds deleted sources for 30 days, then purges with vacuum evidence", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-retention-"));
		try {
			writeFileSync(join(dir, "note.md"), "retention body");
			const sources = new SourceService({
				db: h.db,
				sqlite: h.sqlite,
				now: h.clock.now,
			});
			const source = sources.create({
				kind: "local_file",
				name: "retention-source",
				config: { path: dir },
				scopes: ["source:local:retention"],
			});
			await sources.sync(source.id);
			sources.delete(source.id);

			const retention = new RetentionService({
				db: h.db,
				sqlite: h.sqlite,
				now: h.clock.now,
			});
			h.clock.advance(29 * DAY_MS);
			const early = retention.sweep();
			expect(early.purged).toEqual([]);
			expect(
				h.db
					.select()
					.from(sourceConnections)
					.where(eq(sourceConnections.id, source.id))
					.get(),
			).toBeTruthy();

			h.clock.advance(2 * DAY_MS);
			const due = retention.sweep();
			expect(due.purged).toHaveLength(1);
			expect(due.purged[0]).toMatchObject({
				sourceId: source.id,
				vacuumed: true,
			});
			expect(due.purged[0]?.pageCount ?? 0).toBeGreaterThan(0);
			expect(
				h.db
					.select()
					.from(sourceConnections)
					.where(eq(sourceConnections.id, source.id))
					.get(),
			).toBeUndefined();
			expect(
				h.db
					.select()
					.from(sourceDocuments)
					.where(eq(sourceDocuments.sourceId, source.id))
					.all(),
			).toEqual([]);
			expect(
				h.db
					.select()
					.from(sourceSnapshots)
					.where(eq(sourceSnapshots.sourceId, source.id))
					.all(),
			).toEqual([]);
			expect(
				h.db
					.select()
					.from(auditEvents)
					.where(eq(auditEvents.actor, "system:retention"))
					.all()
					.some((event) => event.traceId.startsWith("retention:")),
			).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("clamps configured retention to the 1–90 day window", () => {
		const h = harness();
		expect(
			new RetentionService({ db: h.db, retentionDays: 365 }).sweep()
				.retentionDays,
		).toBe(MAX_QUARANTINE_DAYS);
		expect(
			new RetentionService({ db: h.db, retentionDays: 0 }).sweep()
				.retentionDays,
		).toBe(1);
	});
});
