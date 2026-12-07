import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app";
import { OwnerAuthService } from "../src/auth/owner";
import { type DbHandle, openDatabase } from "../src/db/client";
import { migrateDatabase } from "../src/db/migrate";
import {
	scanRuns,
	sourceConnections,
	sourceDocuments,
	sourceSnapshots,
} from "../src/db/schema";
import { appRouter } from "../src/routers";
import { qoderAdapter } from "../src/scanner/adapters/qoder";
import {
	createScanService,
	MemoryScanStore,
	type ScanService,
} from "../src/scanner/service";
import type { AdapterOutput, ScanAdapter } from "../src/scanner/types";
import { SourceService } from "../src/services/source-service";

const FIXTURES = new URL("../src/scanner/__fixtures__/", import.meta.url);

function fixturePath(name: string): string {
	return fileURLToPath(new URL(`${name}/`, FIXTURES));
}

async function waitForFinish(
	service: ScanService,
	id: string,
	timeoutMs = 2000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const view = service.status(id);
		if (view && view.run.status !== "running") {
			return;
		}
		await Bun.sleep(2);
	}
	throw new Error(`scan ${id} did not finish in ${timeoutMs}ms`);
}

describe("scan router", () => {
	let dir: string;
	let handle: DbHandle;
	let service: ScanService;
	let caller: ReturnType<typeof appRouter.createCaller>;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-scan-router-"));
		handle = openDatabase(join(dir, "ctxmoor.db"));
		migrateDatabase(handle.db);
		service = createScanService({
			db: handle.db,
			homeDir: fixturePath("qoder"),
			adapters: [qoderAdapter],
			timeoutMs: 1000,
			store: new MemoryScanStore(),
		});
		caller = appRouter.createCaller({
			db: handle.db,
			sqlite: handle.sqlite,
			scan: service,
		});
	});

	afterAll(() => {
		handle.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("start, status and result expose one scan", async () => {
		const started = await caller.scan.start();
		expect(started.id).toStartWith("scan_");
		expect(started.status).toBe("running");

		await waitForFinish(service, started.id);

		const status = await caller.scan.status({ id: started.id });
		expect(status.run.status).toBe("succeeded");
		expect(status.clients.map((client) => client.status)).toEqual([
			"succeeded",
		]);

		const result = await caller.scan.result({ id: started.id });
		expect(result.candidatesAvailable).toBe(true);
		expect(
			result.candidates.filter((item) => item.kind === "agent"),
		).toHaveLength(1);
		expect(result.run.mcpFound).toBe(2);
		expect(result.run.skillsFound).toBe(2);

		const row = handle.sqlite
			.query(
				"select status, agents_found, skills_found, mcp_found from scan_runs where id = ?",
			)
			.get(started.id) as {
			status: string;
			agents_found: number;
			skills_found: number;
			mcp_found: number;
		};
		expect(row).toEqual({
			status: "succeeded",
			agents_found: 1,
			skills_found: 2,
			mcp_found: 2,
		});
	});

	test("result before completion is PRECONDITION_FAILED", async () => {
		const pending: AdapterOutput = {
			candidates: [],
			warnings: [],
			errors: [],
			hashes: {},
		};
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const slow: ScanAdapter = {
			kind: "qoder",
			name: "Qoder",
			async scan() {
				await gate;
				return pending;
			},
		};
		const slowService = createScanService({
			db: handle.db,
			homeDir: fixturePath("empty"),
			adapters: [slow],
			timeoutMs: 5000,
			store: new MemoryScanStore(),
		});
		const slowCaller = appRouter.createCaller({
			db: handle.db,
			sqlite: handle.sqlite,
			scan: slowService,
		});

		const started = await slowCaller.scan.start();
		const status = await slowCaller.scan.status({ id: started.id });
		expect(status.run.status).toBe("running");

		await expect(
			slowCaller.scan.result({ id: started.id }),
		).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

		release();
		await waitForFinish(slowService, started.id);
		const done = await slowCaller.scan.result({ id: started.id });
		expect(done.run.status).toBe("succeeded");
	});

	test("unknown scan ids are NOT_FOUND", async () => {
		await expect(
			caller.scan.status({ id: "scan_missing" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		await expect(
			caller.scan.result({ id: "scan_missing" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	test("the HTTP transport serves scan.start", async () => {
		const ownerAuth = new OwnerAuthService(
			handle.db,
			async () => ({
				userId: "scan-router-owner",
				sessionId: "scan-router-session",
				expiresAt: Date.now() + 3_600_000,
			}),
			{ confirmationCode: "scan-router-owner-code" },
		);
		const ownerSession = await ownerAuth.resolveSession(new Headers());
		if (!ownerSession) throw new Error("test session missing");
		ownerAuth.bind(ownerSession, "scan-router-owner-code");
		const app = createApp({
			db: handle.db,
			sqlite: handle.sqlite,
			scan: service,
			ownerAuth,
		});
		const response = await app.request("/trpc/scan.start", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				cookie: "better-auth.session_token=test",
				origin: "http://localhost:3001",
			},
			body: "null",
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			result: { data: { id: string; status: string } };
		};
		expect(body.result.data.id).toStartWith("scan_");
		await waitForFinish(service, body.result.data.id);
	});

	test("runs are recorded in scan_runs", () => {
		const rows = handle.db.select().from(scanRuns).all();
		expect(rows.length).toBeGreaterThanOrEqual(3);
		for (const row of rows) {
			expect(["succeeded", "failed"]).toContain(row.status);
		}
	});
});

describe("memory and knowledge import", () => {
	let dir: string;
	let handle: DbHandle;
	let service: ScanService;
	let caller: ReturnType<typeof appRouter.createCaller>;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-manifest-import-"));
		handle = openDatabase(join(dir, "ctxmoor.db"));
		migrateDatabase(handle.db);
		service = createScanService({
			db: handle.db,
			homeDir: fixturePath("qoder-cn"),
			adapters: [qoderAdapter],
			timeoutMs: 1000,
			store: new MemoryScanStore(),
		});
		caller = appRouter.createCaller({
			db: handle.db,
			sqlite: handle.sqlite,
			scan: service,
		});
	});

	afterAll(() => {
		handle.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("selected manifests become paused sources and ingest encrypted bodies on resume", async () => {
		const started = service.start();
		await waitForFinish(service, started.id);
		const view = service.result(started.id);
		const selectors = (view?.candidates ?? [])
			.filter((item) => item.kind === "memory" || item.kind === "knowledge")
			.map((item) => ({
				kind: item.kind as "memory" | "knowledge",
				client: (item.detail as { client: string }).client,
				name: item.name,
				configPath: item.configPath,
			}));
		expect(selectors.length).toBe(3);

		const response = await caller.scan.import({
			id: started.id,
			candidates: selectors,
		});
		expect(response.report.imported.memory.length).toBe(2);
		expect(response.report.imported.knowledge.length).toBe(1);
		expect(response.report.errors).toEqual([]);

		const rows = handle.db.select().from(sourceConnections).all();
		expect(rows.map((row) => row.kind).sort()).toEqual([
			"agent_knowledge",
			"agent_memory",
			"agent_memory",
		]);
		expect(rows.every((row) => row.status === "paused")).toBe(true);
		expect(handle.db.select().from(sourceDocuments).all()).toEqual([]);

		const sources = new SourceService({ db: handle.db });
		const listed = sources.list();
		expect(
			listed.every((dto) => dto.configSummary.contentIngested === false),
		).toBe(true);
		const first = rows[0];
		if (!first) throw new Error("manifest source missing");
		await expect(sources.sync(first.id)).rejects.toThrow("SOURCE_SYNC_FAILED");

		sources.setStatus(first.id, "active");
		const report = await sources.sync(first.id);
		expect(report.documents).toBeGreaterThan(0);
		expect(report.versions).toBe(report.documents);
		const listedDto = sources.list().find((dto) => dto.id === first.id);
		expect(listedDto?.configSummary.contentIngested).toBe(true);

		const documents = sources.documents(first.id);
		expect(documents.length).toBe(report.documents);
		expect(documents.every((doc) => doc.content.length > 0)).toBe(true);
		expect(
			documents.some((doc) => doc.content.includes("prefers concise answers")),
		).toBe(true);

		const snapshots = handle.db.select().from(sourceSnapshots).all();
		expect(snapshots.length).toBe(report.versions);
		expect(snapshots.every((row) => row.cipherText.startsWith("v1."))).toBe(
			true,
		);
		expect(
			snapshots.every(
				(row) =>
					!row.cipherText.includes("prefers concise answers") &&
					!row.cipherText.includes("User memory"),
			),
		).toBe(true);

		const again = await caller.scan.import({
			id: started.id,
			candidates: selectors,
		});
		expect(again.report.imported.memory.length).toBe(2);
		expect(handle.db.select().from(sourceConnections).all().length).toBe(3);
	});
});
