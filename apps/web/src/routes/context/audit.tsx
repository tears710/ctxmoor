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
	capsClass,
	formatNumber,
	PageHeader,
	Panel,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";
import { AUDIT_RESULT_META, actorLabel } from "@/features/context/view-models";
import { type TranslateFn, type TranslationKey, useI18n } from "@/lib/i18n";

function auditResultLabel(t: TranslateFn, result: string): string {
	const meta = AUDIT_RESULT_META[result];
	return meta ? t(meta.labelKey) : result;
}

const EVIDENCE_KIND_KEY: Record<string, TranslationKey> = {
	load: "console.audit.kindLoad",
	cite: "console.audit.kindCite",
	call: "console.audit.kindCall",
	deny: "console.audit.kindDeny",
	writeback: "console.audit.kindWriteback",
};

function evidenceKindLabel(t: TranslateFn, kind: string): string {
	const key = EVIDENCE_KIND_KEY[kind];
	return key ? t(key) : kind;
}

function evidenceResultLabel(t: TranslateFn, result: string): string {
	if (result === "ok") return t("console.audit.evidenceOk");
	if (result === "denied") return t("console.audit.evidenceDenied");
	if (result === "error") return t("console.audit.evidenceError");
	return result;
}

export const Route = createFileRoute("/context/audit")({
	component: AuditScreen,
});

type AuditFilter = "all" | "denied" | "approval";

const FILTERS = [
	{ value: "all", labelKey: "console.audit.filterAll" },
	{ value: "denied", labelKey: "console.audit.filterDenied" },
	{ value: "approval", labelKey: "console.audit.filterApproval" },
] as const satisfies ReadonlyArray<{
	value: AuditFilter;
	labelKey:
		| "console.audit.filterAll"
		| "console.audit.filterDenied"
		| "console.audit.filterApproval";
}>;

function auditActor(
	t: TranslateFn,
	snapshot: ContextSnapshot,
	event: { actor: string; policy: Record<string, unknown> },
) {
	return event.policy.action === "owner.bind"
		? { label: t("console.viewModels.actorOwner"), tone: "violet" as const }
		: actorLabel(snapshot, event.actor);
}

function policySummary(policy: Record<string, unknown>): string {
	return Object.entries(policy)
		.map(([key, value]) => `${key}: ${String(value)}`)
		.join(" · ");
}

