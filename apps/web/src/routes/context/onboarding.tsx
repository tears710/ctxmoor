import type { ScanCandidate } from "@ctxmoor/core";
import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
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
import { shortTime } from "@/features/context/mock-data";
import { useSnapshot } from "@/features/context/mock-state";
import {
	capsClass,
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
import { type TranslateFn, useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/context/onboarding")({
	component: OnboardingScreen,
});

function candidateState(
	candidate: ScanCandidate,
	snapshot: {
		agents: Array<{ name: string; configPath: string | null }>;
		skills: Array<{ name: string }>;
		mcpServers: Array<{ name: string }>;
	},
	t: TranslateFn,
): { label: string; tone: "healthy" | "neutral" } {
	if (candidate.kind === "agent") {
		const connected = snapshot.agents.some(
			(agent) =>
				agent.name.toLowerCase() === candidate.name.toLowerCase() ||
				(candidate.configPath !== null &&
					agent.configPath === candidate.configPath),
		);
		return connected
			? { label: t("console.onboarding.stateConnected"), tone: "healthy" }
			: { label: t("console.onboarding.stateDiscovered"), tone: "neutral" };
	}
	const registered =
		candidate.kind === "skill"
			? snapshot.skills.some((skill) => skill.name === candidate.name)
			: snapshot.mcpServers.some((server) => server.name === candidate.name);
	return registered
		? { label: t("console.onboarding.stateJoined"), tone: "healthy" }
		: { label: t("console.onboarding.stateDiscovered"), tone: "neutral" };
}

