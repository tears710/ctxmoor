import { afterEach, describe, expect, test } from "bun:test";
import type { GrantMode, ScanCandidate } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import {
	activationEvidence,
	agentClients,
	agentGrants,
	auditEvents,
	credentialBindings,
	mcpServers,
	scanRuns,
	skillPacks,
} from "../src/db/schema";
import { MemoryScanStore, ScanService } from "../src/scanner/service";
import { buildConsoleSnapshot } from "../src/services/console-snapshot";
import { SourceService } from "../src/services/source-service";
import {
	CODEX,
	createHarness,
	GRANT,
	type Harness,
	QODER,
	SERVER,
	SKILL,
	START,
} from "./fixtures/ctx5";

const DAY_MS = 86_400_000;
const CREDENTIAL = "cred_01ARZ3NDEKTSV4RRFFQ69G5F07";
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

function snapshot(h: Harness, scan?: ScanService) {
	return buildConsoleSnapshot(h.db, {
		services: h.services,
		now: h.clock.now,
		...(scan ? { scan } : {}),
	});
}

function addGrant(
	h: Harness,
	input: {
		id: string;
		agentId?: string;
		capabilityType?: "skill" | "mcp" | "credential" | "source";
		capabilityId: string;
		mode?: GrantMode;
		scopes?: string[];
		expiresAt?: number | null;
		status?: "pending" | "active" | "expired" | "revoked";
	},
) {
	h.db
		.insert(agentGrants)
		.values({
			id: input.id,
			agentId: input.agentId ?? QODER,
			capabilityType: input.capabilityType ?? "skill",
			capabilityId: input.capabilityId,
			mode: input.mode ?? "allow",
			scopesJson: JSON.stringify(input.scopes ?? ["skill:weekly-brief"]),
			expiresAt: input.expiresAt ?? null,
			status: input.status ?? "active",
			version: 1,
			createdAt: START,
			updatedAt: START,
		})
		.run();
}

function addAudit(h: Harness, id: string, result: string, occurredAt: number) {
	h.db
		.insert(auditEvents)
		.values({
			id,
			requestId: null,
			actor: QODER,
			policyJson: "{}",
			evidenceRef: null,
			result,
			traceId: `trace_${id}`,
			occurredAt,
			createdAt: occurredAt,
			updatedAt: occurredAt,
		})
		.run();
}

function addEvidence(
	h: Harness,
	id: string,
	packId: string | null,
	occurredAt: number,
) {
	h.db
		.insert(activationEvidence)
		.values({
			id,
			traceId: `trace_${id}`,
			packId,
			leaseId: null,
			kind: "cite",
			ref: null,
			result: "ok",
			occurredAt,
			createdAt: occurredAt,
			updatedAt: occurredAt,
		})
		.run();
}

function addCredential(h: Harness) {
	h.db
		.insert(credentialBindings)
		.values({
			id: CREDENTIAL,
			provider: "github",
			keychainService: "ctxmoor",
			keychainAccount: "owner",
			handlePrefix: "ctx_live_",
			scopesJson: JSON.stringify(["credential:github:read"]),
			ttlSeconds: 3600,
			rotationDueAt: null,
			status: "active",
			createdAt: START,
			updatedAt: START,
		})
		.run();
}

function addScanRun(h: Harness, id: string, startedAt: number) {
	h.db
		.insert(scanRuns)
		.values({
			id,
			startedAt,
			finishedAt: startedAt + 10,
			agentsFound: 1,
			skillsFound: 0,
			mcpFound: 0,
			status: "succeeded",
			error: null,
			createdAt: startedAt,
			updatedAt: startedAt,
		})
		.run();
}

const CANDIDATE: ScanCandidate = {
	kind: "agent",
	name: "Qoder",
	configPath: null,
	configHash: null,
	detail: {},
};

function scanWithStore(h: Harness, store: MemoryScanStore): ScanService {
	return new ScanService({
		db: h.db,
		adapters: [],
		store,
		now: h.clock.now,
	});
}

function putRun(
	store: MemoryScanStore,
	id: string,
	status: "running" | "succeeded",
	candidates: ScanCandidate[],
) {
	store.put({
		id,
		startedAt: START,
		finishedAt: status === "running" ? null : START + 10,
		status,
		error: null,
		counts: { agents: candidates.length, skills: 0, mcp: 0 },
		clients: new Map(),
		candidates,
		warnings: [],
		errors: [],
		drift: [],
	});
}

