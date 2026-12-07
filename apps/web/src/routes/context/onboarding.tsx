import type { ScanCandidate } from "@ctxmoor/core";
import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	ArrowRight,
	Check,
	KeyRound,
	RefreshCw,
	ScanSearch,
	Sparkles,
	Terminal,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
	type AgentDto,
	type AgentSnippet,
	fetchAgentSnippet,
	fetchAgents,
	onboardScan,
	type PackPreviewResult,
	previewPack,
	startDaemonScan,
} from "@/features/context/daemon-client";
import { PACK_STATUS_LABEL, shortTime } from "@/features/context/mock-data";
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
import {
	DIFF_RISK_META,
	MODE_META,
	PACK_STATUS_TONE,
} from "@/features/context/view-models";
import { useT } from "@/lib/i18n";

export const Route = createFileRoute("/context/onboarding")({
	component: OnboardingScreen,
});

const KIND_LABEL: Record<string, string> = {
	agent: "Agent",
	skill: "Skill",
	mcp: "MCP",
};

function candidateState(
	candidate: ScanCandidate,
	snapshot: {
		agents: Array<{ name: string; configPath: string | null }>;
		skills: Array<{ name: string }>;
		mcpServers: Array<{ name: string }>;
	},
): { label: string; tone: "healthy" | "neutral" } {
	if (candidate.kind === "agent") {
		const connected = snapshot.agents.some(
			(agent) =>
				agent.name.toLowerCase() === candidate.name.toLowerCase() ||
				(candidate.configPath !== null &&
					agent.configPath === candidate.configPath),
		);
		return connected
			? { label: "已接入", tone: "healthy" }
			: { label: "已发现", tone: "neutral" };
	}
	const registered =
		candidate.kind === "skill"
			? snapshot.skills.some((skill) => skill.name === candidate.name)
			: snapshot.mcpServers.some((server) => server.name === candidate.name);
	return registered
		? { label: "已加入", tone: "healthy" }
		: { label: "已发现", tone: "neutral" };
}

