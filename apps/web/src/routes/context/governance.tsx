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
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/governance")({
	component: GovernanceScreen,
});

type Lane = "pending" | "approved" | "blocked";

const RISK_TONE = {
	g1: "healthy",
	g2: "attention",
	g3: "risk",
} as const;

const ACTION_STATUS_KEY: Record<string, keyof typeof LOCAL_ZH> = {
	pending: "actPending",
	approved: "actApproved",
	executing: "actExecuting",
	executed: "actExecuted",
	denied: "actDenied",
	failed: "actFailed",
	unknown: "actUnknown",
};

const RISK_LABEL_KEY = {
	g1: "riskG1",
	g2: "riskG2",
	g3: "riskG3",
} as const;

const LOCAL_ZH = {
	eyebrow: "治理纵栏 · 执行闭环",
	title: "审批中心",
	description:
		"AI 可以提议，放行权永远在人。G1 模板放行、G2 标记、G3 人工审批，动作执行后回流为事件。",
	rules: "治理规则",
	statPending: "待审批",
	statApprovedToday: "今日放行",
	statBlocked: "已拦截",
	statTotal: "动作总数",
	hintLongestWait: "最长等待 {time}",
	noPending: "无待处理动作",
	badgeAutoHuman: "自动 + 人工",
	hintApproved: "含已执行动作",
	badgePolicyHit: "策略命中",
	hintDenies: "审计拒绝 {count} 条",
	badgeRealData: "真实数据",
	hintFromQueue: "来自本机动作队列",
	emptyTitle: "还没有动作请求",
	emptyDesc:
		"助手发起写操作、外发消息或删除等动作后，会先进入这里等待分级裁决。",
	panelTitle: "动作请求",
	pendingCount: "{count} 待处理",
	lanePending: "待审批 {count}",
	laneApproved: "已放行 {count}",
	laneBlocked: "已拦截 {count}",
	laneEmpty: "这个分栏暂无动作。",
	local: "本地",
	grading: "治理分级",
	rowUnit: "条",
	riskG1Desc: "低风险、可逆、已模板化。自动执行并留痕。",
	riskG2Desc: "中风险、外部可见。执行前标记，可撤回。",
	riskG3Desc: "高风险、不可逆、敏感对象。必须人工批准。",
	riskG1: "G1 模板放行",
	riskG2: "G2 标记",
	riskG3: "G3 人工审批",
	selectRequest: "选择一条动作",
	selectHint: "从左侧选择一条动作请求查看证据与裁决。",
	targetNamed: "目标 {target}",
	localAction: "本地动作",
	auditSuffix: "，执行结果会写入审计。",
	fieldAgent: "助手",
	fieldTarget: "目标",
	fieldCreated: "创建",
	fieldDecider: "裁决人",
	undecided: "待裁决",
	evidenceTitle: "证据评估",
	evidenceHint: " · 证据 {percent}%",
	evidenceQuestion: "问题：{question}",
	evidenceMissing: "资料里没有：{items}",
	listSeparator: "、",
	evidenceBasis:
		"术语 人工 {curated} / 自动 {extracted} · Claim 已认证 {approved} / 待认证 {candidate}",
	evidenceAnswerable: "证据充分",
	evidencePartial: "部分覆盖",
	evidenceInsufficient: "证据不足",
	payloadTitle: "动作载荷（脱敏）",
	reject: "拒绝",
	submitting: "提交中…",
	approve: "批准",
	decideNote: "裁决会立即写入审计并通知发起方",
	executing: "执行中…",
	execute: "执行",
	statusExecuted: "已执行 · {time}",
	statusExecuting: "执行中",
	statusFailed: "执行失败",
	statusUnknown: "执行结果未知",
	statusDecided: "已裁决 · {time}",
	receiptTitle: "执行回执",
	auditPreviewTitle: "裁决会留下什么",
	audit: "审计",
	noAudit: "还没有审计事件。",
	fatigueTitle: "审批疲劳保护",
	humanFirst: "人工优先",
	fatigueBody:
		"同一助手在短时间内重复的 G1/G2 动作可合并为一次批量裁决；G3 永不批量。当前所有动作都需要单独裁决，裁决记录会立即出现在审计回放里。",
	traceNote: "可按调用链回放请求、证据、裁决与执行结果。",
	unknownError: "未知错误",
	reasonG3: "高风险动作：不可逆或面向外部对象，必须人工批准。",
	reasonG2: "中风险动作：执行后会留下外部可见的痕迹。",
	reasonTarget: "目标对象：{target}。",
	reasonAudit: "裁决与执行结果都会写入审计，可按调用链回放。",
	actPending: "待审批",
	actApproved: "已批准",
	actExecuting: "执行中",
	actExecuted: "已执行",
	actDenied: "已拒绝",
	actFailed: "执行失败",
	actUnknown: "结果未知",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Governance · execution loop",
	title: "Approval center",
	description:
		"AI can propose, but a human always holds the release right. G1 template auto-allow, G2 flagged, G3 manual approval; after execution actions flow back as events.",
	rules: "Governance rules",
	statPending: "Pending",
	statApprovedToday: "Approved today",
	statBlocked: "Blocked",
	statTotal: "Total actions",
	hintLongestWait: "Longest wait {time}",
	noPending: "Nothing pending",
	badgeAutoHuman: "Auto + human",
	hintApproved: "Includes executed actions",
	badgePolicyHit: "Policy hit",
	hintDenies: "{count} audit denials",
	badgeRealData: "Live data",
	hintFromQueue: "From the local action queue",
	emptyTitle: "No action requests yet",
	emptyDesc:
		"When an Agent initiates a write, outbound message or delete, it lands here first for tiered adjudication.",
	panelTitle: "Action requests",
	pendingCount: "{count} pending",
	lanePending: "Pending {count}",
	laneApproved: "Approved {count}",
	laneBlocked: "Blocked {count}",
	laneEmpty: "No actions in this lane.",
	local: "Local",
	grading: "Governance tiers",
	rowUnit: "rows",
	riskG1Desc:
		"Low risk, reversible, templated. Executes automatically with a trail.",
	riskG2Desc:
		"Medium risk, externally visible. Flagged before execution, revocable.",
	riskG3Desc: "High risk, irreversible, sensitive. Requires human approval.",
	riskG1: "G1 template allow",
	riskG2: "G2 flagged",
	riskG3: "G3 manual approval",
	selectRequest: "Select an action",
	selectHint:
		"Pick an action request on the left to see evidence and the decision.",
	targetNamed: "Target {target}",
	localAction: "Local action",
	auditSuffix: "; the result is written to the audit.",
	fieldAgent: "Agent",
	fieldTarget: "Target",
	fieldCreated: "Created",
	fieldDecider: "Decided by",
	undecided: "Undecided",
	evidenceTitle: "Evidence assessment",
	evidenceHint: " · evidence {percent}%",
	evidenceQuestion: "Question: {question}",
	evidenceMissing: "Missing from sources: {items}",
	listSeparator: ", ",
	evidenceBasis:
		"Terms manual {curated} / auto {extracted} · Claims approved {approved} / pending {candidate}",
	evidenceAnswerable: "Sufficient evidence",
	evidencePartial: "Partial coverage",
	evidenceInsufficient: "Insufficient evidence",
	payloadTitle: "Action payload (redacted)",
	reject: "Reject",
	submitting: "Submitting…",
	approve: "Approve",
	decideNote:
		"The decision is written to the audit and the initiator is notified immediately",
	executing: "Executing…",
	execute: "Execute",
	statusExecuted: "Executed · {time}",
	statusExecuting: "Executing",
	statusFailed: "Execution failed",
	statusUnknown: "Execution result unknown",
	statusDecided: "Decided · {time}",
	receiptTitle: "Execution receipt",
	auditPreviewTitle: "What the decision leaves behind",
	audit: "Audit",
	noAudit: "No audit events yet.",
	fatigueTitle: "Approval fatigue guard",
	humanFirst: "Human first",
	fatigueBody:
		"Repeated G1/G2 actions from the same Agent in a short window can be merged into one batch decision; G3 is never batched. For now every action needs a separate decision, and records appear in the audit replay immediately.",
	traceNote:
		"Replay request, evidence, decision and execution result by trace.",
	unknownError: "Unknown error",
	reasonG3:
		"High-risk action: irreversible or targeting external objects; human approval required.",
	reasonG2: "Medium-risk action: execution leaves externally visible traces.",
	reasonTarget: "Target object: {target}.",
	reasonAudit:
		"The decision and execution result are written to the audit and replayable by trace.",
	actPending: "Pending",
	actApproved: "Approved",
	actExecuting: "Executing",
	actExecuted: "Executed",
	actDenied: "Denied",
	actFailed: "Failed",
	actUnknown: "Unknown",
};

