import { Button } from "@ctxmoor/ui/components/button";
import { Skeleton } from "@ctxmoor/ui/components/skeleton";
import { cn } from "@ctxmoor/ui/lib/utils";
import { AlertTriangle, Inbox, RefreshCw } from "lucide-react";
import type * as React from "react";

import { type Locale, useT } from "@/lib/i18n";

const TONE_DOT: Record<string, string> = {
	violet: "bg-violet-500",
	cyan: "bg-cyan-500",
	amber: "bg-amber-500",
	emerald: "bg-emerald-500",
	rose: "bg-rose-500",
};

export function PageHeader({
	eyebrow,
	title,
	description,
	tone = "violet",
	actions,
	className,
}: {
	eyebrow?: React.ReactNode;
	title: React.ReactNode;
	description?: React.ReactNode;
	tone?: keyof typeof TONE_DOT;
	actions?: React.ReactNode;
	className?: string;
}) {
	return (
		<header
			className={cn(
				"flex flex-col justify-between gap-3 md:flex-row md:items-center",
				className,
			)}
		>
			<div className="max-w-3xl min-w-0 space-y-1">
				{eyebrow ? (
					<div className="text-muted-foreground flex items-center gap-1.5 text-[12px]">
						<span className={cn("size-1.5 rounded-full", TONE_DOT[tone])} />
						{eyebrow}
					</div>
				) : null}
				<h1 className="text-[20px] leading-7 font-semibold tracking-tight text-balance">
					{title}
				</h1>
				{description ? (
					<p className="text-muted-foreground max-w-2xl text-[13px] leading-5">
						{description}
					</p>
				) : null}
			</div>
			{actions ? (
				<div className="flex flex-wrap items-center gap-2">{actions}</div>
			) : null}
		</header>
	);
}

export function Panel({
	title,
	kicker,
	description,
	badge,
	action,
	children,
	className,
	bodyClassName,
}: {
	title?: React.ReactNode;
	kicker?: React.ReactNode;
	description?: React.ReactNode;
	badge?: React.ReactNode;
	action?: React.ReactNode;
	children?: React.ReactNode;
	className?: string;
	bodyClassName?: string;
}) {
	const hasHeader = title || action || badge || kicker || description;
	return (
		<section className={cn("glass-panel rounded-lg", className)}>
			{hasHeader ? (
				<div className="border-border flex items-start justify-between gap-3 border-b px-4 py-3">
					<div className="min-w-0">
						{kicker ? (
							<div className="text-muted-foreground text-[11px]">{kicker}</div>
						) : null}
						{title ? (
							<div className="flex flex-wrap items-center gap-2">
								<h2 className="text-[14px] leading-5 font-medium">{title}</h2>
								{badge}
							</div>
						) : null}
						{description ? (
							<p className="text-muted-foreground max-w-xl text-[12px] leading-4">
								{description}
							</p>
						) : null}
					</div>
					{action ? (
						<div className="flex shrink-0 items-center gap-2">{action}</div>
					) : null}
				</div>
			) : null}
			<div className={cn("p-4", bodyClassName)}>{children}</div>
		</section>
	);
}

export function StatCard({
	label,
	value,
	unit,
	hint,
	badge,
	className,
}: {
	label: React.ReactNode;
	value: React.ReactNode;
	unit?: React.ReactNode;
	hint?: React.ReactNode;
	badge?: React.ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("glass-card rounded-lg p-4", className)}>
			<div className="text-muted-foreground flex items-center justify-between gap-2 text-[12px]">
				<span className="truncate">{label}</span>
				{badge}
			</div>
			<div className="mt-1 flex items-baseline gap-1">
				<span className="text-[24px] leading-8 font-semibold tracking-tight tabular-nums">
					{value}
				</span>
				{unit ? (
					<span className="text-muted-foreground text-[12px]">{unit}</span>
				) : null}
			</div>
			{hint ? (
				<div className="text-muted-foreground mt-1 text-[11px] leading-4">
					{hint}
				</div>
			) : null}
		</div>
	);
}

export function ScopeChip({
	children,
	className,
	muted,
}: {
	children: React.ReactNode;
	className?: string;
	muted?: boolean;
}) {
	return (
		<span
			className={cn(
				"inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] leading-4",
				muted
					? "border-border bg-muted text-muted-foreground"
					: "border-border bg-muted/60 text-foreground",
				className,
			)}
		>
			{children}
		</span>
	);
}

