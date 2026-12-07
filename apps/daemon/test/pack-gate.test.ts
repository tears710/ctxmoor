import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	memoryPacks,
	memoryPackVersions,
	packEvaluations,
} from "../src/db/schema";
import { blockedDerivedSourceIds } from "../src/services/pack-evaluation";
import { SourceService } from "../src/services/source-service";
import { type Harness, START } from "./fixtures/ctx5";
import { tempLifecycle } from "./fixtures/lifecycle";

const lifecycle = tempLifecycle();

async function seedPack(h: Harness) {
	const dir = lifecycle.tempDir("ctxmoor-pack-gate-");
	writeFileSync(join(dir, "note.md"), "# memory\n\nfact");
	const sources = new SourceService({
		db: h.db,
		now: h.clock.now,
		sqlite: h.sqlite,
	});
	const source = sources.create({
		kind: "local_file",
		name: "gate-source",
		config: { path: dir },
		scopes: ["memory:test"],
	});
	await sources.sync(source.id);
	const packId = "mpack_gate";
	const versionId = "mpv_gate";
	h.db
		.insert(memoryPacks)
		.values({
			id: packId,
			name: "gate-pack",
			description: null,
			scopeKey: "memory:test",
			scopesJson: JSON.stringify(["memory:test"]),
			status: "active",
			currentVersionId: versionId,
			channelSourceId: null,
			deletedAt: null,
			createdAt: START,
			updatedAt: START,
		})
		.run();
	h.db
		.insert(memoryPackVersions)
		.values({
			id: versionId,
			packId,
			version: 1,
			parentVersionId: null,
			status: "published",
			contentHash: "c".repeat(64),
			claimIdsJson: "[]",
			claimDigestsJson: "[]",
			evidenceSnapshotIdsJson: "[]",
			statsJson: "{}",
			derivedSourceId: source.id,
			note: null,
			publishedAt: START,
			createdAt: START,
			updatedAt: START,
		})
		.run();
	return { packId, versionId, sourceId: source.id };
}

describe("pack distribution gate", () => {
	test("blocked evaluations prevent enabling follow until a later pass", async () => {
		const h = lifecycle.harness();
		const seeded = await seedPack(h);
		h.db
			.insert(packEvaluations)
			.values({
				id: "eval_gate_blocked",
				packId: seeded.packId,
				versionId: seeded.versionId,
				baselineVersionId: null,
				verdict: "blocked",
				metricsJson: "{}",
				comparisonJson: null,
				createdBy: "owner",
				createdAt: START + 10,
			})
			.run();
		expect(() => h.services.memoryPacks.enableFollow(seeded.packId)).toThrow(
			"blocked",
		);

		h.db
			.insert(packEvaluations)
			.values({
				id: "eval_gate_pass",
				packId: seeded.packId,
				versionId: seeded.versionId,
				baselineVersionId: null,
				verdict: "pass",
				metricsJson: "{}",
				comparisonJson: null,
				createdBy: "owner",
				createdAt: START + 20,
			})
			.run();
		const followed = h.services.memoryPacks.enableFollow(seeded.packId);
		expect(followed.packId).toBe(seeded.packId);
		expect(followed.versionId).toBe(seeded.versionId);
	});

	test("the follow channel is gated by the current version's latest run", async () => {
		const h = lifecycle.harness();
		const seeded = await seedPack(h);
		h.db
			.insert(packEvaluations)
			.values({
				id: "eval_channel_pass",
				packId: seeded.packId,
				versionId: seeded.versionId,
				baselineVersionId: null,
				verdict: "pass",
				metricsJson: "{}",
				comparisonJson: null,
				createdBy: "owner",
				createdAt: START + 10,
			})
			.run();
		const followed = h.services.memoryPacks.enableFollow(seeded.packId);
		expect(blockedDerivedSourceIds(h.db, [followed.sourceId]).size).toBe(0);

		h.db
			.insert(packEvaluations)
			.values({
				id: "eval_channel_blocked",
				packId: seeded.packId,
				versionId: seeded.versionId,
				baselineVersionId: null,
				verdict: "blocked",
				metricsJson: "{}",
				comparisonJson: null,
				createdBy: "owner",
				createdAt: START + 20,
			})
			.run();
		expect(
			blockedDerivedSourceIds(h.db, [followed.sourceId]).has(followed.sourceId),
		).toBe(true);

		h.db
			.insert(packEvaluations)
			.values({
				id: "eval_channel_repass",
				packId: seeded.packId,
				versionId: seeded.versionId,
				baselineVersionId: null,
				verdict: "pass",
				metricsJson: "{}",
				comparisonJson: null,
				createdBy: "owner",
				createdAt: START + 30,
			})
			.run();
		expect(blockedDerivedSourceIds(h.db, [followed.sourceId]).size).toBe(0);
	});
});
