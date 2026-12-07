import type {
	ActionRequest,
	ActivationEvidence,
	AgentClient,
	AgentGrant,
	AuditEvent,
	ContextPack,
	CredentialBinding,
	GrantMode,
	McpServer,
	RuntimeLease,
	ScanCandidate,
	ScanRun,
	Scope,
	SkillPack,
} from "@ctxmoor/core";
import { desc, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseArray, parseObject, parseStringArray } from "../db/json";
import {
	actionRequests,
	activationEvidence,
	agentClients,
	agentGrants,
	auditEvents,
	contextPacks,
	credentialBindings,
	mcpServers,
	runtimeLeases,
	scanRuns,
	skillPacks,
} from "../db/schema";
import type { ScanService } from "../scanner/service";
import { listCapabilities } from "./capability-registry";
import type { Services } from "./index";

/**
 * Read-only projection the `/context/*` console renders. It mirrors the shape
 * the screens were built against (spec §10) but every value comes from the DB;
 * nothing here writes, previews a pack, or exposes credential material.
 */

export interface CapabilityMetaView {
	description: string;
	evalScore: number | null;
	lastUsed: string;
}

export interface PackMountView {
	kind: "skill" | "tool" | "credential" | "policy" | "source";
	label: string;
	detail: string;
}

export interface PackPreviewView {
	mounts: PackMountView[];
	sources: string[];
	evidenceCount: number;
	grantInput: {
		packScopes: Scope[];
		capabilityGrant: {
			mode: GrantMode;
			scopes: Scope[];
			expiresAt: number | null;
			status: "pending" | "active" | "expired" | "revoked";
		};
		toolGrant?: {
			mode: GrantMode;
			scopes: Scope[];
			expiresAt: number | null;
			status: "pending" | "active" | "expired" | "revoked";
		};
		credentialScope?: Scope[];
		actionPolicy: { scopes: Scope[] };
	};
}

export interface GrantDiffRowView {
	agent: string;
	capability: string;
	mode: GrantMode;
	scopes: Scope[];
	ttlSeconds: number | null;
	risk: "low" | "medium" | "high";
}

export interface CockpitStatsView {
	agents: number;
	activePacks: number;
	callsToday: number;
	deniesToday: number;
	passRate: number;
	evidenceToday: number;
}

export interface ContextSnapshot {
	scan: ScanRun;
	candidates: ScanCandidate[];
	agents: AgentClient[];
	skills: SkillPack[];
	mcpServers: McpServer[];
	credentials: CredentialBinding[];
	grants: AgentGrant[];
	packs: ContextPack[];
	leases: RuntimeLease[];
	evidence: ActivationEvidence[];
	actions: ActionRequest[];
	audit: AuditEvent[];
	capabilityMeta: Record<string, CapabilityMetaView>;
	packPreviews: Record<string, PackPreviewView>;
	grantDiff: GrantDiffRowView[];
	stats: CockpitStatsView;
}

export interface ConsoleSnapshotOptions {
	scan?: ScanService;
	services: Services;
	now?: () => number;
}

const EMPTY_SCAN: ScanRun = {
	id: "scan_none",
	startedAt: 0,
	finishedAt: null,
	agentsFound: 0,
	skillsFound: 0,
	mcpFound: 0,
	status: "succeeded",
	error: null,
};

const RISK_BY_MODE: Record<GrantMode, GrantDiffRowView["risk"]> = {
	allow: "low",
	readonly: "low",
	draft: "medium",
	deny: "high",
};

function latestScan(db: DaemonDatabase): ScanRun {
	const row = db
		.select()
		.from(scanRuns)
		.orderBy(desc(scanRuns.startedAt))
		.limit(1)
		.get();
	if (!row) {
		return EMPTY_SCAN;
	}
	return {
		id: row.id,
		startedAt: row.startedAt,
		finishedAt: row.finishedAt,
		agentsFound: row.agentsFound,
		skillsFound: row.skillsFound,
		mcpFound: row.mcpFound,
		status: row.status,
		error: row.error,
	};
}

