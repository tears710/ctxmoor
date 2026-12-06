import type * as React from "react";

export function AccountCard({
	title,
	description,
	action,
	children,
	danger,
	className,
}: {
	title: React.ReactNode;
	description?: React.ReactNode;
	action?: React.ReactNode;
	children?: React.ReactNode;
	danger?: boolean;
	className?: string;
}) {
	return (
		<section
			className={["acct-card", danger ? "acct-danger" : "", className ?? ""]
				.filter(Boolean)
				.join(" ")}
		>
			<div className="acct-card-head">
				<div>
					<div className="acct-card-title">{title}</div>
					{description ? (
						<div className="acct-card-desc">{description}</div>
					) : null}
				</div>
				{action}
			</div>
			{children ? <div className="acct-card-body">{children}</div> : null}
		</section>
	);
}

export function AccountRow({
	icon,
	title,
	subtitle,
	badge,
	action,
}: {
	icon?: React.ReactNode;
	title: React.ReactNode;
	subtitle?: React.ReactNode;
	badge?: React.ReactNode;
	action?: React.ReactNode;
}) {
	return (
		<div className="acct-row">
			{icon ? <span className="acct-icon">{icon}</span> : null}
			<div className="acct-row-main">
				<div className="acct-row-title">
					{title}
					{badge}
				</div>
				{subtitle ? <div className="acct-row-sub">{subtitle}</div> : null}
			</div>
			{action}
		</div>
	);
}

export function AccountBody({ children }: { children: React.ReactNode }) {
	return <div className="acct-body">{children}</div>;
}

export function formatDay(
	value: number | string | Date | null | undefined,
): string {
	if (!value) return "—";
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return "—";
	const pad = (input: number) => String(input).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function relativeTime(timestamp: number | null | undefined): string {
	if (!timestamp) return "从未使用";
	const diff = Date.now() - timestamp;
	if (diff < 60_000) return "刚刚";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
	if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
	if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
	return formatDay(timestamp);
}