describe("console snapshot scan projection", () => {
	test("falls back to the empty scan placeholder when nothing was scanned", () => {
		const h = harness();
		const view = snapshot(h, scanWithStore(h, new MemoryScanStore()));
		expect(view.scan).toEqual({
			id: "scan_none",
			startedAt: 0,
			finishedAt: null,
			agentsFound: 0,
			skillsFound: 0,
			mcpFound: 0,
			status: "succeeded",
			error: null,
		});
		expect(view.candidates).toEqual([]);
	});

	test("returns candidates from the newest finished run", () => {
		const h = harness();
		addScanRun(h, "scan_old", START - DAY_MS);
		addScanRun(h, "scan_new", START);
		const store = new MemoryScanStore();
		putRun(store, "scan_new", "succeeded", [CANDIDATE]);
		const view = snapshot(h, scanWithStore(h, store));
		expect(view.scan.id).toBe("scan_new");
		expect(view.scan.status).toBe("succeeded");
		expect(view.candidates).toEqual([CANDIDATE]);
	});

	test("shows no candidates while a run is still in flight", () => {
		const h = harness();
		addScanRun(h, "scan_live", START);
		const store = new MemoryScanStore();
		putRun(store, "scan_live", "running", [CANDIDATE]);
		const view = snapshot(h, scanWithStore(h, store));
		expect(view.scan.id).toBe("scan_live");
		expect(view.candidates).toEqual([]);
	});

	test("shows no candidates after a restart evicted the in-memory run", () => {
		const h = harness();
		addScanRun(h, "scan_evicted", START);
		const view = snapshot(h, scanWithStore(h, new MemoryScanStore()));
		expect(view.scan.id).toBe("scan_evicted");
		expect(view.candidates).toEqual([]);
	});

	test("shows no candidates when no scan service is wired in", () => {
		const h = harness();
		addScanRun(h, "scan_noservice", START);
		expect(snapshot(h).candidates).toEqual([]);
	});
});

describe("console snapshot capability projection", () => {
	test("never exposes the stored agent API key hash", () => {
		const h = harness();
		h.db
			.update(agentClients)
			.set({ apiKeyHash: "sha256:super-secret" })
			.where(eq(agentClients.id, QODER))
			.run();
		const view = snapshot(h);
		const qoder = view.agents.find((agent) => agent.id === QODER);
		expect(qoder?.apiKeyHash).toBeNull();
		expect(qoder?.name).toBe("Qoder");
		expect(view.agents).toHaveLength(2);
		expect(view.agents.every((agent) => agent.apiKeyHash === null)).toBe(true);
	});

	test("describes skills, MCP servers and credentials in capabilityMeta", () => {
		const h = harness();
		addCredential(h);
		const view = snapshot(h);
		expect(view.capabilityMeta[SKILL]).toEqual({
			description: "",
			evalScore: null,
			lastUsed: "—",
		});
		expect(view.capabilityMeta[SERVER]).toEqual({
			description: "stdio · 1 tools",
			evalScore: null,
			lastUsed: "—",
		});
		expect(view.capabilityMeta[CREDENTIAL]).toEqual({
			description: "钥匙串托管 · github",
			evalScore: null,
			lastUsed: "—",
		});
		expect(view.credentials[0]?.handlePrefix).toBe("ctx_live_");
	});

	test("uses the skill manifest description when present", () => {
		const h = harness();
		h.db
			.update(skillPacks)
			.set({
				manifestJson: JSON.stringify({
					name: "weekly-brief",
					description: "每周简报",
				}),
			})
			.where(eq(skillPacks.id, SKILL))
			.run();
		expect(snapshot(h).capabilityMeta[SKILL]?.description).toBe("每周简报");
	});

	test("drops MCP tool entries without a string name", () => {
		const h = harness();
		h.db
			.update(mcpServers)
			.set({
				toolsJson: JSON.stringify([
					{ name: "list_issues" },
					null,
					{ nope: 1 },
					"string",
					{ name: 5 },
				]),
			})
			.where(eq(mcpServers.id, SERVER))
			.run();
		const view = snapshot(h);
		expect(view.mcpServers[0]?.tools).toEqual([{ name: "list_issues" }]);
		expect(view.capabilityMeta[SERVER]?.description).toBe("stdio · 1 tools");
	});
});