const EVIDENCE_LABEL_KEY: Record<string, keyof typeof LOCAL_ZH> = {
	answerable: "evidenceAnswerable",
	partial: "evidencePartial",
	insufficient: "evidenceInsufficient",
};

type Localize = (
	key: keyof typeof LOCAL_ZH,
	vars?: Record<string, string | number>,
) => string;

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

function riskReasons(action: ActionView, t: Localize): string[] {
	const reasons: string[] = [];
	if (action.riskLevel === "g3") {
		reasons.push(t("reasonG3"));
	}
	if (action.riskLevel === "g2") {
		reasons.push(t("reasonG2"));
	}
	if (action.target) {
		reasons.push(t("reasonTarget", { target: action.target }));
	}
	reasons.push(t("reasonAudit"));
	return reasons;
}

function payloadPreview(payload: Record<string, unknown>): string {
	const { __answerability: _evidence, ...rest } = payload;
	const text = JSON.stringify(rest, null, 2);
	return text.length > 1200 ? `${text.slice(0, 1200)}\n…` : text;
}

type EvidenceView = {
	question: string | null;
	coverage: number;
	verdict: string;
	missing: string[];
	suggestion: string;
	basisSummary?: {
		terms?: { total?: number; curated?: number; extracted?: number };
		claims?: { approved?: number; candidate?: number };
	};
};

