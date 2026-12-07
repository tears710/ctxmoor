import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	type CitationFeedbackDto,
	decideCitationFeedback,
	type EvaluationDto,
	type EvaluationGate,
	type EvaluationVerdict,
	fetchCitationFeedback,
	fetchEvaluationGate,
	fetchEvaluations,
	fetchMemoryPacks,
	fetchMemoryPackVersions,
	type MemoryPackDto,
	type MemoryPackVersionDto,
	runPackEvaluation,
} from "@/features/context/daemon-client";
import {
	PageHeader,
	Panel,
	ScreenError,
	ScreenSkeleton,
} from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/quality")({
	component: QualityScreen,
});

const LOCAL_ZH = {
	eyebrow: "治理 · 质量检查",
	title: "任务包质量评测",
	description:
		"对冻结的任务包版本做可复算的质量/安全/成本评测：证据覆盖、冲突、失效、来源删除与 token 成本。样本不足会明确标为「样本不足」，不当成通过。",
	selectTitle: "选择版本",
	selectDesc: "同一版本可重复评测；可选一个同包旧版本作为基线，观察回归。",
	repeatable: "可复算",
	pack: "任务包",
	selectPack: "选择一个任务包",
	candidateVersion: "候选版本",
	selectVersion: "选择版本",
	versionOption: "v{version} · {count} 条",
	baseline: "基线（可选）",
	noCompare: "不比较",
	minSamples: "最少样本数",
	evaluating: "评测中…",
	run: "运行评测",
	versionSummary: "v{version} · {count} 条 · 约 {tokens} 词元",
	resultTitle: "评测结果 · v{version}",
	metricClaims: "事实数",
	metricCoverage: "证据覆盖",
	metricConflicts: "冲突组",
	metricStaleClaims: "失效事实",
	metricDeletedSources: "删除来源",
	metricStaleEvidence: "失效证据",
	metricScope: "范围越界",
	metricTokens: "估算词元",
	gateLabel: "分发门禁",
	gateAllowed: "允许分发",
	gateBlocked: "禁止分发",
	gateUnverified: "未验证",
	metricFeedbackReported: "反馈（自报）",
	metricFeedbackConfirmed: "反馈已确认",
	metricFeedbackDisputed: "反馈已质疑",
	metricConfirmedConflicts: "确认冲突",
	issuesTitle: "问题切片",
	noIssues: "没有发现问题切片。",
	compareTitle: "与基线比较",
	regression: "回归：{items}",
	noRegression: "未发现回归信号。",
	historyTitle: "最近评测",
	historyDesc: "评测结果落库，可按版本复查。",
	historyCount: "{count} 次",
	noHistory: "还没有评测记录。",
	historySummary: "覆盖 {coverage}% · 冲突 {conflicts} · 词元 {tokens}",
	selectFirst: "先选择一个版本。",
	verdictPass: "通过",
	verdictWarn: "需关注",
	verdictBlocked: "阻断",
	verdictInsufficient: "样本不足",
	issueStaleClaim: "失效事实",
	issueConflict: "事实冲突",
	issueDeletedSource: "证据来源已删除",
	issueStaleEvidence: "证据快照失效",
	issueScopeEscape: "范围越界",
	issueFeedbackConflict: "反馈确认冲突",
	issueFeedbackInsufficient: "反馈证据不足",
	feedbackTitle: "引用反馈",
	feedbackDesc:
		"助手自报与所有者确认分开记录；只有确认后的冲突/证据不足会影响评测判定。",
	feedbackCount: "{count} 条",
	noFeedback: "还没有引用反馈。",
	confirmFeedback: "确认",
	disputeFeedback: "质疑",
	outcomeAdopted: "已采纳",
	outcomeConflict: "事实冲突",
	outcomeInsufficient: "证据不足",
	feedbackReported: "待确认",
	feedbackConfirmed: "已确认",
	feedbackDisputed: "已质疑",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Governance · quality check",
	title: "Task pack quality evaluation",
	description:
		"Recomputable quality/safety/cost evaluation of frozen task pack versions: evidence coverage, conflicts, staleness, deleted sources and token cost. Insufficient samples are explicitly marked “insufficient”, never treated as a pass.",
	selectTitle: "Choose a version",
	selectDesc:
		"A version can be evaluated repeatedly; optionally pick an older version of the same pack as a baseline to watch for regressions.",
	repeatable: "Recomputable",
	pack: "Task pack",
	selectPack: "Select a task pack",
	candidateVersion: "Candidate version",
	selectVersion: "Select a version",
	versionOption: "v{version} · {count} claims",
	baseline: "Baseline (optional)",
	noCompare: "No comparison",
	minSamples: "Minimum samples",
	evaluating: "Evaluating…",
	run: "Run evaluation",
	versionSummary: "v{version} · {count} claims · ~{tokens} tokens",
	resultTitle: "Result · v{version}",
	metricClaims: "Claims",
	metricCoverage: "Evidence coverage",
	metricConflicts: "Conflict groups",
	metricStaleClaims: "Stale claims",
	metricDeletedSources: "Deleted sources",
	metricStaleEvidence: "Stale evidence",
	metricScope: "scope escapes",
	metricTokens: "Estimated tokens",
	gateLabel: "Distribution gate",
	gateAllowed: "Allowed",
	gateBlocked: "Blocked",
	gateUnverified: "Unverified",
	metricFeedbackReported: "Feedback (reported)",
	metricFeedbackConfirmed: "Feedback confirmed",
	metricFeedbackDisputed: "Feedback disputed",
	metricConfirmedConflicts: "Confirmed conflicts",
	issuesTitle: "Issue slices",
	noIssues: "No issue slices found.",
	compareTitle: "Compared with baseline",
	regression: "Regressions: {items}",
	noRegression: "No regression signals found.",
	historyTitle: "Recent evaluations",
	historyDesc: "Evaluations are persisted and reviewable by version.",
	historyCount: "{count} runs",
	noHistory: "No evaluations yet.",
	historySummary:
		"Coverage {coverage}% · conflicts {conflicts} · tokens {tokens}",
	selectFirst: "Select a version first.",
	verdictPass: "Pass",
	verdictWarn: "Needs attention",
	verdictBlocked: "Blocked",
	verdictInsufficient: "Insufficient samples",
	issueStaleClaim: "Stale claim",
	issueConflict: "Claim conflict",
	issueDeletedSource: "Evidence source deleted",
	issueStaleEvidence: "Evidence snapshot stale",
	issueScopeEscape: "scope escape",
	issueFeedbackConflict: "Feedback-confirmed conflict",
	issueFeedbackInsufficient: "Feedback-confirmed evidence gap",
	feedbackTitle: "Citation feedback",
	feedbackDesc:
		"Agent self-reports and Owner confirmations are recorded separately; only confirmed conflicts or insufficient evidence affect evaluation verdicts.",
	feedbackCount: "{count} rows",
	noFeedback: "No citation feedback yet.",
	confirmFeedback: "Confirm",
	disputeFeedback: "Dispute",
	outcomeAdopted: "Adopted",
	outcomeConflict: "Conflict",
	outcomeInsufficient: "Insufficient evidence",
	feedbackReported: "Reported",
	feedbackConfirmed: "Confirmed",
	feedbackDisputed: "Disputed",
};

