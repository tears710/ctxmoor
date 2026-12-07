import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	type EvaluationDto,
	type EvaluationVerdict,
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

export const Route = createFileRoute("/context/quality")({
	component: QualityScreen,
});

const VERDICT_META: Record<
	EvaluationVerdict,
	{ tone: "healthy" | "attention" | "risk" | "neutral"; label: string }
> = {
	pass: { tone: "healthy", label: "通过" },
	warn: { tone: "attention", label: "需关注" },
	blocked: { tone: "risk", label: "阻断" },
	insufficient: { tone: "neutral", label: "样本不足" },
};

const ISSUE_LABEL: Record<string, string> = {
	stale_claim: "失效事实",
	conflict: "事实冲突",
	deleted_source: "证据来源已删除",
	stale_evidence: "证据快照失效",
	scope_escape: "Scope 越界",
};

function QualityScreen() {
	const [packs, setPacks] = useState<MemoryPackDto[] | null>(null);
	const [versions, setVersions] = useState<MemoryPackVersionDto[]>([]);
	const [packId, setPackId] = useState("");
	const [versionId, setVersionId] = useState("");
	const [baselineId, setBaselineId] = useState("");
	const [minClaims, setMinClaims] = useState("3");
	const [result, setResult] = useState<EvaluationDto | null>(null);
	const [history, setHistory] = useState<EvaluationDto[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<Error | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			setPacks(await fetchMemoryPacks());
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
			setActionError("先选择一个版本。");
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
			setHistory(await fetchEvaluations({ versionId, limit: 10 }));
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
				eyebrow="治理 · 质量检查"
				description="对冻结的任务包版本做可复算的质量/安全/成本评测：证据覆盖、冲突、失效、来源删除与 token 成本。样本不足会明确标为「样本不足」，不当成通过。"
				title="任务包质量评测"
			/>

			<Panel
				kicker="Evaluate"
				title="选择版本"
				description="同一版本可重复评测；可选一个同包旧版本作为基线，观察回归。"
				badge={<StatusPill tone="violet">可复算</StatusPill>}
			>
				<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">任务包</span>
						<select
							value={packId}
							onChange={(event) => void loadVersions(event.target.value)}
							className="border-input bg-background h-9 w-full rounded-md border px-2 text-[12px]"
						>
							<option value="">选择一个任务包</option>
							{packs.map((pack) => (
								<option key={pack.id} value={pack.id}>
									{pack.name}
								</option>
							))}
						</select>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">候选版本</span>
						<select
							value={versionId}
							onChange={(event) => void selectVersion(event.target.value)}
							className="border-input bg-background h-9 w-full rounded-md border px-2 text-[12px]"
						>
							<option value="">选择版本</option>
							{versions.map((version) => (
								<option key={version.id} value={version.id}>
									v{version.version} · {version.claimCount} 条
								</option>
							))}
						</select>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">基线（可选）</span>
						<select
							value={baselineId}
							onChange={(event) => setBaselineId(event.target.value)}
							className="border-input bg-background h-9 w-full rounded-md border px-2 text-[12px]"
						>
							<option value="">不比较</option>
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
						<span className="text-muted-foreground">最少样本数</span>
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
						{busy ? "评测中…" : "运行评测"}
					</Button>
					{selectedVersion ? (
						<span className="text-muted-foreground text-[11.5px]">
							v{selectedVersion.version} · {selectedVersion.claimCount} 条 · 约{" "}
							{selectedVersion.tokenEstimate} tokens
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
					title={`评测结果 · v${result.metrics.version}`}
					badge={
						<StatusPill tone={VERDICT_META[result.verdict].tone}>
							{VERDICT_META[result.verdict].label}
						</StatusPill>
					}
				>
					<div className="grid gap-2 text-[12px] sm:grid-cols-2 xl:grid-cols-4">
						<Metric label="事实数" value={result.metrics.claimCount} />
						<Metric
							label="证据覆盖"
							value={`${Math.round(result.metrics.evidenceCoverage * 100)}%`}
						/>
						<Metric label="冲突组" value={result.metrics.conflictGroups} />
						<Metric label="失效事实" value={result.metrics.staleClaims} />
						<Metric label="删除来源" value={result.metrics.deletedSources} />
						<Metric label="失效证据" value={result.metrics.staleEvidence} />
						<Metric label="Scope 越界" value={result.metrics.scopeEscapes} />
						<Metric label="估算 tokens" value={result.metrics.tokenEstimate} />
					</div>

					{result.metrics.issues.length > 0 ? (
						<div className="mt-4">
							<div className="text-muted-foreground mb-1 text-[10.5px]">
								问题切片
							</div>
							<div className="divide-border/70 divide-y text-[11.5px]">
								{result.metrics.issues.map((issue, index) => (
									<div
										key={`${issue.kind}-${index}`}
										className="flex items-center gap-2 py-1.5"
									>
										<StatusPill tone="attention" dot={false}>
											{ISSUE_LABEL[issue.kind] ?? issue.kind}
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
							没有发现问题切片。
						</p>
					)}

					{result.comparison ? (
						<div className="mt-4">
							<div className="text-muted-foreground mb-1 text-[10.5px]">
								与基线比较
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
									回归：{result.comparison.regressions.join(" · ")}
								</p>
							) : (
								<p className="text-muted-foreground mt-2 text-[11.5px]">
									未发现回归信号。
								</p>
							)}
						</div>
					) : null}
				</Panel>
			) : null}

			<Panel
				kicker="History"
				title="最近评测"
				description="评测结果落库，可按版本复查。"
				badge={<StatusPill tone="neutral">{history.length} 次</StatusPill>}
			>
				{history.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">还没有评测记录。</p>
				) : (
					<div className="divide-border/70 divide-y text-[11.5px]">
						{history.map((entry) => (
							<div
								key={entry.id}
								className="flex flex-wrap items-center gap-2 py-1.5"
							>
								<StatusPill tone={VERDICT_META[entry.verdict].tone} dot={false}>
									{VERDICT_META[entry.verdict].label}
								</StatusPill>
								<span className="text-muted-foreground font-mono text-[10.5px]">
									{new Date(entry.createdAt).toLocaleString()}
								</span>
								<span className="text-muted-foreground">
									覆盖 {Math.round(entry.metrics.evidenceCoverage * 100)}% ·
									冲突 {entry.metrics.conflictGroups} · tokens{" "}
									{entry.metrics.tokenEstimate}
								</span>
								<span className="text-muted-foreground ml-auto">
									{entry.createdBy}
								</span>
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
