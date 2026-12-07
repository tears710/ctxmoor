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
	SkillPack,
} from "@ctxmoor/core";

const NOW = Date.now();
const MINUTE = 60_000;
const at = (minutesAgo: number) => NOW - minutesAgo * MINUTE;

export const AGENT_IDS = {
	qoder: "agent_01JQ4M0A1B2C3D4E5F6G7H8J9K",
	claude: "agent_01JQ4M0B2C3D4E5F6G7H8J9K0M",
	codex: "agent_01JQ4M0C3D4E5F6G7H8J9K0M1N",
} as const;

export const CAPABILITY_IDS = {
	meeting: "skill_01JQ4M1A1B2C3D4E5F6G7H8J9K",
	weekly: "skill_01JQ4M1B2C3D4E5F6G7H8J9K0M",
	contract: "skill_01JQ4M1C3D4E5F6G7H8J9K0M1N",
	research: "skill_01JQ4M1D4E5F6G7H8J9K0M1N2P",
	dingtalk: "mcp_01JQ4M2A1B2C3D4E5F6G7H8J9K",
	crm: "mcp_01JQ4M2B2C3D4E5F6G7H8J9K0M",
	files: "mcp_01JQ4M2C3D4E5F6G7H8J9K0M1N",
	browser: "mcp_01JQ4M2D4E5F6G7H8J9K0M1N2P",
	credDingtalk: "cred_01JQ4M3A1B2C3D4E5F6G7H8J9K",
	credCrm: "cred_01JQ4M3B2C3D4E5F6G7H8J9K0M",
	credSmtp: "cred_01JQ4M3C3D4E5F6G7H8J9K0M1N",
} as const;

export const PACK_IDS = {
	meeting: "pack_01JQ4N1A1B2C3D4E5F6G7H8J9K",
	weekly: "pack_01JQ4N1B2C3D4E5F6G7H8J9K0M",
	briefing: "pack_01JQ4N1C3D4E5F6G7H8J9K0M1N",
	hiring: "pack_01JQ4N1D4E5F6G7H8J9K0M1N2P",
	review: "pack_01JQ4N1E5F6G7H8J9K0M1N2P3Q",
} as const;

export const AGENT_KINDS: Record<string, "qoder" | "claude_code" | "codex"> = {
	qoder: "qoder",
	claude: "claude_code",
	codex: "codex",
};

export interface CapabilityMeta {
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
	/** Inputs to `packages/core` `effectiveGrant` for the preview. */
	grantInput: {
		packScopes: string[];
		capabilityGrant: {
			mode: GrantMode;
			scopes: string[];
			expiresAt?: number | null;
			status?: "pending" | "active" | "expired" | "revoked";
		};
		toolGrant?: {
			mode: GrantMode;
			scopes: string[];
			expiresAt?: number | null;
			status?: "pending" | "active" | "expired" | "revoked";
		};
		credentialScope?: string[];
		actionPolicy: { scopes: string[]; deny?: boolean };
	};
}

export interface GrantDiffRowView {
	agent: string;
	capability: string;
	mode: GrantMode;
	scopes: string[];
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
	capabilityMeta: Record<string, CapabilityMeta>;
	packPreviews: Record<string, PackPreviewView>;
	grantDiff: GrantDiffRowView[];
	stats: CockpitStatsView;
}

const agents: AgentClient[] = [
	{
		id: AGENT_IDS.qoder,
		kind: "qoder",
		name: "Qoder",
		version: "1.7.2",
		configPath: "~/.qoder/settings.json",
		apiKeyHash: null,
		status: "active",
		lastSeenAt: at(2),
	},
	{
		id: AGENT_IDS.claude,
		kind: "claude_code",
		name: "Claude Code",
		version: "0.9.3",
		configPath: "~/.claude.json",
		apiKeyHash: null,
		status: "active",
		lastSeenAt: at(14),
	},
	{
		id: AGENT_IDS.codex,
		kind: "codex",
		name: "Codex",
		version: "0.42.0",
		configPath: "~/.codex/config.toml",
		apiKeyHash: null,
		status: "paused",
		lastSeenAt: at(180),
	},
];

