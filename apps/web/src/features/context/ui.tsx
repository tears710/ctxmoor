import type { Scope, ScopeAction } from "@ctxmoor/core";
import { redact, ScopesSchema } from "@ctxmoor/core";
import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { type ReactNode, useId, useState } from "react";

export { Button, Input };
export const actionLabels: Record<ScopeAction, string> = {
	read: "读取",
	draft: "草拟",
	request: "申请",
	write: "写入",
	delete: "删除",
	send: "发送",
};
export const scopeActions = Object.keys(actionLabels) as ScopeAction[];
export function time(value: number | null | undefined) {
	return value == null ? "—" : new Date(value).toLocaleString("zh-CN");
}
export function localDate(value: number | undefined) {
	if (value === undefined) return "";
	const date = new Date(value);
	return new Date(value - date.getTimezoneOffset() * 60000)
		.toISOString()
		.slice(0, 16);
}
export function dateValue(value: string) {
	return value ? new Date(value).getTime() : undefined;
}
export function splitIds(value: string) {
	return [
		...new Set(
			value
				.split(/[\n,，]/)
				.map((id) => id.trim())
				.filter(Boolean),
		),
	];
}
export function validateScopes(scopes: Scope[], readOnly = false) {
	const parsed = ScopesSchema.safeParse(scopes);
	if (!parsed.success || !scopes.length)
		throw new Error(
			"请选择至少一个有效范围：资源类型、具体 ID、动作；起始时间需早于结束时间",
		);
	if (
		readOnly &&
		scopes.some((scope) => scope.actions.some((action) => action !== "read"))
	)
		throw new Error("个人令牌仅支持读取范围");
	return parsed.data;
}
export function Page({
	title,
	subtitle,
	children,
	actions,
}: {
	title: string;
	subtitle: string;
	children: ReactNode;
	actions?: ReactNode;
}) {
	return (
		<div className="ctx-page">
			<header className="ctx-page-heading">
				<div>
					<p className="ctx-eyebrow">CONTEXT OS / M1</p>
					<h1>{title}</h1>
					<p>{subtitle}</p>
				</div>
				{actions}
			</header>
			{children}
		</div>
	);
}
export function Panel({
	title,
	children,
	description,
}: {
	title: string;
	children: ReactNode;
	description?: string;
}) {
	return (
		<section className="ctx-panel-box">
			<div className="ctx-panel-heading">
				<h2>{title}</h2>
				{description && <p>{description}</p>}
			</div>
			<div className="ctx-panel-content">{children}</div>
		</section>
	);
}
export function Field({
	label,
	children,
	hint,
}: {
	label: string;
	children: ReactNode;
	hint?: string;
}) {
	const id = useId();
	return (
		<fieldset className="ctx-field" aria-labelledby={id}>
			<legend id={id}>{label}</legend>
			{children}
			{hint && <small>{hint}</small>}
		</fieldset>
	);
}
export function Select({
	value,
	onChange,
	options,
	label,
	empty = "请选择",
}: {
	value: string;
	onChange: (value: string) => void;
	options: { value: string; label: string }[];
	label: string;
	empty?: string;
}) {
	return (
		<select
			className="ctx-select"
			value={value}
			onChange={(event) => onChange(event.target.value)}
			aria-label={label}
		>
			<option value="">{empty}</option>
			{options.map((option) => (
				<option key={option.value} value={option.value}>
					{option.label}
				</option>
			))}
		</select>
	);
}
export function Check({
	checked,
	onChange,
	children,
	disabled,
}: {
	checked: boolean;
	onChange: (value: boolean) => void;
	children: ReactNode;
	disabled?: boolean;
}) {
	return (
		<label className="ctx-check">
			<input
				type="checkbox"
				checked={checked}
				disabled={disabled}
				onChange={(event) => onChange(event.target.checked)}
			/>
			{children}
		</label>
	);
}
export function Notice({
	children,
	danger = false,
}: {
	children: ReactNode;
	danger?: boolean;
}) {
	return (
		<div
			className={`ctx-notice ${danger ? "ctx-danger" : ""}`}
			role={danger ? "alert" : "status"}
		>
			{children}
		</div>
	);
}
export function Badge({ children }: { children: ReactNode }) {
	return <span className="ctx-badge">{children}</span>;
}
export function Empty({
	children = "暂无真实记录。",
}: {
	children?: ReactNode;
}) {
	return <div className="ctx-empty">{children}</div>;
}
export function QueryState({
	pending,
	error,
	children,
}: {
	pending: boolean;
	error: Error | null;
	children: ReactNode;
}) {
	return pending ? (
		<Empty>正在读取服务器…</Empty>
	) : error ? (
		<Notice danger>{error.message}</Notice>
	) : (
		<>{children}</>
	);
}
export function ScopeList({ scopes }: { scopes: Scope[] }) {
	if (!scopes.length) return <small className="ctx-muted">无授权范围</small>;
	return (
		<div className="ctx-scope-list">
			{scopes.map((scope, index) => (
				<div className="ctx-scope" key={`${scope.resourceType}-${index}`}>
					<strong>{scope.resourceType}</strong>
					<span>{scope.resourceIds.join("、")}</span>
					<span>
						{scope.actions.map((action) => actionLabels[action]).join(" · ")}
					</span>
					{(scope.from !== undefined || scope.to !== undefined) && (
						<small>
							数据窗口：{time(scope.from)} → {time(scope.to)}
						</small>
					)}
				</div>
			))}
		</div>
	);
}
export function ScopeEditor({
	value,
	onChange,
	readOnly = false,
}: {
	value: Scope[];
	onChange: (scopes: Scope[]) => void;
	readOnly?: boolean;
}) {
	const update = (index: number, patch: Partial<Scope>) =>
		onChange(
			value.map((scope, i) => (i === index ? { ...scope, ...patch } : scope)),
		);
	return (
		<div className="ctx-scope-editor">
			<p className="ctx-muted">
				仅授权明确选择的 ID 和动作。时间为数据窗口，不是权限有效期；不会自动添加
				* 或全资源。
			</p>
			{value.map((scope, index) => (
				<fieldset className="ctx-scope-row" key={index}>
					<legend>范围 {index + 1}</legend>
					<div className="ctx-grid">
						<Field label="资源类型">
							<Input
								aria-label={`范围 ${index + 1} 资源类型`}
								value={scope.resourceType}
								onChange={(event) =>
									update(index, { resourceType: event.target.value })
								}
								placeholder="例如 pack / document"
							/>
						</Field>
						<Field label="具体资源 ID（逗号分隔）">
							<Input
								aria-label={`范围 ${index + 1} 资源 ID`}
								value={scope.resourceIds.join(",")}
								onChange={(event) =>
									update(index, { resourceIds: event.target.value.split(",") })
								}
								onBlur={() =>
									update(index, {
										resourceIds: splitIds(scope.resourceIds.join(",")),
									})
								}
							/>
						</Field>
					</div>
					<div className="ctx-inline">
						{(readOnly ? ["read" as const] : scopeActions).map((action) => (
							<Check
								key={action}
								checked={scope.actions.includes(action)}
								onChange={(checked) =>
									update(index, {
										actions: checked
											? [...scope.actions, action]
											: scope.actions.filter((item) => item !== action),
									})
								}
							>
								{actionLabels[action]}
							</Check>
						))}
					</div>
					<div className="ctx-grid">
						<Field label="数据起始时间（可选）">
							<Input
								aria-label="数据起始时间"
								type="datetime-local"
								value={localDate(scope.from)}
								onChange={(event) =>
									update(index, { from: dateValue(event.target.value) })
								}
							/>
						</Field>
						<Field label="数据结束时间（可选）">
							<Input
								aria-label="数据结束时间"
								type="datetime-local"
								value={localDate(scope.to)}
								onChange={(event) =>
									update(index, { to: dateValue(event.target.value) })
								}
							/>
						</Field>
					</div>
					<Button
						variant="ghost"
						size="sm"
						onClick={() => onChange(value.filter((_, i) => i !== index))}
					>
						移除此范围
					</Button>
				</fieldset>
			))}
			<Button
				variant="outline"
				size="sm"
				onClick={() =>
					onChange([
						...value,
						{ resourceType: "", resourceIds: [], actions: [] },
					])
				}
			>
				添加范围
			</Button>
		</div>
	);
}
const forbidden =
	/secret|tokenHash|apiKeyHash|keychain|locator|manifest|(^|_)env($|_)|password|cookie|authorizationHeader/i;
