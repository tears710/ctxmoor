import type { ScanCandidate } from "@ctxmoor/core";
import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	Copy,
	KeyRound,
	Pause,
	Play,
	RefreshCw,
	Server,
	ShieldCheck,
	Terminal,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
	type AgentDto,
	type AgentSnippet,
	fetchAgentSnippet,
	fetchAgents,
	fetchSources,
	isAgentKind,
	issueAgentKey,
	pauseAgent,
	registerAgent,
	resumeAgent,
	type SourceDto,
	startDaemonScan,
} from "@/features/context/daemon-client";
import { Modal } from "@/features/context/dialog";
import { shortTime } from "@/features/context/mock-data";
import { useSnapshot } from "@/features/context/mock-state";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScopeChip,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
} from "@/features/context/ui";
import { useI18n, useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/agents")({
	component: AgentsScreen,
	validateSearch: (search: Record<string, unknown>): { agent?: string } => ({
		agent: typeof search.agent === "string" ? search.agent : undefined,
	}),
});

const KIND_TEXT: Record<string, string> = {
	qoder: "Qoder",
	claude_code: "Claude Code",
	codex: "Codex",
};

const LOGO_TEXT: Record<string, string> = {
	qoder: "Q",
	claude_code: "C",
	codex: "X",
};

const LOGO_STYLE: Record<string, string> = {
	qoder:
		"border-cyan-400/30 bg-gradient-to-br from-cyan-400/25 to-blue-500/10 text-cyan-600 dark:text-cyan-300",
	claude_code:
		"border-orange-400/30 bg-gradient-to-br from-orange-400/25 to-amber-500/10 text-orange-600 dark:text-orange-300",
	codex:
		"border-emerald-400/30 bg-gradient-to-br from-emerald-400/25 to-teal-500/10 text-emerald-600 dark:text-emerald-300",
};

