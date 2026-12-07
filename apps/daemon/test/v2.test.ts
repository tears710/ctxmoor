import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skillPacks } from "../src/db/schema";
import type { ScanResultView } from "../src/scanner/service";
import {
	createActionRequest,
	decideActionRequest,
	listActionRequests,
} from "../src/services/action-service";
import {
	activateCapability,
	deprecateCapability,
	listCapabilities,
} from "../src/services/capability-registry";
import {
	importScanCandidates,
	onboardScanResult,
} from "../src/services/onboarding-service";
import { OntologyService } from "../src/services/ontology-service";
import {
	assertFetchableUrl,
	parseCookiePayload,
	SourceService,
} from "../src/services/source-service";
import { createHarness, GRANT, QODER, SKILL } from "./fixtures/ctx5";

describe("source ingestion", () => {
	let dir: string;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-source-"));
		mkdirSync(join(dir, "nested"));
		writeFileSync(join(dir, "notes.md"), "# CRM notes\nAcme is the pilot.");
		writeFileSync(join(dir, "entities.json"), JSON.stringify({ entities: [] }));
		writeFileSync(join(dir, "nested", "deep.txt"), "nested content");
		writeFileSync(join(dir, "image.bin"), "\u0000\u0001binary");
		writeFileSync(join(dir, ".env"), "SECRET=1");
		writeFileSync(join(dir, "id_rsa"), "PRIVATE KEY");
	});

	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	test("directory sync skips sensitive and binary files", async () => {
		const fx = createHarness();
		try {
			const sources = new SourceService({ db: fx.db });
			const source = sources.create({
				kind: "local_file",
				name: "crm-notes",
				config: { path: dir },
				scopes: ["source:local:sales"],
			});
			const report = await sources.sync(source.id);
			expect(report.documents).toBe(3);
			const paths = sources.documents(source.id).map((doc) => doc.path);
			expect(paths.some((path) => path.endsWith(".env"))).toBe(false);
			expect(paths.some((path) => path.endsWith("id_rsa"))).toBe(false);
			expect(paths.some((path) => path.endsWith("deep.txt"))).toBe(true);
			expect(sources.getDto(source.id).lastSyncedAt).not.toBeNull();
		} finally {
			fx.close();
		}
	});

	test("cookie payload parses JSON, Netscape and header forms", () => {
		const json = parseCookiePayload(
			JSON.stringify([{ name: "sid", value: "abc", domain: ".example.com" }]),
		);
		expect(json.header).toBe("sid=abc");
		expect(json.domains).toEqual(["example.com"]);

		const netscape = parseCookiePayload(
			".example.com\tTRUE\t/\tFALSE\t0\tsid\tabc",
		);
		expect(netscape.header).toBe("sid=abc");

		expect(parseCookiePayload("a=1; b=2").count).toBe(2);
		expect(() => parseCookiePayload("   ")).toThrow();
	});

	test("SSRF guard blocks loopback and private targets", () => {
		expect(() => assertFetchableUrl("http://127.0.0.1:8787/x")).toThrow();
		expect(() => assertFetchableUrl("http://192.168.1.10/x")).toThrow();
		expect(() => assertFetchableUrl("file:///etc/passwd")).toThrow();
		expect(assertFetchableUrl("https://example.com/api").hostname).toBe(
			"example.com",
		);
		expect(assertFetchableUrl("http://127.0.0.1:9/x", true).hostname).toBe(
			"127.0.0.1",
		);
	});

	test("cookie source sends the brokered header and stores the body", async () => {
		const fx = createHarness();
		try {
			const seen: { cookie: string | null } = { cookie: null };
			const fakeFetch = (async (_url: string, init?: RequestInit) => {
				seen.cookie = new Headers(init?.headers).get("cookie");
				return new Response("internal report body", {
					status: 200,
					headers: { "content-type": "text/plain" },
				});
			}) as unknown as typeof fetch;
			const sources = new SourceService({ db: fx.db, fetchImpl: fakeFetch });
			const source = sources.create({
				kind: "cookie_http",
				name: "crm-http",
				config: { url: "http://127.0.0.1:9/report", allowPrivate: true },
				scopes: ["source:http:crm"],
			});
			const report = await sources.sync(source.id, {
				cookieHeader: "sid=abc",
			});
			expect(report.documents).toBe(1);
			expect(seen.cookie).toBe("sid=abc");
			expect(sources.documents(source.id)[0]?.content).toContain("report body");
		} finally {
			fx.close();
		}
	});
});

