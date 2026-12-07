import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	memoryPackVersions,
	memoryPacks,
	packEvaluations,
} from "../src/db/schema";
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
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function seedPack(h: Harness) {
	const dir = tempDir("ctxmoor-pack-gate-");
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
		const h = harness();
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
		expect(() =>
			h.services.memoryPacks.enableFollow(seeded.packId),
		).toThrow("blocked");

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
});