describe("console snapshot grant diff", () => {
	test("keeps active grants, resolves display names and maps risk by mode", () => {
		const h = harness();
		addGrant(h, {
			id: "grant_draft",
			capabilityId: SKILL,
			mode: "draft",
			expiresAt: START + 90_000,
		});
		addGrant(h, {
			id: "grant_deny",
			agentId: CODEX,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "deny",
			scopes: [],
		});
		addGrant(h, {
			id: "grant_readonly",
			capabilityType: "credential",
			capabilityId: CREDENTIAL,
			mode: "readonly",
			scopes: ["credential:github:read"],
			expiresAt: START - 1_000,
		});
		addGrant(h, {
			id: "grant_revoked",
			capabilityId: SKILL,
			status: "revoked",
		});
		addGrant(h, {
			id: "grant_unknown",
			capabilityId: "skill_missing",
			mode: "allow",
		});

		const view = snapshot(h);
		expect(view.grantDiff).toHaveLength(5);
		expect(view.grants).toHaveLength(6);

		expect(view.grantDiff.find((row) => row.capability === "github")).toEqual({
			agent: "Qoder",
			capability: "github",
			mode: "allow",
			scopes: ["mcp:github:read", "mcp:github:write"],
			ttlSeconds: null,
			risk: "low",
		});
		expect(
			view.grantDiff.find((row) => row.capability === "weekly-brief"),
		).toEqual({
			agent: "Qoder",
			capability: "weekly-brief",
			mode: "draft",
			scopes: ["skill:weekly-brief"],
			ttlSeconds: 90,
			risk: "medium",
		});
		const deny = view.grantDiff.find((row) => row.mode === "deny");
		expect(deny?.agent).toBe("Codex");
		expect(deny?.risk).toBe("high");
		const expired = view.grantDiff.find((row) => row.mode === "readonly");
		expect(expired?.ttlSeconds).toBe(0);
		expect(expired?.risk).toBe("low");
		const unknown = view.grantDiff.find(
			(row) => row.capability === "skill_missing",
		);
		expect(unknown?.agent).toBe("Qoder");
		expect(
			view.grantDiff.some((row) => row.capability === "grant_revoked"),
		).toBe(false);
	});
});

describe("console snapshot cockpit stats", () => {
	test("counts only the current local day and rounds the pass rate", () => {
		const h = harness();
		const pack = h.services.compiler.create({
			task: "活跃包",
			scopes: ["mcp:github"],
			grantIds: [GRANT],
			capabilityRefs: [SERVER],
		});
		h.services.compiler.preview(pack.id);
		h.services.compiler.activate(pack.id);
		h.services.compiler.create({
			task: "草稿包",
			scopes: ["mcp:github"],
			grantIds: [GRANT],
		});

		addAudit(h, "audit_ok1", "ok", START);
		addAudit(h, "audit_ok2", "ok", START - 1_000);
		addAudit(h, "audit_denied", "denied", START - 2_000);
		addAudit(h, "audit_error", "error", START - 3_000);
		addAudit(h, "audit_yesterday", "ok", START - DAY_MS);
		addEvidence(h, "ev_today1", pack.id, START);
		addEvidence(h, "ev_today2", pack.id, START - 1_000);
		addEvidence(h, "ev_yesterday", pack.id, START - DAY_MS);

		expect(snapshot(h).stats).toEqual({
			agents: 2,
			activePacks: 1,
			callsToday: 3,
			deniesToday: 1,
			passRate: 66.7,
			evidenceToday: 2,
		});
	});

	test("reports a zero pass rate when nothing was called today", () => {
		const h = harness();
		addAudit(h, "audit_old", "ok", START - DAY_MS);
		expect(snapshot(h).stats).toEqual({
			agents: 2,
			activePacks: 0,
			callsToday: 0,
			deniesToday: 0,
			passRate: 0,
			evidenceToday: 0,
		});
	});

	test("orders audit events newest first", () => {
		const h = harness();
		addAudit(h, "audit_old", "ok", START - DAY_MS);
		addAudit(h, "audit_new", "denied", START);
		expect(snapshot(h).audit.map((event) => event.id)).toEqual([
			"audit_new",
			"audit_old",
		]);
	});
});