function OnboardingScreen() {
	const { t, locale } = useI18n();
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
			setScanError(t("console.onboarding.errNoScan"));
			return;
		}
		setOnboarding(true);
		setScanError(null);
		setOnboardNote(null);
		try {
			const result = await onboardScan(id);
			setOnboardNote(
				t("console.onboarding.onboardNote", {
					agents: result.report.agents,
					skills: result.report.skills,
					mcp: result.report.mcp,
					skipped: result.report.skipped,
					entities: result.ontology.entities,
				}),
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
			<ScreenError
				error={error ?? new Error(t("console.onboarding.unknownError"))}
				onRetry={retry}
			/>
		);
	}
	if (snapshot.candidates.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow={t("console.onboarding.eyebrow")}
					title={t("console.onboarding.title")}
					description={t("console.onboarding.description")}
				/>
				<ScreenEmpty
					icon={<ScanSearch />}
					title={t("console.onboarding.emptyTitle")}
					description={t("console.onboarding.emptyDesc")}
					action={
						<Button size="sm" onClick={runScan} disabled={scanning}>
							<RefreshCw className="size-3.5" />
							{scanning
								? t("console.onboarding.scanning")
								: t("console.onboarding.startScan")}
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
			title: t("console.onboarding.step1Title"),
			description: t("console.onboarding.step1Desc"),
			done: snapshot.candidates.length > 0,
			detail: t("console.onboarding.step1Detail", {
				agents: snapshot.scan.agentsFound,
				capabilities: snapshot.scan.skillsFound + snapshot.scan.mcpFound,
			}),
		},
		{
			step: "02",
			title: t("console.onboarding.step2Title"),
			description: t("console.onboarding.step2Desc"),
			done: snapshot.grants.length > 0,
			detail: t("console.onboarding.step2Detail", {
				count: snapshot.grants.length,
			}),
		},
		{
			step: "03",
			title: t("console.onboarding.step3Title"),
			description: t("console.onboarding.step3Desc"),
			done: activePack !== undefined,
			detail: meetingPack
				? `${meetingPack.task} · ${t(`console.packStatus.${meetingPack.status}`)}`
				: t("console.onboarding.notCreated"),
		},
		{
			step: "04",
			title: t("console.onboarding.step4Title"),
			description: t("console.onboarding.step4Desc"),
			done: keyAgent !== null,
			detail: keyAgent
				? t("console.onboarding.step4Signed", {
						key: snippet?.maskedKey ?? "ctx_agent_***",
					})
				: t("console.onboarding.step4Waiting"),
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
				eyebrow={t("console.onboarding.eyebrow")}
				title={t("console.onboarding.title")}
				description={t("console.onboarding.description")}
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
								? t("console.onboarding.scanning")
								: t("console.onboarding.rescan")}
						</Button>
						<Button
							size="sm"
							onClick={runOnboard}
							disabled={onboarding || !snapshot.scan.id}
						>
							<Sparkles className="size-3.5" />
							{onboarding
								? t("console.onboarding.onboarding")
								: t("console.onboarding.onboardCta")}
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
				title={t("console.onboarding.progressTitle")}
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
										<StatusPill tone="violet">
											{t("console.onboarding.current")}
										</StatusPill>
									) : (
										<StatusPill tone="neutral">
											{t("console.onboarding.toStart")}
										</StatusPill>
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
						title={t("console.onboarding.scanTitle")}
						badge={
							<StatusPill
								tone={snapshot.scan.status === "succeeded" ? "healthy" : "risk"}
							>
								{snapshot.scan.status === "succeeded"
									? t("console.onboarding.scanDone")
									: t("console.onboarding.scanAbnormal")}
							</StatusPill>
						}
						description={t("console.onboarding.scanDesc", {
							time: shortTime(snapshot.scan.startedAt),
						})}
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
								const state = candidateState(candidate, snapshot, t);
								return (
									<li
										key={`${candidate.kind}-${candidate.name}-${candidate.configPath}`}
										className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0"
									>
										<span
											className={cn(
												"text-muted-foreground w-12 shrink-0 text-[10px]",
												capsClass(locale),
											)}
										>
											{candidate.kind === "agent"
												? t("common.agent")
												: candidate.kind === "skill"
													? t("common.skill")
													: candidate.kind === "mcp"
														? "MCP"
														: candidate.kind}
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
						title={t("console.onboarding.grantTitle")}
						description={t("console.onboarding.grantDesc")}
					>
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-left text-[11.5px]">
								<thead>
									<tr
										className={cn(
											"text-muted-foreground text-[10px]",
											capsClass(locale),
										)}
									>
										<th className="pb-2 font-medium">{t("common.agent")}</th>
										<th className="pb-2 font-medium">
											{t("console.onboarding.colCapability")}
										</th>
										<th className="pb-2 font-medium">
											{t("console.onboarding.colMode")}
										</th>
										<th className="pb-2 font-medium">{t("common.scope")}</th>
										<th className="pb-2 text-right font-medium">
											{t("console.onboarding.colRisk")}
										</th>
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
						title={t("console.onboarding.packTitle")}
						badge={
							<StatusPill
								tone={
									meetingPack ? PACK_STATUS_TONE[meetingPack.status] : "neutral"
								}
							>
								{meetingPack
									? t(`console.packStatus.${meetingPack.status}`)
									: t("console.onboarding.packNotCreated")}
							</StatusPill>
						}
						description={t("console.onboarding.packDesc")}
					>
						{meetingPack ? (
							<div className="glass-row space-y-1 rounded-xl p-3">
								<div className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
									{t("console.onboarding.taskLabel")}
								</div>
								<div className="font-heading text-[13px]">
									{meetingPack.task}
								</div>
								<div className="flex flex-wrap gap-1.5 pt-1">
									{meetingPack.scopes.length === 0 ? (
										<ScopeChip muted>
											{t("console.onboarding.noScope")}
										</ScopeChip>
									) : (
										meetingPack.scopes.map((scope) => (
											<ScopeChip key={scope}>{scope}</ScopeChip>
										))
									)}
								</div>
							</div>
						) : (
							<p className="text-muted-foreground text-[11.5px]">
								{t("console.onboarding.noPack")}
							</p>
						)}

						<div className="mt-4 space-y-2">
							<div className="flex items-center justify-between text-[11px]">
								<span className="text-muted-foreground">
									{t("console.onboarding.tokenBudget")}
								</span>
								<span className="tabular-nums">
									{meetingPack ? formatNumber(meetingPack.tokenBudget) : "—"}{" "}
									tokens
								</span>
							</div>
							{visiblePreview ? (
								<div className="glass-row space-y-1 rounded-lg px-3 py-2 text-[10.5px] tabular-nums">
									<div>
										{t("console.onboarding.previewEstimate", {
											tokens: formatNumber(visiblePreview.estimatedTokens),
											count: visiblePreview.effectiveScopes.length,
										})}
									</div>
									<div className="text-muted-foreground">
										{visiblePreview.allowed
											? t("console.onboarding.previewOk")
											: t("console.onboarding.previewEmpty", {
													reasons:
														[
															...new Set(
																visiblePreview.capabilities.flatMap(
																	(cap) => cap.reasons,
																),
															),
														].join(", ") ||
														t("console.onboarding.missingGrants"),
												})}
									</div>
								</div>
							) : (
								<p className="text-muted-foreground text-[10.5px]">
									{t("console.onboarding.previewNote")}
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
									{t("console.onboarding.generatePack")}
								</Button>
							</Link>
							<Button
								variant="outline"
								size="sm"
								onClick={() => void runPackPreview()}
								disabled={!meetingPack || previewing}
							>
								{previewing
									? t("console.onboarding.computing")
									: t("console.onboarding.previewScopes")}
							</Button>
						</div>
					</Panel>

					<Panel
						kicker="Step 04 · Connect"
						title={t("console.onboarding.snippetTitle")}
						badge={
							<StatusPill tone={keyAgent ? "healthy" : "attention"}>
								{keyAgent
									? t("console.onboarding.signed")
									: t("console.onboarding.toSign")}
							</StatusPill>
						}
					>
						<div className="space-y-3">
							<div className="glass-row space-y-1 rounded-xl p-3">
								<div className="text-muted-foreground flex items-center gap-1.5 text-[10px] tracking-[0.14em] uppercase">
									<Terminal className="size-3" />
									{t("console.onboarding.mcpEndpoint")}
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
									{t("console.onboarding.maskedNote")}
								</div>
							</div>
							<div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-300">
								<Check className="size-3.5" />
								{t("console.onboarding.daemonNote")}
							</div>
							<Link to="/context/agents">
								<Button variant="outline" size="sm">
									{keyAgent
										? t("console.onboarding.rotateSnippet")
										: t("console.onboarding.goSign")}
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
