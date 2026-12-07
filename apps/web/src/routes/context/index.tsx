import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	ArrowRight,
	History,
	Package,
	RefreshCw,
	ScanSearch,
	ShieldCheck,
} from "lucide-react";
import { useState } from "react";

import {
	decideAction,
	startDaemonScan,
} from "@/features/context/daemon-client";
import { PACK_STATUS_LABEL, shortTime } from "@/features/context/mock-data";
import { useSnapshot, useSnapshotSource } from "@/features/context/mock-state";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScopeChip,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";
import {
	actorLabel,
	PACK_STATUS_TONE,
	RISK_META,
} from "@/features/context/view-models";
import { useT } from "@/lib/i18n";

export const Route = createFileRoute("/context/")({
	component: CockpitScreen,
});

const LOOP = [
	{
		step: "01",
		title: "扫描本机",
		description: "只读探测 Agent 配置、Skill 与 MCP 声明，密钥永不落盘。",
		to: "/context/onboarding",
		icon: ScanSearch,
	},
	{
		step: "02",
		title: "授权能力",
		description: "允许 / 只读 / 草稿 / 未授权四档，默认拒绝并即时吊销。",
		to: "/context/capabilities",
		icon: ShieldCheck,
	},
	{
		step: "03",
		title: "生成任务包",
		description: "按任务收紧允许范围，发一条限时临时授权和凭据代号。",
		to: "/context/packs",
		icon: Package,
	},
	{
		step: "04",
		title: "审计回放",
		description: "放行与拒绝都留证据链，可按 trace 逐条回放。",
		to: "/context/audit",
		icon: History,
	},
] as const;

function policySummary(policy: Record<string, unknown>): string {
	return Object.entries(policy)
		.map(([key, value]) => `${key}: ${String(value)}`)
		.join(" · ");
}

function taskGroupKey(policy: Record<string, unknown>): string {
	const taskId = policy.taskId;
	if (typeof taskId === "string" && taskId) return taskId;
	const action = policy.action ?? policy.tool;
	return typeof action === "string" && action ? action : "ungrouped";
}

