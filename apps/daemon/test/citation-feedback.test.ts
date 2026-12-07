import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import {
	citationFeedback,
	memoryClaims,
	sourceSnapshots,
} from "../src/db/schema";
import {
	decideCitationFeedback,
	listCitationFeedback,
	recordCitationFeedback,
} from "../src/services/citation-feedback";
import { ContextError } from "../src/services/errors";
import { SourceService } from "../src/services/source-service";
import {
	createHarness,
	GRANT,
	type Harness,
	QODER,
	SERVER,
	START,
} from "./fixtures/ctx5";

const harnesses: Harness[] = [];
const dirs: string[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) {
		current.close();
	}
	for (const dir of dirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function expectContextError(
	run: () => unknown,
	code: ContextError["code"],
): ContextError {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(ContextError);
		expect((error as ContextError).code).toBe(code);
		return error as ContextError;
	}
	throw new Error(`expected ContextError ${code}`);
}

function newPack(h: Harness, task = "引用反馈"): string {
	return h.services.compiler.create({
		task,
		scopes: ["mcp:github"],
		grantIds: [GRANT],
		capabilityRefs: [SERVER],
	}).id;
}

/** A synced local source plus a derived claim, so every FK target really exists. */
async function refs(h: Harness) {
	const dir = mkdtempSync(join(tmpdir(), "ctxmoor-citation-"));
	dirs.push(dir);
	writeFileSync(join(dir, "memory.md"), "## 李哲\n- 偏好: 简洁回答\n");
	const sources = new SourceService({
		db: h.db,
		sqlite: h.sqlite,
		now: h.clock.now,
	});
	const source = sources.create({
		kind: "local_file",
		name: "citation-source",
		config: { path: dir },
		scopes: ["source:local:citation"],
	});
	await sources.sync(source.id);
	h.services.claims.derive({ sourceId: source.id });
	const snapshot = h.db
		.select()
		.from(sourceSnapshots)
		.where(eq(sourceSnapshots.sourceId, source.id))
		.get();
	const claim = h.db.select().from(memoryClaims).all()[0];
	if (!snapshot || !claim) {
		throw new Error("fixture did not produce a snapshot and a claim");
	}
	return {
		packId: newPack(h),
		sourceId: source.id,
		snapshotId: snapshot.id,
		claimId: claim.id,
	};
}