/** Reads the reserved `__answerability` key written by action.request. */
function evidenceOf(action: ActionView): EvidenceView | null {
	const value = action.payload.__answerability;
	if (!value || typeof value !== "object") return null;
	const record = value as Record<string, unknown>;
	if (typeof record.coverage !== "number") return null;
	return {
		question: typeof record.question === "string" ? record.question : null,
		coverage: record.coverage,
		verdict: typeof record.verdict === "string" ? record.verdict : "",
		missing: Array.isArray(record.missing)
			? record.missing.filter(
					(item): item is string => typeof item === "string",
				)
			: [],
		suggestion: typeof record.suggestion === "string" ? record.suggestion : "",
		basisSummary:
			record.basisSummary && typeof record.basisSummary === "object"
				? (record.basisSummary as EvidenceView["basisSummary"])
				: undefined,
	};
}

function evidenceTone(coverage: number): "healthy" | "attention" | "risk" {
	if (coverage >= 0.8) return "healthy";
	if (coverage >= 0.5) return "attention";
	return "risk";
}

function evidenceHint(action: ActionView, t: Localize): string {
	const evidence = evidenceOf(action);
	return evidence
		? t("evidenceHint", { percent: Math.round(evidence.coverage * 100) })
		: "";
}

function GovernanceScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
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
	const selectedEvidence = selected ? evidenceOf(selected) : null;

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
			<ScreenError
				error={error ?? new Error(t("unknownError"))}
				onRetry={retry}
			/>
		);
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="rose"
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<Link
						to="/context/capabilities"
						className={buttonVariants({ variant: "outline", size: "sm" })}
					>
						<ShieldCheck className="size-3.5" />
						{t("rules")}
					</Link>
				}
			/>

			<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label={t("statPending")}
					value={pending.length}
					badge={<StatusPill tone="risk">G3 · {g3Pending}</StatusPill>}
					hint={
						pending[0]
							? t("hintLongestWait", { time: actionTime(pending[0]) })
							: t("noPending")
					}
				/>
				<StatCard
					label={t("statApprovedToday")}
					value={approved.length}
					badge={<StatusPill tone="healthy">{t("badgeAutoHuman")}</StatusPill>}
					hint={t("hintApproved")}
				/>
				<StatCard
					label={t("statBlocked")}
					value={blocked.length}
					badge={<StatusPill tone="risk">{t("badgePolicyHit")}</StatusPill>}
					hint={t("hintDenies", { count: denies })}
				/>
				<StatCard
					label={t("statTotal")}
					value={formatNumber(actions.length)}
					badge={<StatusPill tone="syncing">{t("badgeRealData")}</StatusPill>}
					hint={t("hintFromQueue")}
				/>
			</div>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			{actions.length === 0 ? (
				<Panel>
					<ScreenEmpty
						icon={<Gavel />}
						title={t("emptyTitle")}
						description={t("emptyDesc")}
					/>
				</Panel>
			) : (
				<div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
					<Panel
						kicker="Action requests"
						title={t("panelTitle")}
						badge={
							<StatusPill tone={pending.length > 0 ? "risk" : "healthy"}>
								{t("pendingCount", { count: pending.length })}
							</StatusPill>
						}
					>
						<div className="bg-muted grid grid-cols-3 gap-0.5 rounded-md p-0.5">
							{(
								[
									["pending", t("lanePending", { count: pending.length })],
									["approved", t("laneApproved", { count: approved.length })],
									["blocked", t("laneBlocked", { count: blocked.length })],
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
									{t("laneEmpty")}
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
										{action.agentId} · {action.target ?? t("local")} ·{" "}
										{ACTION_STATUS_KEY[action.status]
											? t(ACTION_STATUS_KEY[action.status])
											: action.status}
										{evidenceHint(action, t)}
									</div>
								</button>
							))}
						</div>

						<div className="border-border/70 mt-3 space-y-1.5 border-t pt-3">
							<div className="text-muted-foreground text-[10.5px]">
								{t("grading")}
							</div>
							{(
								[
									["g1", t("riskG1Desc")],
									["g2", t("riskG2Desc")],
									["g3", t("riskG3Desc")],
								] as const
							).map(([risk, desc]) => (
								<div
									key={risk}
									className="border-border/70 rounded-md border p-2"
								>
									<div className="flex items-center justify-between gap-2">
										<StatusPill tone={RISK_TONE[risk]}>
											{t(RISK_LABEL_KEY[risk])}
										</StatusPill>
										<span className="text-muted-foreground text-[10px]">
											{
												actions.filter((action) => action.riskLevel === risk)
													.length
											}{" "}
											{t("rowUnit")}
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
						title={selected?.actionType ?? t("selectRequest")}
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
									{ACTION_STATUS_KEY[selected.status]
										? t(ACTION_STATUS_KEY[selected.status])
										: selected.status}
								</StatusPill>
							) : null
						}
					>
						{!selected ? (
							<p className="text-muted-foreground text-[12px]">
								{t("selectHint")}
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
										<strong>{t(RISK_LABEL_KEY[selected.riskLevel])}</strong>
										{" · "}
										{selected.target
											? t("targetNamed", { target: selected.target })
											: t("localAction")}
										{t("auditSuffix")}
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
										{t("fieldTarget")}
										<strong className="text-foreground block truncate">
											{selected.target ?? t("local")}
										</strong>
									</span>
									<span>
										{t("fieldCreated")}
										<strong className="text-foreground block">
											{actionTime(selected)}
										</strong>
									</span>
									<span>
										{t("fieldDecider")}
										<strong className="text-foreground block truncate">
											{selected.decidedBy ?? t("undecided")}
										</strong>
									</span>
								</div>

								{selectedEvidence ? (
									<div
										className={cn(
											"rounded-md border p-2.5",
											selectedEvidence.coverage < 0.5
												? "border-rose-400/30 bg-rose-400/10"
												: "border-amber-400/30 bg-amber-400/10",
										)}
									>
										<div className="flex items-center justify-between gap-2">
											<span className="text-[11.5px] font-medium">
												{t("evidenceTitle")}
											</span>
											<StatusPill
												tone={evidenceTone(selectedEvidence.coverage)}
											>
												{EVIDENCE_LABEL_KEY[selectedEvidence.verdict]
													? t(EVIDENCE_LABEL_KEY[selectedEvidence.verdict])
													: selectedEvidence.verdict}{" "}
												· {Math.round(selectedEvidence.coverage * 100)}%
											</StatusPill>
										</div>
										{selectedEvidence.question ? (
											<p className="text-muted-foreground mt-1 text-[11px] leading-4">
												{t("evidenceQuestion", {
													question: selectedEvidence.question,
												})}
											</p>
										) : null}
										{selectedEvidence.missing.length > 0 ? (
											<p className="mt-1 text-[11px] leading-4 text-rose-700 dark:text-rose-300">
												{t("evidenceMissing", {
													items: selectedEvidence.missing.join(
														t("listSeparator"),
													),
												})}
											</p>
										) : null}
										{selectedEvidence.suggestion ? (
											<p className="text-muted-foreground mt-1 text-[11px] leading-4">
												{selectedEvidence.suggestion}
											</p>
										) : null}
										{selectedEvidence.basisSummary ? (
											<p className="text-muted-foreground mt-1 text-[10.5px] leading-4">
												{t("evidenceBasis", {
													curated:
														selectedEvidence.basisSummary.terms?.curated ?? 0,
													extracted:
														selectedEvidence.basisSummary.terms?.extracted ?? 0,
													approved:
														selectedEvidence.basisSummary.claims?.approved ?? 0,
													candidate:
														selectedEvidence.basisSummary.claims?.candidate ??
														0,
												})}
											</p>
										) : null}
									</div>
								) : null}

								<div>
									<div className="text-muted-foreground mb-1 text-[10.5px]">
										{t("payloadTitle")}
									</div>
									<pre className="bg-muted/40 border-border/70 max-h-52 overflow-auto rounded-md border p-2.5 font-mono text-[10.5px] leading-4">
										{payloadPreview(selected.payload)}
									</pre>
								</div>

								<div className="space-y-1">
									{riskReasons(selected, t).map((reason) => (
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
											{t("reject")}
										</Button>
										<Button
											size="sm"
											disabled={busy !== null}
											onClick={() => void decide(selected, "approved")}
										>
											<Check className="size-3.5" />
											{busy === selected.id ? t("submitting") : t("approve")}
										</Button>
										<span className="text-muted-foreground text-[10.5px]">
											{t("decideNote")}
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
													{busy === selected.id ? t("executing") : t("execute")}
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
													? t("statusExecuted", {
															time: selected.executedAt
																? shortTime(selected.executedAt)
																: "—",
														})
													: selected.status === "executing"
														? t("statusExecuting")
														: selected.status === "failed"
															? t("statusFailed")
															: selected.status === "unknown"
																? t("statusUnknown")
																: t("statusDecided", {
																		time: selected.decidedAt
																			? shortTime(selected.decidedAt)
																			: "—",
																	})}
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
													{t("receiptTitle")}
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
					title={t("auditPreviewTitle")}
					action={
						<Link
							to="/context/audit"
							className={buttonVariants({ variant: "ghost", size: "sm" })}
						>
							{t("audit")}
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
								{t("noAudit")}
							</p>
						) : null}
					</div>
				</Panel>

				<Panel
					kicker="Decision trace"
					title={t("fatigueTitle")}
					badge={<StatusPill tone="syncing">{t("humanFirst")}</StatusPill>}
				>
					<p className="text-muted-foreground text-[11.5px] leading-5">
						{t("fatigueBody")}
					</p>
					<div className="text-muted-foreground mt-2 flex items-center gap-1.5 text-[11px]">
						<History className="size-3" />
						{t("traceNote")}
					</div>
				</Panel>
			</div>
		</div>
	);
}