const skills: SkillPack[] = [
	{
		id: CAPABILITY_IDS.meeting,
		name: "客户会议准备",
		version: "3.2",
		sourcePath: "~/.qoder/skills/meeting-prep",
		manifest: { entry: "SKILL.md" },
		compatibleAgents: ["qoder", "claude_code"],
		evalStatus: "passed",
		status: "active",
	},
	{
		id: CAPABILITY_IDS.weekly,
		name: "周报生成",
		version: "2.1",
		sourcePath: "~/.claude/skills/weekly-report",
		manifest: { entry: "SKILL.md" },
		compatibleAgents: ["qoder", "claude_code"],
		evalStatus: "passed",
		status: "active",
	},
	{
		id: CAPABILITY_IDS.contract,
		name: "合同条款审阅",
		version: "1.4",
		sourcePath: "~/.qoder/skills/contract-review",
		manifest: { entry: "SKILL.md" },
		compatibleAgents: ["claude_code"],
		evalStatus: "untested",
		status: "active",
	},
	{
		id: CAPABILITY_IDS.research,
		name: "竞品情报检索",
		version: "0.9",
		sourcePath: "~/.claude/skills/competitive-intel",
		manifest: { entry: "SKILL.md" },
		compatibleAgents: [],
		evalStatus: "untested",
		status: "paused",
	},
];

const mcpServers: McpServer[] = [
	{
		id: CAPABILITY_IDS.dingtalk,
		name: "dingtalk-dws",
		version: "1.0",
		transport: "stdio",
		endpoint: null,
		command: { command: "dws", args: ["mcp"] },
		tools: [
			{ name: "chat.search" },
			{ name: "chat.read" },
			{ name: "contact.read" },
		],
		health: "healthy",
		credentialId: CAPABILITY_IDS.credDingtalk,
		ownerAgentId: AGENT_IDS.qoder,
		status: "active",
	},
	{
		id: CAPABILITY_IDS.crm,
		name: "crm-prod",
		version: "2.4",
		transport: "http",
		endpoint: "http://127.0.0.1:9101/mcp",
		command: null,
		tools: [
			{ name: "customer.search" },
			{ name: "customer.read" },
			{ name: "opportunity.read" },
		],
		health: "healthy",
		credentialId: CAPABILITY_IDS.credCrm,
		ownerAgentId: AGENT_IDS.claude,
		status: "active",
	},
	{
		id: CAPABILITY_IDS.files,
		name: "local-files",
		version: "1.2",
		transport: "stdio",
		endpoint: null,
		command: { command: "ctxmoor-files", args: ["--readonly"] },
		tools: [{ name: "file.search" }, { name: "file.read" }],
		health: "healthy",
		credentialId: null,
		ownerAgentId: AGENT_IDS.claude,
		status: "active",
	},
	{
		id: CAPABILITY_IDS.browser,
		name: "browser-cdp",
		version: "0.6",
		transport: "http",
		endpoint: "http://127.0.0.1:9333/mcp",
		command: null,
		tools: [{ name: "page.open" }, { name: "page.snapshot" }],
		health: "unhealthy",
		credentialId: null,
		ownerAgentId: null,
		status: "active",
	},
];

const credentials: CredentialBinding[] = [
	{
		id: CAPABILITY_IDS.credDingtalk,
		provider: "dingtalk",
		keychainService: "com.ctxmoor.dingtalk",
		keychainAccount: CAPABILITY_IDS.credDingtalk,
		handlePrefix: "ctx_live_",
		scopes: ["chat:read", "contact:read"],
		ttlSeconds: 7200,
		rotationDueAt: at(-10 * 24 * 60),
		status: "active",
	},
	{
		id: CAPABILITY_IDS.credCrm,
		provider: "crm",
		keychainService: "com.ctxmoor.crm",
		keychainAccount: CAPABILITY_IDS.credCrm,
		handlePrefix: "ctx_live_",
		scopes: ["customer:read"],
		ttlSeconds: 86400,
		rotationDueAt: at(-20 * 24 * 60),
		status: "active",
	},
	{
		id: CAPABILITY_IDS.credSmtp,
		provider: "smtp",
		keychainService: "com.ctxmoor.smtp",
		keychainAccount: CAPABILITY_IDS.credSmtp,
		handlePrefix: "ctx_test_",
		scopes: ["mail:send"],
		ttlSeconds: 1800,
		rotationDueAt: at(-60),
		status: "active",
	},
];

