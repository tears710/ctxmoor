import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createCredentialBroker } from "../src/broker/credential-broker";
import { createFileSecretStore } from "../src/broker/secret-store";
import {
	agentGrants,
	contextPacks,
	credentialBindings,
	ontologyEntities,
	sourceConnections,
	sourceDocuments,
	sourceSnapshots,
} from "../src/db/schema";
import { appRouter } from "../src/routers";
import { createContentCipher } from "../src/services/content-cipher";
import { upsertGrant } from "../src/services/grant-service";
import { OntologyService } from "../src/services/ontology-service";
import { SourceService } from "../src/services/source-service";
import { createHarness, type Harness, QODER } from "./fixtures/ctx5";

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

function manifestFor(dir: string, file: string, name = "qoder:memory") {
	return {
		kind: "agent_memory" as const,
		name,
		config: {
			root: dir,
			scope: "user" as const,
			client: "qoder",
			entryCount: 1,
			totalBytes: 32,
			entries: [{ path: file, bytes: 32, hash: "a".repeat(64) }],
			contentIngested: false,
		},
		scopes: ["memory:read" as const],
	};
}

describe("source snapshots, versions and deletion", () => {
	test("bodies are ciphertext-only and versions are immutable", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-snapshots-"));
		try {
			const file = join(dir, "MEMORY.md");
			writeFileSync(file, "# Memory\n\nv1 prefers concise answers");
			const sources = new SourceService({ db: h.db });
			const source = sources.createManifest(manifestFor(dir, file));
			sources.setStatus(source.id, "active");
			const first = await sources.sync(source.id);
			expect(first.versions).toBe(1);
			expect(sources.documents(source.id)[0]?.content).toContain("v1 prefers");

			const raw = h.db.select().from(sourceSnapshots).all();
			expect(raw).toHaveLength(1);
			expect(raw[0]?.cipherText.startsWith("v1.")).toBe(true);
			expect(raw[0]?.cipherText).not.toContain("v1 prefers");
			expect(raw[0]?.keyLocator.length).toBeGreaterThan(0);

			writeFileSync(file, "# Memory\n\nv2 prefers detailed answers");
			const second = await sources.sync(source.id);
			expect(second.versions).toBe(1);
			const versions = sources.versions(source.id);
			expect(versions).toHaveLength(2);
			expect(versions[0]?.version).toBe(2);
			expect(versions[0]?.isCurrent).toBe(true);
			expect(versions[1]?.version).toBe(1);

			const restored = sources.restoreVersion(source.id, versions[1]!.id);
			expect(restored.content).toContain("v1 prefers");
			expect(sources.getDocument(restored.id).hash).toBe(versions[1]!.hash);
			expect(sources.versions(source.id)[1]?.isCurrent).toBe(true);

			const oldContent = sources.versionContent(versions[1]!.id);
			expect(oldContent.content).toContain("v1 prefers");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("manifest sync refuses entries outside the recorded root", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-root-"));
		const outside = mkdtempSync(join(tmpdir(), "ctxmoor-outside-"));
		try {
			const file = join(outside, "secret.md");
			writeFileSync(file, "outside body");
			const sources = new SourceService({ db: h.db });
			const source = sources.createManifest({
				...manifestFor(dir, file),
				name: "qoder:escape",
			});
			sources.setStatus(source.id, "active");
			const report = await sources.sync(source.id);
			expect(report.documents).toBe(0);
			expect(
				report.errors.some((error) =>
					error.includes("outside the manifest root"),
				),
			).toBe(true);
			expect(sources.documents(source.id)).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
			rmSync(outside, { recursive: true, force: true });
		}
	});

	test("delete revokes grants and purge removes ciphertext, rows and pack refs", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-purge-"));
		try {
			const file = join(dir, "MEMORY.md");
			writeFileSync(file, "memory body");
			const sources = new SourceService({ db: h.db });
			const source = sources.createManifest(manifestFor(dir, file));
			sources.setStatus(source.id, "active");
			await sources.sync(source.id);
			const grant = upsertGrant(h.db, {
				agentId: QODER,
				capabilityType: "source",
				capabilityId: source.id,
				mode: "readonly",
				scopes: ["memory:read"],
			});
			const pack = h.services.compiler.create({
				task: "purge-me",
				scopes: ["memory:read"],
				grantIds: [grant.id],
				sourceRefs: [source.id],
			});

			expect(() => sources.purge(source.id)).toThrow("INVALID_INPUT");
			const deleted = sources.delete(source.id);
			expect(deleted.revokedGrants).toBe(1);
			expect(sources.list()).toEqual([]);
			await expect(sources.sync(source.id)).rejects.toThrow("SOURCE_NOT_FOUND");
			expect(
				h.db
					.select()
					.from(agentGrants)
					.where(eq(agentGrants.id, grant.id))
					.get()?.status,
			).toBe("revoked");
			expect(h.db.select().from(sourceSnapshots).all()[0]?.status).toBe(
				"pending_delete",
			);
			expect(() => sources.documents(source.id)).toThrow("SOURCE_NOT_FOUND");

			const purged = sources.purge(source.id);
			expect(purged.documents).toBe(1);
			expect(purged.versions).toBe(1);
			expect(purged.detachedPacks).toBe(1);
			expect(h.db.select().from(sourceSnapshots).all()).toEqual([]);
			expect(h.db.select().from(sourceDocuments).all()).toEqual([]);
			expect(h.db.select().from(sourceConnections).all()).toEqual([]);
			const packRow = h.db
				.select()
				.from(contextPacks)
				.where(eq(contextPacks.id, pack.id))
				.get();
			expect(JSON.parse(packRow?.sourceRefsJson ?? "[]")).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("a delete landing during collection aborts the sync instead of resurrecting it", async () => {
		const h = harness();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let started!: () => void;
		const reached = new Promise<void>((resolve) => {
			started = resolve;
		});
		const sources = new SourceService({
			db: h.db,
			fetchImpl: (async () => {
				started();
				await gate;
				return new Response("cookie body", { status: 200 });
			}) as unknown as typeof fetch,
		});
		const source = sources.create({
			kind: "cookie_http",
			name: "cookie:race",
			config: { url: "https://example.com/data" },
			scopes: ["source:local:sales"],
		});
		const pending = sources.sync(source.id);
		await reached;
		sources.delete(source.id);
		release();
		await expect(pending).rejects.toThrow("SOURCE_NOT_FOUND");
		expect(
			h.db
				.select()
				.from(sourceConnections)
				.where(eq(sourceConnections.id, source.id))
				.get()?.status,
		).toBe("deleted");
		expect(h.db.select().from(sourceDocuments).all()).toEqual([]);
	});

	test("manifest sync skips oversized files and symlinks that escape the root", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-limits-"));
		const outside = mkdtempSync(join(tmpdir(), "ctxmoor-symlink-"));
		try {
			const big = join(dir, "big.md");
			writeFileSync(big, "a".repeat(1_000_001));
			const outsideFile = join(outside, "secret.md");
			writeFileSync(outsideFile, "outside");
			const link = join(dir, "link.md");
			symlinkSync(outsideFile, link);
			const sources = new SourceService({ db: h.db });
			const source = sources.createManifest({
				kind: "agent_memory",
				name: "qoder:limits",
				config: {
					root: dir,
					scope: "user",
					client: "qoder",
					entryCount: 2,
					totalBytes: 1_000_006,
					entries: [
						{ path: big, bytes: 1_000_001, hash: "b".repeat(64) },
						{ path: link, bytes: 7, hash: "c".repeat(64) },
					],
					contentIngested: false,
				},
				scopes: ["memory:read"],
			});
			sources.setStatus(source.id, "active");
			const report = await sources.sync(source.id);
			expect(report.documents).toBe(0);
			expect(report.errors.some((error) => error.includes("too large"))).toBe(
				true,
			);
			expect(
				report.errors.some((error) =>
					error.includes("outside the manifest root"),
				),
			).toBe(true);
			expect(sources.documents(source.id)).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
			rmSync(outside, { recursive: true, force: true });
		}
	});

	test("decrypting with the wrong key fails loudly instead of returning empty bodies", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-key-"));
		try {
			const file = join(dir, "MEMORY.md");
			writeFileSync(file, "key-bound body");
			const writer = new SourceService({
				db: h.db,
				cipher: createContentCipher(randomBytes(32), {
					keyLocator: "test:a",
					keyVersion: 1,
				}),
			});
			const source = writer.createManifest(manifestFor(dir, file));
			writer.setStatus(source.id, "active");
			await writer.sync(source.id);
			const reader = new SourceService({
				db: h.db,
				cipher: createContentCipher(randomBytes(32), {
					keyLocator: "test:b",
					keyVersion: 1,
				}),
			});
			expect(() => reader.documents(source.id)).toThrow(
				"CONTENT_KEY_UNAVAILABLE",
			);
			const version = reader.versions(source.id)[0];
			expect(() => reader.versionContent(version!.id)).toThrow(
				"CONTENT_KEY_UNAVAILABLE",
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("deleting a cookie source revokes its Keychain secret", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-cred-"));
		try {
			const store = createFileSecretStore(join(dir, "vault"));
			const caller = appRouter.createCaller({
				db: h.db,
				sqlite: h.sqlite,
				secrets: store,
			});
			const broker = createCredentialBroker({ db: h.db, store });
			const created = await caller.sources.createCookie({
				name: "cookie:revoke",
				url: "https://example.com/data",
				scopes: ["source:local:sales"],
				cookies: "session=secret",
			});
			expect(created.credentialId).not.toBeNull();
			expect(broker.getSecret(created.credentialId!)).toBe("session=secret");
			await expect(caller.sources.purge({ id: created.id })).rejects.toThrow(
				"INVALID_INPUT",
			);
			expect(broker.getSecret(created.credentialId!)).toBe("session=secret");
			await caller.sources.delete({ id: created.id });
			expect(broker.getSecret(created.credentialId!)).toBeNull();
			expect(
				h.db
					.select()
					.from(credentialBindings)
					.where(eq(credentialBindings.id, created.credentialId!))
					.get()?.status,
			).toBe("revoked");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("purge clears ontology rows tied to the source, not only its documents", async () => {
		const h = harness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-purge-onto-"));
		try {
			writeFileSync(
				join(dir, "entities.json"),
				JSON.stringify({
					entities: [{ type: "organization", name: "Purge Co" }],
				}),
			);
			const sources = new SourceService({ db: h.db, sqlite: h.sqlite });
			const source = sources.create({
				kind: "local_file",
				name: "purge-ontology",
				config: { path: dir },
				scopes: ["source:local:sales"],
			});
			await sources.sync(source.id);
			new OntologyService({ db: h.db }).rebuild();
			expect(
				new OntologyService({ db: h.db })
					.search({}, ["source:local:sales"])
					.some((entity) => entity.name === "Purge Co"),
			).toBe(true);

			sources.delete(source.id);
			const report = sources.purge(source.id);
			expect(report.vacuumed).toBe(true);
			expect(report.pageCount).toBeGreaterThan(0);
			expect(
				h.db
					.select()
					.from(ontologyEntities)
					.where(eq(ontologyEntities.sourceId, source.id))
					.all(),
			).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
