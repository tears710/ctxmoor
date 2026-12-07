import { Button, buttonVariants } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	AlertTriangle,
	ArrowRight,
	Check,
	Gavel,
	History,
	ShieldCheck,
	X,
} from "lucide-react";
import { useState } from "react";

import { decideAction, executeAction } from "@/features/context/daemon-client";
import { shortTime } from "@/features/context/mock-data";
import { useSnapshot } from "@/features/context/mock-state";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/governance")({
	component: GovernanceScreen,
});

type Lane = "pending" | "approved" | "blocked";

const RISK_TONE = {
	g1: "healthy",
	g2: "attention",
	g3: "risk",
} as const;

const RISK_LABEL = {
	g1: "G1 模板放行",
	g2: "G2 标记",
	g3: "G3 人工审批",
} as const;

type ActionView = {
	id: string;
	agentId: string;
	actionType: string;
	target: string | null;
	payload: Record<string, unknown>;
	riskLevel: "g1" | "g2" | "g3";
	status: string;
	decidedBy: string | null;
	decidedAt: number | null;
	receipt?: Record<string, unknown> | null;
	executedAt?: number | null;
	executionError?: string | null;
	createdAt?: number;
};

function actionTime(action: ActionView): string {
	return shortTime(action.createdAt ?? action.decidedAt ?? null);
}

function riskReasons(action: ActionView): string[] {
	const reasons: string[] = [];
	if (action.riskLevel === "g3") {
		reasons.push("高风险动作：不可逆或面向外部对象，必须人工批准。");
	}
	if (action.riskLevel === "g2") {
		reasons.push("中风险动作：执行后会留下外部可见的痕迹。");
	}
	if (action.target) {
		reasons.push(`目标对象：${action.target}。`);
	}
	reasons.push("裁决与执行结果都会写入审计，可按 trace 回放。");
	return reasons;
}

function payloadPreview(payload: Record<string, unknown>): string {
	const text = JSON.stringify(payload, null, 2);
	return text.length > 1200 ? `${text.slice(0, 1200)}\n…` : text;
}

