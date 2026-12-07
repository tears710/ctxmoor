import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { Download, History, Play, ShieldCheck } from "lucide-react";
import { useState } from "react";

import {
	fetchAuditExport,
	replayAudit,
} from "@/features/context/daemon-client";
import { type ContextSnapshot, shortTime } from "@/features/context/mock-data";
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
import { AUDIT_RESULT_META, actorLabel } from "@/features/context/view-models";
import { type TranslateFn, useT } from "@/lib/i18n";

function auditResultLabel(t: TranslateFn, result: string): string {
	const meta = AUDIT_RESULT_META[result];
	return meta ? t(meta.labelKey) : result;
}

export const Route = createFileRoute("/context/audit")({
	component: AuditScreen,
});

type AuditFilter = "all" | "denied" | "approval";

const FILTERS: Array<{ value: AuditFilter; label: string }> = [
	{ value: "all", label: "全部" },
	{ value: "denied", label: "拒绝" },
	{ value: "approval", label: "审批" },
];

function policySummary(policy: Record<string, unknown>): string {
	return Object.entries(policy)
		.map(([key, value]) => `${key}: ${String(value)}`)
		.join(" · ");
}

function AuditScreen() {
	const t = useT();
	const { status, snapshot, error, retry } = useSnapshot();
	const [filter, setFilter] = useState<AuditFilter>("all");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [replay, setReplay] = useState<{
		traceId: string;
		events: ContextSnapshot["audit"];
	} | null>(null);
	const [replaying, setReplaying] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);

	if (status === "loading") {
		return <ScreenSkeleton stats={4} rows={2} />;
	}
	if (status === "error" || !snapshot) {
		return (
			<ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />
		);
	}
	if (snapshot.audit.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow="审计回放"
					title="每次放行与拒绝都有证据"
					description="按 trace 回放完整的授权判定链；日志默认脱敏，不保存任何凭据明文。"
				/>
				<ScreenEmpty
					icon={<History />}
					title="还没有审计事件"
					description="Agent 完成第一次受控调用后，这里会出现可回放的 trace。"
				/>
			</div>
		);
	}

	const filtered = snapshot.audit.filter((event) => {
		if (filter === "all") return true;
		if (filter === "denied") return event.result === "denied";
		return event.result === "pending" || event.result === "approved";
	});
	const selected =
		filtered.find((event) => event.id === selectedId) ?? filtered[0] ?? null;
	const evidence = selected?.evidenceRef
		? snapshot.evidence.find((item) => item.id === selected.evidenceRef)
		: undefined;
	const denies = snapshot.audit.filter((e) => e.result === "denied").length;
	const approvals = snapshot.audit.filter(
		(e) => e.result === "pending" || e.result === "approved",
	).length;

	const exportAudit = async () => {
		const payload = await fetchAuditExport().catch(() => ({
			schemaVersion: 1,
			exportedAt: Date.now(),
			audit: snapshot.audit,
			evidence: snapshot.evidence,
		}));
		const blob = new Blob([JSON.stringify(payload, null, 2)], {
			type: "application/json",
		});
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = `ctxmoor-audit-${new Date().toISOString().slice(0, 10)}.json`;
		anchor.click();
		URL.revokeObjectURL(url);
	};

	const runReplay = async () => {
		if (!selected) {
			return;
		}
		setReplaying(true);
		setActionError(null);
		try {
			setReplay(await replayAudit(selected.traceId));
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setReplaying(false);
		}
	};

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow="审计回放"
				title="每次放行与拒绝都有证据"
				description="按 trace 回放完整的授权判定链；日志默认脱敏，不保存任何凭据明文。"
				actions={
					<Button
						variant="outline"
						size="sm"
						onClick={() => void exportAudit()}
					>
						<Download className="size-3.5" />
						导出 JSON
					</Button>
				}
			/>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label="今日事件"
					value={formatNumber(snapshot.audit.length)}
					unit="条"
				/>
				<StatCard label="拒绝" value={denies} unit="次" hint="越权与缺授权" />
				<StatCard label="审批" value={approvals} unit="条" hint="G3 与待处理" />
				<StatCard
					label="证据链"
					value={snapshot.evidence.length}
					unit="条"
					hint="可关联 trace"
				/>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
				<Panel
					kicker="Timeline"
					title="事件时间线"
					badge={<StatusPill tone="neutral">{filtered.length} 条</StatusPill>}
					action={
						<div className="border-border/50 bg-background/25 flex gap-0.5 rounded-lg border p-0.5">
							{FILTERS.map((item) => (
								<button
									key={item.value}
									type="button"
									onClick={() => setFilter(item.value)}
									aria-pressed={filter === item.value}
									className={cn(
										"rounded-md px-2 py-1 text-[10.5px] transition-colors",
										filter === item.value
											? "bg-foreground/10 text-foreground font-medium"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{item.label}
								</button>
							))}
						</div>
					}
				>
					{filtered.length === 0 ? (
						<p className="text-muted-foreground py-6 text-center text-[12px]">
							当前筛选下没有事件。
						</p>
					) : (
						<ul className="space-y-1">
							{filtered.map((event) => {
								const active = event.id === selected?.id;
								const actor = actorLabel(snapshot, event.actor);
								const result = AUDIT_RESULT_META[event.result] ?? {
									label: event.result,
									tone: "neutral" as const,
								};
								return (
									<li key={event.id}>
										<button
											type="button"
											onClick={() => setSelectedId(event.id)}
											aria-pressed={active}
											className={cn(
												"flex w-full flex-wrap items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors",
												active
													? "bg-violet-400/10 ring-1 ring-violet-400/30"
													: "hover:bg-card/40",
											)}
										>
											<span className="text-muted-foreground w-11 shrink-0 font-mono text-[10px] tabular-nums">
												{shortTime(event.occurredAt)}
											</span>
											<span className="w-16 shrink-0 truncate text-[11.5px]">
												{actor.label}
											</span>
											<span className="text-muted-foreground min-w-0 flex-1 truncate font-mono text-[10.5px]">
												{policySummary(event.policy)}
											</span>
											<StatusPill tone={result.tone}>
												{t(result.labelKey)}
											</StatusPill>
										</button>
									</li>
								);
							})}
						</ul>
					)}
				</Panel>

				<div className="space-y-4">
					<Panel
						kicker="Detail"
						title="事件详情"
						badge={
							<span className="text-muted-foreground inline-flex items-center gap-1 text-[10.5px]">
								<ShieldCheck className="size-3" />
								已脱敏
							</span>
						}
					>
						{selected ? (
							<div className="space-y-3">
								<div className="grid grid-cols-2 gap-2 text-[10.5px]">
									{[
										["事件", selected.id],
										["Trace", selected.traceId],
										["Actor", actorLabel(snapshot, selected.actor).label],
										["结果", auditResultLabel(t, selected.result)],
									].map(([label, value]) => (
										<div
											key={label}
											className="glass-row rounded-lg px-2.5 py-2"
										>
											<div className="text-muted-foreground text-[9.5px] tracking-[0.12em] uppercase">
												{label}
											</div>
											<div className="mt-0.5 truncate font-mono text-[10.5px]">
												{value}
											</div>
										</div>
									))}
								</div>
								<div>
									<div className="text-muted-foreground mb-1 text-[10px] tracking-[0.14em] uppercase">
										Policy decision
									</div>
									<pre className="glass-row overflow-x-auto rounded-xl p-2.5 font-mono text-[10.5px] leading-relaxed">
										{JSON.stringify(selected.policy, null, 2)}
									</pre>
								</div>
								<div>
									<div className="text-muted-foreground mb-1 text-[10px] tracking-[0.14em] uppercase">
										关联证据
									</div>
									{evidence ? (
										<div className="glass-row flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-2 text-[10.5px]">
											<span className="font-mono">{evidence.kind}</span>
											<span className="text-muted-foreground min-w-0 flex-1 truncate font-mono">
												{evidence.ref}
											</span>
											<StatusPill
												tone={evidence.result === "ok" ? "healthy" : "risk"}
											>
												{evidence.result}
											</StatusPill>
										</div>
									) : (
										<p className="text-muted-foreground text-[10.5px]">
											该事件没有关联证据（仅审批类事件）。
										</p>
									)}
								</div>
							</div>
						) : (
							<p className="text-muted-foreground py-6 text-center text-[12px]">
								选择左侧事件查看详情。
							</p>
						)}
					</Panel>

					<Panel
						kicker="Replay"
						title="Trace 回放"
						description="回放只读取脱敏快照，不重新执行任何动作。"
					>
						<div className="flex flex-wrap items-center gap-2">
							<code className="glass-row min-w-0 flex-1 truncate rounded-lg px-2.5 py-2 font-mono text-[11px]">
								{selected?.traceId ?? "—"}
							</code>
							<Button
								variant="outline"
								size="sm"
								disabled={!selected || replaying}
								onClick={() => void runReplay()}
							>
								<Play className="size-3.5" />
								{replaying ? "回放中…" : "回放"}
							</Button>
						</div>
						<p className="text-muted-foreground mt-2 text-[10.5px] leading-relaxed">
							回放会按时间顺序展开同 trace
							的允许、审批与执行事件；凭据始终以代号表示。
						</p>
						{replay ? (
							<div className="border-border/50 mt-3 space-y-1.5 border-t pt-3">
								<div className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
									回放 · {replay.traceId} · {replay.events.length} 条
								</div>
								{replay.events.map((event) => {
									const actor = actorLabel(snapshot, event.actor);
									const result = AUDIT_RESULT_META[event.result] ?? {
										label: event.result,
										tone: "neutral" as const,
									};
									return (
										<div
											key={event.id}
											className="glass-row flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-2 text-[10.5px]"
										>
											<span className="text-muted-foreground w-11 shrink-0 font-mono tabular-nums">
												{shortTime(event.occurredAt)}
											</span>
											<span className="w-16 shrink-0 truncate">
												{actor.label}
											</span>
											<span className="text-muted-foreground min-w-0 flex-1 truncate font-mono">
												{policySummary(event.policy)}
											</span>
											<StatusPill tone={result.tone}>
												{t(result.labelKey)}
											</StatusPill>
										</div>
									);
								})}
							</div>
						) : null}
					</Panel>
				</div>
			</div>

			<Panel
				kicker="Evidence"
				title="证据链"
				description="每条记录都带调用编号和所属任务包，可以事后逐条核对。"
			>
				<div className="overflow-x-auto">
					<table className="w-full min-w-[640px] border-collapse text-left text-[11.5px]">
						<thead>
							<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
								<th className="pb-2 font-medium">时间</th>
								<th className="pb-2 font-medium">Trace</th>
								<th className="pb-2 font-medium">类型</th>
								<th className="pb-2 font-medium">引用</th>
								<th className="pb-2 text-right font-medium">结果</th>
							</tr>
						</thead>
						<tbody className="divide-border/50 divide-y">
							{snapshot.evidence.map((item) => (
								<tr key={item.id}>
									<td className="text-muted-foreground py-2 pr-2 text-[10.5px] tabular-nums">
										{shortTime(item.occurredAt)}
									</td>
									<td className="py-2 pr-2 font-mono text-[10.5px]">
										{item.traceId}
									</td>
									<td className="py-2 pr-2">{item.kind}</td>
									<td className="text-muted-foreground max-w-[22rem] truncate py-2 pr-2 font-mono text-[10.5px]">
										{item.ref}
									</td>
									<td className="py-2 text-right">
										<StatusPill
											tone={item.result === "ok" ? "healthy" : "risk"}
										>
											{item.result}
										</StatusPill>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</Panel>
		</div>
	);
}
