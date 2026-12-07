import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import {
	memoryClaimEvidence,
	memoryClaims,
	memoryPacks,
	memoryPackVersions,
	sourceConnections,
} from "../src/db/schema";
import {
	evaluatePackVersion,
	listPackEvaluations,
} from "../src/services/pack-evaluation";
import { SourceService } from "../src/services/source-service";
import { createHarness, type Harness, START } from "./fixtures/ctx5";

const harnesses: Harness[] = [];
const dirs: string[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) current.close();
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

interface SeedOptions {
	version: number;
	claims: number;
	evidenceClaims: number;
	conflict?: boolean;
}

async function seed(h: Harness, options: SeedOptions) {
	const dir = tempDir("ctxmoor-eval-");
	writeFileSync(join(dir, "note.md"), `version ${options.version}`);
	const sources = new SourceService({
		db: h.db,
		now: h.clock.now,
		sqlite: h.sqlite,
	});
	const source = sources.create({
		kind: "local_file",
		name: `eval-source-${options.version}`,
		config: { path: dir },
		scopes: ["memory:test"],
	});
	await sources.sync(source.id);
	const snapshotId = sources.documents(source.id)[0]?.currentVersionId;
	if (!snapshotId) throw new Error("missing snapshot");
	const packId = "mpack_eval";
	if (
		!h.db.select().from(memoryPacks).where(eq(memoryPacks.id, packId)).get()
	) {
		h.db
			.insert(memoryPacks)
			.values({
				id: packId,
				name: "eval-pack",
				description: null,
				scopeKey: "memory:test",
				scopesJson: JSON.stringify(["memory:test"]),
				status: "active",
				currentVersionId: null,
				channelSourceId: null,
				deletedAt: null,
				createdAt: START,
				updatedAt: START,
			})
			.run();
	}
	const claimIds: string[] = [];
	for (let index = 0; index < options.claims; index += 1) {
		const id = `clm_${options.version}_${index}`;
		claimIds.push(id);
		h.db
			.insert(memoryClaims)
			.values({
				id,
				subject: "ctxmoor",
				predicate: options.conflict ? "fact_conflict" : `fact_${index}`,
				scopeKey: "memory:test",
				scopesJson: JSON.stringify(["memory:test"]),
				statementCipher: "v1.fake",
				statementPreview: `preview ${index}`,
				normalizedHash: options.conflict
					? `h${index % 2}`
					: `h${options.version}_${index}`,
				confidence: 80,
				origin: "document",
				status: "approved",
				supersedesId: null,
				supersededById: null,
				decidedAt: START,
				decidedBy: "owner",
				decisionNote: null,
				createdAt: START,
				updatedAt: START,
			})
			.run();
		if (index < options.evidenceClaims) {
			h.db
				.insert(memoryClaimEvidence)
				.values({
					id: `cev_${options.version}_${index}`,
					claimId: id,
					sourceId: source.id,
					documentId: sources.documents(source.id)[0]?.id ?? null,
					snapshotId,
					evidenceRef: `note.md#${index}`,
					contentHash: "c".repeat(64),
					quotePreview: `quote ${index}`,
					createdAt: START,
				})
				.run();
		}
	}
	const versionId = `mpv_${options.version}`;
	h.db
		.insert(memoryPackVersions)
		.values({
			id: versionId,
			packId,
			version: options.version,
			parentVersionId:
				options.version > 1 ? `mpv_${options.version - 1}` : null,
			status: "published",
			contentHash: `content-${options.version}`.padEnd(64, "0"),
			claimIdsJson: JSON.stringify(claimIds),
			claimDigestsJson: JSON.stringify(
				claimIds.map((id, index) => ({
					id,
					hash: `h${index}`.padEnd(64, "0"),
				})),
			),
			evidenceSnapshotIdsJson: JSON.stringify([snapshotId]),
			statsJson: JSON.stringify({
				claimCount: options.claims,
				evidenceCount: options.evidenceClaims,
				tokenEstimate: options.claims * 100,
			}),
			derivedSourceId: null,
			note: null,
			publishedAt: START,
			createdAt: START,
			updatedAt: START,
		})
		.run();
	return { packId, versionId, sourceId: source.id };
}

describe("pack evaluations", () => {
	test("passes a healthy version and persists the run", async () => {
		const h = harness();
		const { versionId, packId } = await seed(h, {
			version: 1,
			claims: 3,
			evidenceClaims: 3,
		});
		const result = evaluatePackVersion(
			h.db,
			{ versionId, createdBy: "owner" },
			h.clock.now,
		);
		expect(result.verdict).toBe("pass");
		expect(result.metrics.evidenceCoverage).toBe(1);
		expect(result.metrics.conflictGroups).toBe(0);
		expect(listPackEvaluations(h.db, { packId })).toHaveLength(1);
	});

	test("flags insufficient samples and coverage regressions against baseline", async () => {
		const h = harness();
		const baseline = await seed(h, {
			version: 1,
			claims: 3,
			evidenceClaims: 3,
		});
		const candidate = await seed(h, {
			version: 2,
			claims: 3,
			evidenceClaims: 2,
		});
		const baselineRun = evaluatePackVersion(
			h.db,
			{ versionId: baseline.versionId, createdBy: "owner" },
			h.clock.now,
		);
		expect(baselineRun.verdict).toBe("pass");

		const run = evaluatePackVersion(
			h.db,
			{
				versionId: candidate.versionId,
				baselineVersionId: baseline.versionId,
				createdBy: "owner",
			},
			h.clock.now,
		);
		expect(run.verdict).toBe("warn");
		expect(run.metrics.evidenceCoverage).toBeCloseTo(2 / 3, 3);
		expect(run.comparison?.regressions).toContain("evidence_coverage_down");

		const small = await seed(h, {
			version: 3,
			claims: 1,
			evidenceClaims: 1,
		});
		const insufficient = evaluatePackVersion(
			h.db,
			{ versionId: small.versionId, createdBy: "owner" },
			h.clock.now,
		);
		expect(insufficient.verdict).toBe("insufficient");
	});

	test("blocks stale claims and deleted evidence sources", async () => {
		const h = harness();
		const seeded = await seed(h, {
			version: 1,
			claims: 3,
			evidenceClaims: 3,
			conflict: true,
		});
		const conflict = evaluatePackVersion(
			h.db,
			{ versionId: seeded.versionId, createdBy: "owner" },
			h.clock.now,
		);
		expect(conflict.verdict).toBe("warn");
		expect(conflict.metrics.conflictGroups).toBeGreaterThan(0);

		h.db
			.update(sourceConnections)
			.set({ status: "deleted", deletedAt: START })
			.where(eq(sourceConnections.id, seeded.sourceId))
			.run();
		const blocked = evaluatePackVersion(
			h.db,
			{ versionId: seeded.versionId, createdBy: "owner" },
			h.clock.now,
		);
		expect(blocked.verdict).toBe("blocked");
		expect(blocked.metrics.deletedSources).toBe(1);
		expect(
			blocked.metrics.issues.some((issue) => issue.kind === "deleted_source"),
		).toBe(true);
	});

	test("rejects baselines from another pack", async () => {
		const h = harness();
		const seeded = await seed(h, { version: 1, claims: 3, evidenceClaims: 3 });
		expect(() =>
			evaluatePackVersion(h.db, {
				versionId: seeded.versionId,
				baselineVersionId: "mpv_missing",
				createdBy: "owner",
			}),
		).toThrow("same pack");
	});
});
