import {
	StatusPill,
	type StatusTone,
} from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { ArrowRight, Check, Minus, X } from "lucide-react";

export type EffectiveGrantStepKey =
	| "pack"
	| "capability"
	| "tool"
	| "credential"
	| "policy";

export type EffectiveGrantStepState = "pass" | "narrow" | "block";

export interface EffectiveGrantStepView {
	key: EffectiveGrantStepKey;
	label: string;
	scopes: string[];
	state: EffectiveGrantStepState;
}

export interface EffectiveGrantView {
	allowed: boolean;
	/** Final intersection scopes. */
	scopes: string[];
	/** Reason codes from `packages/core` `effectiveGrant`. */
	reasons: string[];
	steps: EffectiveGrantStepView[];
}

export interface EffectiveGrantProps {
	view: EffectiveGrantView;
	title?: string;
	summary?: string;
	className?: string;
	emptyLabel?: string;
}

const STEP_META: Record<
	EffectiveGrantStepState,
	{ label: string; tone: StatusTone; icon: typeof Check; iconClass: string }
> = {
	pass: {
		label: "通过",
		tone: "healthy",
		icon: Check,
		iconClass: "text-emerald-600 dark:text-emerald-300",
	},
	narrow: {
		label: "收窄",
		tone: "syncing",
		icon: Minus,
		iconClass: "text-cyan-600 dark:text-cyan-300",
	},
	block: {
		label: "阻断",
		tone: "risk",
		icon: X,
		iconClass: "text-rose-600 dark:text-rose-300",
	},
};

const REASON_LABELS: Record<string, string> = {
	pack_scopes_empty: "场景包没有携带任何 scope",
	grant_expired: "能力授权已过期",
	grant_mode_deny: "能力授权为拒绝",
	grant_scopes_empty: "能力授权没有 scope",
	grant_status_pending: "能力授权仍待生效",
	grant_status_expired: "能力授权已过期",
	grant_status_revoked: "能力授权已撤销",
	tool_grant_mode_deny: "工具授权为拒绝",
	tool_grant_scopes_empty: "工具授权没有 scope",
	tool_grant_expired: "工具授权已过期",
	tool_grant_status_pending: "工具授权仍待生效",
	tool_grant_status_expired: "工具授权已过期",
	tool_grant_status_revoked: "工具授权已撤销",
	tool_grant_exceeds_parent: "工具授权超出所属 AgentGrant",
	credential_scopes_empty: "凭据没有可用 scope",
	policy_denied: "动作策略明确拒绝",
	policy_scopes_empty: "动作策略没有 scope",
	no_scope_intersection: "五层 scope 交集为空，默认拒绝",
};

/** Human-readable Chinese label for a `packages/core` denial reason code. */
export function describeGrantReason(reason: string): string {
	return REASON_LABELS[reason] ?? reason;
}

function StepChip({ step }: { step: EffectiveGrantStepView }) {
	const meta = STEP_META[step.state];
	const Icon = meta.icon;
	return (
		<div
			className={cn(
				"border-border/50 bg-card/30 flex min-w-[118px] flex-1 flex-col gap-1 rounded-xl border px-2.5 py-2",
				step.state === "block" && "border-rose-400/30 bg-rose-400/6",
			)}
		>
			<span className="flex items-center justify-between gap-2">
				<span className="text-foreground/80 truncate text-[11px] font-medium">
					{step.label}
				</span>
				<Icon className={cn("size-3.5 shrink-0", meta.iconClass)} />
			</span>
			<span className="text-muted-foreground truncate font-mono text-[10px]">
				{step.scopes.length ? step.scopes.join(" · ") : "∅"}
			</span>
			<span className="text-muted-foreground text-[10px]">{meta.label}</span>
		</div>
	);
}

function EffectiveGrant({
	view,
	title = "有效授权",
	summary = "场景包 ∩ 能力授权 ∩ 工具授权 ∩ 凭据 scope ∩ 动作策略",
	className,
	emptyLabel = "没有可用的授权输入",
}: EffectiveGrantProps) {
	const hasInput = view.steps.length > 0;
	return (
		<div
			data-slot="effective-grant"
			className={cn(
				"border-border/50 bg-background/25 rounded-xl border p-3.5",
				className,
			)}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<p className="text-foreground/90 text-xs font-medium">{title}</p>
					<p className="text-muted-foreground mt-0.5 text-[10.5px]">
						{summary}
					</p>
				</div>
				<StatusPill tone={view.allowed ? "healthy" : "risk"}>
					{view.allowed ? "可放行" : "阻断"}
				</StatusPill>
			</div>

			{hasInput ? (
				<div className="mt-3 flex flex-wrap items-stretch gap-1.5">
					{view.steps.map((step, index) => (
						<div key={step.key} className="flex items-center gap-1.5">
							<StepChip step={step} />
							{index < view.steps.length - 1 ? (
								<ArrowRight
									aria-hidden="true"
									className="text-muted-foreground/60 size-3.5 shrink-0"
								/>
							) : null}
						</div>
					))}
				</div>
			) : (
				<p className="text-muted-foreground mt-3 text-[11px]">{emptyLabel}</p>
			)}

			<div className="border-border/40 mt-3 border-t pt-2.5 text-[11px]">
				{view.allowed ? (
					<p className="text-foreground/80">
						<span className="text-muted-foreground">有效 scope：</span>
						<span className="font-mono">
							{view.scopes.length ? view.scopes.join(" · ") : "—"}
						</span>
					</p>
				) : (
					<p className="text-rose-600 dark:text-rose-300">
						<span className="text-muted-foreground">阻断原因：</span>
						{view.reasons.length
							? view.reasons.map(describeGrantReason).join("；")
							: "未满足最小授权"}
					</p>
				)}
			</div>
		</div>
	);
}

export { EffectiveGrant };