const grants: AgentGrant[] = [
	{
		id: "grant_01JQ4P1A1B2C3D4E5F6G7H8J9K",
		agentId: AGENT_IDS.qoder,
		capabilityType: "skill",
		capabilityId: CAPABILITY_IDS.meeting,
		mode: "allow",
		scopes: ["pack:read", "calendar:read"],
		expiresAt: at(-20 * 24 * 60),
		status: "active",
		version: 3,
	},
	{
		id: "grant_01JQ4P1B2C3D4E5F6G7H8J9K0M",
		agentId: AGENT_IDS.qoder,
		capabilityType: "skill",
		capabilityId: CAPABILITY_IDS.weekly,
		mode: "allow",
		scopes: ["pack:read", "worklog:read"],
		expiresAt: null,
		status: "active",
		version: 1,
	},
	{
		id: "grant_01JQ4P1C3D4E5F6G7H8J9K0M1N",
		agentId: AGENT_IDS.qoder,
		capabilityType: "mcp",
		capabilityId: CAPABILITY_IDS.dingtalk,
		mode: "readonly",
		scopes: ["chat:read", "contact:read"],
		expiresAt: null,
		status: "active",
		version: 2,
	},
	{
		id: "grant_01JQ4P1D4E5F6G7H8J9K0M1N2P",
		agentId: AGENT_IDS.qoder,
		capabilityType: "mcp",
		capabilityId: CAPABILITY_IDS.crm,
		mode: "readonly",
		scopes: ["customer:read"],
		expiresAt: null,
		status: "active",
		version: 1,
	},
	{
		id: "grant_01JQ4P1E5F6G7H8J9K0M1N2P3Q",
		agentId: AGENT_IDS.claude,
		capabilityType: "skill",
		capabilityId: CAPABILITY_IDS.meeting,
		mode: "draft",
		scopes: ["pack:read"],
		expiresAt: null,
		status: "active",
		version: 1,
	},
	{
		id: "grant_01JQ4P1F6G7H8J9K0M1N2P3Q4R",
		agentId: AGENT_IDS.claude,
		capabilityType: "mcp",
		capabilityId: CAPABILITY_IDS.dingtalk,
		mode: "draft",
		scopes: ["chat:read"],
		expiresAt: null,
		status: "active",
		version: 1,
	},
	{
		id: "grant_01JQ4P1G7H8J9K0M1N2P3Q4R5S",
		agentId: AGENT_IDS.claude,
		capabilityType: "credential",
		capabilityId: CAPABILITY_IDS.credSmtp,
		mode: "draft",
		scopes: ["mail:send"],
		expiresAt: at(-7 * 24 * 60),
		status: "active",
		version: 1,
	},
];

const packs: ContextPack[] = [
	{
		id: PACK_IDS.meeting,
		task: "准备周三客户续约沟通",
		persona: "manager",
		templateId: null,
		scopes: ["pack:read", "calendar:read", "crm:read"],
		capabilityRefs: [
			CAPABILITY_IDS.meeting,
			CAPABILITY_IDS.crm,
			CAPABILITY_IDS.credCrm,
		],
		grantIds: ["grant_01JQ4P1A1B2C3D4E5F6G7H8J9K"],
		policy: { action: "draft-only", externalSend: "g3-approval" },
		ttlSeconds: 1800,
		tokenBudget: 18400,
		status: "active",
	},
	{
		id: PACK_IDS.weekly,
		task: "生成本周工作周报",
		persona: "office",
		templateId: null,
		scopes: ["pack:read", "worklog:read", "doc:write"],
		capabilityRefs: [CAPABILITY_IDS.weekly],
		grantIds: ["grant_01JQ4P1B2C3D4E5F6G7H8J9K0M"],
		policy: { action: "draft-only" },
		ttlSeconds: 3600,
		tokenBudget: 12100,
		status: "active",
	},
	{
		id: PACK_IDS.briefing,
		task: "整理高管决策简报",
		persona: "executive",
		templateId: null,
		scopes: ["pack:read", "crm:read"],
		capabilityRefs: [CAPABILITY_IDS.crm],
		grantIds: [],
		policy: { action: "draft-only" },
		ttlSeconds: 1800,
		tokenBudget: 8600,
		status: "draft",
	},
	{
		id: PACK_IDS.hiring,
		task: "面试候选人评估",
		persona: "manager",
		templateId: null,
		scopes: ["pack:read"],
		capabilityRefs: [CAPABILITY_IDS.files],
		grantIds: [],
		policy: {},
		ttlSeconds: 1800,
		tokenBudget: 6200,
		status: "expired",
	},
	{
		id: PACK_IDS.review,
		task: "个人季度复盘",
		persona: "office",
		templateId: null,
		scopes: ["pack:read"],
		capabilityRefs: [CAPABILITY_IDS.weekly],
		grantIds: ["grant_01JQ4P1B2C3D4E5F6G7H8J9K0M"],
		policy: { action: "draft-only" },
		ttlSeconds: 1800,
		tokenBudget: 9800,
		status: "revoked",
	},
];