describe("ontology", () => {
	test("indexes documents and enforces row-level scopes", async () => {
		const fx = createHarness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-onto-"));
		try {
			writeFileSync(
				join(dir, "entities.json"),
				JSON.stringify({
					entities: [
						{ type: "organization", name: "Acme" },
						{ type: "project", name: "Pilot" },
					],
					relations: [{ type: "member_of", from: "Pilot", to: "Acme" }],
				}),
			);
			writeFileSync(join(dir, "readme.md"), "Plain notes");
			const sources = new SourceService({ db: fx.db });
			sources.create({
				kind: "local_file",
				name: "onto",
				config: { path: dir },
				scopes: ["source:local:sales"],
			});
			await sources.sync(sources.list()[0]?.id ?? "");

			const ontology = new OntologyService({ db: fx.db });
			const report = ontology.rebuild();
			expect(report.entities).toBeGreaterThan(0);
			expect(report.errors).toEqual([]);

			const visible = ontology.search({}, ["source:local:sales"]);
			expect(visible.some((entity) => entity.name === "Acme")).toBe(true);
			const hidden = ontology.search({}, ["source:local:other"]);
			expect(hidden.some((entity) => entity.name === "Acme")).toBe(false);
			// Only untagged platform rows (agents, skill, MCP) stay visible.
			expect(hidden.every((entity) => entity.scopes.length === 0)).toBe(true);

			const acme = visible.find((entity) => entity.name === "Acme");
			expect(acme?.scopes).toEqual(["source:local:sales"]);
			const detail = ontology.get(acme?.id ?? "", ["source:local:sales"]);
			expect(detail.type).toBe("organization");

			const exported = ontology.exportJsonLd(null);
			const graph = exported.jsonld["@graph"] as Array<{ "@type"?: string }>;
			expect(
				graph.some((node) => node["@type"] === "urn:ctxmoor:type:organization"),
			).toBe(true);
			expect(
				(exported.shacl["@graph"] as Array<{ "@id": string }>).some(
					(shape) => shape["@id"] === "urn:ctxmoor:shape:organization",
				),
			).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
			fx.close();
		}
	});

	test("paused sources drop out of queries and the version fingerprint", async () => {
		const fx = createHarness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-pause-"));
		try {
			writeFileSync(
				join(dir, "entities.json"),
				JSON.stringify({ entities: [{ type: "organization", name: "Acme" }] }),
			);
			const sources = new SourceService({ db: fx.db });
			const source = sources.create({
				kind: "local_file",
				name: "pausable",
				config: { path: dir },
				scopes: ["source:local:sales"],
			});
			await sources.sync(source.id);
			const ontology = new OntologyService({ db: fx.db });
			ontology.rebuild();
			expect(
				ontology
					.search({}, ["source:local:sales"])
					.some((e) => e.name === "Acme"),
			).toBe(true);
			const before = ontology.version(null);

			sources.setStatus(source.id, "paused");
			const after = new OntologyService({ db: fx.db });
			expect(
				after.search({}, ["source:local:sales"]).some((e) => e.name === "Acme"),
			).toBe(false);
			expect(after.version(null).version).not.toBe(before.version);

			sources.setStatus(source.id, "active");
			expect(
				new OntologyService({ db: fx.db })
					.search({}, ["source:local:sales"])
					.some((e) => e.name === "Acme"),
			).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
			fx.close();
		}
	});
	test("deleted documents invalidate their ontology evidence", async () => {
		const fx = createHarness();
		const dir = mkdtempSync(join(tmpdir(), "ctxmoor-invalidate-"));
		try {
			const file = join(dir, "entities.json");
			writeFileSync(
				file,
				JSON.stringify({
					entities: [{ type: "organization", name: "Stale Co" }],
				}),
			);
			const sources = new SourceService({ db: fx.db });
			const source = sources.create({
				kind: "local_file",
				name: "invalidating",
				config: { path: dir },
				scopes: ["source:local:sales"],
			});
			await sources.sync(source.id);
			new OntologyService({ db: fx.db }).rebuild();
			expect(
				new OntologyService({ db: fx.db })
					.search({}, ["source:local:sales"])
					.some((e) => e.name === "Stale Co"),
			).toBe(true);

			rmSync(file);
			const report = await sources.sync(source.id);
			expect(report.removed).toBe(1);
			expect(
				new OntologyService({ db: fx.db })
					.search({}, ["source:local:sales"])
					.some((e) => e.name === "Stale Co"),
			).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
			fx.close();
		}
	});

	test("business ontology survives rebuilds and validates relation types", () => {
		const fx = createHarness();
		try {
			const model = new OntologyService({ db: fx.db }).businessModel();
			expect(model.entityTypes.some((entry) => entry.type === "account")).toBe(
				true,
			);
			const ontology = new OntologyService({ db: fx.db });
			const before = ontology.version(null);
			const account = ontology.createBusinessEntity({
				type: "account",
				name: "Acme 集团",
				aliasMatches: [
					{ name: "Acme", matchType: "close" },
					{ name: "艾克米", matchType: "exact" },
				],
				attributes: { industry: "制造" },
				scopes: ["source:crm:account"],
			});
			const contact = ontology.createBusinessEntity({
				type: "contact",
				name: "张三",
				aliases: ["小张"],
			});
			expect(account.origin).toBe("manual");
			expect(account.evidenceRef?.startsWith("manual:")).toBe(true);
			expect(account.aliases).toEqual(["Acme", "艾克米"]);
			expect(account.aliasMatches).toEqual([
				{ name: "Acme", matchType: "close" },
				{ name: "艾克米", matchType: "exact" },
			]);
			expect(contact.aliasMatches).toEqual([
				{ name: "小张", matchType: "exact" },
			]);

			// An explicit alias match overrides the stored type for the same name.
			const updated = ontology.createBusinessEntity({
				type: "account",
				name: "Acme 集团",
				aliasMatches: [{ name: "Acme", matchType: "exact" }],
			});
			expect(updated.aliasMatches).toEqual([
				{ name: "Acme", matchType: "exact" },
				{ name: "艾克米", matchType: "exact" },
			]);

			const relation = ontology.createBusinessRelation({
				type: "has_contact",
				from: account.id,
				to: contact.id,
			});
			expect(relation.origin).toBe("manual");
			expect(() =>
				ontology.createBusinessRelation({
					type: "has_contact",
					from: account.id,
					to: account.id,
				}),
			).toThrow("INVALID_INPUT");
			expect(() =>
				ontology.createBusinessEntity({ type: "starship", name: "NCC-1701" }),
			).toThrow("INVALID_INPUT");

			const graph = ontology.businessList();
			expect(graph.entities).toHaveLength(2);
			expect(graph.relations).toHaveLength(1);
			expect(ontology.stats().businessEntities).toBe(2);

			// Rebuild deletes auto rows only; manual business rows stay.
			const report = ontology.rebuild();
			expect(report.errors).toEqual([]);
			expect(
				new OntologyService({ db: fx.db })
					.businessList()
					.entities.map((entity) => entity.name)
					.sort(),
			).toEqual(["Acme 集团", "张三"].sort());
			expect(
				new OntologyService({ db: fx.db }).businessList().relations,
			).toHaveLength(1);
			expect(ontology.version(null).version).not.toBe(before.version);

			ontology.deleteBusinessEntity(contact.id);
			expect(ontology.businessList().entities).toHaveLength(1);
			expect(ontology.businessList().relations).toHaveLength(0);
		} finally {
			fx.close();
		}
	});
});

