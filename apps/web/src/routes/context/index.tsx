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
import { shortTime } from "@/features/context/mock-data";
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
		titleKey: "console.overview.loop1Title",
		descriptionKey: "console.overview.loop1Desc",
		to: "/context/onboarding",
		icon: ScanSearch,
	},
	{
		step: "02",
		titleKey: "console.overview.loop2Title",
		descriptionKey: "console.overview.loop2Desc",
		to: "/context/capabilities",
		icon: ShieldCheck,
	},
	{
		step: "03",
		titleKey: "console.overview.loop3Title",
		descriptionKey: "console.overview.loop3Desc",
		to: "/context/packs",
		icon: Package,
	},
	{
		step: "04",
		titleKey: "console.overview.loop4Title",
		descriptionKey: "console.overview.loop4Desc",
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
			<ScreenError
				error={error ?? new Error(t("common.unknownError"))}
				onRetry={retry}
			/>
		);
	}
	if (snapshot.agents.length === 0 && snapshot.skills.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow={t("console.overview.eyebrow")}
					title={t("console.overview.title")}
					description={t("console.overview.descriptionShort")}
				/>
				<ScreenEmpty
					title={t("console.overview.emptyTitle")}
					description={t("console.overview.emptyDescription")}
					action={
						<Link to="/context/onboarding">
							<Button size="sm">
								{t("console.overview.startActivation")}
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
				eyebrow={t("console.overview.eyebrow")}
				title={t("console.overview.title")}
				description={t("console.overview.description")}
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={runScan}
							disabled={scanning}
						>
							<RefreshCw className="size-3.5" />
							{scanning
								? t("common.scanning")
								: t("console.overview.scanMachine")}
						</Button>
						<Link to="/context/packs">
							<Button size="sm">
								<Package className="size-3.5" />
								{t("console.overview.newPack")}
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
					label={t("console.overview.statAgents")}
					value={stats.agents}
					unit={t("console.overview.unitAgents")}
					hint={t("console.overview.hintAgentsActive", {
						count: snapshot.agents.filter((a) => a.status === "active").length,
					})}
				/>
				<StatCard
					label={t("console.overview.statActivePacks")}
					value={stats.activePacks}
					unit={t("console.overview.unitPacks")}
					hint={t("console.overview.hintActivePacks")}
				/>
				<StatCard
					label={t("console.overview.statCalls")}
					value={formatNumber(stats.callsToday)}
					hint={t("console.overview.hintCalls", { count: stats.evidenceToday })}
				/>
				<StatCard
					label={t("console.overview.statPassRate")}
					value={`${stats.passRate}%`}
					hint={t("console.overview.hintPassRate", {
						count: stats.deniesToday,
					})}
					badge={
						<StatusPill tone="healthy">
							{t("console.overview.badgeNormal")}
						</StatusPill>
					}
				/>
			</div>

			<Panel
				kicker="Control loop"
				title={t("console.overview.loopTitle")}
				description={t("console.overview.loopDescription")}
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
									{t(item.titleKey)}
								</div>
								<p className="text-muted-foreground text-[11px] leading-relaxed">
									{t(item.descriptionKey)}
								</p>
								<span className="text-muted-foreground group-hover:text-foreground mt-1 inline-flex items-center gap-1 text-[10.5px]">
									{t("console.overview.enter")}
									<ArrowRight className="size-3" />
								</span>
							</Link>
						);
					})}
				</div>
			</Panel>

			<div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
				<Panel
					title={t("console.overview.pendingTitle")}
					badge={
						pending.length > 0 ? (
							<StatusPill tone="attention">
								{t("console.overview.pendingCount", { count: pending.length })}
							</StatusPill>
						) : (
							<StatusPill tone="healthy">
								{t("console.overview.cleared")}
							</StatusPill>
						)
					}
					action={
						<Link to="/context/audit">
							<Button variant="ghost" size="xs">
								{t("console.overview.allAudit")}
								<ArrowRight className="size-3" />
							</Button>
						</Link>
					}
				>
					{pending.length === 0 ? (
						<p className="text-muted-foreground py-6 text-center text-[12px]">
							{t("console.overview.noPending")}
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
												{deciding === action.id
													? t("console.overview.approving")
													: t("console.overview.approve")}
											</Button>
											<Button
												variant="ghost"
												size="xs"
												disabled={source !== "live" || deciding !== null}
												onClick={() => void decide(action.id, "denied")}
											>
												{t("console.overview.reject")}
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
					title={t("console.overview.leaseTitle")}
					description={t("console.overview.leaseDescription")}
				>
					{lease ? (
						<div className="space-y-3">
							<div className="flex items-center justify-between gap-2">
								<div className="font-heading text-[13px]">
									{snapshot.agents.find((a) => a.id === lease.agentId)?.name ??
										lease.agentId}
								</div>
								<StatusPill tone="healthy">
									{t("console.overview.leaseValid")}
								</StatusPill>
							</div>
							<div className="text-muted-foreground text-[11px]">
								{t("console.overview.leasePack", {
									name:
										snapshot.packs.find((p) => p.id === lease.packId)?.task ??
										lease.packId,
								})}
							</div>
							<div className="flex flex-wrap gap-1.5">
								{lease.scopes.map((scope) => (
									<ScopeChip key={scope}>{scope}</ScopeChip>
								))}
							</div>
							<div className="text-muted-foreground border-border/50 flex justify-between border-t pt-2 text-[11px] tabular-nums">
								<span>
									{t("console.overview.leaseUsed", {
										time: shortTime(lease.usedAt),
									})}
								</span>
								<span>
									{t("console.overview.leaseExpires", {
										time: shortTime(lease.expiresAt),
									})}
								</span>
							</div>
						</div>
					) : (
						<p className="text-muted-foreground py-6 text-center text-[12px]">
							{t("console.overview.noLease")}
						</p>
					)}
				</Panel>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
				<Panel
					title={t("console.overview.recentEvents")}
					action={
						<Link to="/context/audit">
							<Button variant="ghost" size="xs">
								{t("console.overview.auditReplay")}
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
									<StatusPill tone="neutral">
										{t("console.overview.eventCount", {
											count: events.length,
										})}
									</StatusPill>
								</div>
								<ul className="divide-border/50 divide-y">
									{events.map((event) => {
										const actor = actorLabel(snapshot, event.actor);
										const result =
											event.result === "denied"
												? {
														tone: "risk" as const,
														label: t("console.viewModels.auditResult.denied"),
													}
												: event.result === "pending"
													? {
															tone: "attention" as const,
															label: t(
																"console.viewModels.auditResult.pending",
															),
														}
													: {
															tone: "healthy" as const,
															label: t("console.viewModels.auditResult.ok"),
														};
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
					title={t("console.overview.activePacksTitle")}
					action={
						<Link to="/context/packs">
							<Button variant="ghost" size="xs">
								{t("console.userMenu.manage")}
								<ArrowRight className="size-3" />
							</Button>
						</Link>
					}
				>
					{activePacks.length === 0 ? (
						<p className="text-muted-foreground py-6 text-center text-[12px]">
							{t("console.overview.noActivePacks")}
						</p>
					) : (
						<ul className="space-y-2.5">
							{activePacks.map((pack) => (
								<li key={pack.id} className="glass-row rounded-xl px-3 py-2.5">
									<div className="flex items-center justify-between gap-2">
										<span className="truncate text-[12px]">{pack.task}</span>
										<StatusPill tone={PACK_STATUS_TONE[pack.status]}>
											{t(`console.packStatus.${pack.status}`)}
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