const LOCAL_ZH = {
	eyebrow: "智能助手",
	title: "助手与密钥",
	description:
		"列出本机的技能、工具服务和凭据代号，统一登记后按助手逐个收紧允许范围。",
	pauseAll: "全部暂停",
	pausing: "暂停中…",
	newApiKey: "新建 API 密钥",
	scanCapabilities: "扫描本机能力",
	scanning: "扫描中…",
	issuing: "签发中…",
	unknownError: "未知错误",
	issuedKicker: "Connect · 一次性",
	issuedTitle: "新生成的助手密钥（仅显示一次）",
	issuedDescription:
		"关闭后就看不到了，只能重新生成。写进助手配置前自己再核对一遍。",
	unsaved: "未保存",
	copied: "已复制",
	copy: "复制",
	issuedNotice: "{name} · 密钥仅在本次签发响应中出现，本机服务只存哈希。",
	hideIssued: "我已复制，隐藏",
	keyPickerTitle: "选择要生成密钥的助手",
	keyPickerDescription: "每个助手一把独立密钥；生成新密钥后旧的立即失效。",
	toIssue: "待签发",
	hasKey: "已有密钥",
	notIssued: "未签发",
	issueKey: "签发密钥",
	emptyTitle: "还没有加入助手",
	emptyDescription:
		"检查本机配置后，在下方「本机发现与授权差异」里勾选要接入的助手。只读配置，不读密钥。",
	paused: "已暂停",
	online: "在线",
	callsToday: "今日调用",
	packs: "任务包",
	p95: "p95",
	noGrants: "暂无授权",
	viewCalls: "查看调用",
	processing: "处理中…",
	resume: "恢复",
	pause: "暂停",
	lastActive: "最近活跃 {time}",
	discoveryTitle: "本机发现与授权差异",
	discoveryDescription:
		"只读配置和说明信息；密钥明文不给模型，也不覆盖助手自己的配置。",
	pendingJoin: "{count} 项待接入",
	allJoined: "已全部接入",
	openMatrix: "打开授权矩阵",
	colCapability: "能力",
	colCurrentStatus: "当前状态",
	colDiscovery: "发现结果",
	colDefaultPolicy: "默认策略",
	colRisk: "风险",
	colActions: "操作",
	unknownType: "未知类型",
	connected: "已接入",
	notConnected: "未接入",
	readonlyScan: "只读扫描，不写配置",
	joined: "已加入",
	pending: "待加入",
	registerIssue: "注册并签发",
	mcpGroup: "MCP 配置组",
	configGroup: "配置组",
	sameConfig: "同一配置文件 · {count} 项",
	manualConfirm: "人工确认",
	duplicateConfig: "重复配置",
	noAgentsFound: "本次扫描没有发现助手；先运行「扫描本机能力」。",
	keysTitle: "助手密钥",
	keysDescription: "每个助手一把密钥；服务器只存指纹，明文只在生成时显示一次。",
	keyedCount: "{count} 个已签发",
	colName: "名称",
	colKeyPrefix: "密钥前缀",
	colScope: "范围",
	colLastUsed: "最近使用",
	colCreated: "创建",
	colStatus: "状态",
	statusActive: "活跃",
	rotate: "轮换",
	issue: "签发",
	noKeys: "还没有 API 密钥；先注册一个助手。",
	viewTitle: "助手视角 · 已加入的资产",
	viewDescription:
		"这个助手实际被允许用的技能、工具、凭据和记忆/知识来源，以及它在哪些任务包里、有几条生效的临时授权。",
	selectAgent: "选择要查看的助手",
	noActiveGrants:
		"该助手还没有生效授权；到能力页或记忆与知识页授权后这里会列出可用资产。",
	kindMemory: "记忆/知识",
	kindCredential: "凭据",
	participatingPacks: "参与任务包 {count} 个",
	activeLeases: "生效临时授权 {count} 条",
	toolsTitle: "可用工具",
	toolsDescription: "清单之外的调用一律拒绝；参数在服务端再校验一次。",
	toolsBadge: "{count} 个已暴露",
	snippetTitle: "MCP 接入片段",
	snippetDescription: "默认连本机服务；部署到自有域名时把地址换掉。",
	noPlaintext: "无明文凭据",
	gatewayNote:
		"网关校验助手密钥后，再按任务包临时授权校验能力与动作等级；拒绝原因会连同 traceId 写入审计。",
	pauseAllTitle: "暂停全部助手",
	pauseAllDescription:
		"将暂停 {count} 个在线助手；它们的临时授权和调用立即被拒绝，可随时逐个恢复。",
	cancel: "取消",
	confirmPauseAll: "确认全部暂停",
	pauseNote: "暂停不会删除允许设置或密钥；恢复后助手要重新领临时授权。",
	copyFailed: "复制失败，请手动选择片段文本。",
	unknownAgentKind: "无法识别 {name} 的助手类型。",
	scopePack: "任务包",
	scopeMcp: "MCP",
	scopeSkill: "技能",
	scopeEntity: "实体",
	scopeAction: "动作",
	modeAllow: "允许",
	modeReadonly: "只读",
	modeDraft: "草稿",
	modeDeny: "拒绝",
	gradeRead: "读",
	gradeWriteGovern: "写 + 治理",
	gradeReadPack: "读 + pack",
	gradeReadonly: "只读",
	toolCapabilitySearch: "在已加入的能力里搜索，默认只返回名称等说明信息。",
	toolCapabilityRequest: "发起能力授权申请，进入审批队列。",
	toolContextPack: "为一件事生成任务包：共同允许的范围 + 限时临时授权。",
	toolContextAnswerable:
		"先检查已授权资料能不能回答问题，返回覆盖率与缺证据的概念。",
	toolActionRequest:
		"提交动作请求，按 G1 / G2 / G3 分级；带 question 时证据不足会转人工。",
	toolActionStatus: "查询动作审批与执行状态，附证据引用。",
	toolOntologySearch: "按临时授权范围检索本体实体，行级权限生效。",
	toolOntologyGet: "读取单个实体及其可见关系。",
	toolOntologyNeighbors: "沿关系边游走，最多 3 层。",
	toolOntologyStats: "按类型统计当前 lease 可见的实体与关系。",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "AI assistants",
	title: "Assistants & keys",
	description:
		"List local skills, tool services and credential aliases, then scope each assistant's permissions after registering them.",
	pauseAll: "Pause all",
	pausing: "Pausing…",
	newApiKey: "New API key",
	scanCapabilities: "Scan local capabilities",
	scanning: "Scanning…",
	issuing: "Issuing…",
	unknownError: "Unknown error",
	issuedKicker: "Connect · one-time",
	issuedTitle: "New assistant key (shown only once)",
	issuedDescription:
		"It disappears once closed and can only be regenerated. Double-check before writing it into the assistant config.",
	unsaved: "Unsaved",
	copied: "Copied",
	copy: "Copy",
	issuedNotice:
		"{name} · the key only appears in this issuance response; the daemon stores a hash.",
	hideIssued: "I copied it, hide",
	keyPickerTitle: "Choose an assistant to issue a key for",
	keyPickerDescription:
		"Each assistant gets its own key; issuing a new key invalidates the old one immediately.",
	toIssue: "To issue",
	hasKey: "Has key",
	notIssued: "Not issued",
	issueKey: "Issue key",
	emptyTitle: "No assistants connected yet",
	emptyDescription:
		"After scanning the local config, tick the assistants to connect under “Local discovery & grant diff”. Config is read-only; keys are never read.",
	paused: "Paused",
	online: "Online",
	callsToday: "Calls today",
	packs: "Packs",
	p95: "p95",
	noGrants: "No grants",
	viewCalls: "View calls",
	processing: "Processing…",
	resume: "Resume",
	pause: "Pause",
	lastActive: "Last active {time}",
	discoveryTitle: "Local discovery & grant diff",
	discoveryDescription:
		"Read-only config and metadata; key plaintext is never given to the model and never overwrites the assistant's own config.",
	pendingJoin: "{count} to connect",
	allJoined: "All connected",
	openMatrix: "Open grant matrix",
	colCapability: "Capability",
	colCurrentStatus: "Current status",
	colDiscovery: "Discovery",
	colDefaultPolicy: "Default policy",
	colRisk: "Risk",
	colActions: "Actions",
	unknownType: "Unknown type",
	connected: "Connected",
	notConnected: "Not connected",
	readonlyScan: "Read-only scan, no config writes",
	joined: "Joined",
	pending: "Pending",
	registerIssue: "Register & issue",
	mcpGroup: "MCP config group",
	configGroup: "Config group",
	sameConfig: "Same config file · {count} items",
	manualConfirm: "Manual review",
	duplicateConfig: "Duplicate config",
	noAgentsFound:
		"No agents found in this scan; run “Scan local capabilities” first.",
	keysTitle: "Assistant keys",
	keysDescription:
		"One key per assistant; the server stores only a fingerprint, and plaintext is shown once at creation.",
	keyedCount: "{count} issued",
	colName: "Name",
	colKeyPrefix: "Key prefix",
	colScope: "Scope",
	colLastUsed: "Last used",
	colCreated: "Created",
	colStatus: "Status",
	statusActive: "Active",
	rotate: "Rotate",
	issue: "Issue",
	noKeys: "No API key yet; register an Agent first.",
	viewTitle: "Assistant view · connected assets",
	viewDescription:
		"The skills, tools, credentials and memory/knowledge sources this assistant may actually use, which task packs it belongs to, and how many active leases it holds.",
	selectAgent: "Choose an Agent to view",
	noActiveGrants:
		"This Agent has no active grants yet; authorize it on the capabilities or memory & knowledge page and its assets will be listed here.",
	kindMemory: "Memory/knowledge",
	kindCredential: "Credential",
	participatingPacks: "{count} task packs",
	activeLeases: "{count} active leases",
	toolsTitle: "Available tools",
	toolsDescription:
		"Calls outside this list are rejected; parameters are re-validated on the server.",
	toolsBadge: "{count} exposed",
	snippetTitle: "MCP connection snippet",
	snippetDescription:
		"Connects to the local service by default; change the address when deploying to your own domain.",
	noPlaintext: "No plaintext credentials",
	gatewayNote:
		"After verifying the Agent key, the gateway checks capability and action level against the pack's temporary grant; denial reasons are written to the audit with the traceId.",
	pauseAllTitle: "Pause all Agents",
	pauseAllDescription:
		"This pauses {count} online assistants; their temporary grants and calls are rejected immediately and can be resumed one by one.",
	cancel: "Cancel",
	confirmPauseAll: "Confirm pause all",
	pauseNote:
		"Pausing does not remove grants or keys; after resuming, assistants must obtain a new temporary grant.",
	copyFailed: "Copy failed; please select the snippet text manually.",
	unknownAgentKind: "Cannot recognize the Agent type of {name}.",
	scopePack: "Packs",
	scopeMcp: "MCP",
	scopeSkill: "Skill",
	scopeEntity: "Entities",
	scopeAction: "Actions",
	modeAllow: "Allow",
	modeReadonly: "Read-only",
	modeDraft: "Draft",
	modeDeny: "Deny",
	gradeRead: "Read",
	gradeWriteGovern: "Write + governance",
	gradeReadPack: "Read + pack",
	gradeReadonly: "Read-only",
	toolCapabilitySearch:
		"Search joined capabilities; by default returns only descriptive fields such as names.",
	toolCapabilityRequest:
		"Submit a capability authorization request into the approval queue.",
	toolContextPack:
		"Create a task pack for one job: a shared allowed scope plus a time-boxed lease.",
	toolContextAnswerable:
		"Check whether authorized material can answer a question and return coverage plus concepts lacking evidence.",
	toolActionRequest:
		"Submit an action request graded G1 / G2 / G3; with a question, insufficient evidence routes to a human.",
	toolActionStatus:
		"Query action approval and execution status with evidence references.",
	toolOntologySearch:
		"Search ontology entities within the lease scope; row-level permissions apply.",
	toolOntologyGet: "Read a single entity and its visible relations.",
	toolOntologyNeighbors: "Walk relation edges up to 3 hops.",
	toolOntologyStats:
		"Count entities and relations visible to the current lease by type.",
};