const leases: RuntimeLease[] = [
	{
		id: "lease_01JQ4R1A1B2C3D4E5F6G7H8J9K",
		agentId: AGENT_IDS.qoder,
		packId: PACK_IDS.meeting,
		grantIds: ["grant_01JQ4P1A1B2C3D4E5F6G7H8J9K"],
		toolGrantIds: [],
		credentialRefs: [CAPABILITY_IDS.credCrm],
		scopes: ["pack:read", "calendar:read", "customer:read"],
		tokenHash: "sha256:9f2a1c7b",
		expiresAt: at(-24),
		status: "active",
		usedAt: at(2),
	},
];

const evidence: ActivationEvidence[] = [
	{
		id: "ev_01JQ4S1A1B2C3D4E5F6G7H8J9K",
		traceId: "tr_9c40",
		packId: PACK_IDS.meeting,
		leaseId: "lease_01JQ4R1A1B2C3D4E5F6G7H8J9K",
		kind: "load",
		ref: "pack_01JQ4N1A1B2C3D4E5F6G7H8J9K",
		result: "ok",
		occurredAt: at(18),
	},
	{
		id: "ev_01JQ4S1B2C3D4E5F6G7H8J9K0M",
		traceId: "tr_9c40",
		packId: PACK_IDS.meeting,
		leaseId: "lease_01JQ4R1A1B2C3D4E5F6G7H8J9K",
		kind: "cite",
		ref: "evidence_37",
		result: "ok",
		occurredAt: at(17),
	},
	{
		id: "ev_01JQ4S1C3D4E5F6G7H8J9K0M1N",
		traceId: "tr_grant_31",
		packId: null,
		leaseId: null,
		kind: "deny",
		ref: "credential:com.ctxmoor.crm",
		result: "denied",
		occurredAt: at(31),
	},
];

const actions: ActionRequest[] = [
	{
		id: "action_01JQ4T1A1B2C3D4E5F6G7H8",
		agentId: AGENT_IDS.claude,
		actionType: "message.send",
		target: "客户 A",
		payload: {
			channel: "wechat",
			draftLength: 186,
			__answerability: {
				question: "客户 A 上次沟通的续约报价是多少？",
				coverage: 0.42,
				verdict: "insufficient",
				missing: ["续约", "报价"],
				suggestion:
					"已授权的资料没有覆盖：续约、报价。先接入相关来源，或请用户换个问法。",
				basisSummary: {
					terms: { total: 3, curated: 1, extracted: 2 },
					claims: { approved: 1, candidate: 2 },
				},
			},
		},
		riskLevel: "g3",
		status: "pending",
		decidedBy: null,
		decidedAt: null,
	},
	{
		id: "action_01JQ4T1B2C3D4E5F6G7H8J",
		agentId: AGENT_IDS.codex,
		actionType: "crm.opportunity.update",
		target: "客户 A · 续约商机",
		payload: {
			stage: "proposal",
			__answerability: {
				question: "客户 A 续约商机现在到哪一步？",
				coverage: 0.67,
				verdict: "partial",
				missing: ["折扣"],
				suggestion:
					"覆盖率 67%，这些概念没有找到证据：折扣。回答时请标注不确定，或先补充资料。",
				basisSummary: {
					terms: { total: 2, curated: 2, extracted: 0 },
					claims: { approved: 3, candidate: 0 },
				},
			},
		},
		riskLevel: "g2",
		status: "pending",
		decidedBy: null,
		decidedAt: null,
	},
	{
		id: "action_01JQ4T1C3D4E5F6G7H8J9K",
		agentId: AGENT_IDS.qoder,
		actionType: "cache.delete",
		target: "本地缓存 · 客户原文",
		payload: { snapshots: 38 },
		riskLevel: "g3",
		status: "pending",
		decidedBy: null,
		decidedAt: null,
	},
];