describe("action approvals", () => {
	test("lists pending requests and records a single owner decision", () => {
		const fx = createHarness();
		try {
			const action = createActionRequest(
				fx.db,
				{
					agentId: QODER,
					actionType: "delete.record",
					target: "crm:acme",
					approval: "auto",
				},
				fx.clock.now,
			);
			expect(action.status).toBe("pending");
			expect(listActionRequests(fx.db, { status: "pending" })).toHaveLength(1);

			const decided = decideActionRequest(
				fx.db,
				action.id,
				"approved",
				"owner",
				fx.clock.now,
			);
			expect(decided.status).toBe("approved");
			expect(decided.decidedBy).toBe("owner");
			expect(listActionRequests(fx.db, { status: "pending" })).toHaveLength(0);
			expect(() =>
				decideActionRequest(fx.db, action.id, "denied", "owner"),
			).toThrow(/only pending/);
		} finally {
			fx.close();
		}
	});
});

describe("audit export", () => {
	test("packages audit rows with their evidence and a schema version", () => {
		const fx = createHarness();
		try {
			const record = fx.services.audit.record({
				traceId: "trace_01ARZ3NDEKTSV4RRFFQ69G5F10",
				actor: QODER,
				kind: "call",
				result: "ok",
				ref: "action.request:demo",
			});
			const exported = fx.services.audit.exportSnapshot();
			expect(exported.schemaVersion).toBe(1);
			expect(exported.audit).toHaveLength(1);
			expect(exported.evidence.map((item) => item.id)).toContain(
				record.evidenceId,
			);
		} finally {
			fx.close();
		}
	});
});