function GovernanceScreen() {
	const { status, snapshot, error, retry } = useSnapshot();
	const [lane, setLane] = useState<Lane>("pending");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const actions = snapshot?.actions ?? [];
	const pending = actions.filter((action) => action.status === "pending");
	const approved = actions.filter(
		(action) =>
			action.status === "approved" ||
			action.status === "executing" ||
			action.status === "executed",
	);
	const blocked = actions.filter(
		(action) =>
			action.status === "denied" ||
			action.status === "failed" ||
			action.status === "unknown",
	);
	const lanes: Record<Lane, ActionView[]> = {
		pending,
		approved,
		blocked,
	};
	const list = lanes[lane];
	const selected =
		list.find((action) => action.id === selectedId) ?? list[0] ?? null;

	const denies = (snapshot?.audit ?? []).filter(
		(event) => event.result === "denied",
	).length;
	const g3Pending = pending.filter(
		(action) => action.riskLevel === "g3",
	).length;

	const decide = async (
		action: ActionView,
		decision: "approved" | "denied",
	) => {
		setBusy(action.id);
		setActionError(null);
		try {
			await decideAction(action.id, decision);
			retry();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const runExecute = async (action: ActionView) => {
		setBusy(action.id);
		setActionError(null);
		try {
			await executeAction(action.id);
			retry();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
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

	return (
		<div className="space-y-5">
			<PageHeader
				tone="rose"
				eyebrow="治理纵栏 · 执行闭环"
				title="审批中心"
				description="AI 可以提议，放行权永远在人。G1 模板放行、G2 标记、G3 人工审批，动作执行后回流为事件。"
				actions={
					<Link
						to="/context/capabilities"
						className={buttonVariants({ variant: "outline", size: "sm" })}
					>
						<ShieldCheck className="size-3.5" />
						治理规则
					</Link>
				}
			/>

			<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label="待审批"
					value={pending.length}
					badge={<StatusPill tone="risk">G3 · {g3Pending}</StatusPill>}
					hint={
						pending[0] ? `最长等待 ${actionTime(pending[0])}` : "无待处理动作"
					}
				/>
				<StatCard
					label="今日放行"
					value={approved.length}
					badge={<StatusPill tone="healthy">自动 + 人工</StatusPill>}
					hint="含已执行动作"
				/>
				<StatCard
					label="已拦截"
					value={blocked.length}
					badge={<StatusPill tone="risk">策略命中</StatusPill>}
					hint={`审计拒绝 ${denies} 条`}
				/>
				<StatCard
					label="动作总数"
					value={formatNumber(actions.length)}
					badge={<StatusPill tone="syncing">真实数据</StatusPill>}
					hint="来自本机动作队列"
				/>
			</div>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			{actions.length === 0 ? (
				<Panel>
					<ScreenEmpty
						icon={<Gavel />}
						title="还没有动作请求"
						description="Agent 发起写操作、外发消息或删除等动作后，会先进入这里等待分级裁决。"
					/>
				</Panel>
			) : (
				<div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
					<Panel
						kicker="Action requests"
						title="动作请求"
						badge={
							<StatusPill tone={pending.length > 0 ? "risk" : "healthy"}>
								{pending.length} 待处理
							</StatusPill>
						}
					>
						<div className="bg-muted grid grid-cols-3 gap-0.5 rounded-md p-0.5">
							{(
								[
									["pending", `待审批 ${pending.length}`],
									["approved", `已放行 ${approved.length}`],
									["blocked", `已拦截 ${blocked.length}`],
								] as Array<[Lane, string]>
							).map(([value, label]) => (
								<button
									key={value}
									type="button"
									onClick={() => {
										setLane(value);
										setSelectedId(null);
									}}
									className={cn(
										"rounded px-2 py-1 text-[11px]",
										lane === value
											? "bg-background text-foreground font-medium shadow-[var(--surface-shadow)]"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{label}
								</button>
							))}
						</div>

						<div className="mt-2 space-y-1.5">
							{list.length === 0 ? (
								<p className="text-muted-foreground py-4 text-center text-[12px]">
									这个分栏暂无动作。
								</p>
							) : null}
							{list.map((action) => (
								<button
									key={action.id}
									type="button"
									onClick={() => setSelectedId(action.id)}
									className={cn(
										"w-full rounded-md border px-3 py-2 text-left transition-colors",
										selected?.id === action.id
											? "border-primary/40 bg-muted/60"
											: "border-border/70 hover:bg-muted/30",
									)}
								>
									<div className="flex items-center gap-2">
										<StatusPill tone={RISK_TONE[action.riskLevel]}>
											{action.riskLevel.toUpperCase()}
										</StatusPill>
										<span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
											{action.actionType}
										</span>
										<span className="text-muted-foreground shrink-0 text-[10.5px]">
											{actionTime(action)}
										</span>
									</div>
									<div className="text-muted-foreground mt-1 truncate text-[11px]">
										{action.agentId} · {action.target ?? "本地"} ·{" "}
										{action.status}
									</div>
								</button>
							))}
						</div>

						<div className="border-border/70 mt-3 space-y-1.5 border-t pt-3">
							<div className="text-muted-foreground text-[10.5px]">
								治理分级
							</div>
							{(
								[
									["g1", "低风险、可逆、已模板化。自动执行并留痕。"],
									["g2", "中风险、外部可见。执行前标记，可撤回。"],
									["g3", "高风险、不可逆、敏感对象。必须人工批准。"],
								] as const
							).map(([risk, desc]) => (
								<div
									key={risk}
									className="border-border/70 rounded-md border p-2"
								>
									<div className="flex items-center justify-between gap-2">
										<StatusPill tone={RISK_TONE[risk]}>
											{RISK_LABEL[risk]}
										</StatusPill>
										<span className="text-muted-foreground text-[10px]">
											{
												actions.filter((action) => action.riskLevel === risk)
													.length
											}{" "}
											条
										</span>
									</div>
									<p className="text-muted-foreground mt-1 text-[10.5px] leading-4">
										{desc}
									</p>
								</div>
							))}
						</div>
					</Panel>

					<Panel
						kicker={selected ? `Request · ${selected.id}` : "Request"}
						title={selected?.actionType ?? "选择一条动作"}
						badge={
							selected ? (
								<StatusPill
									tone={
										lane === "blocked"
											? "risk"
											: lane === "approved"
												? "healthy"
												: "attention"
									}
								>
									{selected.status}
								</StatusPill>
							) : null
						}
					>
						{!selected ? (
							<p className="text-muted-foreground text-[12px]">
								从左侧选择一条动作请求查看证据与裁决。
							</p>
						) : (
							<div className="space-y-3">
								<div
									className={cn(
										"flex items-start gap-2 rounded-md border p-2.5 text-[11.5px] leading-4",
										selected.riskLevel === "g3"
											? "border-rose-400/30 bg-rose-400/10 text-rose-700 dark:text-rose-300"
											: "border-amber-400/30 bg-amber-400/10 text-amber-700 dark:text-amber-300",
									)}
								>
									<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
									<span>
										<strong>{RISK_LABEL[selected.riskLevel]}</strong>
										{" · "}
										{selected.target ? `目标 ${selected.target}` : "本地动作"}
										，执行结果会写入审计。
									</span>
								</div>

								<div className="text-muted-foreground grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
									<span>
										Agent
										<strong className="text-foreground block truncate">
											{selected.agentId}
										</strong>
									</span>
									<span>
										目标
										<strong className="text-foreground block truncate">
											{selected.target ?? "本地"}
										</strong>
									</span>
									<span>
										创建
										<strong className="text-foreground block">
											{actionTime(selected)}
										</strong>
									</span>
									<span>
										裁决人
										<strong className="text-foreground block truncate">
											{selected.decidedBy ?? "待裁决"}
										</strong>
									</span>
								</div>

								<div>
									<div className="text-muted-foreground mb-1 text-[10.5px]">
										动作载荷（脱敏）
									</div>
									<pre className="bg-muted/40 border-border/70 max-h-52 overflow-auto rounded-md border p-2.5 font-mono text-[10.5px] leading-4">
										{payloadPreview(selected.payload)}
									</pre>
								</div>

								<div className="space-y-1">
									{riskReasons(selected).map((reason) => (
										<div
											key={reason}
											className="text-muted-foreground flex items-start gap-1.5 text-[11px]"
										>
											<AlertTriangle className="mt-0.5 size-3 shrink-0" />
											{reason}
										</div>
									))}
								</div>

								{selected.status === "pending" ? (
									<div className="flex flex-wrap items-center gap-2">
										<Button
											variant="outline"
											size="sm"
											disabled={busy !== null}
											onClick={() => void decide(selected, "denied")}
										>
											<X className="size-3.5" />
											拒绝
										</Button>
										<Button
											size="sm"
											disabled={busy !== null}
											onClick={() => void decide(selected, "approved")}
										>
											<Check className="size-3.5" />
											{busy === selected.id ? "提交中…" : "批准"}
										</Button>
										<span className="text-muted-foreground text-[10.5px]">
											裁决会立即写入审计并通知发起方
										</span>
									</div>
								) : (
									<div className="space-y-3">
										<div className="flex flex-wrap items-center gap-2">
											{selected.status === "approved" ? (
												<Button
													size="sm"
													disabled={busy !== null}
													onClick={() => void runExecute(selected)}
												>
													<Check className="size-3.5" />
													{busy === selected.id ? "执行中…" : "执行"}
												</Button>
											) : null}
											<StatusPill
												tone={
													selected.status === "denied" ||
													selected.status === "failed" ||
													selected.status === "unknown"
														? "risk"
														: selected.status === "executing"
															? "syncing"
															: "healthy"
												}
												dot={false}
											>
												{selected.status === "executed"
													? `已执行 · ${selected.executedAt ? shortTime(selected.executedAt) : "—"}`
													: selected.status === "executing"
														? "执行中"
														: selected.status === "failed"
															? "执行失败"
															: selected.status === "unknown"
																? "执行结果未知"
																: `已裁决 · ${selected.decidedAt ? shortTime(selected.decidedAt) : "—"}`}
											</StatusPill>
										</div>
										{selected.executionError ? (
											<p className="rounded-md border border-rose-400/30 bg-rose-400/10 p-2 text-[11px] text-rose-700 dark:text-rose-300">
												{selected.executionError}
											</p>
										) : null}
										{selected.receipt ? (
											<div>
												<div className="text-muted-foreground mb-1 text-[10.5px]">
													执行回执
												</div>
												<pre className="bg-muted/40 border-border/70 max-h-40 overflow-auto rounded-md border p-2 font-mono text-[10.5px] leading-4">
													{JSON.stringify(selected.receipt, null, 2)}
												</pre>
											</div>
										) : null}
									</div>
								)}
							</div>
						)}
					</Panel>
				</div>
			)}

			<div className="grid gap-4 xl:grid-cols-2">
				<Panel
					kicker="Audit preview"
					title="裁决会留下什么"
					action={
						<Link
							to="/context/audit"
							className={buttonVariants({ variant: "ghost", size: "sm" })}
						>
							审计
							<ArrowRight className="size-3.5" />
						</Link>
					}
				>
					<div className="space-y-2">
						{snapshot.audit.slice(0, 5).map((event) => (
							<div
								key={event.id}
								className="flex items-center gap-2 text-[11.5px]"
							>
								<span
									className={cn(
										"size-1.5 shrink-0 rounded-full",
										event.result === "denied"
											? "bg-rose-500"
											: event.result === "approved"
												? "bg-emerald-500"
												: "bg-cyan-500",
									)}
								/>
								<span className="min-w-0 flex-1 truncate">
									{event.actor} · {event.traceId}
								</span>
								<span className="text-muted-foreground font-mono text-[10px]">
									{shortTime(event.occurredAt)}
								</span>
							</div>
						))}
						{snapshot.audit.length === 0 ? (
							<p className="text-muted-foreground text-[11.5px]">
								还没有审计事件。
							</p>
						) : null}
					</div>
				</Panel>

				<Panel
					kicker="Decision trace"
					title="审批疲劳保护"
					badge={<StatusPill tone="syncing">人工优先</StatusPill>}
				>
					<p className="text-muted-foreground text-[11.5px] leading-5">
						同一 Agent 在短时间内重复的 G1/G2 动作可合并为一次批量裁决；G3
						永不批量。当前所有动作都需要单独裁决，裁决记录会立即出现在审计回放里。
					</p>
					<div className="text-muted-foreground mt-2 flex items-center gap-1.5 text-[11px]">
						<History className="size-3" />
						可按 trace 回放请求、证据、裁决与执行结果。
					</div>
				</Panel>
			</div>
		</div>
	);
}