function CockpitScreen() {
	const t = useT();
	const { status, snapshot, error, retry } = useSnapshot();
	const { source } = useSnapshotSource();
	const [scanning, setScanning] = useState(false);
	const [scanError, setScanError] = useState<string | null>(null);
	const [deciding, setDeciding] = useState<string | null>(null);

	const runScan = async () => {
		setScanning(true);
		setScanError(null);
		try {
			await startDaemonScan();
			setTimeout(retry, 1200);
		} catch (cause) {
			setScanError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setScanning(false);
		}
	};

	const decide = async (id: string, decision: "approved" | "denied") => {
		setDeciding(id);
		setScanError(null);
		try {
			await decideAction(id, decision);
			retry();
		} catch (cause) {
			setScanError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setDeciding(null);
		}
	};

	if (status === "loading") {
		return <ScreenSkeleton stats={4} rows={2} />;
	}
	if (status === "error" || !snapshot) {
		return (
			<ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />
		);
	}
	if (snapshot.agents.length === 0 && snapshot.skills.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow="Context OS · M1"
					title="总览"
					description="你的 AI 助手能用哪些资料、哪些被拦下，都在这里看。"
				/>
				<ScreenEmpty
					title="还没有加入任何助手"
					description="先检查本机装了什么，再决定允许助手用哪些。"
					action={
						<Link to="/context/onboarding">
							<Button size="sm">
								开始首次激活
								<ArrowRight className="size-3.5" />
							</Button>
						</Link>
					}
				/>
			</div>
		);
	}

	const { stats } = snapshot;
	const activePacks = snapshot.packs.filter((pack) => pack.status === "active");
	const pending = snapshot.actions.filter(
		(action) => action.status === "pending",
	);
	const lease = snapshot.leases.find((item) => item.status === "active");

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow="Context OS · M1"
				title="总览"
				description="你的 AI 助手能用哪些资料、哪些被拦下，都在这里看。检查、允许、打包、留记录，四步走完。"
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={runScan}
							disabled={scanning}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "扫描本机"}
						</Button>
						<Link to="/context/packs">
							<Button size="sm">
								<Package className="size-3.5" />
								新建任务包
							</Button>
						</Link>
					</>
				}
			/>

			{scanError ? (
				<p className="text-destructive text-[12px]">{scanError}</p>
			) : null}

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label="加入 Agent"
					value={stats.agents}
					unit="个"
					hint={`${snapshot.agents.filter((a) => a.status === "active").length} 个在线`}
				/>
				<StatCard
					label="生效任务包"
					value={stats.activePacks}
					unit="个"
					hint="任务级最小 scope"
				/>
				<StatCard
					label="今日受控调用"
					value={formatNumber(stats.callsToday)}
					hint={`留证 ${stats.evidenceToday} 条`}
				/>
				<StatCard
					label="放行率"
					value={`${stats.passRate}%`}
					hint={`今日拒绝 ${stats.deniesToday} 次`}
					badge={<StatusPill tone="healthy">正常</StatusPill>}
				/>
			</div>

			<Panel
				kicker="Control loop"
				title="四步走完"
				description="每次调用过四道检查：身份、允许范围、凭据、动作审批。少一道就拦下。"
			>
				<div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
					{LOOP.map((item) => {
						const Icon = item.icon;
						return (
							<Link
								key={item.step}
								to={item.to}
								className="glass-row group hover:border-border flex flex-col gap-2 rounded-xl p-4 transition-colors"
							>
								<div className="flex items-center justify-between">
									<span className="font-heading text-muted-foreground text-[11px] tabular-nums">
										{item.step}
									</span>
									<Icon className="text-muted-foreground size-4" />
								</div>
								<div className="font-heading text-[13px] font-medium">
									{item.title}
								</div>
								<p className="text-muted-foreground text-[11px] leading-relaxed">
									{item.description}
								</p>
								<span className="text-muted-foreground group-hover:text-foreground mt-1 inline-flex items-center gap-1 text-[10.5px]">
									进入
									<ArrowRight className="size-3" />
								</span>
							</Link>
						);
					})}
				</div>
			</Panel>

			<div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
				<Panel
					title="待审批动作"
					badge={
						pending.length > 0 ? (
							<StatusPill tone="attention">{pending.length} 待处理</StatusPill>
						) : (
							<StatusPill tone="healthy">已清空</StatusPill>
						)
					}
					action={
						<Link to="/context/audit">
							<Button variant="ghost" size="xs">
								全部审计
								<ArrowRight className="size-3" />
							</Button>
						</Link>
					}
				>
					{pending.length === 0 ? (
						<p className="text-muted-foreground py-6 text-center text-[12px]">
							没有待审批动作，Agent 当前只能做只读或草稿操作。
						</p>
					) : (
						<ul className="divide-border/50 divide-y">
							{pending.map((action) => {
								const risk = RISK_META[action.riskLevel];
								const agent = actorLabel(snapshot, action.agentId);
								return (
									<li
										key={action.id}
										className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0"
									>
										<StatusPill tone={risk.tone}>{t(risk.labelKey)}</StatusPill>
										<div className="min-w-0 flex-1">
											<div className="font-mono text-[11.5px]">
												{action.actionType}
											</div>
											<div className="text-muted-foreground truncate text-[11px]">
												{agent.label} · {action.target}
											</div>
										</div>
										<div className="flex items-center gap-1.5">
											<Button
												variant="outline"
												size="xs"
												disabled={source !== "live" || deciding !== null}
												onClick={() => void decide(action.id, "approved")}
											>
												{deciding === action.id ? "处理中…" : "批准"}
											</Button>
											<Button
												variant="ghost"
												size="xs"
												disabled={source !== "live" || deciding !== null}
												onClick={() => void decide(action.id, "denied")}
											>
												拒绝
											</Button>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</Panel>

				<Panel
					kicker="Runtime lease"
					title="生效中的临时授权"
					description="临时授权到期就失效，不会自动续。"
				>
					{lease ? (
						<div className="space-y-3">
							<div className="flex items-center justify-between gap-2">
								<div className="font-heading text-[13px]">
									{snapshot.agents.find((a) => a.id === lease.agentId)?.name ??
										lease.agentId}
								</div>
								<StatusPill tone="healthy">有效</StatusPill>
							</div>
							<div className="text-muted-foreground text-[11px]">
								任务包 ·{" "}
								{snapshot.packs.find((p) => p.id === lease.packId)?.task ??
									lease.packId}
							</div>
							<div className="flex flex-wrap gap-1.5">
								{lease.scopes.map((scope) => (
									<ScopeChip key={scope}>{scope}</ScopeChip>
								))}
							</div>
							<div className="text-muted-foreground border-border/50 flex justify-between border-t pt-2 text-[11px] tabular-nums">
								<span>最近使用 {shortTime(lease.usedAt)}</span>
								<span>到期 {shortTime(lease.expiresAt)}</span>
							</div>
						</div>
					) : (
						<p className="text-muted-foreground py-6 text-center text-[12px]">
							当前没有生效中的临时授权。
						</p>
					)}
				</Panel>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
				<Panel
					title="最近事件"
					action={
						<Link to="/context/audit">
							<Button variant="ghost" size="xs">
								审计回放
								<ArrowRight className="size-3" />
							</Button>
						</Link>
					}
				>
					<div className="space-y-3">
						{Object.entries(
							Object.groupBy(snapshot.audit.slice(0, 12), (event) =>
								taskGroupKey(event.policy),
							),
						).map(([taskId, events = []]) => (
							<div key={taskId} className="space-y-1">
								<div className="flex items-center gap-2">
									<span className="text-muted-foreground text-[10.5px]">
										taskId
									</span>
									<span className="min-w-0 flex-1 truncate font-mono text-[11px]">
										{taskId}
									</span>
									<StatusPill tone="neutral">{events.length} 事件</StatusPill>
								</div>
								<ul className="divide-border/50 divide-y">
									{events.map((event) => {
										const actor = actorLabel(snapshot, event.actor);
										const result =
											event.result === "denied"
												? { tone: "risk" as const, label: "拒绝" }
												: event.result === "pending"
													? { tone: "attention" as const, label: "待审批" }
													: { tone: "healthy" as const, label: "放行" };
										return (
											<li
												key={event.id}
												className="flex flex-wrap items-center gap-3 py-2 first:pt-0 last:pb-0"
											>
												<span className="text-muted-foreground w-12 shrink-0 text-[10.5px] tabular-nums">
													{shortTime(event.occurredAt)}
												</span>
												<span className="w-20 shrink-0 truncate text-[11.5px]">
													{actor.label}
												</span>
												<span className="text-muted-foreground min-w-0 flex-1 truncate font-mono text-[10.5px]">
													{policySummary(event.policy)}
												</span>
												<StatusPill tone={result.tone}>
													{result.label}
												</StatusPill>
											</li>
										);
									})}
								</ul>
							</div>
						))}
					</div>
				</Panel>

				<Panel
					title="生效中的任务包"
					action={
						<Link to="/context/packs">
							<Button variant="ghost" size="xs">
								管理
								<ArrowRight className="size-3" />
							</Button>
						</Link>
					}
				>
					{activePacks.length === 0 ? (
						<p className="text-muted-foreground py-6 text-center text-[12px]">
							还没有生效中的任务包。
						</p>
					) : (
						<ul className="space-y-2.5">
							{activePacks.map((pack) => (
								<li key={pack.id} className="glass-row rounded-xl px-3 py-2.5">
									<div className="flex items-center justify-between gap-2">
										<span className="truncate text-[12px]">{pack.task}</span>
										<StatusPill tone={PACK_STATUS_TONE[pack.status]}>
											{PACK_STATUS_LABEL[pack.status]}
										</StatusPill>
									</div>
									<div className="text-muted-foreground mt-1.5 flex flex-wrap gap-1">
										{pack.scopes.map((scope) => (
											<ScopeChip key={scope} muted>
												{scope}
											</ScopeChip>
										))}
									</div>
								</li>
							))}
						</ul>
					)}
				</Panel>
			</div>
		</div>
	);
}
