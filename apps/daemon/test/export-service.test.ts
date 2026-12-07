import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryPacks, memoryPackVersions } from "../src/db/schema";
import {
	buildPackExport,
	buildSourceExport,
	listExportShares,
	recordExportShare,
} from "../src/services/export-service";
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

describe("redacted exports", () => {
	test("source export never includes bodies, ciphertext or key locators", async () => {
		const h = harness();
		const dir = tempDir("ctxmoor-export-source-");
		writeFileSync(join(dir, "note.md"), "TOP SECRET BODY");
		const sources = new SourceService({
			db: h.db,
			now: h.clock.now,
			sqlite: h.sqlite,
		});
		const source = sources.create({
			kind: "local_file",
			name: "export-source",
			config: { path: dir },
			scopes: ["source:export:test"],
		});
		await sources.sync(source.id);

		const pkg = buildSourceExport(h.db, source.id, h.clock.now);
		const text = JSON.stringify(pkg);
		expect(text).not.toContain("TOP SECRET BODY");
		expect(text.toLowerCase()).not.toContain("ciphertext");
		expect(text.toLowerCase()).not.toContain("keylocator");
		expect(pkg.redaction).toBe("preview-only");
		expect(pkg.integrity.hash).toMatch(/^[a-f0-9]{64}$/);
		const content = pkg.content as {
			documents: Array<{ hash: string; path: string }>;
			totals: { documents: number };
		};
		expect(content.totals.documents).toBe(1);
		expect(content.documents[0]?.hash).toHaveLength(64);
	});

	test("pack export carries claim ids and hashes only", () => {
		const h = harness();
		h.db
			.insert(memoryPacks)
			.values({
				id: "mpack_test",
				name: "export-pack",
				description: null,
				scopeKey: "memory:export",
				scopesJson: JSON.stringify(["memory:export"]),
				status: "active",
				currentVersionId: null,
				channelSourceId: null,
				deletedAt: null,
				createdAt: START,
				updatedAt: START,
			})
			.run();
		h.db
			.insert(memoryPackVersions)
			.values({
				id: "mpv_test",
				packId: "mpack_test",
				version: 1,
				parentVersionId: null,
				status: "published",
				contentHash: "c".repeat(64),
				claimIdsJson: JSON.stringify(["clm_1"]),
				claimDigestsJson: JSON.stringify([
					{ id: "clm_1", hash: "a".repeat(64) },
				]),
				evidenceSnapshotIdsJson: JSON.stringify([]),
				statsJson: JSON.stringify({ claimCount: 1, evidenceCount: 1 }),
				derivedSourceId: null,
				note: "owner@example.com shared",
				publishedAt: START,
				createdAt: START,
				updatedAt: START,
			})
			.run();

		const pkg = buildPackExport(h.db, "mpack_test", h.clock.now);
		const text = JSON.stringify(pkg);
		expect(text).not.toContain("owner@example.com");
		const content = pkg.content as {
			versions: Array<{ claims: Array<{ id: string; hash: string }> }>;
		};
		expect(content.versions[0]?.claims).toEqual([
			{ id: "clm_1", hash: "a".repeat(64) },
		]);
	});

	test("share receipts redact recipients and can be listed", () => {
		const h = harness();
		const pkg = {
			exportedAt: START,
			integrity: { hash: "d".repeat(64) },
		};
		const share = recordExportShare(
			h.db,
			{
				kind: "source",
				targetId: "src_test",
				exportHash: pkg.integrity.hash,
				actor: "owner",
				channel: "email",
				recipient: "someone@example.com",
				note: "send to 13800138000 key sk-abcdefghijklmnop",
			},
			h.clock.now,
		);
		expect(share.recipient).not.toContain("someone@example.com");
		expect(share.note).not.toContain("13800138000");
		expect(share.note).not.toContain("sk-abcdefghijklmnop");
		const shares = listExportShares(h.db, {
			kind: "source",
			targetId: "src_test",
		});
		expect(shares).toHaveLength(1);
		expect(shares[0]?.exportHash).toBe("d".repeat(64));
	});
});