const OUTCOME_KEY: Record<string, keyof typeof LOCAL_ZH> = {
	adopted: "outcomeAdopted",
	conflict: "outcomeConflict",
	insufficient: "outcomeInsufficient",
};

const FEEDBACK_STATUS_KEY: Record<string, keyof typeof LOCAL_ZH> = {
	reported: "feedbackReported",
	confirmed: "feedbackConfirmed",
	disputed: "feedbackDisputed",
};

const VERDICT_META: Record<
	EvaluationVerdict,
	{
		tone: "healthy" | "attention" | "risk" | "neutral";
		labelKey: keyof typeof LOCAL_ZH;
	}
> = {
	pass: { tone: "healthy", labelKey: "verdictPass" },
	warn: { tone: "attention", labelKey: "verdictWarn" },
	blocked: { tone: "risk", labelKey: "verdictBlocked" },
	insufficient: { tone: "neutral", labelKey: "verdictInsufficient" },
};

const ISSUE_LABEL_KEY: Record<string, keyof typeof LOCAL_ZH> = {
	stale_claim: "issueStaleClaim",
	conflict: "issueConflict",
	deleted_source: "issueDeletedSource",
	stale_evidence: "issueStaleEvidence",
	scope_escape: "issueScopeEscape",
	feedback_conflict: "issueFeedbackConflict",
	feedback_insufficient: "issueFeedbackInsufficient",
};

function QualityScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const [packs, setPacks] = useState<MemoryPackDto[] | null>(null);
	const [versions, setVersions] = useState<MemoryPackVersionDto[]>([]);
	const [packId, setPackId] = useState("");
	const [versionId, setVersionId] = useState("");
	const [baselineId, setBaselineId] = useState("");
	const [minClaims, setMinClaims] = useState("3");
	const [result, setResult] = useState<EvaluationDto | null>(null);
	const [gate, setGate] = useState<EvaluationGate | null>(null);
	const [history, setHistory] = useState<EvaluationDto[]>([]);
	const [feedback, setFeedback] = useState<CitationFeedbackDto[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<Error | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const [packList, feedbackList] = await Promise.all([
				fetchMemoryPacks(),
				fetchCitationFeedback({ limit: 20 }),
			]);
			setPacks(packList);
			setFeedback(feedbackList);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const loadVersions = async (nextPackId: string) => {
		setPackId(nextPackId);
		setVersionId("");
		setBaselineId("");
		setResult(null);
		setHistory([]);
		if (!nextPackId) {
			setVersions([]);
			return;
		}
		try {
			const list = await fetchMemoryPackVersions(nextPackId);
			setVersions(list);
			const current = list[0];
			if (current) {
				setVersionId(current.id);
				const previous = list.find((item) => item.id !== current.id);
				setBaselineId(previous?.id ?? "");
				setHistory(
					await fetchEvaluations({ versionId: current.id, limit: 10 }),
				);
			}
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const selectVersion = async (nextVersionId: string) => {
		setVersionId(nextVersionId);
		setResult(null);
		if (!nextVersionId) {
			setHistory([]);
			return;
		}
		try {
			setHistory(
				await fetchEvaluations({ versionId: nextVersionId, limit: 10 }),
			);
		} catch {
			setHistory([]);
		}
	};

	const run = async () => {
		if (!versionId) {
			setActionError(t("selectFirst"));
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const evaluation = await runPackEvaluation({
				versionId,
				baselineVersionId: baselineId || undefined,
				minClaims: Number(minClaims) > 0 ? Number(minClaims) : undefined,
			});
			setResult(evaluation);
			const [rows, currentGate] = await Promise.all([
				fetchEvaluations({ versionId, limit: 10 }),
				fetchEvaluationGate(versionId),
			]);
			setHistory(rows);
			setGate(currentGate);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const decideFeedback = async (
		id: string,
		decision: "confirmed" | "disputed",
	) => {
		setBusy(true);
		setActionError(null);
		try {
			await decideCitationFeedback(id, decision);
			setFeedback(await fetchCitationFeedback({ limit: 20 }));
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const selectedVersion = useMemo(
		() => versions.find((version) => version.id === versionId) ?? null,
		[versionId, versions],
	);

	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}
	if (!packs) {
		return <ScreenSkeleton stats={3} rows={2} />;
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="violet"
				eyebrow={t("eyebrow")}
				description={t("description")}
				title={t("title")}
			/>

			<Panel
				kicker="Evaluate"
				title={t("selectTitle")}
				description={t("selectDesc")}
				badge={<StatusPill tone="violet">{t("repeatable")}</StatusPill>}
			>
				<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("pack")}</span>
						<select
							value={packId}
							onChange={(event) => void loadVersions(event.target.value)}
							className="border-input bg-background h-9 w-full rounded-md border px-2 text-[12px]"
						>
							<option value="">{t("selectPack")}</option>
							{packs.map((pack) => (
								<option key={pack.id} value={pack.id}>
									{pack.name}
								</option>
							))}
						</select>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">
							{t("candidateVersion")}
						</span>
						<select
							value={versionId}
							onChange={(event) => void selectVersion(event.target.value)}
							className="border-input bg-background h-9 w-full rounded-md border px-2 text-[12px]"
						>
							<option value="">{t("selectVersion")}</option>
							{versions.map((version) => (
								<option key={version.id} value={version.id}>
									{t("versionOption", {
										version: version.version,
										count: version.claimCount,
									})}
								</option>
							))}
						</select>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("baseline")}</span>
						<select
							value={baselineId}
							onChange={(event) => setBaselineId(event.target.value)}
							className="border-input bg-background h-9 w-full rounded-md border px-2 text-[12px]"
						>
							<option value="">{t("noCompare")}</option>
							{versions
								.filter((version) => version.id !== versionId)
								.map((version) => (
									<option key={version.id} value={version.id}>
										v{version.version}
									</option>
								))}
						</select>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("minSamples")}</span>
						<Input
							value={minClaims}
							onChange={(event) => setMinClaims(event.target.value)}
							inputMode="numeric"
						/>
					</div>
				</div>
				<div className="mt-3 flex items-center gap-2">
					<Button
						size="sm"
						disabled={busy || !versionId}
						onClick={() => void run()}
					>
						<Play className="size-3.5" />
						{busy ? t("evaluating") : t("run")}
					</Button>
					{selectedVersion ? (
						<span className="text-muted-foreground text-[11.5px]">
							{t("versionSummary", {
								version: selectedVersion.version,
								count: selectedVersion.claimCount,
								tokens: selectedVersion.tokenEstimate,
							})}
						</span>
					) : null}
				</div>
				{actionError ? (
					<p className="mt-3 text-[12px] text-rose-600 dark:text-rose-300">
						{actionError}
					</p>
				) : null}
			</Panel>

			{result ? (
				<Panel
					kicker="Result"
					title={t("resultTitle", { version: result.metrics.version })}
					badge={
						<StatusPill tone={VERDICT_META[result.verdict].tone}>
							{t(VERDICT_META[result.verdict].labelKey)}
						</StatusPill>
					}
				>
					{gate ? (
						<div className="mb-3 flex flex-wrap items-center gap-2 text-[11.5px]">
							<span className="text-muted-foreground">{t("gateLabel")}</span>
							<StatusPill
								tone={
									gate.allowed
										? "healthy"
										: gate.hardBlocked
											? "risk"
											: "attention"
								}
							>
								{gate.allowed
									? t("gateAllowed")
									: gate.hardBlocked
										? t("gateBlocked")
										: t("gateUnverified")}
							</StatusPill>
							<span className="text-muted-foreground">
								{gate.reasons.join(" · ")}
							</span>
						</div>
					) : null}
					<div className="grid gap-2 text-[12px] sm:grid-cols-2 xl:grid-cols-4">
						<Metric
							label={t("metricClaims")}
							value={result.metrics.claimCount}
						/>
						<Metric
							label={t("metricCoverage")}
							value={`${Math.round(result.metrics.evidenceCoverage * 100)}%`}
						/>
						<Metric
							label={t("metricConflicts")}
							value={result.metrics.conflictGroups}
						/>
						<Metric
							label={t("metricStaleClaims")}
							value={result.metrics.staleClaims}
						/>
						<Metric
							label={t("metricDeletedSources")}
							value={result.metrics.deletedSources}
						/>
						<Metric
							label={t("metricStaleEvidence")}
							value={result.metrics.staleEvidence}
						/>
						<Metric
							label={t("metricScope")}
							value={result.metrics.scopeEscapes}
						/>
						<Metric
							label={t("metricTokens")}
							value={result.metrics.tokenEstimate}
						/>
						<Metric
							label={t("metricFeedbackReported")}
							value={result.metrics.feedback.reported}
						/>
						<Metric
							label={t("metricFeedbackConfirmed")}
							value={result.metrics.feedback.confirmed}
						/>
						<Metric
							label={t("metricFeedbackDisputed")}
							value={result.metrics.feedback.disputed}
						/>
						<Metric
							label={t("metricConfirmedConflicts")}
							value={result.metrics.feedback.confirmedConflicts}
						/>
					</div>

					{result.metrics.issues.length > 0 ? (
						<div className="mt-4">
							<div className="text-muted-foreground mb-1 text-[10.5px]">
								{t("issuesTitle")}
							</div>
							<div className="divide-border/70 divide-y text-[11.5px]">
								{result.metrics.issues.map((issue, index) => (
									<div
										key={`${issue.kind}-${index}`}
										className="flex items-center gap-2 py-1.5"
									>
										<StatusPill tone="attention" dot={false}>
											{ISSUE_LABEL_KEY[issue.kind]
												? t(ISSUE_LABEL_KEY[issue.kind])
												: issue.kind}
										</StatusPill>
										<span className="text-muted-foreground truncate font-mono text-[10.5px]">
											{issue.claimId ?? issue.sourceId ?? issue.ref ?? ""}
										</span>
									</div>
								))}
							</div>
						</div>
					) : (
						<p className="text-muted-foreground mt-3 text-[11.5px]">
							{t("noIssues")}
						</p>
					)}

					{result.comparison ? (
						<div className="mt-4">
							<div className="text-muted-foreground mb-1 text-[10.5px]">
								{t("compareTitle")}
							</div>
							<div className="grid gap-2 text-[11.5px] sm:grid-cols-3 xl:grid-cols-6">
								{Object.entries(result.comparison.deltas).map(
									([key, value]) => (
										<div
											key={key}
											className="border-border/70 flex items-center justify-between rounded border px-2 py-1"
										>
											<span className="text-muted-foreground">{key}</span>
											<span
												className={
													value > 0
														? "text-amber-600 dark:text-amber-300"
														: value < 0
															? "text-emerald-600 dark:text-emerald-300"
															: ""
												}
											>
												{value > 0 ? "+" : ""}
												{value}
											</span>
										</div>
									),
								)}
							</div>
							{result.comparison.regressions.length > 0 ? (
								<p className="mt-2 text-[11.5px] text-amber-600 dark:text-amber-300">
									{t("regression", {
										items: result.comparison.regressions.join(" · "),
									})}
								</p>
							) : (
								<p className="text-muted-foreground mt-2 text-[11.5px]">
									{t("noRegression")}
								</p>
							)}
						</div>
					) : null}
				</Panel>
			) : null}

			<Panel
				kicker="History"
				title={t("historyTitle")}
				description={t("historyDesc")}
				badge={
					<StatusPill tone="neutral">
						{t("historyCount", { count: history.length })}
					</StatusPill>
				}
			>
				{history.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">{t("noHistory")}</p>
				) : (
					<div className="divide-border/70 divide-y text-[11.5px]">
						{history.map((entry) => (
							<div
								key={entry.id}
								className="flex flex-wrap items-center gap-2 py-1.5"
							>
								<StatusPill tone={VERDICT_META[entry.verdict].tone} dot={false}>
									{t(VERDICT_META[entry.verdict].labelKey)}
								</StatusPill>
								<span className="text-muted-foreground font-mono text-[10.5px]">
									{new Date(entry.createdAt).toLocaleString()}
								</span>
								<span className="text-muted-foreground">
									{t("historySummary", {
										coverage: Math.round(entry.metrics.evidenceCoverage * 100),
										conflicts: entry.metrics.conflictGroups,
										tokens: entry.metrics.tokenEstimate,
									})}
								</span>
								<span className="text-muted-foreground ml-auto">
									{entry.createdBy}
								</span>
							</div>
						))}
					</div>
				)}
			</Panel>

			<Panel
				kicker="Citation feedback"
				title={t("feedbackTitle")}
				description={t("feedbackDesc")}
				badge={
					<StatusPill tone="neutral">
						{t("feedbackCount", { count: feedback.length })}
					</StatusPill>
				}
			>
				{feedback.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">{t("noFeedback")}</p>
				) : (
					<div className="divide-border/70 divide-y text-[11.5px]">
						{feedback.map((entry) => (
							<div
								key={entry.id}
								className="flex flex-wrap items-center gap-2 py-1.5"
							>
								<StatusPill
									tone={
										entry.outcome === "adopted"
											? "healthy"
											: entry.outcome === "conflict"
												? "risk"
												: "attention"
									}
									dot={false}
								>
									{OUTCOME_KEY[entry.outcome]
										? t(OUTCOME_KEY[entry.outcome])
										: entry.outcome}
								</StatusPill>
								<StatusPill tone="neutral" dot={false}>
									{FEEDBACK_STATUS_KEY[entry.status]
										? t(FEEDBACK_STATUS_KEY[entry.status])
										: entry.status}
								</StatusPill>
								<span className="text-muted-foreground truncate font-mono text-[10.5px]">
									{entry.claimId ?? entry.sourceId ?? entry.snapshotId ?? "—"}
								</span>
								<span className="text-muted-foreground text-[10.5px]">
									{entry.agentId}
								</span>
								<span className="text-muted-foreground ml-auto font-mono text-[10px]">
									{new Date(entry.createdAt).toLocaleString()}
								</span>
								{entry.status === "reported" ? (
									<>
										<Button
											variant="outline"
											size="sm"
											disabled={busy}
											onClick={() => void decideFeedback(entry.id, "confirmed")}
										>
											{t("confirmFeedback")}
										</Button>
										<Button
											variant="ghost"
											size="sm"
											disabled={busy}
											onClick={() => void decideFeedback(entry.id, "disputed")}
										>
											{t("disputeFeedback")}
										</Button>
									</>
								) : null}
							</div>
						))}
					</div>
				)}
			</Panel>
		</div>
	);
}

function Metric({ label, value }: { label: string; value: number | string }) {
	return (
		<div className="border-border/70 rounded-md border px-2.5 py-2">
			<div className="text-muted-foreground text-[10.5px]">{label}</div>
			<div className="mt-0.5 text-[14px] font-semibold tabular-nums">
				{value}
			</div>
		</div>
	);
}