const audit: AuditEvent[] = [
	{
		id: "audit_01JQ4U1A1B2C3D4E5F6G7H8",
		requestId: null,
		actor: "codex",
		policy: { decision: "deny", reason: "grant.missing" },
		evidenceRef: "ev_01JQ4S1C3D4E5F6G7H8J9K0M1N",
		result: "denied",
		traceId: "tr_grant_31",
		occurredAt: at(31),
	},
	{
		id: "audit_01JQ4U1B2C3D4E5F6G7H8J",
		requestId: null,
		actor: "qoder",
		policy: { tool: "context.pack", decision: "allow" },
		evidenceRef: "ev_01JQ4S1A1B2C3D4E5F6G7H8J9K",
		result: "ok",
		traceId: "tr_9c40",
		occurredAt: at(18),
	},
	{
		id: "audit_01JQ4U1C3D4E5F6G7H8J9K",
		requestId: null,
		actor: "qoder",
		policy: { activation: "cite", count: 37 },
		evidenceRef: "ev_01JQ4S1B2C3D4E5F6G7H8J9K0M",
		result: "ok",
		traceId: "tr_9c40",
		occurredAt: at(17),
	},
	{
		id: "audit_01JQ4U1D4E5F6G7H8J9K0M",
		requestId: "action_01JQ4T1A1B2C3D4E5F6G7H8",
		actor: "claude_code",
		policy: { risk: "g3", reason: "external_visible" },
		evidenceRef: null,
		result: "pending",
		traceId: "tr_9c41",
		occurredAt: at(15),
	},
	{
		id: "audit_01JQ4U1E5F6G7H8J9K0M1N",
		requestId: "action_01JQ4T1A1B2C3D4E5F6G7H8",
		actor: "owner",
		policy: { risk: "g3", decision: "approved" },
		evidenceRef: null,
		result: "approved",
		traceId: "tr_9c41",
		occurredAt: at(12),
	},
	{
		id: "audit_01JQ4U1F6G7H8J9K0M1N2P",
		requestId: "action_01JQ4T1A1B2C3D4E5F6G7H8",
		actor: "claude_code",
		policy: { action: "message.send" },
		evidenceRef: null,
		result: "ok",
		traceId: "tr_9c41",
		occurredAt: at(11),
	},
	{
		id: "audit_01JQ4U1G7H8J9K0M1N2P3Q",
		requestId: "action_01JQ4T1A1B2C3D4E5F6G7H8",
		actor: "system",
		policy: { writeback: "L1" },
		evidenceRef: null,
		result: "ok",
		traceId: "tr_9c41",
		occurredAt: at(10),
	},
	{
		id: "audit_01JQ4U1H8J9K0M1N2P3Q4R",
		requestId: null,
		actor: "owner",
		policy: { credential: "rotate", provider: "crm" },
		evidenceRef: null,
		result: "ok",
		traceId: "tr_rotate_71bd",
		occurredAt: at(48),
	},
];