function scanCandidates(
	scan: ScanService | undefined,
	latest: ScanRun,
): ScanCandidate[] {
	if (!scan || latest.id === EMPTY_SCAN.id) {
		return [];
	}
	try {
		const result = scan.result(latest.id);
		return result?.candidates ?? [];
	} catch {
		// Running or restart-evicted runs simply have no candidates to show.
		return [];
	}
}

function skillRowToDto(row: typeof skillPacks.$inferSelect): SkillPack {
	return {
		id: row.id,
		name: row.name,
		version: row.version,
		sourcePath: row.sourcePath,
		manifest: parseObject(row.manifestJson),
		compatibleAgents: parseStringArray(row.compatibleAgentsJson),
		evalStatus: row.evalStatus,
		status: row.status,
	};
}

function mcpRowToDto(row: typeof mcpServers.$inferSelect): McpServer {
	const tools = parseArray(row.toolsJson).filter(
		(tool): tool is { name: string } =>
			tool !== null &&
			typeof tool === "object" &&
			typeof (tool as { name?: unknown }).name === "string",
	);
	return {
		id: row.id,
		name: row.name,
		version: row.version,
		transport: row.transport,
		endpoint: row.endpoint,
		command: row.commandJson ? parseObject(row.commandJson) : null,
		tools: tools as McpServer["tools"],
		health: row.health,
		credentialId: row.credentialId,
		ownerAgentId: row.ownerAgentId,
		status: row.status,
	};
}

function credentialRowToDto(
	row: typeof credentialBindings.$inferSelect,
): CredentialBinding {
	return {
		id: row.id,
		provider: row.provider,
		keychainService: row.keychainService,
		keychainAccount: row.keychainAccount,
		handlePrefix: row.handlePrefix,
		scopes: parseStringArray(row.scopesJson) as Scope[],
		ttlSeconds: row.ttlSeconds,
		rotationDueAt: row.rotationDueAt,
		status: row.status,
	};
}

function packRowToDto(row: typeof contextPacks.$inferSelect): ContextPack {
	return {
		id: row.id,
		task: row.task,
		persona: row.persona,
		templateId: row.templateId,
		scopes: parseStringArray(row.scopesJson) as Scope[],
		capabilityRefs: parseStringArray(row.capabilityRefsJson),
		grantIds: parseStringArray(row.grantIdsJson),
		policy: parseObject(row.policyJson),
		ttlSeconds: row.ttlSeconds,
		tokenBudget: row.tokenBudget,
		status: row.status,
	};
}

function nameLookup(
	agents: AgentClient[],
	skills: SkillPack[],
	servers: McpServer[],
	credentials: CredentialBinding[],
): (type: string, id: string) => string {
	const names = new Map<string, string>();
	for (const skill of skills) {
		names.set(`skill:${skill.id}`, skill.name);
	}
	for (const server of servers) {
		names.set(`mcp:${server.id}`, server.name);
	}
	for (const credential of credentials) {
		names.set(`credential:${credential.id}`, credential.provider);
	}
	for (const agent of agents) {
		names.set(`agent:${agent.id}`, agent.name);
	}
	return (type, id) => names.get(`${type}:${id}`) ?? id;
}