export function ScreenSkeleton({
	stats = 3,
	rows = 1,
}: {
	stats?: number;
	rows?: number;
}) {
	return (
		<div className="space-y-5">
			<div className="space-y-2">
				<Skeleton className="h-3 w-28" />
				<Skeleton className="h-7 w-[22rem] max-w-full" />
				<Skeleton className="h-4 w-[32rem] max-w-full" />
			</div>
			{stats > 0 ? (
				<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
					{Array.from({ length: stats }, (_, index) => (
						<Skeleton key={index} className="h-24 rounded-lg" />
					))}
				</div>
			) : null}
			{Array.from({ length: rows }, (_, index) => (
				<Skeleton key={index} className="h-56 rounded-lg" />
			))}
		</div>
	);
}

export function ScreenError({
	error,
	onRetry,
	className,
}: {
	error: Error;
	onRetry?: () => void;
	className?: string;
}) {
	const t = useT();
	return (
		<div
			className={cn(
				"glass-panel flex min-h-[18rem] flex-col items-center justify-center gap-3 rounded-lg p-8 text-center",
				className,
			)}
		>
			<div className="flex size-10 items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400">
				<AlertTriangle className="size-5" />
			</div>
			<h2 className="text-[15px] font-medium">
				{t("console.ui.serviceUnavailable")}
			</h2>
			<p className="text-muted-foreground max-w-md text-[13px] leading-5">
				{error.message}
			</p>
			{onRetry ? (
				<Button variant="outline" size="sm" onClick={onRetry}>
					<RefreshCw className="size-3.5" />
					{t("common.retry")}
				</Button>
			) : null}
			<p className="text-muted-foreground mt-1 text-[11px]">
				{t("console.ui.errorNote")}
			</p>
		</div>
	);
}

export function ScreenEmpty({
	title,
	description,
	action,
	icon,
	className,
}: {
	title: React.ReactNode;
	description?: React.ReactNode;
	action?: React.ReactNode;
	icon?: React.ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"glass-panel flex min-h-[18rem] flex-col items-center justify-center gap-3 rounded-lg p-8 text-center",
				className,
			)}
		>
			<div className="border-border bg-muted text-muted-foreground flex size-10 items-center justify-center rounded-lg border [&_svg]:size-5">
				{icon ?? <Inbox />}
			</div>
			<h2 className="text-[15px] font-medium">{title}</h2>
			{description ? (
				<p className="text-muted-foreground max-w-md text-[13px] leading-5">
					{description}
				</p>
			) : null}
			{action}
		</div>
	);
}

export type ScanTone = "green" | "amber" | "cyan" | "slate" | "rose";

const SCAN_DOT: Record<ScanTone, string> = {
	green: "bg-emerald-500",
	amber: "bg-amber-500",
	cyan: "bg-cyan-500",
	slate: "bg-muted-foreground/40",
	rose: "bg-rose-500",
};

export function ScanStrip({
	items,
	className,
}: {
	items: Array<{
		tone: ScanTone;
		title: React.ReactNode;
		sub?: React.ReactNode;
	}>;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"border-border/70 grid gap-3 border-t py-3 sm:grid-cols-2 xl:grid-cols-4",
				className,
			)}
		>
			{items.map((item, index) => (
				<div key={index} className="flex min-w-0 items-start gap-2">
					<span
						className={cn(
							"mt-1.5 size-1.5 shrink-0 rounded-full",
							SCAN_DOT[item.tone],
						)}
					/>
					<div className="min-w-0">
						<div className="truncate text-[12px] font-medium">{item.title}</div>
						{item.sub ? (
							<div className="text-muted-foreground truncate text-[11px]">
								{item.sub}
							</div>
						) : null}
					</div>
				</div>
			))}
		</div>
	);
}

export function Switch({
	checked,
	onChange,
	disabled,
	label,
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	disabled?: boolean;
	label: string;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			disabled={disabled}
			onClick={() => onChange(!checked)}
			className={cn(
				"relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border transition-colors",
				checked
					? "border-primary bg-primary"
					: "border-border bg-muted-foreground/25",
				disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
			)}
		>
			<span
				className={cn(
					"bg-background inline-block size-3.5 rounded-full shadow-sm transition-transform",
					checked ? "translate-x-[15px]" : "translate-x-[1.5px]",
				)}
			/>
		</button>
	);
}

/** Letter-spaced uppercase suits Latin labels; CJK keeps normal tracking. */
export function capsClass(locale: Locale): string {
	return locale === "zh-CN" ? "" : "tracking-[0.12em] uppercase";
}

export function formatNumber(value: number): string {
	return new Intl.NumberFormat("zh-CN").format(value);
}