describe("digital twins", () => {
	test("twin narrows the pack and denies agents without grants", () => {
		const fx = createHarness();
		try {
			const pack = fx.services.compiler.create({
				task: "review",
				scopes: ["mcp:github"],
				grantIds: [GRANT],
			});
			fx.services.compiler.preview(pack.id);
			fx.services.compiler.activate(pack.id);

			const twin = fx.services.twins.create({
				name: "github-reviewer",
				persona: "You review issues read-only.",
				packId: pack.id,
				scopes: ["mcp:github:read"],
				grantIds: [GRANT],
			});
			const resolved = fx.services.twins.resolve("github-reviewer", QODER);
			expect(resolved.scopes).toEqual(["mcp:github:read"]);
			expect(resolved.grantIds).toEqual([GRANT]);
			expect(fx.services.twins.resolve(twin.id, QODER).twin.persona).toContain(
				"read-only",
			);
			expect(() =>
				fx.services.twins.resolve(twin.id, "agent_missing"),
			).toThrow();
		} finally {
			fx.close();
		}
	});

	test("lease tokens carry the twin scope ceiling and resolve by token", () => {
		const fx = createHarness();
		try {
			const pack = fx.services.compiler.create({
				task: "review",
				scopes: ["mcp:github"],
				grantIds: [GRANT],
			});
			fx.services.compiler.preview(pack.id);
			fx.services.compiler.activate(pack.id);
			const issued = fx.services.leases.issue({
				packId: pack.id,
				agentId: QODER,
				grantIds: [GRANT],
				scopes: ["mcp:github:read"],
			});
			expect(JSON.parse(issued.lease.scopesJson)).toEqual(["mcp:github:read"]);
			const usable = fx.services.leases.assertUsableByToken(
				issued.token,
				QODER,
			);
			expect(usable.scopes).toEqual(["mcp:github:read"]);
			expect(() =>
				fx.services.leases.assertUsableByToken("ctx_lease_deadbeef", QODER),
			).toThrow();
		} finally {
			fx.close();
		}
	});

	test("token budget blocks activation when exceeded", () => {
		const fx = createHarness();
		try {
			const pack = fx.services.compiler.create({
				task: "budget",
				scopes: ["mcp:github"],
				grantIds: [GRANT],
				capabilityRefs: [SKILL],
				tokenBudget: 1,
			});
			const preview = fx.services.compiler.preview(pack.id);
			expect(preview.budgetExceeded).toBe(true);
			expect(preview.allowed).toBe(false);
			expect(() => fx.services.compiler.activate(pack.id)).toThrow(
				/TOKEN_BUDGET|exceeds budget/,
			);
		} finally {
			fx.close();
		}
	});
});