function buildPackPreviews(
	db: DaemonDatabase,
	services: Services,
	packs: ContextPack[],
): Record<string, PackPreviewView> {
	const previews: Record<string, PackPreviewView> = {};
	const names = new Map(
		listCapabilities(db).map((capability) => [capability.id, capability.name]),
	);
	for (const pack of packs) {
		const row = db
			.select()
			.from(contextPacks)
			.where(eq(contextPacks.id, pack.id))
			.get();
		if (!row) {
			continue;
		}
		const summary = services.compiler.summaryOf(row);
		const allowed = summary.capabilities.filter(
			(capability) => capability.allowed,
		);
		const first = allowed[0];
		const firstTool = first?.tools.find((tool) => tool.allowed);
		const mounts: PackMountView[] = allowed.map((capability) => {
			if (capability.capabilityType === "skill") {
				return {
					kind: "skill",
					label: "Skill · 已授权",
					detail: capability.scopes.join(" · "),
				};
			}
			if (capability.capabilityType === "mcp") {
				const tools = capability.tools
					.filter((tool) => tool.allowed)
					.map((tool) => tool.toolName);
				return {
					kind: "tool",
					label: "MCP 工具 · 授信",
					detail:
						tools.length > 0
							? tools.join(" · ")
							: capability.scopes.join(" · "),
				};
			}
			return {
				kind: "credential",
				label: "凭据句柄 · 不暴露明文",
				detail: capability.scopes.join(" · "),
			};
		});
		mounts.push({
			kind: "policy",
			label: "动作策略",
			detail: pack.scopes.length > 0 ? pack.scopes.join(" · ") : "未设置 scope",
		});
		const allowedSources = summary.sources.filter((source) => source.allowed);
		for (const source of allowedSources) {
			const base = source.kind === "agent_memory" ? "记忆" : "知识";
			mounts.push({
				kind: "source",
				label: source.contentIngested
					? `${base} · 内容已收录`
					: `${base}清单 · 正文未入库`,
				detail: `${source.name} · ${source.entryCount} 项 · ${source.scopes.join(" · ")}`,
			});
		}
		const evidenceCount = db
			.select()
			.from(activationEvidence)
			.where(eq(activationEvidence.packId, pack.id))
			.all().length;
		previews[pack.id] = {
			mounts,
			sources: [
				...allowed.map(
					(capability) =>
						names.get(capability.capabilityId) ?? capability.capabilityId,
				),
				...allowedSources.map((source) => source.name),
			],
			evidenceCount,
			grantInput: {
				packScopes: pack.scopes,
				capabilityGrant: first
					? {
							mode: first.mode ?? "deny",
							scopes: first.scopes,
							expiresAt: null,
							status: first.status ?? "active",
						}
					: allowedSources[0]
						? {
								mode: "readonly",
								scopes: allowedSources[0].scopes,
								expiresAt: null,
								status: "active",
							}
						: { mode: "deny", scopes: [], expiresAt: null, status: "active" },
				toolGrant: firstTool
					? {
							mode: firstTool.mode,
							scopes: firstTool.scopes,
							expiresAt: null,
							status: "active",
						}
					: undefined,
				credentialScope: firstTool?.scopes.length
					? firstTool.scopes
					: undefined,
				actionPolicy: { scopes: pack.scopes },
			},
		};
	}
	return previews;
}