const MODE_KEY: Record<string, keyof typeof LOCAL_ZH> = {
	allow: "modeAllow",
	readonly: "modeReadonly",
	draft: "modeDraft",
	deny: "modeDeny",
};

const SCOPE_DOMAIN: Record<string, keyof typeof LOCAL_ZH> = {
	pack: "scopePack",
	mcp: "scopeMcp",
	skill: "scopeSkill",
	entity: "scopeEntity",
	action: "scopeAction",
};

const GATEWAY_TOOLS = [
	{
		name: "capability.search",
		descriptionKey: "toolCapabilitySearch",
		gradeKey: "gradeRead",
	},
	{
		name: "capability.request",
		descriptionKey: "toolCapabilityRequest",
		gradeKey: "gradeWriteGovern",
	},
	{
		name: "context.pack",
		descriptionKey: "toolContextPack",
		gradeKey: "gradeReadPack",
	},
	{
		name: "context.answerable",
		descriptionKey: "toolContextAnswerable",
		gradeKey: "gradeReadonly",
	},
	{
		name: "action.request",
		descriptionKey: "toolActionRequest",
		gradeKey: "gradeWriteGovern",
	},
	{
		name: "action.status",
		descriptionKey: "toolActionStatus",
		gradeKey: "gradeRead",
	},
	{
		name: "ontology.search",
		descriptionKey: "toolOntologySearch",
		gradeKey: "gradeReadonly",
	},
	{
		name: "ontology.get",
		descriptionKey: "toolOntologyGet",
		gradeKey: "gradeReadonly",
	},
	{
		name: "ontology.neighbors",
		descriptionKey: "toolOntologyNeighbors",
		gradeKey: "gradeReadonly",
	},
	{
		name: "ontology.stats",
		descriptionKey: "toolOntologyStats",
		gradeKey: "gradeReadonly",
	},
] as const;

