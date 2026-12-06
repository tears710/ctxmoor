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
	isAgentKind,
	issueAgentKey,
	pauseAgent,
	registerAgent,
	resumeAgent,
	startDaemonScan,
} from "@/features/context/daemon-client";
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

export const Route = createFileRoute("/context/agents")({
	component: AgentsScreen,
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

const SCOPE_DOMAIN: Record<string, string> = {
	pack: "场景包",
	mcp: "MCP",
	skill: "Skill",
	entity: "实体",
	action: "动作",
};

const GATEWAY_TOOLS = [
	{
		name: "capability.search",
		description: "在已纳管能力中检索，默认只返回元数据。",
		grade: "读",
	},
	{
		name: "capability.request",
		description: "发起能力授权申请，进入审批队列。",
		grade: "写 + 治理",
	},
	{
		name: "context.pack",
		description: "生成任务级上下文包：scope 交集 + 短期租约。",
		grade: "读 + pack",
	},
	{
		name: "action.request",
		description: "提交动作请求，按 G1 / G2 / G3 分级。",
		grade: "写 + 治理",
	},
	{
		name: "action.status",
		description: "查询动作审批与执行状态，附证据引用。",
		grade: "读",
	},
	{
		name: "ontology.search",
		description: "按 lease scope 检索本体实体，行级权限生效。",
		grade: "只读",
	},
	{
		name: "ontology.get",
		description: "读取单个实体及其可见关系。",
		grade: "只读",
	},
	{
		name: "ontology.neighbors",
		description: "沿关系边游走，最多 3 层。",
		grade: "只读",
	},
	{
		name: "ontology.stats",
		description: "按类型统计当前 lease 可见的实体与关系。",
		grade: "只读",
	},
];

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

function shortDate(timestamp: number | null | undefined): string {
	if (!timestamp) {
		return "—";
	}
	return new Date(timestamp).toLocaleDateString("zh-CN", {
		month: "2-digit",
		day: "2-digit",
	});
}

function AgentsScreen() {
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
			setActionError("复制失败，请手动选择片段文本。");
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
			setActionError(`无法识别 ${candidate.name} 的 Agent 类型。`);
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
			<ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />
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
					return SCOPE_DOMAIN[head] ?? head;
				}),
			),
		];
		return domains.length === 0 ? "暂无授权" : domains.join(" · ");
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
			kicker="Connect · 一次性"
			title="新签发的 Agent Key（仅显示一次）"
			description="关闭后无法再次读取，只能重新签发。写入 Agent 配置前请自行确认内容。"
			badge={<StatusPill tone="attention">未保存</StatusPill>}
			action={
				<Button
					variant="outline"
					size="xs"
					onClick={() => void copyText(issued.snippet.snippet)}
				>
					<Copy className="size-3" />
					{copied ? "已复制" : "复制"}
				</Button>
			}
		>
			<pre className="glass-row overflow-x-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
				{issued.snippet.snippet}
			</pre>
			<div className="mt-3 flex flex-wrap items-center justify-between gap-2">
				<span className="text-muted-foreground text-[11px]">
					{issued.name} · Key 仅在本次签发响应中出现，daemon 只存哈希。
				</span>
				<Button variant="ghost" size="xs" onClick={() => setIssued(null)}>
					我已复制，隐藏
				</Button>
			</div>
		</Panel>
	) : null;

	const keyPickerPanel =
		keyPicker && snapshot.agents.length > 0 ? (
			<Panel
				kicker="API keys"
				title="选择要签发 Key 的 Agent"
				description="每个 Agent 一个独立 Key；新 Key 会立即使旧 Key 失效。"
				badge={<StatusPill tone="violet">待签发</StatusPill>}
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
								{detailById.get(agent.id)?.hasKey ? "已有 Key" : "未签发"}
							</code>
							<Button
								size="xs"
								disabled={busyKey === agent.id}
								onClick={() => void rotateKey(agent.id, agent.name)}
							>
								<KeyRound className="size-3" />
								{busyKey === agent.id ? "签发中…" : "签发 Key"}
							</Button>
						</li>
					))}
				</ul>
			</Panel>
		) : null;

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow="L1 · 可插拔消费端"
				title="Agent 接入"
				description="发现本机 Skills、MCP 与凭据句柄，统一注册后按 Agent 收窄。换模型，不换上下文与授权关系。"
				actions={
					<>
						<Button
							variant="destructive"
							size="sm"
							disabled={activeCount === 0 || pausingAll}
							onClick={() => void pauseAll()}
						>
							<Pause className="size-3.5" />
							{pausingAll ? "暂停中…" : "全部暂停"}
						</Button>
						<Button
							size="sm"
							disabled={snapshot.agents.length === 0}
							onClick={() => setKeyPicker((open) => !open)}
						>
							<KeyRound className="size-3.5" />
							新建 API Key
						</Button>
						<Button
							variant="outline"
							size="sm"
							onClick={runScan}
							disabled={scanning}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "扫描本机能力"}
						</Button>
					</>
				}
			/>

			{issuedPanel}
			{keyPickerPanel}

			{snapshot.agents.length === 0 ? (
				<ScreenEmpty
					icon={<Server />}
					title="还没有接入 Agent"
					description="扫描本机配置后，在下方「本机发现与授权差异」里选择要接入的 Agent；扫描只读配置，不读取任何密钥。"
					action={
						<Button size="sm" onClick={runScan} disabled={scanning}>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "扫描本机能力"}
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
										{paused ? "已暂停" : "在线"}
									</StatusPill>
								</div>

								<div className="grid grid-cols-3 gap-2">
									{[
										["今日调用", formatNumber(callsToday(agent.id))],
										["场景包", formatNumber(packsFor(agent.id))],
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
											暂无授权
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
										查看调用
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
											? "处理中…"
											: paused
												? "恢复"
												: "暂停"}
									</Button>
									<span className="text-muted-foreground ml-auto text-[10.5px] tabular-nums">
										最近活跃 {shortTime(agent.lastSeenAt)}
									</span>
								</div>
							</div>
						);
					})}
				</div>
			)}

			<Panel
				kicker="Local discovery"
				title="本机发现与授权差异"
				description="只读配置与元数据；不把密钥明文交给模型，也不直接覆盖 Agent 配置。"
				badge={
					<StatusPill tone={pendingCount > 0 ? "attention" : "healthy"}>
						{pendingCount > 0 ? `${pendingCount} 项待接入` : "已全部接入"}
					</StatusPill>
				}
				action={
					<Button
						variant="outline"
						size="xs"
						onClick={() => navigate({ to: "/context/capabilities" })}
					>
						打开授权矩阵
					</Button>
				}
			>
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left text-[11.5px]">
						<thead>
							<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
								<th className="pb-2 font-medium">能力</th>
								<th className="pb-2 font-medium">当前状态</th>
								<th className="pb-2 font-medium">发现结果</th>
								<th className="pb-2 font-medium">默认策略</th>
								<th className="pb-2 font-medium">风险</th>
								<th className="pb-2 text-right font-medium">操作</th>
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
											{isAgentKind(kind) ? KIND_TEXT[kind] : "未知类型"} ·{" "}
											{registered ? "已接入" : "未接入"}
										</td>
										<td className="text-muted-foreground max-w-[220px] truncate py-2 pr-2 font-mono text-[10.5px]">
											{candidate.configPath}
										</td>
										<td className="text-muted-foreground py-2 pr-2">
											只读扫描，不写配置
										</td>
										<td className="py-2 pr-2">
											<StatusPill tone={registered ? "healthy" : "attention"}>
												{registered ? "已纳管" : "待接入"}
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
													{busy ? "签发中…" : "注册并签发"}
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
											{group[0]?.kind === "mcp" ? "MCP 配置组" : "配置组"}
										</td>
										<td className="py-2 pr-2">{names}</td>
										<td className="text-muted-foreground py-2 pr-2">
											同一配置文件 · {group.length} 项
										</td>
										<td className="text-muted-foreground py-2 pr-2">
											人工确认
										</td>
										<td className="py-2 pr-2">
											<StatusPill tone="attention">重复配置</StatusPill>
										</td>
										<td className="text-muted-foreground py-2 text-right">—</td>
									</tr>
								);
							})}
							{agentCandidates.length === 0 && duplicateGroups.length === 0 ? (
								<tr>
									<td className="text-muted-foreground py-3" colSpan={6}>
										本次扫描没有发现 Agent；先运行「扫描本机能力」。
									</td>
								</tr>
							) : null}
						</tbody>
					</table>
				</div>
			</Panel>

			<Panel
				kicker="API keys"
				title="最小权限凭据"
				description="每个 Agent 一个 Key；Key 只存哈希，明文仅在签发时显示一次。"
				badge={
					<StatusPill tone={keyedCount > 0 ? "healthy" : "neutral"}>
						{keyedCount} 个已签发
					</StatusPill>
				}
				action={
					<Button
						size="xs"
						disabled={snapshot.agents.length === 0}
						onClick={() => setKeyPicker(true)}
					>
						<KeyRound className="size-3" />
						新建 API Key
					</Button>
				}
			>
				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-left text-[11.5px]">
						<thead>
							<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
								<th className="pb-2 font-medium">名称</th>
								<th className="pb-2 font-medium">Key 前缀</th>
								<th className="pb-2 font-medium">Scope</th>
								<th className="pb-2 font-medium">最近使用</th>
								<th className="pb-2 font-medium">创建</th>
								<th className="pb-2 font-medium">状态</th>
								<th className="pb-2 text-right font-medium">操作</th>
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
											{shortDate(detail?.createdAt)}
										</td>
										<td className="py-2 pr-2">
											<StatusPill
												tone={agent.status === "active" ? "healthy" : "neutral"}
											>
												{agent.status === "active" ? "活跃" : "已暂停"}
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
													? "签发中…"
													: detail?.hasKey
														? "轮换"
														: "签发"}
											</Button>
										</td>
									</tr>
								);
							})}
							{snapshot.agents.length === 0 ? (
								<tr>
									<td className="text-muted-foreground py-3" colSpan={7}>
										还没有 API Key；先注册一个 Agent。
									</td>
								</tr>
							) : null}
						</tbody>
					</table>
				</div>
			</Panel>

			<div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
				<Panel
					kicker="MCP tools"
					title="可用工具"
					description="除此之外的调用一律拒绝；工具入参在网关侧二次校验。"
					badge={<StatusPill tone="violet">9 个已暴露</StatusPill>}
				>
					<div className="grid gap-2 sm:grid-cols-2">
						{GATEWAY_TOOLS.map((tool) => (
							<div key={tool.name} className="glass-row rounded-xl p-3">
								<div className="flex items-center gap-1.5">
									<span className="size-1.5 rounded-full bg-cyan-400" />
									<code className="text-[11.5px]">{tool.name}</code>
								</div>
								<p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
									{tool.description}
								</p>
								<div className="text-muted-foreground mt-1.5 flex items-center justify-between text-[10px]">
									<span>{tool.grade}</span>
									<span>M1</span>
								</div>
							</div>
						))}
					</div>
				</Panel>

				<Panel
					kicker="Connect"
					title="MCP 接入片段"
					description="默认连本机 daemon；私有域部署时把地址换成你的域名。"
					badge={
						<span className="text-muted-foreground inline-flex items-center gap-1 text-[10.5px]">
							<ShieldCheck className="size-3" />
							无明文凭据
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
							{copied ? "已复制" : "复制"}
						</Button>
					}
				>
					<pre className="glass-row overflow-x-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
						{issued?.snippet.snippet ?? masked?.snippet ?? FALLBACK_SNIPPET}
					</pre>
					<div className="text-muted-foreground mt-3 flex items-center gap-1.5 text-[11px]">
						<Terminal className="size-3.5" />
						网关校验 Agent Key
						后，再按场景包租约校验能力与动作等级；拒绝原因会连同 traceId
						写入审计。
					</div>
				</Panel>
			</div>

			{actionError ? (
				<p className="text-destructive text-sm">{actionError}</p>
			) : null}
		</div>
	);
}