export function buildConsoleSnapshot(
	db: DaemonDatabase,
	options: ConsoleSnapshotOptions,
): ContextSnapshot {
	const now = options.now ?? Date.now;
	const scan = latestScan(db);
	const agentRows = db.select().from(agentClients).all();
	const skillRows = db.select().from(skillPacks).all();
	const mcpRows = db.select().from(mcpServers).all();
	const credentialRows = db.select().from(credentialBindings).all();

	const agents: AgentClient[] = agentRows.map((row) => ({
		id: row.id,
		kind: row.kind,
		name: row.name,
		version: row.version,
		configPath: row.configPath,
		// The hash never leaves the daemon; the console only needs presence.
		apiKeyHash: null,
		status: row.status,
		lastSeenAt: row.lastSeenAt,
	}));
	const skills = skillRows.map(skillRowToDto);
	const servers = mcpRows.map(mcpRowToDto);
	const credentials = credentialRows.map(credentialRowToDto);

	const grants: AgentGrant[] = db
		.select()
		.from(agentGrants)
		.all()
		.map((row) => ({
			id: row.id,
			agentId: row.agentId,
			capabilityType: row.capabilityType,
			capabilityId: row.capabilityId,
			mode: row.mode,
			scopes: parseStringArray(row.scopesJson) as Scope[],
			expiresAt: row.expiresAt,
			status: row.status,
			version: row.version,
		}));

	const packs = db.select().from(contextPacks).all().map(packRowToDto);
	const leases: RuntimeLease[] = db
		.select()
		.from(runtimeLeases)
		.all()
		.map((row) => ({
			id: row.id,
			agentId: row.agentId,
			packId: row.packId,
			grantIds: parseStringArray(row.grantIdsJson),
			toolGrantIds: parseStringArray(row.toolGrantIdsJson),
			credentialRefs: parseStringArray(row.credentialRefsJson),
			scopes: parseStringArray(row.scopesJson) as Scope[],
			tokenHash: row.tokenHash,
			expiresAt: row.expiresAt,
			status: row.status,
			usedAt: row.usedAt,
		}));
	const evidence: ActivationEvidence[] = db
		.select()
		.from(activationEvidence)
		.all()
		.map((row) => ({
			id: row.id,
			traceId: row.traceId,
			packId: row.packId,
			leaseId: row.leaseId,
			kind: row.kind,
			ref: row.ref,
			result: row.result,
			occurredAt: row.occurredAt,
		}));
	const actions: ActionRequest[] = db
		.select()
		.from(actionRequests)
		.all()
		.map((row) => ({
			id: row.id,
			agentId: row.agentId,
			actionType: row.actionType,
			target: row.target,
			payload: parseObject(row.payloadJson),
			riskLevel: row.riskLevel,
			status: row.status,
			decidedBy: row.decidedBy,
			decidedAt: row.decidedAt,
			receipt: row.receiptJson ? parseObject(row.receiptJson) : null,
			executedAt: row.executedAt,
			executionError: row.executionError,
		}));
	const audit: AuditEvent[] = db
		.select()
		.from(auditEvents)
		.orderBy(desc(auditEvents.occurredAt))
		.all()
		.map((row) => ({
			id: row.id,
			requestId: row.requestId,
			actor: row.actor,
			policy: parseObject(row.policyJson),
			evidenceRef: row.evidenceRef,
			result: row.result,
			traceId: row.traceId,
			occurredAt: row.occurredAt,
		}));

	const capabilityMeta: Record<string, CapabilityMetaView> = {};
	for (const skill of skills) {
		capabilityMeta[skill.id] = {
			description:
				typeof skill.manifest.description === "string"
					? skill.manifest.description
					: "",
			evalScore: null,
			lastUsed: "—",
		};
	}
	for (const server of servers) {
		capabilityMeta[server.id] = {
			description: `${server.transport} · ${server.tools.length} tools`,
			evalScore: null,
			lastUsed: "—",
		};
	}
	for (const credential of credentials) {
		capabilityMeta[credential.id] = {
			description: `钥匙串托管 · ${credential.provider}`,
			evalScore: null,
			lastUsed: "—",
		};
	}

	const lookup = nameLookup(agents, skills, servers, credentials);
	const packPreviews = buildPackPreviews(db, options.services, packs);
	const grantDiff: GrantDiffRowView[] = grants
		.filter((grant) => grant.status === "active")
		.map((grant) => ({
			agent: lookup("agent", grant.agentId),
			capability: lookup(grant.capabilityType, grant.capabilityId),
			mode: grant.mode,
			scopes: grant.scopes,
			ttlSeconds:
				grant.expiresAt === null
					? null
					: Math.max(0, Math.round((grant.expiresAt - now()) / 1000)),
			risk: RISK_BY_MODE[grant.mode],
		}));

	const dayStart = new Date(now());
	dayStart.setHours(0, 0, 0, 0);
	const today = audit.filter((event) => event.occurredAt >= dayStart.getTime());
	const allowedToday = today.filter((event) => event.result === "ok").length;
	const deniedToday = today.filter((event) => event.result === "denied").length;
	const totalToday = allowedToday + deniedToday;
	const stats: CockpitStatsView = {
		agents: agents.length,
		activePacks: packs.filter((pack) => pack.status === "active").length,
		callsToday: totalToday,
		deniesToday: deniedToday,
		passRate:
			totalToday === 0
				? 0
				: Math.round((allowedToday / totalToday) * 1000) / 10,
		evidenceToday: evidence.filter(
			(event) => event.occurredAt >= dayStart.getTime(),
		).length,
	};

	return {
		scan,
		candidates: scanCandidates(options.scan, scan),
		agents,
		skills,
		mcpServers: servers,
		credentials,
		grants,
		packs,
		leases,
		evidence,
		actions,
		audit,
		capabilityMeta,
		packPreviews,
		grantDiff,
		stats,
	};
}