const FALLBACK_SNIPPET = `{
  "mcpServers": {
    "ctxmoor": {
      "type": "http",
      "url": "http://127.0.0.1:8787/mcp",
      "headers": {
        "Authorization": "Bearer ctx_agent_***"
      }
    }
  }
}`;

interface IssuedState {
	name: string;
	key: string;
	snippet: AgentSnippet;
}

function candidateKind(candidate: ScanCandidate): string | null {
	const client = candidate.detail.client;
	return typeof client === "string" ? client : null;
}

function shortDate(
	timestamp: number | null | undefined,
	locale: string,
): string {
	if (!timestamp) {
		return "—";
	}
	return new Date(timestamp).toLocaleDateString(locale, {
		month: "2-digit",
		day: "2-digit",
	});
}

function AgentsScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const { locale } = useI18n();
	const navigate = useNavigate();
	const { status, snapshot, error, retry } = useSnapshot();
	const [agentsDetail, setAgentsDetail] = useState<AgentDto[] | null>(null);
	const [busyKey, setBusyKey] = useState<string | null>(null);
	const [scanning, setScanning] = useState(false);
	const [pausingAll, setPausingAll] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [issued, setIssued] = useState<IssuedState | null>(null);
	const [masked, setMasked] = useState<AgentSnippet | null>(null);
	const [copied, setCopied] = useState(false);
	const [keyPicker, setKeyPicker] = useState(false);
	const [confirmPauseAll, setConfirmPauseAll] = useState(false);
	const { agent: searchAgent } = Route.useSearch();
	const viewAgentId = searchAgent ?? "";
	const setViewAgentId = (value: string) =>
		void navigate({
			to: "/context/agents",
			search: { agent: value },
			replace: true,
		});
	const [viewSources, setViewSources] = useState<SourceDto[]>([]);

	useEffect(() => {
		fetchSources()
			.then(setViewSources)
			.catch(() => setViewSources([]));
	}, []);

	const firstAgentId = snapshot?.agents[0]?.id;

	const loadAgents = useCallback(async () => {
		try {
			setAgentsDetail(await fetchAgents());
		} catch {
			setAgentsDetail(null);
		}
	}, []);

	useEffect(() => {
		void loadAgents();
	}, [loadAgents]);

	useEffect(() => {
		let alive = true;
		if (!firstAgentId) {
			setMasked(null);
			return;
		}
		fetchAgentSnippet(firstAgentId)
			.then((snippet) => {
				if (alive) {
					setMasked(snippet);
				}
			})
			.catch(() => {
				if (alive) {
					setMasked(null);
				}
			});
		return () => {
			alive = false;
		};
	}, [firstAgentId]);

	const copyText = async (text: string) => {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch {
			setActionError(t("copyFailed"));
		}
	};

	const runScan = async () => {
		setScanning(true);
		setActionError(null);
		try {
			await startDaemonScan();
			setTimeout(retry, 1200);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setScanning(false);
		}
	};

	const connectCandidate = async (candidate: ScanCandidate) => {
		const kind = candidateKind(candidate);
		if (!isAgentKind(kind)) {
			setActionError(t("unknownAgentKind", { name: candidate.name }));
			return;
		}
		const key = `${kind}-${candidate.name}-${candidate.configPath}`;
		setBusyKey(key);
		setActionError(null);
		try {
			const agent = await registerAgent({
				kind,
				name: candidate.name,
				version: (candidate.detail.version as string | null) ?? null,
				configPath: candidate.configPath,
			});
			const result = await issueAgentKey(agent.id);
			setIssued({
				name: agent.name,
				key: result.key,
				snippet: result.snippet,
			});
			setKeyPicker(false);
			await loadAgents();
			retry();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(null);
		}
	};

	const rotateKey = async (agentId: string, name: string) => {
		setBusyKey(agentId);
		setActionError(null);
		try {
			const result = await issueAgentKey(agentId);
			setIssued({ name, key: result.key, snippet: result.snippet });
			await loadAgents();
			retry();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(null);
		}
	};

	const togglePause = async (agentId: string, next: "active" | "paused") => {
		setBusyKey(agentId);
		setActionError(null);
		try {
			if (next === "paused") {
				await pauseAgent(agentId);
			} else {
				await resumeAgent(agentId);
			}
			await loadAgents();
			retry();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(null);
		}
	};

	const pauseAll = async () => {
		if (!snapshot) {
			return;
		}
		setPausingAll(true);
		setActionError(null);
		try {
			await Promise.all(
				snapshot.agents
					.filter((agent) => agent.status === "active")
					.map((agent) => pauseAgent(agent.id)),
			);
			await loadAgents();
			retry();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setPausingAll(false);
		}
	};

	if (status === "loading") {
		return <ScreenSkeleton stats={0} rows={3} />;
	}
	if (status === "error" || !snapshot) {
		return (
			<ScreenError
				error={error ?? new Error(t("unknownError"))}
				onRetry={retry}
			/>
		);
	}

	const detailById = new Map(
		(agentsDetail ?? []).map((agent) => [agent.id, agent]),
	);
	const activeCount = snapshot.agents.filter(
		(agent) => agent.status === "active",
	).length;
	const dayStart = new Date().setHours(0, 0, 0, 0);
	const scopesFor = (agentId: string) => [
		...new Set(
			snapshot.grants
				.filter((grant) => grant.agentId === agentId && grant.mode !== "deny")
				.flatMap((grant) => grant.scopes),
		),
	];
	const grantIdsFor = (agentId: string) =>
		new Set(
			snapshot.grants
				.filter((grant) => grant.agentId === agentId)
				.map((grant) => grant.id),
		);
	const callsToday = (agentId: string) =>
		snapshot.audit.filter(
			(event) => event.actor === agentId && event.occurredAt >= dayStart,
		).length;
	const packsFor = (agentId: string) => {
		const ids = grantIdsFor(agentId);
		return snapshot.packs.filter((pack) =>
			pack.grantIds.some((id) => ids.has(id)),
		).length;
	};
	const subFor = (agentId: string) => {
		const domains = [
			...new Set(
				scopesFor(agentId).map((scope) => {
					const head = scope.split(":")[0] ?? scope;
					const key = SCOPE_DOMAIN[head];
					return key ? t(key) : head;
				}),
			),
		];
		return domains.length === 0 ? t("noGrants") : domains.join(" · ");
	};
	const scopesLabel = (agentId: string) => {
		const scopes = scopesFor(agentId);
		return scopes.length === 0 ? "—" : scopes.slice(0, 4).join(" · ");
	};
	const keyedCount = snapshot.agents.filter(
		(agent) => detailById.get(agent.id)?.hasKey,
	).length;

	const agentCandidates = snapshot.candidates.filter(
		(candidate) => candidate.kind === "agent",
	);
	const registeredPaths = new Set(
		snapshot.agents
			.map((agent) => agent.configPath)
			.filter((path): path is string => path !== null),
	);
	const duplicateGroups = Object.values(
		snapshot.candidates.reduce<Record<string, ScanCandidate[]>>(
			(groups, candidate) => {
				const hash = candidate.configHash;
				if (!hash) {
					return groups;
				}
				const group = groups[hash];
				if (group) {
					group.push(candidate);
				} else {
					groups[hash] = [candidate];
				}
				return groups;
			},
			{},
		),
	).filter(
		(group) => group.length > 1 && !group.every((c) => c.kind === "agent"),
	);
	const pendingCount = agentCandidates.filter(
		(candidate) =>
			candidate.configPath === null ||
			!registeredPaths.has(candidate.configPath),
	).length;

	const issuedPanel = issued ? (
		<Panel
			kicker={t("issuedKicker")}
			title={t("issuedTitle")}
			description={t("issuedDescription")}
			badge={<StatusPill tone="attention">{t("unsaved")}</StatusPill>}
			action={
				<Button
					variant="outline"
					size="xs"
					onClick={() => void copyText(issued.snippet.snippet)}
				>
					<Copy className="size-3" />
					{copied ? t("copied") : t("copy")}
				</Button>
			}
		>
			<pre className="glass-row overflow-x-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
				{issued.snippet.snippet}
			</pre>
			<div className="mt-3 flex flex-wrap items-center justify-between gap-2">
				<span className="text-muted-foreground text-[11px]">
					{t("issuedNotice", { name: issued.name })}
				</span>
				<Button variant="ghost" size="xs" onClick={() => setIssued(null)}>
					{t("hideIssued")}
				</Button>
			</div>
		</Panel>
	) : null;

	const keyPickerPanel =
		keyPicker && snapshot.agents.length > 0 ? (
			<Panel
				kicker="API keys"
				title={t("keyPickerTitle")}
				description={t("keyPickerDescription")}
				badge={<StatusPill tone="violet">{t("toIssue")}</StatusPill>}
			>
				<ul className="divide-border/50 divide-y">
					{snapshot.agents.map((agent) => (
						<li
							key={agent.id}
							className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0"
						>
							<span className="min-w-0 flex-1 truncate text-[12px]">
								{agent.name}
							</span>
							<code className="text-muted-foreground font-mono text-[10.5px]">
								{detailById.get(agent.id)?.hasKey
									? t("hasKey")
									: t("notIssued")}
							</code>
							<Button
								size="xs"
								disabled={busyKey === agent.id}
								onClick={() => void rotateKey(agent.id, agent.name)}
							>
								<KeyRound className="size-3" />
								{busyKey === agent.id ? t("issuing") : t("issueKey")}
							</Button>
						</li>
					))}
				</ul>
			</Panel>
		) : null;

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<>
						<Button
							variant="destructive"
							size="sm"
							disabled={activeCount === 0 || pausingAll}
							onClick={() => setConfirmPauseAll(true)}
						>
							<Pause className="size-3.5" />
							{pausingAll ? t("pausing") : t("pauseAll")}
						</Button>
						<Button
							size="sm"
							disabled={snapshot.agents.length === 0}
							onClick={() => setKeyPicker((open) => !open)}
						>
							<KeyRound className="size-3.5" />
							{t("newApiKey")}
						</Button>
						<Button
							variant="outline"
							size="sm"
							onClick={runScan}
							disabled={scanning}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? t("scanning") : t("scanCapabilities")}
						</Button>
					</>
				}
			/>

			{issuedPanel}
			{keyPickerPanel}

			{snapshot.agents.length === 0 ? (
				<ScreenEmpty
					icon={<Server />}
					title={t("emptyTitle")}
					description={t("emptyDescription")}
					action={
						<Button size="sm" onClick={runScan} disabled={scanning}>
							<RefreshCw className="size-3.5" />
							{scanning ? t("scanning") : t("scanCapabilities")}
						</Button>
					}
				/>
			) : (
				<div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
					{snapshot.agents.map((agent) => {
						const scopes = scopesFor(agent.id).slice(0, 3);
						const paused = agent.status === "paused";
						return (
							<div
								key={agent.id}
								className="glass-card flex flex-col gap-3 rounded-2xl p-4"
							>
								<div className="flex items-start justify-between gap-2">
									<div className="flex items-center gap-2.5">
										<span
											className={`font-heading flex size-10 items-center justify-center rounded-xl border text-base ${LOGO_STYLE[agent.kind] ?? LOGO_STYLE.codex}`}
										>
											{LOGO_TEXT[agent.kind] ?? "A"}
										</span>
										<div className="min-w-0">
											<div className="font-heading truncate text-[13.5px] font-medium">
												{agent.name}
											</div>
											<div className="text-muted-foreground truncate text-[11px]">
												{subFor(agent.id)}
											</div>
										</div>
									</div>
									<StatusPill tone={paused ? "neutral" : "healthy"}>
										{paused ? t("paused") : t("online")}
									</StatusPill>
								</div>

								<div className="grid grid-cols-3 gap-2">
									{[
										[t("callsToday"), formatNumber(callsToday(agent.id))],
										[t("packs"), formatNumber(packsFor(agent.id))],
										["p95", "—"],
									].map(([label, value]) => (
										<div
											key={label}
											className="glass-row rounded-lg px-2.5 py-2"
										>
											<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
												{label}
											</div>
											<div className="font-heading mt-0.5 text-[15px] tabular-nums">
												{value}
											</div>
										</div>
									))}
								</div>

								<div className="flex flex-wrap gap-1">
									{scopes.length === 0 ? (
										<span className="text-muted-foreground text-[11px]">
											{t("noGrants")}
										</span>
									) : (
										scopes.map((scope) => (
											<ScopeChip key={scope} muted>
												{scope}
											</ScopeChip>
										))
									)}
								</div>

								<div className="border-border/50 mt-auto flex items-center gap-1.5 border-t pt-2.5">
									<Button
										variant="outline"
										size="xs"
										onClick={() => navigate({ to: "/context/audit" })}
									>
										{t("viewCalls")}
									</Button>
									<Button
										variant="ghost"
										size="xs"
										disabled={busyKey === agent.id}
										onClick={() =>
											void togglePause(agent.id, paused ? "active" : "paused")
										}
									>
										{paused ? (
											<Play className="size-3" />
										) : (
											<Pause className="size-3" />
										)}
										{busyKey === agent.id
											? t("processing")
											: paused
												? t("resume")
												: t("pause")}
									</Button>
									<span className="text-muted-foreground ml-auto text-[10.5px] tabular-nums">
										{t("lastActive", { time: shortTime(agent.lastSeenAt) })}
									</span>
								</div>
							</div>
						);
					})}
				</div>
			)}

			<Panel
				kicker="Local discovery"
				title={t("discoveryTitle")}
				description={t("discoveryDescription")}
				badge={
					<StatusPill tone={pendingCount > 0 ? "attention" : "healthy"}>
						{pendingCount > 0
							? t("pendingJoin", { count: pendingCount })
							: t("allJoined")}
					</StatusPill>
				}
				action={
					<Button
						variant="outline"
						size="xs"
						onClick={() => navigate({ to: "/context/capabilities" })}
					>
						{t("openMatrix")}
					</Button>
				}
			>
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left text-[11.5px]">
						<thead>
							<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
								<th className="pb-2 font-medium">{t("colCapability")}</th>
								<th className="pb-2 font-medium">{t("colCurrentStatus")}</th>
								<th className="pb-2 font-medium">{t("colDiscovery")}</th>
								<th className="pb-2 font-medium">{t("colDefaultPolicy")}</th>
								<th className="pb-2 font-medium">{t("colRisk")}</th>
								<th className="pb-2 text-right font-medium">
									{t("colActions")}
								</th>
							</tr>
						</thead>
						<tbody className="divide-border/50 divide-y">
							{agentCandidates.map((candidate) => {
								const kind = candidateKind(candidate);
								const registered =
									candidate.configPath !== null &&
									registeredPaths.has(candidate.configPath);
								const candidateKey = `${kind}-${candidate.name}-${candidate.configPath}`;
								const busy = busyKey === candidateKey;
								return (
									<tr key={candidateKey}>
										<td className="py-2 pr-2 whitespace-nowrap">
											{candidate.name}
										</td>
										<td className="py-2 pr-2 whitespace-nowrap">
											{isAgentKind(kind) ? KIND_TEXT[kind] : t("unknownType")} ·{" "}
											{registered ? t("connected") : t("notConnected")}
										</td>
										<td className="text-muted-foreground max-w-[220px] truncate py-2 pr-2 font-mono text-[10.5px]">
											{candidate.configPath}
										</td>
										<td className="text-muted-foreground py-2 pr-2">
											{t("readonlyScan")}
										</td>
										<td className="py-2 pr-2">
											<StatusPill tone={registered ? "healthy" : "attention"}>
												{registered ? t("joined") : t("pending")}
											</StatusPill>
										</td>
										<td className="py-2 text-right">
											{registered ? (
												<span className="text-muted-foreground">—</span>
											) : (
												<Button
													variant="outline"
													size="xs"
													disabled={!isAgentKind(kind) || busy}
													onClick={() => void connectCandidate(candidate)}
												>
													<KeyRound className="size-3" />
													{busy ? t("issuing") : t("registerIssue")}
												</Button>
											)}
										</td>
									</tr>
								);
							})}
							{duplicateGroups.slice(0, 2).map((group) => {
								const names = group
									.map((candidate) => candidate.name)
									.slice(0, 2)
									.join(" · ");
								return (
									<tr key={group[0]?.configHash ?? group[0]?.name}>
										<td className="py-2 pr-2 whitespace-nowrap">
											{group[0]?.kind === "mcp"
												? t("mcpGroup")
												: t("configGroup")}
										</td>
										<td className="py-2 pr-2">{names}</td>
										<td className="text-muted-foreground py-2 pr-2">
											{t("sameConfig", { count: group.length })}
										</td>
										<td className="text-muted-foreground py-2 pr-2">
											{t("manualConfirm")}
										</td>
										<td className="py-2 pr-2">
											<StatusPill tone="attention">
												{t("duplicateConfig")}
											</StatusPill>
										</td>
										<td className="text-muted-foreground py-2 text-right">—</td>
									</tr>
								);
							})}
							{agentCandidates.length === 0 && duplicateGroups.length === 0 ? (
								<tr>
									<td className="text-muted-foreground py-3" colSpan={6}>
										{t("noAgentsFound")}
									</td>
								</tr>
							) : null}
						</tbody>
					</table>
				</div>
			</Panel>

			<Panel
				kicker="API keys"
				title={t("keysTitle")}
				description={t("keysDescription")}
				badge={
					<StatusPill tone={keyedCount > 0 ? "healthy" : "neutral"}>
						{t("keyedCount", { count: keyedCount })}
					</StatusPill>
				}
				action={
					<Button
						size="xs"
						disabled={snapshot.agents.length === 0}
						onClick={() => setKeyPicker(true)}
					>
						<KeyRound className="size-3" />
						{t("newApiKey")}
					</Button>
				}
			>
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left text-[11.5px]">
						<thead>
							<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
								<th className="pb-2 font-medium">{t("colName")}</th>
								<th className="pb-2 font-medium">{t("colKeyPrefix")}</th>
								<th className="pb-2 font-medium">{t("colScope")}</th>
								<th className="pb-2 font-medium">{t("colLastUsed")}</th>
								<th className="pb-2 font-medium">{t("colCreated")}</th>
								<th className="pb-2 font-medium">{t("colStatus")}</th>
								<th className="pb-2 text-right font-medium">
									{t("colActions")}
								</th>
							</tr>
						</thead>
						<tbody className="divide-border/50 divide-y">
							{snapshot.agents.map((agent) => {
								const detail = detailById.get(agent.id);
								return (
									<tr key={agent.id}>
										<td className="py-2 pr-2 whitespace-nowrap">
											{agent.name}
										</td>
										<td className="text-muted-foreground py-2 pr-2 font-mono whitespace-nowrap">
											{detail?.hasKey ? "ctx_agent_***" : "—"}
										</td>
										<td className="text-muted-foreground max-w-[240px] truncate py-2 pr-2 font-mono text-[10.5px]">
											{scopesLabel(agent.id)}
										</td>
										<td className="text-muted-foreground py-2 pr-2 whitespace-nowrap">
											{shortTime(agent.lastSeenAt)}
										</td>
										<td className="text-muted-foreground py-2 pr-2 whitespace-nowrap">
											{shortDate(detail?.createdAt, locale)}
										</td>
										<td className="py-2 pr-2">
											<StatusPill
												tone={agent.status === "active" ? "healthy" : "neutral"}
											>
												{agent.status === "active"
													? t("statusActive")
													: t("paused")}
											</StatusPill>
										</td>
										<td className="py-2 text-right">
											<Button
												variant="ghost"
												size="xs"
												disabled={busyKey === agent.id}
												onClick={() => void rotateKey(agent.id, agent.name)}
											>
												{busyKey === agent.id
													? t("issuing")
													: detail?.hasKey
														? t("rotate")
														: t("issue")}
											</Button>
										</td>
									</tr>
								);
							})}
							{snapshot.agents.length === 0 ? (
								<tr>
									<td className="text-muted-foreground py-3" colSpan={7}>
										{t("noKeys")}
									</td>
								</tr>
							) : null}
						</tbody>
					</table>
				</div>
			</Panel>

			<Panel
				kicker="Agent view"
				title={t("viewTitle")}
				description={t("viewDescription")}
				action={
					<select
						aria-label={t("selectAgent")}
						className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
						value={viewAgentId || snapshot.agents[0]?.id || ""}
						onChange={(event) => setViewAgentId(event.target.value)}
					>
						{snapshot.agents.map((agent) => (
							<option key={agent.id} value={agent.id}>
								{agent.name}
							</option>
						))}
					</select>
				}
			>
				{(() => {
					const agentId = viewAgentId || snapshot.agents[0]?.id || "";
					const grants = snapshot.grants.filter(
						(grant) =>
							grant.agentId === agentId &&
							grant.status === "active" &&
							grant.mode !== "deny",
					);
					const nameOf = (type: string, id: string): string => {
						if (type === "skill") {
							return snapshot.skills.find((item) => item.id === id)?.name ?? id;
						}
						if (type === "mcp") {
							return (
								snapshot.mcpServers.find((item) => item.id === id)?.name ?? id
							);
						}
						if (type === "source") {
							return viewSources.find((item) => item.id === id)?.name ?? id;
						}
						return (
							snapshot.credentials.find((item) => item.id === id)?.provider ??
							id
						);
					};
					const grantIds = new Set(grants.map((grant) => grant.id));
					const packs = snapshot.packs.filter((pack) =>
						pack.grantIds.some((id) => grantIds.has(id)),
					);
					const leases = snapshot.leases.filter(
						(lease) => lease.agentId === agentId && lease.status === "active",
					);
					if (grants.length === 0) {
						return (
							<p className="text-muted-foreground text-[12px]">
								{t("noActiveGrants")}
							</p>
						);
					}
					return (
						<div className="space-y-2">
							{grants.map((grant) => (
								<div
									key={grant.id}
									className="border-border/70 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2"
								>
									<StatusPill tone="violet">
										{grant.capabilityType === "skill"
											? "Skill"
											: grant.capabilityType === "mcp"
												? "MCP"
												: grant.capabilityType === "source"
													? t("kindMemory")
													: t("kindCredential")}
									</StatusPill>
									<span className="text-[12.5px] font-medium">
										{nameOf(grant.capabilityType, grant.capabilityId)}
									</span>
									<span className="text-muted-foreground text-[11px]">
										{MODE_KEY[grant.mode]
											? t(MODE_KEY[grant.mode])
											: grant.mode}
									</span>
									<span className="flex flex-wrap gap-1">
										{grant.scopes.map((scope) => (
											<ScopeChip key={scope} muted>
												{scope}
											</ScopeChip>
										))}
									</span>
								</div>
							))}
							<div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-[11px]">
								<span>{t("participatingPacks", { count: packs.length })}</span>
								<span>{t("activeLeases", { count: leases.length })}</span>
							</div>
						</div>
					);
				})()}
			</Panel>

			<div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
				<Panel
					kicker="MCP tools"
					title={t("toolsTitle")}
					description={t("toolsDescription")}
					badge={
						<StatusPill tone="violet">
							{t("toolsBadge", { count: GATEWAY_TOOLS.length })}
						</StatusPill>
					}
				>
					<div className="grid gap-2 sm:grid-cols-2">
						{GATEWAY_TOOLS.map((tool) => (
							<div key={tool.name} className="glass-row rounded-xl p-3">
								<div className="flex items-center gap-1.5">
									<span className="size-1.5 rounded-full bg-cyan-400" />
									<code className="text-[11.5px]">{tool.name}</code>
								</div>
								<p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
									{t(tool.descriptionKey)}
								</p>
								<div className="text-muted-foreground mt-1.5 flex items-center justify-between text-[10px]">
									<span>{t(tool.gradeKey)}</span>
									<span>M1</span>
								</div>
							</div>
						))}
					</div>
				</Panel>

				<Panel
					kicker="Connect"
					title={t("snippetTitle")}
					description={t("snippetDescription")}
					badge={
						<span className="text-muted-foreground inline-flex items-center gap-1 text-[10.5px]">
							<ShieldCheck className="size-3" />
							{t("noPlaintext")}
						</span>
					}
					action={
						<Button
							variant="outline"
							size="xs"
							disabled={!masked && !issued}
							onClick={() =>
								void copyText(issued?.snippet.snippet ?? masked?.snippet ?? "")
							}
						>
							<Copy className="size-3" />
							{copied ? t("copied") : t("copy")}
						</Button>
					}
				>
					<pre className="glass-row overflow-x-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
						{issued?.snippet.snippet ?? masked?.snippet ?? FALLBACK_SNIPPET}
					</pre>
					<div className="text-muted-foreground mt-3 flex items-center gap-1.5 text-[11px]">
						<Terminal className="size-3.5" />
						{t("gatewayNote")}
					</div>
				</Panel>
			</div>

			{actionError ? (
				<p className="text-destructive text-sm">{actionError}</p>
			) : null}

			<Modal
				open={confirmPauseAll}
				onClose={() => setConfirmPauseAll(false)}
				title={t("pauseAllTitle")}
				description={t("pauseAllDescription", { count: activeCount })}
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setConfirmPauseAll(false)}
							disabled={pausingAll}
						>
							{t("cancel")}
						</Button>
						<Button
							variant="destructive"
							size="sm"
							disabled={pausingAll}
							onClick={() => {
								setConfirmPauseAll(false);
								void pauseAll();
							}}
						>
							{pausingAll ? t("pausing") : t("confirmPauseAll")}
						</Button>
					</>
				}
			>
				<p className="text-muted-foreground text-[11.5px]">{t("pauseNote")}</p>
			</Modal>
		</div>
	);
}