function OnboardingScreen() {
	const t = useT();
	const { status, snapshot, error, retry } = useSnapshot();
	const [scanning, setScanning] = useState(false);
	const [scanError, setScanError] = useState<string | null>(null);
	const [detailAgents, setDetailAgents] = useState<AgentDto[] | null>(null);
	const [snippet, setSnippet] = useState<AgentSnippet | null>(null);
	const [packPreview, setPackPreview] = useState<PackPreviewResult | null>(
		null,
	);
	const [previewing, setPreviewing] = useState(false);
	const [previewError, setPreviewError] = useState<string | null>(null);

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

	const [onboarding, setOnboarding] = useState(false);
	const [onboardNote, setOnboardNote] = useState<string | null>(null);

	const runOnboard = async () => {
		const id = snapshot?.scan.id;
		if (!id) {
			setScanError("先检查一次本机，再加入检查到的项目。");
			return;
		}
		setOnboarding(true);
		setScanError(null);
		setOnboardNote(null);
		try {
			const result = await onboardScan(id);
			setOnboardNote(
				`已加入 ${result.report.agents} 个助手 · ${result.report.skills} 个技能 · ${result.report.mcp} 个工具服务，跳过 ${result.report.skipped} 项；整理出 ${result.ontology.entities} 个词条。`,
			);
			retry();
		} catch (cause) {
			setScanError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setOnboarding(false);
		}
	};

	const scanId = snapshot?.scan.id;
	useEffect(() => {
		if (!scanId) {
			return;
		}
		let alive = true;
		const load = async () => {
			try {
				const list = await fetchAgents();
				if (!alive) {
					return;
				}
				setDetailAgents(list);
				const withKey = list.find((agent) => agent.hasKey);
				if (!withKey) {
					setSnippet(null);
					return;
				}
				const masked = await fetchAgentSnippet(withKey.id).catch(() => null);
				if (alive) {
					setSnippet(masked);
				}
			} catch {
				if (alive) {
					setDetailAgents(null);
				}
			}
		};
		void load();
		return () => {
			alive = false;
		};
	}, [scanId]);

	if (status === "loading") {
		return <ScreenSkeleton stats={0} rows={3} />;
	}
	if (status === "error" || !snapshot) {
		return (
			<ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />
		);
	}
	if (snapshot.candidates.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow="首次激活 · 约 10 分钟"
					title="让一个助手用上你批准的资料"
					description="检查本机 → 你确认允许 → 生成任务包 → 复制连接片段。四步之后，助手只能拿到你批准的那部分资料。"
				/>
				<ScreenEmpty
					icon={<ScanSearch />}
					title="还没有扫描到本机 Agent"
					description="确认本机装了 Qoder / Claude Code / Codex 后再检查；只读配置，不读密钥。"
					action={
						<Button size="sm" onClick={runScan} disabled={scanning}>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "开始扫描"}
						</Button>
					}
				/>
				{scanError ? (
					<p className="text-destructive text-sm">{scanError}</p>
				) : null}
			</div>
		);
	}

	const meetingPack =
		snapshot.packs.find((pack) => pack.status === "active") ??
		snapshot.packs[0];
	const keyAgent = detailAgents?.find((agent) => agent.hasKey) ?? null;
	const activePack = snapshot.packs.find((pack) => pack.status === "active");

	const steps = [
		{
			step: "01",
			title: "扫描探测",
			description: "读取本机 Agent 配置、Skill 与 MCP 声明，不读取密钥。",
			done: snapshot.candidates.length > 0,
			detail: `${snapshot.scan.agentsFound} Agent · ${snapshot.scan.skillsFound + snapshot.scan.mcpFound} 能力`,
		},
		{
			step: "02",
			title: "确认授权",
			description: "逐条确认能力范围，默认拒绝，scope 只能收窄。",
			done: snapshot.grants.length > 0,
			detail: `${snapshot.grants.length} 条授权`,
		},
		{
			step: "03",
			title: "生成任务包",
			description: "按任务发一条限时临时授权和凭据代号。",
			done: activePack !== undefined,
			detail: meetingPack
				? `${meetingPack.task} · ${PACK_STATUS_LABEL[meetingPack.status]}`
				: "尚未创建",
		},
		{
			step: "04",
			title: "接入 Agent",
			description: "签发 Agent Key，接入后即可受控调用。",
			done: keyAgent !== null,
			detail: keyAgent
				? `已签发 · ${snippet?.maskedKey ?? "ctx_agent_***"}`
				: "等待签发 Agent Key",
		},
	];
	const doneCount = steps.filter((item) => item.done).length;
	const currentIndex = steps.findIndex((item) => !item.done);

	const runPackPreview = async () => {
		if (!meetingPack) {
			return;
		}
		setPreviewing(true);
		setPreviewError(null);
		try {
			setPackPreview(await previewPack(meetingPack.id));
			retry();
		} catch (cause) {
			setPreviewError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setPreviewing(false);
		}
	};
	const visiblePreview =
		meetingPack && packPreview?.packId === meetingPack.id ? packPreview : null;

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow="首次激活 · 约 10 分钟"
				title="让一个助手用上你批准的资料"
				description="检查本机 → 你确认允许 → 生成任务包 → 复制连接片段。四步之后，助手只能拿到你批准的那部分资料。"
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={runScan}
							disabled={scanning}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "重新扫描"}
						</Button>
						<Button
							size="sm"
							onClick={runOnboard}
							disabled={onboarding || !snapshot.scan.id}
						>
							<Sparkles className="size-3.5" />
							{onboarding ? "加入中…" : "一键加入检查到的项目"}
						</Button>
					</>
				}
			/>

			{scanError ? (
				<p className="text-destructive text-sm">{scanError}</p>
			) : null}
			{onboardNote ? (
				<p className="text-muted-foreground text-[12px]">{onboardNote}</p>
			) : null}

			<Panel
				kicker="Progress"
				title="激活进度"
				badge={
					<StatusPill tone={doneCount === steps.length ? "healthy" : "syncing"}>
						{doneCount} / {steps.length}
					</StatusPill>
				}
			>
				<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
					{steps.map((item, index) => {
						const current = !item.done && index === currentIndex;
						return (
							<div
								key={item.step}
								className={
									item.done
										? "glass-row rounded-xl p-4"
										: current
											? "rounded-xl border border-violet-400/30 bg-violet-400/8 p-4"
											: "border-border/50 rounded-xl border border-dashed p-4"
								}
							>
								<div className="flex items-center justify-between">
									<span className="font-heading text-muted-foreground text-[11px] tabular-nums">
										{item.step}
									</span>
									{item.done ? (
										<span className="flex size-5 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-600 dark:text-emerald-300">
											<Check className="size-3" />
										</span>
									) : current ? (
										<StatusPill tone="violet">当前</StatusPill>
									) : (
										<StatusPill tone="neutral">待开始</StatusPill>
									)}
								</div>
								<div className="font-heading mt-2 text-[13px] font-medium">
									{item.title}
								</div>
								<p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
									{item.description}
								</p>
								<div className="text-muted-foreground mt-2 text-[10.5px]">
									{item.detail}
								</div>
							</div>
						);
					})}
				</div>
			</Panel>

			<div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
				<div className="space-y-4">
					<Panel
						kicker="Step 01 · Scan"
						title="扫描结果"
						badge={
							<StatusPill
								tone={snapshot.scan.status === "succeeded" ? "healthy" : "risk"}
							>
								{snapshot.scan.status === "succeeded" ? "已完成" : "异常"}
							</StatusPill>
						}
						description={`开始 ${shortTime(snapshot.scan.startedAt)} · 只读配置，不落密钥`}
					>
						<div className="mb-4 grid grid-cols-3 gap-2">
							{[
								["Agent", snapshot.scan.agentsFound],
								["Skill", snapshot.scan.skillsFound],
								["MCP", snapshot.scan.mcpFound],
							].map(([label, value]) => (
								<div key={label} className="glass-row rounded-lg px-3 py-2">
									<div className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
										{label}
									</div>
									<div className="font-heading mt-0.5 text-lg tabular-nums">
										{value}
									</div>
								</div>
							))}
						</div>
						<ul className="divide-border/50 divide-y">
							{snapshot.candidates.map((candidate) => {
								const state = candidateState(candidate, snapshot);
								return (
									<li
										key={`${candidate.kind}-${candidate.name}-${candidate.configPath}`}
										className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0"
									>
										<span className="text-muted-foreground w-12 shrink-0 text-[10px] tracking-[0.12em] uppercase">
											{KIND_LABEL[candidate.kind] ?? candidate.kind}
										</span>
										<span className="min-w-0 flex-1 truncate text-[12px]">
											{candidate.name}
										</span>
										<span className="text-muted-foreground max-w-[46%] truncate font-mono text-[10.5px]">
											{candidate.configPath}
										</span>
										<StatusPill tone={state.tone}>{state.label}</StatusPill>
									</li>
								);
							})}
						</ul>
					</Panel>

					<Panel
						kicker="Step 02 · Grant"
						title="授权建议"
						description="默认拒绝；只读与草稿档位会进一步收窄 scope。"
					>
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-left text-[11.5px]">
								<thead>
									<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
										<th className="pb-2 font-medium">Agent</th>
										<th className="pb-2 font-medium">能力</th>
										<th className="pb-2 font-medium">模式</th>
										<th className="pb-2 font-medium">Scope</th>
										<th className="pb-2 text-right font-medium">风险</th>
									</tr>
								</thead>
								<tbody className="divide-border/50 divide-y">
									{snapshot.grantDiff.map((row) => {
										const mode = MODE_META[row.mode];
										const risk = DIFF_RISK_META[row.risk];
										return (
											<tr key={`${row.agent}-${row.capability}`}>
												<td className="py-2 pr-2 whitespace-nowrap">
													{row.agent}
												</td>
												<td className="py-2 pr-2">{row.capability}</td>
												<td className="py-2 pr-2">
													<StatusPill tone={mode.tone}>
														{t(mode.labelKey)}
													</StatusPill>
												</td>
												<td className="py-2 pr-2">
													<div className="flex flex-wrap gap-1">
														{row.scopes.length === 0 ? (
															<span className="text-muted-foreground">—</span>
														) : (
															row.scopes.map((scope) => (
																<ScopeChip key={scope} muted>
																	{scope}
																</ScopeChip>
															))
														)}
													</div>
												</td>
												<td className="py-2 text-right">
													<StatusPill tone={risk.tone}>
														{t(risk.labelKey)}
													</StatusPill>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					</Panel>
				</div>

				<div className="space-y-4">
					<Panel
						kicker="Step 03 · Pack"
						title="第一个任务包"
						badge={
							<StatusPill
								tone={
									meetingPack ? PACK_STATUS_TONE[meetingPack.status] : "neutral"
								}
							>
								{meetingPack ? PACK_STATUS_LABEL[meetingPack.status] : "未创建"}
							</StatusPill>
						}
						description="任务级最小 scope，TTL 到期自动失效。"
					>
						{meetingPack ? (
							<div className="glass-row space-y-1 rounded-xl p-3">
								<div className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
									任务
								</div>
								<div className="font-heading text-[13px]">
									{meetingPack.task}
								</div>
								<div className="flex flex-wrap gap-1.5 pt-1">
									{meetingPack.scopes.length === 0 ? (
										<ScopeChip muted>未设置 scope</ScopeChip>
									) : (
										meetingPack.scopes.map((scope) => (
											<ScopeChip key={scope}>{scope}</ScopeChip>
										))
									)}
								</div>
							</div>
						) : (
							<p className="text-muted-foreground text-[11.5px]">
								还没有任务包。先到「任务包」页写清任务、勾选允许范围，再回来预览。
							</p>
						)}

						<div className="mt-4 space-y-2">
							<div className="flex items-center justify-between text-[11px]">
								<span className="text-muted-foreground">Token 预算</span>
								<span className="tabular-nums">
									{meetingPack ? formatNumber(meetingPack.tokenBudget) : "—"}{" "}
									tokens
								</span>
							</div>
							{visiblePreview ? (
								<div className="glass-row space-y-1 rounded-lg px-3 py-2 text-[10.5px] tabular-nums">
									<div>
										预计 {formatNumber(visiblePreview.estimatedTokens)} tokens ·{" "}
										{visiblePreview.effectiveScopes.length} 个有效 scope
									</div>
									<div className="text-muted-foreground">
										{visiblePreview.allowed
											? "共同允许的范围非空，可激活"
											: `共同允许的范围为空：${[...new Set(visiblePreview.capabilities.flatMap((cap) => cap.reasons))].join(", ") || "缺少授权"}`}
									</div>
								</div>
							) : (
								<p className="text-muted-foreground text-[10.5px]">
									预览会由 daemon 计算 允许范围，不写入任何授权。
								</p>
							)}
							{previewError ? (
								<p className="text-destructive text-[10.5px]">{previewError}</p>
							) : null}
						</div>

						<div className="mt-4 flex flex-wrap gap-2">
							<Link to="/context/packs" search={{ new: true }}>
								<Button size="sm">
									<Sparkles className="size-3.5" />
									生成任务包
								</Button>
							</Link>
							<Button
								variant="outline"
								size="sm"
								onClick={() => void runPackPreview()}
								disabled={!meetingPack || previewing}
							>
								{previewing ? "计算中…" : "预览 允许范围"}
							</Button>
						</div>
					</Panel>

					<Panel
						kicker="Step 04 · Connect"
						title="接入片段"
						badge={
							<StatusPill tone={keyAgent ? "healthy" : "attention"}>
								{keyAgent ? "已签发" : "待签发"}
							</StatusPill>
						}
					>
						<div className="space-y-3">
							<div className="glass-row space-y-1 rounded-xl p-3">
								<div className="text-muted-foreground flex items-center gap-1.5 text-[10px] tracking-[0.14em] uppercase">
									<Terminal className="size-3" />
									MCP 端点
								</div>
								<code className="block font-mono text-[11.5px]">
									http://127.0.0.1:8787/mcp
								</code>
							</div>
							<div className="glass-row space-y-1 rounded-xl p-3">
								<div className="text-muted-foreground flex items-center gap-1.5 text-[10px] tracking-[0.14em] uppercase">
									<KeyRound className="size-3" />
									Agent Key
								</div>
								<code className="block font-mono text-[11.5px]">
									{snippet?.maskedKey ?? "ctx_agent_***"}
								</code>
								<div className="text-muted-foreground text-[10.5px]">
									只显示掩码。明文仅在生成时展示一次，之后无法再次读取。
								</div>
							</div>
							<div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-300">
								<Check className="size-3.5" />
								Agent 调用只会命中本机 daemon
							</div>
							<Link to="/context/agents">
								<Button variant="outline" size="sm">
									{keyAgent ? "轮换或查看接入片段" : "去签发 Agent Key"}
									<ArrowRight className="size-3.5" />
								</Button>
							</Link>
						</div>
					</Panel>
				</div>
			</div>
		</div>
	);
}