describe("citation feedback", () => {
	test("records reported feedback and redacts path, query and note", async () => {
		const h = harness();
		const target = await refs(h);
		const recorded = recordCitationFeedback(
			h.db,
			{
				agentId: QODER,
				packId: target.packId,
				sourceId: target.sourceId,
				snapshotId: target.snapshotId,
				claimId: target.claimId,
				path: "/Users/li/zhe/memory.md",
				query: "token=abcd1234efgh",
				note: "联系 li.zhe@example.com 或 13800138000",
				outcome: "adopted",
			},
			h.clock.now,
		);
		expect(recorded.id.startsWith("cfb_")).toBe(true);
		expect(recorded.status).toBe("reported");
		expect(recorded.decidedBy).toBeNull();
		expect(recorded.decidedAt).toBeNull();
		expect(recorded.createdAt).toBe(START);
		expect(recorded.leaseId).toBeNull();
		expect(recorded.path).toBe("/Users/li/zhe/memory.md");
		expect(recorded.query).toBe("token=[REDACTED:secret]");
		expect(recorded.note).toBe("联系 [REDACTED:email] 或 [REDACTED:phone]");
		expect(recorded.outcome).toBe("adopted");

		const stored = h.db
			.select()
			.from(citationFeedback)
			.where(eq(citationFeedback.id, recorded.id))
			.get();
		expect(stored).toEqual(recorded);
	});

	test("accepts any single one of claimId, snapshotId or sourceId", async () => {
		const h = harness();
		const target = await refs(h);
		const base = {
			agentId: QODER,
			packId: target.packId,
			outcome: "conflict" as const,
		};
		const byClaim = recordCitationFeedback(
			h.db,
			{ ...base, claimId: target.claimId },
			h.clock.now,
		);
		const bySnapshot = recordCitationFeedback(
			h.db,
			{ ...base, snapshotId: target.snapshotId },
			h.clock.now,
		);
		const bySource = recordCitationFeedback(
			h.db,
			{ ...base, sourceId: target.sourceId },
			h.clock.now,
		);
		expect(byClaim.claimId).toBe(target.claimId);
		expect(byClaim.snapshotId).toBeNull();
		expect(byClaim.sourceId).toBeNull();
		expect(bySnapshot.snapshotId).toBe(target.snapshotId);
		expect(bySnapshot.claimId).toBeNull();
		expect(bySource.sourceId).toBe(target.sourceId);
		expect(bySource.claimId).toBeNull();
		expect(listCitationFeedback(h.db)).toHaveLength(3);
	});

	test("rejects an unknown outcome without writing a row", async () => {
		const h = harness();
		const target = await refs(h);
		expectContextError(
			() =>
				recordCitationFeedback(h.db, {
					agentId: QODER,
					packId: target.packId,
					sourceId: target.sourceId,
					outcome: "ignored" as "adopted",
				}),
			"INVALID_INPUT",
		);
		expect(listCitationFeedback(h.db)).toHaveLength(0);
	});

	test("rejects feedback that cites no claim, snapshot or source", async () => {
		const h = harness();
		const packId = newPack(h);
		expectContextError(
			() =>
				recordCitationFeedback(h.db, {
					agentId: QODER,
					packId,
					outcome: "insufficient",
					path: "/tmp/memory.md",
				}),
			"INVALID_INPUT",
		);
		expect(listCitationFeedback(h.db)).toHaveLength(0);
	});

	test("stores empty path, query and note as null", async () => {
		const h = harness();
		const target = await refs(h);
		const recorded = recordCitationFeedback(
			h.db,
			{
				agentId: QODER,
				packId: target.packId,
				claimId: target.claimId,
				outcome: "insufficient",
				path: "",
				query: "",
				note: "",
			},
			h.clock.now,
		);
		expect(recorded.path).toBeNull();
		expect(recorded.query).toBeNull();
		expect(recorded.note).toBeNull();
	});

	test("lists newest first and filters by pack, claim and status", async () => {
		const h = harness();
		const target = await refs(h);
		const otherPack = newPack(h, "另一个包");
		const first = recordCitationFeedback(
			h.db,
			{
				agentId: QODER,
				packId: target.packId,
				claimId: target.claimId,
				outcome: "adopted",
			},
			h.clock.now,
		);
		h.clock.advance(1_000);
		const second = recordCitationFeedback(
			h.db,
			{
				agentId: QODER,
				packId: target.packId,
				sourceId: target.sourceId,
				outcome: "conflict",
			},
			h.clock.now,
		);
		h.clock.advance(1_000);
		const other = recordCitationFeedback(
			h.db,
			{
				agentId: QODER,
				packId: otherPack,
				claimId: target.claimId,
				outcome: "insufficient",
			},
			h.clock.now,
		);

		expect(listCitationFeedback(h.db).map((row) => row.id)).toEqual([
			other.id,
			second.id,
			first.id,
		]);
		expect(
			listCitationFeedback(h.db, { packId: target.packId }).map(
				(row) => row.id,
			),
		).toEqual([second.id, first.id]);
		expect(
			listCitationFeedback(h.db, { claimId: target.claimId }).map(
				(row) => row.id,
			),
		).toEqual([other.id, first.id]);
		expect(
			listCitationFeedback(h.db, { limit: 1 }).map((row) => row.id),
		).toEqual([other.id]);

		decideCitationFeedback(h.db, first.id, "confirmed", "owner", h.clock.now);
		expect(
			listCitationFeedback(h.db, { status: "reported" }).map((row) => row.id),
		).toEqual([other.id, second.id]);
		expect(
			listCitationFeedback(h.db, { status: "confirmed" }).map((row) => row.id),
		).toEqual([first.id]);
	});

	test("applies the default limit of 100 rows", async () => {
		const h = harness();
		const target = await refs(h);
		for (let index = 0; index < 101; index += 1) {
			recordCitationFeedback(
				h.db,
				{
					agentId: QODER,
					packId: target.packId,
					sourceId: target.sourceId,
					outcome: "adopted",
				},
				h.clock.now,
			);
			h.clock.advance(1);
		}
		expect(listCitationFeedback(h.db)).toHaveLength(100);
		expect(listCitationFeedback(h.db, { limit: 101 })).toHaveLength(101);
	});

	test("decides a reported row once and stamps the decision", async () => {
		const h = harness();
		const target = await refs(h);
		const recorded = recordCitationFeedback(
			h.db,
			{
				agentId: QODER,
				packId: target.packId,
				claimId: target.claimId,
				outcome: "conflict",
			},
			h.clock.now,
		);
		h.clock.advance(5_000);
		const decided = decideCitationFeedback(
			h.db,
			recorded.id,
			"disputed",
			"owner",
			h.clock.now,
		);
		expect(decided.status).toBe("disputed");
		expect(decided.decidedBy).toBe("owner");
		expect(decided.decidedAt).toBe(START + 5_000);
		expect(decided.createdAt).toBe(recorded.createdAt);

		const stored = h.db
			.select()
			.from(citationFeedback)
			.where(eq(citationFeedback.id, recorded.id))
			.get();
		expect(stored?.status).toBe("disputed");
		expect(stored?.decidedAt).toBe(START + 5_000);

		expectContextError(
			() =>
				decideCitationFeedback(
					h.db,
					recorded.id,
					"confirmed",
					"owner",
					h.clock.now,
				),
			"INVALID_STATE",
		);
	});

	test("rejects deciding an unknown feedback id", () => {
		const h = harness();
		expectContextError(
			() =>
				decideCitationFeedback(
					h.db,
					"cfb_missing",
					"confirmed",
					"owner",
					h.clock.now,
				),
			"NOT_FOUND",
		);
	});
});
