import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import {
	agentGrants,
	memoryClaims,
	ontologyEntities,
	sourceConnections,
} from "../src/db/schema";
import { upsertGrant } from "../src/services/grant-service";
import { SourceService } from "../src/services/source-service";
import { CODEX, createHarness, type Harness, QODER } from "./fixtures/ctx5";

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

function memoryFile(dir: string, name: string, claims: unknown[]): string {
	const path = join(dir, name);
	writeFileSync(path, JSON.stringify({ claims }, null, 2));
	return path;
}

function register(
	sources: SourceService,
	name: string,
	dir: string,
	file: string,
	scopes: Scope[],
	client = "qoder",
) {
	const source = sources.createManifest({
		kind: "agent_memory",
		name,
		config: {
			root: dir,
			scope: "user",
			client,
			entryCount: 1,
			totalBytes: 1,
			entries: [{ path: file, bytes: 1, hash: "0".repeat(64) }],
			contentIngested: false,
		},
		scopes,
	});
	sources.setStatus(source.id, "active");
	return source;
}

describe("claims, memory pack versions and distribution", () => {
	test("merges duplicates, gates approval and freezes immutable versions", async () => {
		const h = harness();
		const dirA = mkdtempSync(join(tmpdir(), "ctxmoor-claims-a-"));
		const dirB = mkdtempSync(join(tmpdir(), "ctxmoor-claims-b-"));
		try {
			h.db
				.insert(ontologyEntities)
				.values({
					id: "ent_alias01",
					type: "person",
					name: "李哲",
					aliasesJson: JSON.stringify(["Li Zhe"]),
					attributesJson: "{}",
					scopesJson: "[]",
					sourceId: null,
					documentId: null,
					evidenceRef: "manual",
					origin: "manual",
					createdAt: h.clock.now(),
					updatedAt: h.clock.now(),
				})
				.run();

			const fileA = memoryFile(dirA, "memory.json", [
				{
					subject: "李哲",
					predicate: "prefers",
					statement: "喜欢简洁的回答",
					confidence: 80,
				},
				{
					subject: "李哲",
					predicate: "prefers",
					statement: "偏好详细回答",
					confidence: 40,
				},
				{
					subject: "李哲",
					predicate: "timezone",
					statement: "常住北京时间",
					confidence: 90,
				},
			]);
			const fileB = memoryFile(dirB, "memory.json", [
				{
					subject: "Li Zhe",
					predicate: "prefers",
					statement: "喜欢简洁的回答",
					confidence: 70,
				},
			]);

			const sources = new SourceService({ db: h.db, now: h.clock.now });
			const sourceA = register(sources, "qoder:memory", dirA, fileA, [
				"memory:read",
			] as Scope[]);
			const sourceB = register(
				sources,
				"codex:memory",
				dirB,
				fileB,
				["memory:read"] as Scope[],
				"codex",
			);
			await sources.sync(sourceA.id);
			await sources.sync(sourceB.id);

			const derived = h.services.claims.derive();
			expect(derived.extracted).toBe(4);
			expect(derived.created).toBe(3);
			expect(derived.merged).toBe(1);

			const candidates = h.services.claims.list({ status: "candidate" });
			expect(candidates).toHaveLength(3);
			const concise = candidates.find(
				(claim) => claim.statementPreview === "喜欢简洁的回答",
			);
			expect(concise?.subject).toBe("person:李哲");
			expect(concise?.evidenceCount).toBe(2);
			const detailed = candidates.find(
				(claim) => claim.statementPreview === "偏好详细回答",
			);
			const timezone = candidates.find(
				(claim) => claim.predicate === "timezone",
			);
			expect(detailed && timezone && concise).toBeTruthy();

			h.services.claims.approve(timezone!.id);
			h.services.claims.approve(concise!.id);
			expect(() => h.services.claims.approve(detailed!.id)).toThrow(
				"an approved claim already exists",
			);
			h.services.claims.reject(detailed!.id, { note: "outdated" });
			expect(h.services.claims.reopen(detailed!.id).status).toBe("candidate");
			h.services.claims.reject(detailed!.id, { note: "outdated again" });

			const pack = h.services.memoryPacks.create({
				name: "工作偏好",
				scopes: ["memory:read"] as Scope[],
			});
			const v1 = h.services.memoryPacks.publish(pack.id, {
				claimIds: [timezone!.id],
				note: "timezone only",
			});
			expect(v1.version).toBe(1);
			expect(v1.claimCount).toBe(1);
			const v1Source = h.db
				.select()
				.from(sourceConnections)
				.where(eq(sourceConnections.id, v1.derivedSourceId!))
				.get();
			expect(v1Source?.kind).toBe("derived");
			const v1Docs = sources.documents(v1.derivedSourceId!);
			expect(
				v1Docs.find((doc) => doc.path === "memory-pack.md")?.content,
			).toContain("常住北京时间");
			expect(
				v1Docs.find((doc) => doc.path === "memory-pack.json")?.content,
			).not.toContain("喜欢简洁的回答");

			expect(() =>
				h.services.memoryPacks.publish(pack.id, {
					claimIds: [timezone!.id],
				}),
			).toThrow("unchanged");

			h.clock.advance(1000);
			const v2 = h.services.memoryPacks.publish(pack.id, { note: "full set" });
			expect(v2.version).toBe(2);
			expect(v2.claimCount).toBe(2);
			const diff = h.services.memoryPacks.diff(pack.id, {
				fromVersionId: v1.id,
				toVersionId: v2.id,
			});
			expect(diff.added).toEqual([concise!.id]);
			expect(diff.unchanged).toBe(1);

			h.clock.advance(1000);
			const v3 = h.services.memoryPacks.republish(pack.id, v1.id);
			expect(v3.version).toBe(3);
			expect(v3.claimCount).toBe(1);
			const rollbackDocs = sources.documents(v3.derivedSourceId!);
			expect(
				rollbackDocs.find((doc) => doc.path === "memory-pack.md")?.content,
			).not.toContain("喜欢简洁的回答");
			const rollbackDiff = h.services.memoryPacks.diff(pack.id, {
				fromVersionId: v2.id,
				toVersionId: v3.id,
			});
			expect(rollbackDiff.removed).toEqual([concise!.id]);

			await expect(sources.sync(v3.derivedSourceId!)).rejects.toThrow(
				"INVALID_INPUT",
			);
			expect(() =>
				sources.restoreVersion(
					v3.derivedSourceId!,
					sources.documents(v3.derivedSourceId!)[0]!.currentVersionId!,
				),
			).toThrow("INVALID_INPUT");

			// Distribution reuses the grant intersection: Qoder may read v2,
			// Codex has no grant and receives nothing.
			const grant = upsertGrant(h.db, {
				agentId: QODER,
				capabilityType: "source",
				capabilityId: v2.derivedSourceId!,
				mode: "readonly",
				scopes: ["memory:read"],
			});
			const contextPack = h.services.compiler.create({
				task: "weekly-brief",
				scopes: ["memory:read"],
				grantIds: [grant.id],
				sourceRefs: [v2.derivedSourceId!],
			});
			const preview = h.services.compiler.preview(contextPack.id);
			expect(preview.sources[0]?.allowed).toBe(true);
			expect(preview.estimatedTokens).toBeGreaterThan(0);
			const forQoder = h.services.compiler.summaryForAgent(
				h.services.compiler.get(contextPack.id),
				QODER,
			);
			expect(forQoder.allowed).toBe(true);
			const forCodex = h.services.compiler.summaryForAgent(
				h.services.compiler.get(contextPack.id),
				CODEX,
			);
			expect(forCodex.allowed).toBe(false);
			expect(forCodex.sources[0]?.allowed).toBe(false);

			h.services.memoryPacks.archive(pack.id);
			expect(() => h.services.memoryPacks.publish(pack.id)).toThrow(
				"active pack",
			);
		} finally {
			rmSync(dirA, { recursive: true, force: true });
			rmSync(dirB, { recursive: true, force: true });
		}
	});

	test("claims never merge across scope groups and purge stales evidence", async () => {
		const h = harness();
		const dirWork = mkdtempSync(join(tmpdir(), "ctxmoor-claims-work-"));
		const dirHealth = mkdtempSync(join(tmpdir(), "ctxmoor-claims-health-"));
		try {
			const workFile = memoryFile(dirWork, "memory.json", [
				{
					subject: "李哲",
					predicate: "allergy",
					statement: "对花生过敏",
				},
			]);
			const healthFile = memoryFile(dirHealth, "memory.json", [
				{
					subject: "李哲",
					predicate: "allergy",
					statement: "对花生过敏",
				},
			]);
			const sources = new SourceService({ db: h.db, now: h.clock.now });
			const work = register(sources, "qoder:work", dirWork, workFile, [
				"memory:work",
			] as Scope[]);
			const health = register(
				sources,
				"codex:health",
				dirHealth,
				healthFile,
				["memory:health"] as Scope[],
				"codex",
			);
			await sources.sync(work.id);
			await sources.sync(health.id);

			const report = h.services.claims.derive();
			expect(report.created).toBe(2);
			const claims = h.services.claims.list({ subject: "李哲" });
			expect(claims).toHaveLength(2);
			expect(new Set(claims.map((claim) => claim.scopeKey))).toEqual(
				new Set(["memory:work", "memory:health"]),
			);

			const workClaim = claims.find(
				(claim) => claim.scopeKey === "memory:work",
			)!;
			h.services.claims.approve(workClaim.id);
			const pack = h.services.memoryPacks.create({
				name: "工作记忆",
				scopes: ["memory:work"] as Scope[],
			});
			const version = h.services.memoryPacks.publish(pack.id);
			expect(version.claimCount).toBe(1);

			sources.delete(work.id);
			sources.purge(work.id);
			const stale = h.db
				.select()
				.from(memoryClaims)
				.where(eq(memoryClaims.id, workClaim.id))
				.get();
			expect(stale?.status).toBe("stale");
			expect(() => h.services.memoryPacks.publish(pack.id)).toThrow(
				"no approved claims with live evidence",
			);
		} finally {
			rmSync(dirWork, { recursive: true, force: true });
			rmSync(dirHealth, { recursive: true, force: true });
		}
	});

	test("markdown memory yields heading, key-value and table claims", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-claims-md-"));
		try {
			const file = join(dir, "MEMORY.md");
			writeFileSync(
				file,
				[
					"# Memory",
					"",
					"## 李哲",
					"- prefers：喜欢先看结论",
					"- 常驻北京时间",
					"",
					"## Projects",
					"| subject | predicate | statement |",
					"| --- | --- | --- |",
					"| 李哲 | timezone | 常驻北京时间 |",
				].join("\n"),
			);
			const sources = new SourceService({ db: h.db, now: h.clock.now });
			const source = register(sources, "qoder:markdown", dir, file, [
				"memory:markdown",
			] as Scope[]);
			await sources.sync(source.id);

			const report = h.services.claims.derive();
			expect(report.extracted).toBe(3);
			expect(report.created).toBe(3);
			const claims = h.services.claims.list({ subject: "李哲" });
			expect(new Set(claims.map((claim) => claim.predicate))).toEqual(
				new Set(["prefers", "note", "timezone"]),
			);
			expect(
				claims.find((claim) => claim.predicate === "prefers")?.statementPreview,
			).toBe("喜欢先看结论");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("near duplicates surface as pairs and merge transfers evidence", async () => {
		const h = harness();
		const dirA = mkdtempSync(join(tmpdir(), "ctxmoor-claims-dup-a-"));
		const dirB = mkdtempSync(join(tmpdir(), "ctxmoor-claims-dup-b-"));
		try {
			const fileA = memoryFile(dirA, "memory.json", [
				{
					subject: "李哲",
					predicate: "prefers",
					statement: "喜欢先看结论再看细节",
				},
			]);
			const fileB = memoryFile(dirB, "memory.json", [
				{
					subject: "李哲",
					predicate: "prefers",
					statement: "喜欢先看结论再看细节。",
				},
			]);
			const sources = new SourceService({ db: h.db, now: h.clock.now });
			const sourceA = register(sources, "qoder:dup-a", dirA, fileA, [
				"memory:dup",
			] as Scope[]);
			const sourceB = register(
				sources,
				"codex:dup-b",
				dirB,
				fileB,
				["memory:dup"] as Scope[],
				"codex",
			);
			await sources.sync(sourceA.id);
			await sources.sync(sourceB.id);
			const report = h.services.claims.derive();
			expect(report.created).toBe(2);

			const pairs = h.services.claims.similar({ scopeKey: "memory:dup" });
			expect(pairs).toHaveLength(1);
			expect(pairs[0]?.score).toBeGreaterThanOrEqual(0.8);
			const conflicts = h.services.claims.conflicts({
				scopeKey: "memory:dup",
			});
			expect(conflicts).toHaveLength(1);
			expect(conflicts[0]?.claims).toHaveLength(2);

			const targetId = pairs[0]!.left.id;
			const sourceId = pairs[0]!.right.id;
			const merged = h.services.claims.merge(targetId, sourceId);
			expect(merged.evidenceCount).toBe(2);
			expect(
				h.services.claims.list({ status: "superseded", subject: "李哲" }),
			).toHaveLength(1);
			expect(h.services.claims.conflicts({ scopeKey: "memory:dup" })).toEqual(
				[],
			);

			h.services.claims.approve(targetId);
			const approved = h.services.claims.list({
				status: "approved",
				subject: "李哲",
			});
			expect(approved).toHaveLength(1);
			expect(approved[0]?.evidenceCount).toBe(2);
		} finally {
			rmSync(dirA, { recursive: true, force: true });
			rmSync(dirB, { recursive: true, force: true });
		}
	});

	test("follow channel tracks the current version and delete/purge coordinate", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-claims-follow-"));
		try {
			const file = memoryFile(dir, "memory.json", [
				{
					subject: "李哲",
					predicate: "prefers",
					statement: "喜欢先看结论",
				},
				{
					subject: "李哲",
					predicate: "timezone",
					statement: "常驻北京时间",
				},
			]);
			const sources = new SourceService({ db: h.db, now: h.clock.now });
			const source = register(sources, "qoder:follow", dir, file, [
				"memory:follow",
			] as Scope[]);
			await sources.sync(source.id);
			h.services.claims.derive();
			const candidates = h.services.claims.list({ status: "candidate" });
			const prefers = candidates.find(
				(claim) => claim.predicate === "prefers",
			)!;
			const timezone = candidates.find(
				(claim) => claim.predicate === "timezone",
			)!;
			h.services.claims.approve(prefers.id);
			h.services.claims.approve(timezone.id);

			const pack = h.services.memoryPacks.create({
				name: "跟随验证",
				scopes: ["memory:follow"] as Scope[],
			});
			const v1 = h.services.memoryPacks.publish(pack.id, {
				claimIds: [timezone.id],
			});
			const follow = h.services.memoryPacks.enableFollow(pack.id);
			expect(
				h.db
					.select()
					.from(sourceConnections)
					.where(eq(sourceConnections.id, follow.sourceId))
					.get()?.kind,
			).toBe("derived");
			const channelDocs = () => sources.documents(follow.sourceId);
			expect(
				channelDocs().find((doc) => doc.path === "memory-pack.md")?.content,
			).toContain("常驻北京时间");
			expect(
				channelDocs().find((doc) => doc.path === "memory-pack.md")?.content,
			).not.toContain("喜欢先看结论");

			const grant = upsertGrant(h.db, {
				agentId: QODER,
				capabilityType: "source",
				capabilityId: follow.sourceId,
				mode: "readonly",
				scopes: ["memory:follow"],
			});
			const contextPack = h.services.compiler.create({
				task: "follow-lease",
				scopes: ["memory:follow"],
				grantIds: [grant.id],
				sourceRefs: [follow.sourceId],
			});
			expect(h.services.compiler.preview(contextPack.id).allowed).toBe(true);

			h.clock.advance(1000);
			const v2 = h.services.memoryPacks.publish(pack.id);
			expect(v2.version).toBe(2);
			expect(
				channelDocs().find((doc) => doc.path === "memory-pack.md")?.content,
			).toContain("喜欢先看结论");
			expect(
				sources
					.documents(v2.derivedSourceId!)
					.find((doc) => doc.path === "memory-pack.md")?.content,
			).toContain("喜欢先看结论");

			const cleaned = h.services.memoryPacks.cleanupVersion(pack.id, v1.id);
			expect(cleaned.status).toBe("archived");
			expect(cleaned.derivedSourceId).toBeNull();
			expect(
				h.db
					.select()
					.from(sourceConnections)
					.where(eq(sourceConnections.id, v1.derivedSourceId!))
					.get(),
			).toBeUndefined();
			const diff = h.services.memoryPacks.diff(pack.id, {
				fromVersionId: v1.id,
				toVersionId: v2.id,
			});
			expect(diff.added).toContain(prefers.id);

			const deleted = h.services.memoryPacks.deletePack(pack.id);
			expect(deleted.status).toBe("deleted");
			expect(
				h.db
					.select()
					.from(sourceConnections)
					.where(eq(sourceConnections.id, follow.sourceId))
					.get()?.status,
			).toBe("deleted");
			expect(
				h.db
					.select()
					.from(agentGrants)
					.where(eq(agentGrants.id, grant.id))
					.get()?.status,
			).toBe("revoked");
			expect(h.services.memoryPacks.list()).toEqual([]);
			expect(h.services.memoryPacks.list(true)).toHaveLength(1);

			const purged = h.services.memoryPacks.purgePack(pack.id);
			expect(purged.versions).toBe(2);
			expect(purged.sources).toBe(2);
			expect(h.services.memoryPacks.list(true)).toEqual([]);
			expect(
				h.db
					.select()
					.from(sourceConnections)
					.where(eq(sourceConnections.id, follow.sourceId))
					.get(),
			).toBeUndefined();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("knowledge_base sources are derivable", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-claims-kb-"));
		try {
			const file = memoryFile(dir, "memory.json", [
				{
					subject: "李哲",
					predicate: "prefers",
					statement: "喜欢先看结论",
				},
			]);
			const sources = new SourceService({ db: h.db, now: h.clock.now });
			const source = register(sources, "qmind:notes", dir, file, [
				"memory:kb",
			] as Scope[]);
			await sources.sync(source.id);
			h.db
				.update(sourceConnections)
				.set({ kind: "knowledge_base" })
				.where(eq(sourceConnections.id, source.id))
				.run();
			const report = h.services.claims.derive({ sourceId: source.id });
			expect(report.created).toBe(1);
			expect(h.services.claims.list({ scopeKey: "memory:kb" })).toHaveLength(1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
