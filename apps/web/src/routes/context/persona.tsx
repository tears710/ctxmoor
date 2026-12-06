import { Button, buttonVariants } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Bot, Pause, Play, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
	type AgentDto,
	fetchAgents,
	fetchTwins,
	pauseTwin,
	type ResolvedTwin,
	resolveTwin,
	resumeTwin,
	type TwinDto,
} from "@/features/context/daemon-client";
import { useSnapshot } from "@/features/context/mock-state";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
	ScopeChip,
	StatCard,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/persona")({
	component: PersonaScreen,
});

const MODE_LABEL: Record<string, string> = {
	allow: "可执行",
	readonly: "只读",
	draft: "仅草稿",
	deny: "禁用",
};

function PersonaScreen() {
	const { snapshot } = useSnapshot();
	const [twins, setTwins] = useState<TwinDto[] | null>(null);
	const [agents, setAgents] = useState<AgentDto[]>([]);
	const [error, setError] = useState<Error | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [resolved, setResolved] = useState<Record<string, ResolvedTwin>>({});
	const [selectedId, setSelectedId] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const [nextTwins, nextAgents] = await Promise.all([
				fetchTwins(),
				fetchAgents().catch(() => []),
			]);
			setTwins(nextTwins);
			setAgents(nextAgents);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const agentId = agents[0]?.id ?? "";

	const [resolvedVersion, setResolvedVersion] = useState(0);
	useEffect(() => {
		if (!agentId || !twins) return;
		let cancelled = false;
		void (async () => {
			const entries = await Promise.all(
				twins.map(async (twin) => {
					try {
						const result = await resolveTwin(twin.id, agentId);
						return [twin.id, result] as const;
					} catch {
						return null;
					}
				}),
			);
			if (cancelled) return;
			setResolved(
				Object.fromEntries(entries.filter((entry) => entry !== null)),
			);
		})();
		return () => {
			cancelled = true;
		};
	}, [agentId, twins, resolvedVersion]);

	const toggle = async (twin: TwinDto) => {
		setBusy(twin.id);
		setActionError(null);
		try {
			if (twin.status === "active") await pauseTwin(twin.id);
			else await resumeTwin(twin.id);
			await load();
			setResolvedVersion((value) => value + 1);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const selected =
		twins?.find((twin) => twin.id === selectedId) ?? twins?.[0] ?? null;
	const resolvedSelected = selected ? resolved[selected.id] : undefined;
	const activeCount = (twins ?? []).filter((twin) => twin.status === "active").length;
	const packName = new Map((snapshot?.packs ?? []).map((pack) => [pack.id, pack.task]));
	const budget = resolvedSelected?.tokenBudget ?? 0;
	const used = resolvedSelected?.estimatedTokens ?? 0;
	const ratio = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;

	if (!twins && !error) {
		return <ScreenSkeleton stats={4} rows={1} />;
	}
	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="violet"
				eyebrow="L3 · 人格与元评测"
				title="人格与评测"
				description="每个分身是一套人格档案：绑定场景包、范围与授权。人格只提供默认偏好，动作仍按风险单独计算 G1 / G2 / G3。"
				actions={
					<Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void load()}>
						<RefreshCw className="size-3.5" />
						刷新
					</Button>
				}
			/>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			{twins && twins.length === 0 ? (
				<Panel>
					<ScreenEmpty
						icon={<Bot />}
						title="还没有人格档案"
						description="人格档案由分身定义：先到「场景包」确认包模板，再在分身里绑定人格。"
						action={
							<Link
								to="/context/packs"
								className={buttonVariants({ size: "sm" })}
							>
								前往场景包
							</Link>
						}
					/>
				</Panel>
			) : (
				<>
					<div className="grid gap-3 sm:grid-cols-4">
						<StatCard
							label="人格档案"
							value={formatNumber(twins?.length ?? 0)}
							unit="套"
							hint="来自分身定义"
						/>
						<StatCard label="启用中" value={formatNumber(activeCount)} hint="可被 Agent 解析" />
						<StatCard
							label="场景包"
							value={formatNumber(snapshot?.packs.length ?? 0)}
							hint="绑定来源"
						/>
						<StatCard
							label="已选预算"
							value={formatNumber(budget)}
							unit="tokens"
							hint={`已用 ${formatNumber(used)}`}
						/>
					</div>

					<div className="grid gap-4 xl:grid-cols-[0.95fr_1.05fr]">
						<Panel
							kicker="Personas"
							title="人格档案"
							badge={<StatusPill tone="violet">{twins?.length ?? 0} 套</StatusPill>}
						>
							<div className="space-y-2">
								{(twins ?? []).map((twin) => {
									const resolvedTwin = resolved[twin.id];
									return (
										<button
											key={twin.id}
											type="button"
											onClick={() => setSelectedId(twin.id)}
											className={cn(
												"border-border/70 w-full rounded-lg border p-2.5 text-left transition-colors",
												selected?.id === twin.id
													? "border-foreground/25 bg-foreground/[0.04]"
													: "hover:bg-muted/40",
											)}
										>
											<div className="flex items-center gap-2">
												<span className="border-border bg-background grid size-8 place-items-center rounded-md border">
													<Bot className="size-4" />
												</span>
												<span className="min-w-0 flex-1">
													<span className="block truncate text-[12.5px] font-medium">
														{twin.name}
													</span>
													<span className="text-muted-foreground block truncate text-[10.5px]">
														{twin.persona ?? "未填写人格描述"}
													</span>
												</span>
												<StatusPill tone={twin.status === "active" ? "healthy" : "neutral"}>
													{twin.status === "active" ? "启用" : "暂停"}
												</StatusPill>
											</div>
											<div className="mt-2 flex flex-wrap gap-1">
												<ScopeChip muted>
													{packName.get(twin.packId ?? "") ?? twin.packId ?? "未绑定包"}
												</ScopeChip>
												{twin.scopes.slice(0, 3).map((scope) => (
													<ScopeChip key={scope} muted>
														{scope}
													</ScopeChip>
												))}
												{twin.scopes.length > 3 ? (
													<ScopeChip muted>+{twin.scopes.length - 3}</ScopeChip>
												) : null}
											</div>
											<div className="text-muted-foreground mt-2 flex items-center gap-3 text-[10.5px]">
												<span>
													能力 <strong>{resolvedTwin?.capabilities.length ?? "—"}</strong>
												</span>
												<span>
													预算 <strong>{formatNumber(resolvedTwin?.tokenBudget ?? 0)}</strong>
												</span>
												<span>
													治理 <strong>{resolvedTwin ? "按动作计算" : "未解析"}</strong>
												</span>
											</div>
										</button>
									);
								})}
							</div>
							<p className="text-muted-foreground mt-3 text-[10.5px] leading-4">
								人格只提供默认治理偏好；每个动作仍按风险计算 G1 / G2 / G3，Agent 不可自改等级。
							</p>
						</Panel>

						<div className="space-y-4">
							<Panel
								kicker="Resolution"
								title={selected?.name ?? "选择人格"}
								badge={
									selected ? (
										<StatusPill tone={selected.status === "active" ? "healthy" : "neutral"}>
											{selected.status === "active" ? "启用中" : "已暂停"}
										</StatusPill>
									) : null
								}
								action={
									selected ? (
										<Button
											variant="outline"
											size="sm"
											disabled={busy === selected.id}
											onClick={() => void toggle(selected)}
										>
											{selected.status === "active" ? (
												<Pause className="size-3.5" />
											) : (
												<Play className="size-3.5" />
											)}
											{selected.status === "active" ? "暂停" : "启用"}
										</Button>
									) : null
								}
							>
								{selected ? (
									<div className="space-y-3">
										<div className="grid gap-1.5 text-[11.5px]">
											<div className="flex items-center justify-between gap-2">
												<span className="text-muted-foreground">场景包</span>
												<span className="font-mono text-[10.5px]">
													{packName.get(selected.packId ?? "") ?? selected.packId ?? "—"}
												</span>
											</div>
											<div className="flex items-center justify-between gap-2">
												<span className="text-muted-foreground">解析 Agent</span>
												<span className="font-mono text-[10.5px]">
													{agents[0]?.name ?? "暂无 Agent"}
												</span>
											</div>
											<div className="flex items-center justify-between gap-2">
												<span className="text-muted-foreground">授权条目</span>
												<span className="font-mono">{selected.grantIds.length}</span>
											</div>
										</div>

										<div>
											<div className="text-muted-foreground flex items-center justify-between text-[10.5px]">
												<span>Token 预算占用</span>
												<span className="font-mono">
													{formatNumber(used)} / {formatNumber(budget)}
												</span>
											</div>
											<div className="border-border/70 mt-1 h-1.5 overflow-hidden rounded-full border">
												<div
													className={cn(
														"h-full",
														ratio > 90 ? "bg-amber-500" : "bg-emerald-500",
													)}
													style={{ width: `${ratio}%` }}
												/>
											</div>
										</div>

										{resolvedSelected ? (
											<div>
												<div className="text-muted-foreground mb-1 text-[10.5px]">
													解析出的能力 · {resolvedSelected.capabilities.length}
												</div>
												<div className="divide-border/70 max-h-[220px] divide-y overflow-y-auto text-[11.5px]">
													{resolvedSelected.capabilities.map((capability) => (
														<div
															key={`${capability.type}:${capability.id}`}
															className="flex items-center gap-2 py-1.5"
														>
															<span className="text-muted-foreground w-14 shrink-0 font-mono text-[10px]">
																{capability.type}
															</span>
															<span className="min-w-0 flex-1 truncate font-mono text-[10.5px]">
																{capability.id}
															</span>
															<StatusPill
																tone={
																	capability.mode === "deny"
																		? "risk"
																		: capability.mode === "allow"
																			? "healthy"
																			: "attention"
																}
															>
																{MODE_LABEL[capability.mode] ?? capability.mode}
															</StatusPill>
														</div>
													))}
													{resolvedSelected.capabilities.length === 0 ? (
														<p className="text-muted-foreground py-2 text-[11px]">
															该人格当前解析不到能力，检查场景包与授权。
														</p>
													) : null}
												</div>
											</div>
										) : (
											<p className="text-muted-foreground text-[11px]">
												{agents.length === 0
													? "需要先接入一个 Agent 才能解析人格。"
													: "解析中…"}
											</p>
										)}
									</div>
								) : null}
							</Panel>

							<Panel
								kicker="Constitution"
								title="宪法 · 永不自动修改"
								badge={
									<StatusPill tone="violet">
										<Sparkles className="size-3" />
										固定
									</StatusPill>
								}
							>
								<div className="grid grid-cols-2 gap-2 text-[11.5px]">
									<div className="border-border/70 rounded border p-2">
										<strong className="block text-[16px]">6</strong>
										<span className="text-muted-foreground text-[10.5px]">内核概念</span>
									</div>
									<div className="border-border/70 rounded border p-2">
										<strong className="block text-[16px]">L0</strong>
										<span className="text-muted-foreground text-[10.5px]">原样层不可变</span>
									</div>
									<div className="border-border/70 rounded border p-2">
										<strong className="block text-[16px]">100%</strong>
										<span className="text-muted-foreground text-[10.5px]">结论可溯源</span>
									</div>
									<div className="border-border/70 rounded border p-2">
										<strong className="block text-[16px]">0</strong>
										<span className="text-muted-foreground text-[10.5px]">模型权重改动</span>
									</div>
								</div>
								<p className="text-muted-foreground mt-3 text-[10.5px] leading-4">
									人格调整只改词表、包模板与蒸馏权重，经提案门人工放行后生效。
								</p>
							</Panel>
						</div>
					</div>
				</>
			)}
		</div>
	);
}