function safe(value: unknown, depth = 0): unknown {
	if (depth > 10) return "[深度限制]";
	if (Array.isArray(value)) return value.map((item) => safe(item, depth + 1));
	if (value !== null && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value)
				.filter(([key]) => !forbidden.test(key))
				.map(([key, item]) => [key, safe(item, depth + 1)]),
		);
	if (typeof value === "string" && /-----BEGIN.*PRIVATE KEY/i.test(value))
		return "[已隐藏]";
	return typeof value === "string" ? redact(value) : value;
}
export function Metadata({ value }: { value: unknown }) {
	return (
		<pre className="ctx-metadata">{JSON.stringify(safe(value), null, 2)}</pre>
	);
}
export function ConfirmButton({
	label,
	diff,
	onConfirm,
	disabled,
	danger = false,
}: {
	label: string;
	diff: ReactNode;
	onConfirm: () => Promise<unknown>;
	disabled?: boolean;
	danger?: boolean;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button
				variant={danger ? "destructive" : "outline"}
				size="sm"
				disabled={disabled}
				onClick={() => setOpen(true)}
			>
				{label}
			</Button>
			{open && (
				<div className="ctx-modal-backdrop">
					<dialog
						ref={(dialog) => {
							if (dialog && !dialog.open) dialog.showModal();
						}}
						onCancel={(event) => {
							event.preventDefault();
							if (!disabled) setOpen(false);
						}}
						aria-modal="true"
						aria-label={label}
						className="ctx-modal"
					>
						<h2>{label}</h2>
						<p className="ctx-muted">
							核对变更后明确提交。失败不会显示为完成。
						</p>
						{diff}
						<div className="ctx-inline">
							<Button
								disabled={disabled}
								variant={danger ? "destructive" : "default"}
								onClick={async () => {
									const result = await onConfirm();
									if (result !== undefined) setOpen(false);
								}}
							>
								确认提交
							</Button>
							<Button
								variant="ghost"
								disabled={disabled}
								onClick={() => setOpen(false)}
							>
								取消
							</Button>
						</div>
					</dialog>
				</div>
			)}
		</>
	);
}
export function SecretOnce({
	value,
	onClose,
	title,
}: {
	value: string;
	onClose: () => void;
	title: string;
}) {
	return (
		<div className="ctx-modal-backdrop">
			<dialog
				ref={(dialog) => {
					if (dialog && !dialog.open) dialog.showModal();
				}}
				onCancel={(event) => {
					event.preventDefault();
					onClose();
				}}
				aria-modal="true"
				aria-label={title}
				className="ctx-modal"
			>
				<h2>{title}</h2>
				<Notice>
					明文仅本次响应显示。关闭、离开页面或刷新后无法重新查看，不写入本地存储。
				</Notice>
				<code className="ctx-secret">{value}</code>
				<Button onClick={onClose}>我已保存，清除显示</Button>
			</dialog>
		</div>
	);
}