const capabilityMeta: Record<string, CapabilityMeta> = {
	[CAPABILITY_IDS.meeting]: {
		description:
			"从日历、客户记录与本地文件中组装会议上下文，生成议程、客户近况与待确认事项；只读取本次会议相关实体。",
		evalScore: 92,
		lastUsed: "2 分钟前",
	},
	[CAPABILITY_IDS.weekly]: {
		description: "汇总本周工作记录，按项目输出进展、风险与下周计划草稿。",
		evalScore: 88,
		lastUsed: "1 小时前",
	},
	[CAPABILITY_IDS.contract]: {
		description: "比对合同条款与团队基线，列出差异与需法务确认的条款。",
		evalScore: null,
		lastUsed: "昨天",
	},
	[CAPABILITY_IDS.research]: {
		description: "在公开网页与内部资料中检索竞品动态，输出带来源的摘要。",
		evalScore: null,
		lastUsed: "未调用",
	},
	[CAPABILITY_IDS.dingtalk]: {
		description: "本机钉钉桥接服务，提供聊天检索、消息读取与通讯录查询。",
		evalScore: null,
		lastUsed: "09:42",
	},
	[CAPABILITY_IDS.crm]: {
		description: "客户关系只读副本，提供客户搜索、详情与商机读取工具。",
		evalScore: null,
		lastUsed: "09:40",
	},
	[CAPABILITY_IDS.files]: {
		description: "工作区只读文件服务，按路径与关键词检索本地文档。",
		evalScore: null,
		lastUsed: "08:56",
	},
	[CAPABILITY_IDS.browser]: {
		description: "浏览器调试端口只读桥接，抓取页面结构与截图。",
		evalScore: null,
		lastUsed: "未调用",
	},
	[CAPABILITY_IDS.credDingtalk]: {
		description: "钉钉 OA 会话凭据，仅保存在本机钥匙串，按代号短期签发。",
		evalScore: null,
		lastUsed: "09:42",
	},
	[CAPABILITY_IDS.credCrm]: {
		description: "CRM API Token，仅保存在本机钥匙串，只授予 customer:read。",
		evalScore: null,
		lastUsed: "09:40",
	},
	[CAPABILITY_IDS.credSmtp]: {
		description: "SMTP 发信凭据，外发动作必须经过 G3 审批。",
		evalScore: null,
		lastUsed: "昨天",
	},
};

const packPreviews: Record<string, PackPreviewView> = {
	[PACK_IDS.meeting]: {
		mounts: [
			{
				kind: "skill",
				label: "Skill · 已授权",
				detail: "客户会议准备 · v3.2",
			},
			{
				kind: "tool",
				label: "MCP 工具 · 只读",
				detail: "crm.customer.read · calendar.read",
			},
			{
				kind: "credential",
				label: "凭据代号 · 不暴露明文",
				detail: "ctx_live_9f2a1c7b · customer:read",
			},
			{
				kind: "policy",
				label: "动作策略 · G3",
				detail: "仅草稿 · 外发必须审批",
			},
		],
		sources: ["日历", "CRM", "本地文件"],
		evidenceCount: 37,
		grantInput: {
			packScopes: ["pack:read", "calendar:read", "crm:read"],
			capabilityGrant: {
				mode: "allow",
				scopes: ["pack:read", "calendar:read", "crm:read"],
				status: "active",
			},
			toolGrant: {
				mode: "readonly",
				scopes: ["crm:read"],
				status: "active",
			},
			credentialScope: ["crm:read"],
			actionPolicy: { scopes: ["crm:read"] },
		},
	},
	[PACK_IDS.weekly]: {
		mounts: [
			{ kind: "skill", label: "Skill · 已授权", detail: "周报生成 · v2.1" },
			{
				kind: "policy",
				label: "动作策略 · 草稿",
				detail: "只生成草稿，不自动发送",
			},
		],
		sources: ["工作记录", "本地文件"],
		evidenceCount: 12,
		grantInput: {
			packScopes: ["pack:read", "worklog:read"],
			capabilityGrant: {
				mode: "allow",
				scopes: ["pack:read", "worklog:read"],
				status: "active",
			},
			actionPolicy: { scopes: ["pack:read"] },
		},
	},
	[PACK_IDS.briefing]: {
		mounts: [
			{
				kind: "tool",
				label: "MCP 工具 · 未授权",
				detail: "crm.customer.search",
			},
			{ kind: "policy", label: "动作策略 · 草稿", detail: "仅内部摘要" },
		],
		sources: ["CRM"],
		evidenceCount: 8,
		grantInput: {
			packScopes: ["pack:read", "crm:read"],
			capabilityGrant: {
				mode: "deny",
				scopes: [],
				status: "active",
			},
			actionPolicy: { scopes: ["pack:read"] },
		},
	},
};