function AuditScreen() {
	const { t, locale } = useI18n();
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
			<ScreenError
				error={error ?? new Error(t("common.unknownError"))}
				onRetry={retry}
			/>
		);
	}
	if (snapshot.audit.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow={t("console.audit.eyebrow")}
					title={t("console.audit.title")}
					description={t("console.audit.description")}
				/>
				<ScreenEmpty
					icon={<History />}
					title={t("console.audit.emptyTitle")}
					description={t("console.audit.emptyDesc")}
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
				eyebrow={t("console.audit.eyebrow")}
				title={t("console.audit.title")}
				description={t("console.audit.description")}
				actions={
					<Button
						variant="outline"
						size="sm"
						onClick={() => void exportAudit()}
					>
						<Download className="size-3.5" />
						{t("console.audit.exportJson")}
					</Button>
				}
			/>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label={t("console.audit.statToday")}
					value={formatNumber(snapshot.audit.length)}
					unit={t("console.audit.unitRows")}
				/>
				<StatCard
					label={t("console.audit.statDenies")}
					value={denies}
					unit={t("console.audit.unitTimes")}
					hint={t("console.audit.hintDenies")}
				/>
				<StatCard
					label={t("console.audit.statApprovals")}
					value={approvals}
					unit={t("console.audit.unitRows")}
					hint={t("console.audit.hintApprovals")}
				/>
				<StatCard
					label={t("console.audit.statEvidence")}
					value={snapshot.evidence.length}
					unit={t("console.audit.unitRows")}
					hint={t("console.audit.hintEvidence")}
				/>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
				<Panel
					kicker="Timeline"
					title={t("console.audit.timelineTitle")}
					badge={
						<StatusPill tone="neutral">
							{t("common.unitRows", { count: filtered.length })}
						</StatusPill>
					}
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
									{t(item.labelKey)}
								</button>
							))}
						</div>
					}
				>
					{filtered.length === 0 ? (
						<p className="text-muted-foreground py-6 text-center text-[12px]">
							{t("console.audit.noEvents")}
						</p>
					) : (
						<ul className="space-y-1">
							{filtered.map((event) => {
								const active = event.id === selected?.id;
								const actor = auditActor(t, snapshot, event);
								const resultMeta = AUDIT_RESULT_META[event.result];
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
											<StatusPill tone={resultMeta?.tone ?? "neutral"}>
												{resultMeta ? t(resultMeta.labelKey) : event.result}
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
						title={t("console.audit.detailTitle")}
						badge={
							<span className="text-muted-foreground inline-flex items-center gap-1 text-[10.5px]">
								<ShieldCheck className="size-3" />
								{t("console.audit.redacted")}
							</span>
						}
					>
						{selected ? (
							<div className="space-y-3">
								<div className="grid grid-cols-2 gap-2 text-[10.5px]">
									{[
										[t("console.audit.fieldEvent"), selected.id],
										["Trace", selected.traceId],
										["Actor", auditActor(t, snapshot, selected).label],
										[
											t("console.audit.fieldResult"),
											auditResultLabel(t, selected.result),
										],
									].map(([label, value]) => (
										<div
											key={label}
											className="glass-row rounded-lg px-2.5 py-2"
										>
											<div
												className={cn(
													"text-muted-foreground text-[9.5px]",
													capsClass(locale),
												)}
											>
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
										{t("console.audit.relatedEvidence")}
									</div>
									{evidence ? (
										<div className="glass-row flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-2 text-[10.5px]">
											<span className="font-mono">
												{evidenceKindLabel(t, evidence.kind)}
											</span>
											<span className="text-muted-foreground min-w-0 flex-1 truncate font-mono">
												{evidence.ref}
											</span>
											<StatusPill
												tone={evidence.result === "ok" ? "healthy" : "risk"}
											>
												{evidenceResultLabel(t, evidence.result)}
											</StatusPill>
										</div>
									) : (
										<p className="text-muted-foreground text-[10.5px]">
											{t("console.audit.noEvidence")}
										</p>
									)}
								</div>
							</div>
						) : (
							<p className="text-muted-foreground py-6 text-center text-[12px]">
								{t("console.audit.selectEvent")}
							</p>
						)}
					</Panel>

					<Panel
						kicker="Replay"
						title={t("console.audit.replayTitle")}
						description={t("console.audit.replayDesc")}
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
								{replaying
									? t("console.audit.replaying")
									: t("console.audit.replay")}
							</Button>
						</div>
						<p className="text-muted-foreground mt-2 text-[10.5px] leading-relaxed">
							{t("console.audit.replayNote")}
						</p>
						{replay ? (
							<div className="border-border/50 mt-3 space-y-1.5 border-t pt-3">
								<div className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
									{t("console.audit.replaySummary", {
										traceId: replay.traceId,
										count: replay.events.length,
									})}
								</div>
								{replay.events.map((event) => {
									const actor = auditActor(t, snapshot, event);
									const resultMeta = AUDIT_RESULT_META[event.result];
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
											<StatusPill tone={resultMeta?.tone ?? "neutral"}>
												{resultMeta ? t(resultMeta.labelKey) : event.result}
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
				title={t("console.audit.evidenceTitle")}
				description={t("console.audit.evidenceDesc")}
			>
				<div className="overflow-x-auto">
					<table className="w-full min-w-[640px] border-collapse text-left text-[11.5px]">
						<thead>
							<tr
								className={cn(
									"text-muted-foreground text-[10px]",
									capsClass(locale),
								)}
							>
								<th className="pb-2 font-medium">
									{t("console.audit.colTime")}
								</th>
								<th className="pb-2 font-medium">{t("common.trace")}</th>
								<th className="pb-2 font-medium">
									{t("console.audit.colType")}
								</th>
								<th className="pb-2 font-medium">
									{t("console.audit.colRef")}
								</th>
								<th className="pb-2 text-right font-medium">
									{t("console.audit.colResult")}
								</th>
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
									<td className="py-2 pr-2">
										{evidenceKindLabel(t, item.kind)}
									</td>
									<td className="text-muted-foreground max-w-[22rem] truncate py-2 pr-2 font-mono text-[10.5px]">
										{item.ref}
									</td>
									<td className="py-2 text-right">
										<StatusPill
											tone={item.result === "ok" ? "healthy" : "risk"}
										>
											{evidenceResultLabel(t, item.result)}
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