describe("scan onboarding", () => {
	test("registers agents, skills and enabled MCP servers only", () => {
		const fx = createHarness({ withGrants: false });
		try {
			const view = {
				run: {
					id: "scan_test",
					startedAt: 1,
					finishedAt: 2,
					agentsFound: 1,
					skillsFound: 1,
					mcpFound: 2,
					status: "succeeded",
					error: null,
				},
				candidates: [
					{
						kind: "agent",
						name: "Qoder",
						configPath: "/home/.qoder/settings.json",
						configHash: "hash",
						detail: { client: "qoder", version: "1.2.3" },
					},
					{
						kind: "skill",
						name: "quarterly-brief",
						configPath: "/home/.qoder/skills/quarterly-brief/SKILL.md",
						configHash: "hash",
						detail: { client: "qoder", version: "1.0.0", description: "d" },
					},
					{
						kind: "mcp",
						name: "github",
						configPath: "/home/.qoder/settings.json",
						configHash: "hash",
						detail: { client: "qoder", transport: "stdio", command: "gh" },
					},
					{
						kind: "mcp",
						name: "disabled-one",
						configPath: "/home/.qoder/settings.json",
						configHash: "hash",
						detail: { client: "qoder", transport: "http", disabled: true },
					},
				],
				drift: [],
				warnings: [],
				errors: [],
				candidatesAvailable: true,
			} as unknown as ScanResultView;
			const report = onboardScanResult(fx.db, view);
			expect(report).toEqual({ agents: 1, skills: 1, mcp: 1, skipped: 1 });
		} finally {
			fx.close();
		}
	});

	test("selective import registers only picked candidates and stays idempotent", () => {
		const fx = createHarness({ withGrants: false });
		try {
			const view = {
				run: {
					id: "scan_pick",
					startedAt: 1,
					finishedAt: 2,
					agentsFound: 0,
					skillsFound: 1,
					mcpFound: 2,
					status: "succeeded",
					error: null,
				},
				candidates: [
					{
						kind: "skill",
						name: "quarterly-brief",
						configPath: "/home/.qoder/skills/quarterly-brief/SKILL.md",
						configHash: "hash-a",
						detail: {
							client: "qoder",
							skillDir: "/home/.qoder/skills/quarterly-brief",
							version: "1.0.0",
							description: "d",
						},
					},
					{
						kind: "mcp",
						name: "github",
						configPath: "/home/.qoder/settings.json",
						configHash: "hash-b",
						detail: { client: "qoder", transport: "stdio", command: "gh" },
					},
					{
						kind: "mcp",
						name: "disabled-one",
						configPath: "/home/.qoder/settings.json",
						configHash: "hash-c",
						detail: { client: "qoder", transport: "http", disabled: true },
					},
				],
				drift: [],
				warnings: [],
				errors: [],
				candidatesAvailable: true,
			} as unknown as ScanResultView;

			const picked = importScanCandidates(fx.db, view, [
				{
					kind: "skill",
					client: "qoder",
					name: "quarterly-brief",
					configPath: "/home/.qoder/skills/quarterly-brief/SKILL.md",
				},
				{
					kind: "mcp",
					client: "qoder",
					name: "disabled-one",
					configPath: "/home/.qoder/settings.json",
				},
			]);
			expect(picked.imported.skills).toEqual(["quarterly-brief"]);
			expect(picked.imported.mcp).toEqual([]);
			expect(picked.skipped).toEqual(["disabled-one：配置中标记为禁用"]);
			expect(picked.errors).toEqual([]);

			const again = importScanCandidates(fx.db, view, [
				{
					kind: "skill",
					client: "qoder",
					name: "quarterly-brief",
					configPath: "/home/.qoder/skills/quarterly-brief/SKILL.md",
				},
			]);
			// Same content re-import merges provenance instead of duplicating.
			expect(again.imported.skills).toEqual(["quarterly-brief"]);
			expect(again.skipped).toEqual([]);
			expect(
				fx.db
					.select()
					.from(skillPacks)
					.all()
					.filter((row) => row.name === "quarterly-brief").length,
			).toBe(1);

			const missing = importScanCandidates(fx.db, view, [
				{
					kind: "mcp",
					client: "codex",
					name: "github",
					configPath: "/home/.codex/config.toml",
				},
			]);
			expect(missing.errors).toHaveLength(1);
		} finally {
			fx.close();
		}
	});

	test("deprecated capabilities can be activated again", () => {
		const fx = createHarness({ withGrants: false });
		try {
			const view = {
				run: {
					id: "scan_toggle",
					startedAt: 1,
					finishedAt: 2,
					agentsFound: 0,
					skillsFound: 1,
					mcpFound: 0,
					status: "succeeded",
					error: null,
				},
				candidates: [
					{
						kind: "skill",
						name: "toggle-me",
						configPath: "/home/.qoder/skills/toggle-me/SKILL.md",
						configHash: "hash-d",
						detail: {
							client: "qoder",
							skillDir: "/home/.qoder/skills/toggle-me",
							version: "0.0.0",
						},
					},
				],
				drift: [],
				warnings: [],
				errors: [],
				candidatesAvailable: true,
			} as unknown as ScanResultView;
			importScanCandidates(fx.db, view, [
				{
					kind: "skill",
					client: "qoder",
					name: "toggle-me",
					configPath: "/home/.qoder/skills/toggle-me/SKILL.md",
				},
			]);
			const skill = listCapabilities(fx.db).find(
				(item) => item.type === "skill" && item.name === "toggle-me",
			);
			expect(skill?.status).toBe("active");
			if (!skill) {
				throw new Error("skill not imported");
			}
			expect(deprecateCapability(fx.db, "skill", skill.id).status).toBe(
				"deprecated",
			);
			expect(activateCapability(fx.db, "skill", skill.id).status).toBe(
				"active",
			);
		} finally {
			fx.close();
		}
	});
});