const grantDiff: GrantDiffRowView[] = [
	{
		agent: "Qoder",
		capability: "客户会议准备",
		mode: "allow",
		scopes: ["pack:read", "calendar:read"],
		ttlSeconds: 1800,
		risk: "low",
	},
	{
		agent: "Qoder",
		capability: "crm-prod",
		mode: "readonly",
		scopes: ["customer:read"],
		ttlSeconds: 1800,
		risk: "low",
	},
	{
		agent: "Claude Code",
		capability: "客户会议准备",
		mode: "draft",
		scopes: ["pack:read"],
		ttlSeconds: 1800,
		risk: "medium",
	},
	{
		agent: "Claude Code",
		capability: "SMTP 发信",
		mode: "draft",
		scopes: ["mail:send"],
		ttlSeconds: 1800,
		risk: "medium",
	},
	{
		agent: "Codex",
		capability: "全部能力",
		mode: "deny",
		scopes: [],
		ttlSeconds: null,
		risk: "high",
	},
];

const candidates: ScanCandidate[] = [
	{
		kind: "agent",
		name: "Qoder",
		configPath: "~/.qoder/settings.json",
		configHash: "sha256:q0d3r",
		detail: { version: "1.7.2", status: "active" },
	},
	{
		kind: "agent",
		name: "Claude Code",
		configPath: "~/.claude.json",
		configHash: "sha256:c1aud3",
		detail: { version: "0.9.3", status: "active" },
	},
	{
		kind: "agent",
		name: "Codex",
		configPath: "~/.codex/config.toml",
		configHash: "sha256:c0d3x",
		detail: { version: "0.42.0", status: "paused" },
	},
	{
		kind: "skill",
		name: "客户会议准备",
		configPath: "~/.qoder/skills/meeting-prep",
		configHash: "sha256:meet32",
		detail: { version: "3.2", evalStatus: "passed" },
	},
	{
		kind: "skill",
		name: "合同条款审阅",
		configPath: "~/.qoder/skills/contract-review",
		configHash: "sha256:contr14",
		detail: { version: "1.4", evalStatus: "untested" },
	},
	{
		kind: "mcp",
		name: "dingtalk-dws",
		configPath: "~/.qoder/settings.json",
		configHash: "sha256:dws100",
		detail: { transport: "stdio", tools: 3 },
	},
	{
		kind: "mcp",
		name: "crm-prod",
		configPath: "~/.claude.json",
		configHash: "sha256:crm240",
		detail: { transport: "http", tools: 3 },
	},
];

const scan: ScanRun = {
	id: "scan_01JQ4V1A1B2C3D4E5F6G7H8J9K",
	startedAt: at(9),
	finishedAt: at(8.9),
	agentsFound: 3,
	skillsFound: 4,
	mcpFound: 4,
	status: "succeeded",
	error: null,
};

export const baseSnapshot: ContextSnapshot = {
	scan,
	candidates,
	agents,
	skills,
	mcpServers,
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
	stats: {
		agents: agents.length,
		activePacks: packs.filter((pack) => pack.status === "active").length,
		callsToday: 326,
		deniesToday: 3,
		passRate: 91.6,
		evidenceToday: 18,
	},
};

const emptyScan: ScanRun = {
	id: "scan_01JQ4V1E1B2C3D4E5F6G7H8J9K",
	startedAt: NOW,
	finishedAt: NOW,
	agentsFound: 0,
	skillsFound: 0,
	mcpFound: 0,
	status: "succeeded",
	error: null,
};

export function buildSnapshot(state: "ready" | "empty"): ContextSnapshot {
	if (state === "ready") {
		return baseSnapshot;
	}
	return {
		...baseSnapshot,
		scan: emptyScan,
		candidates: [],
		agents: [],
		skills: [],
		mcpServers: [],
		credentials: [],
		grants: [],
		packs: [],
		leases: [],
		evidence: [],
		actions: [],
		audit: [],
		capabilityMeta: {},
		packPreviews: {},
		grantDiff: [],
		stats: {
			agents: 0,
			activePacks: 0,
			callsToday: 0,
			deniesToday: 0,
			passRate: 0,
			evidenceToday: 0,
		},
	};
}

function currentLocale(): string {
	if (typeof document !== "undefined" && document.documentElement.lang) {
		return document.documentElement.lang;
	}
	return "zh-CN";
}

export function shortTime(timestamp: number | null | undefined): string {
	if (!timestamp) {
		return "—";
	}
	return new Date(timestamp).toLocaleTimeString(currentLocale(), {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
}