describe("console snapshot pack previews", () => {
	test("projects allowed tool mounts, evidence count and grant input", () => {
		const h = harness();
		const pack = h.services.compiler.create({
			task: "周会准备",
			scopes: ["mcp:github"],
			grantIds: [GRANT],
			capabilityRefs: [SERVER, SKILL],
		});
		addEvidence(h, "ev_pack1", pack.id, START);
		addEvidence(h, "ev_pack2", pack.id, START);
		addEvidence(h, "ev_other", null, START);

		const preview = snapshot(h).packPreviews[pack.id];
		expect(preview?.mounts).toEqual([
			{ kind: "tool", label: "MCP 工具 · 授信", detail: "list_issues" },
			{ kind: "policy", label: "动作策略", detail: "mcp:github" },
		]);
		expect(preview?.sources).toEqual(["github"]);
		expect(preview?.evidenceCount).toBe(2);
		expect(preview?.grantInput).toEqual({
			packScopes: ["mcp:github"],
			capabilityGrant: {
				mode: "allow",
				scopes: ["mcp:github:read"],
				expiresAt: null,
				status: "active",
			},
			toolGrant: {
				mode: "readonly",
				scopes: ["mcp:github:read"],
				expiresAt: null,
				status: "active",
			},
			credentialScope: ["mcp:github:read"],
			actionPolicy: { scopes: ["mcp:github"] },
		});
	});

	test("labels an allowed skill mount and falls back to deny with no grants", () => {
		const h = harness();
		addGrant(h, {
			id: "grant_skill",
			capabilityId: SKILL,
			mode: "allow",
			scopes: ["skill:weekly-brief"],
		});
		const skilled = h.services.compiler.create({
			task: "技能包",
			scopes: ["skill:weekly-brief"],
			grantIds: ["grant_skill"],
			capabilityRefs: [SKILL],
		});
		const bare = h.services.compiler.create({
			task: "空包",
			scopes: ["mcp:github"],
			grantIds: [],
		});

		const previews = snapshot(h).packPreviews;
		expect(previews[skilled.id]?.mounts).toEqual([
			{
				kind: "skill",
				label: "Skill · 已授权",
				detail: "skill:weekly-brief",
			},
			{ kind: "policy", label: "动作策略", detail: "skill:weekly-brief" },
		]);
		expect(previews[skilled.id]?.grantInput.toolGrant).toBeUndefined();
		expect(previews[skilled.id]?.grantInput.credentialScope).toBeUndefined();
		expect(previews[bare.id]?.mounts).toEqual([
			{ kind: "policy", label: "动作策略", detail: "mcp:github" },
		]);
		expect(previews[bare.id]?.grantInput.capabilityGrant).toEqual({
			mode: "deny",
			scopes: [],
			expiresAt: null,
			status: "active",
		});
		expect(previews[bare.id]?.sources).toEqual([]);
		expect(previews[bare.id]?.evidenceCount).toBe(0);
	});

	test("falls back to a readonly source grant and labels ingested content", () => {
		const h = harness();
		const sources = new SourceService({
			db: h.db,
			sqlite: h.sqlite,
			now: h.clock.now,
		});
		const memory = sources.createManifest({
			kind: "agent_memory",
			name: "工作记忆",
			config: {
				root: "/tmp/memory",
				scope: "user",
				client: "qoder",
				entryCount: 1,
				totalBytes: 1,
				entries: [{ path: "memory.json", bytes: 1, hash: "0".repeat(64) }],
				contentIngested: false,
			},
			scopes: ["source:local:notes"],
		});
		sources.setStatus(memory.id, "active");
		const knowledge = sources.createManifest({
			kind: "agent_knowledge",
			name: "产品知识",
			config: {
				root: "/tmp/knowledge",
				scope: "user",
				client: "qoder",
				entryCount: 2,
				totalBytes: 2,
				entries: [{ path: "doc.md", bytes: 2, hash: "1".repeat(64) }],
				contentIngested: true,
			},
			scopes: ["source:local:notes"],
		});
		sources.setStatus(knowledge.id, "active");
		addGrant(h, {
			id: "grant_source",
			capabilityType: "source",
			capabilityId: memory.id,
			mode: "readonly",
			scopes: ["source:local:notes"],
		});
		addGrant(h, {
			id: "grant_source2",
			capabilityType: "source",
			capabilityId: knowledge.id,
			mode: "readonly",
			scopes: ["source:local:notes"],
		});
		const pack = h.services.compiler.create({
			task: "资料包",
			scopes: ["source:local:notes"],
			grantIds: ["grant_source", "grant_source2"],
			sourceRefs: [memory.id, knowledge.id],
		});

		const preview = snapshot(h).packPreviews[pack.id];
		expect(preview?.mounts).toEqual([
			{ kind: "policy", label: "动作策略", detail: "source:local:notes" },
			{
				kind: "source",
				label: "记忆清单 · 正文未入库",
				detail: "工作记忆 · 1 项 · source:local:notes",
			},
			{
				kind: "source",
				label: "知识 · 内容已收录",
				detail: "产品知识 · 2 项 · source:local:notes",
			},
		]);
		expect(preview?.sources).toEqual(["工作记忆", "产品知识"]);
		expect(preview?.grantInput.capabilityGrant).toEqual({
			mode: "readonly",
			scopes: ["source:local:notes"],
			expiresAt: null,
			status: "active",
		});
		expect(preview?.grantInput.toolGrant).toBeUndefined();
	});
});
