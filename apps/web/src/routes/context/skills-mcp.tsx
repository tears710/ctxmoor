import type { ScanCandidate } from "@ctxmoor/core";
import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	Blocks,
	Check,
	Copy,
	Pause,
	Play,
	RefreshCw,
	Search,
	ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
	activateCapability,
	deprecateCapability,
	importScanCandidates,
	registerCapability,
	type ScanImportSelector,
	startDaemonScan,
} from "@/features/context/daemon-client";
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

export const Route = createFileRoute("/context/skills-mcp")({
	component: SkillsMcpScreen,
	validateSearch: (
		search: Record<string, unknown>,
	): { kind: CapabilityFilter; client: string; q: string } => ({
		kind:
			search.kind === "skill" || search.kind === "mcp" ? search.kind : "all",
		client: typeof search.client === "string" ? search.client : "all",
		q: typeof search.q === "string" ? search.q : "",
	}),
});

const KIND_TEXT: Record<string, string> = {
	qoder: "Qoder",
	claude_code: "Claude Code",
	codex: "Codex",
};

const CLIENT_ACCENT: Record<string, string> = {
	qoder: "text-cyan-600 dark:text-cyan-300",
	claude_code: "text-orange-600 dark:text-orange-300",
	codex: "text-emerald-600 dark:text-emerald-300",
};

type CapabilityFilter = "all" | "skill" | "mcp";

interface CapabilityRow {
	key: string;
	candidate: ScanCandidate;
	kind: "skill" | "mcp";
	client: string;
	disabled: boolean;
	registered: boolean;
	conflict: boolean;
	detail: Record<string, unknown>;
	version: string | null;
	summary: string | null;
}

function clientOf(candidate: ScanCandidate): string {
	const client = candidate.detail.client;
	return typeof client === "string" ? client : "unknown";
}

function candidateKey(candidate: ScanCandidate): string {
	return `${candidate.kind}|${clientOf(candidate)}|${candidate.name}|${candidate.configPath ?? ""}`;
}

function fingerprint(candidate: ScanCandidate): string {
	if (candidate.kind === "skill") {
		return candidate.configHash ?? candidate.configPath ?? "";
	}
	const detail = candidate.detail;
	return [
		detail.transport,
		detail.endpoint,
		detail.command,
		Array.isArray(detail.args) ? detail.args.join(" ") : "",
	]
		.map((part) => (typeof part === "string" ? part : ""))
		.join("|");
}

function registeredKeys(
	skills: Array<{ name: string; version: string }>,
	mcpServers: Array<{ name: string; version: string }>,
): { skills: Set<string>; mcp: Set<string> } {
	return {
		skills: new Set(skills.map((item) => `${item.name}|${item.version}`)),
		mcp: new Set(mcpServers.map((item) => `${item.name}|${item.version}`)),
	};
}

function SkillsMcpScreen() {
	const { status, snapshot, error, retry } = useSnapshot();
	const [scanning, setScanning] = useState(false);
	const [busyKey, setBusyKey] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionMessage, setActionMessage] = useState<string | null>(null);
	const { kind: filter, client: clientFilter, q: query } = Route.useSearch();
	const navigate = useNavigate();
	const setFilter = (value: CapabilityFilter) =>
		void navigate({
			to: "/context/skills-mcp",
			search: { kind: value, client: clientFilter, q: query },
			replace: true,
		});
	const setClientFilter = (value: string) =>
		void navigate({
			to: "/context/skills-mcp",
			search: { kind: filter, client: value, q: query },
			replace: true,
		});
	const setQuery = (value: string) =>
		void navigate({
			to: "/context/skills-mcp",
			search: { kind: filter, client: clientFilter, q: value },
			replace: true,
		});
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [manualType, setManualType] = useState<"skill" | "mcp">("skill");
	const [manualName, setManualName] = useState("");
	const [manualVersion, setManualVersion] = useState("0.0.0");
	const [manualPath, setManualPath] = useState("");
	const [manualTransport, setManualTransport] = useState<"stdio" | "http">(
		"http",
	);
	const [manualEndpoint, setManualEndpoint] = useState("");
	const [manualCommand, setManualCommand] = useState("");
	const [manualBusy, setManualBusy] = useState(false);

	const candidateList = snapshot?.candidates ?? [];

	const rows = useMemo<CapabilityRow[]>(() => {
		const registry = registeredKeys(
			snapshot?.skills ?? [],
			snapshot?.mcpServers ?? [],
		);
		const conflictNames = new Set<string>();
		const groups = new Map<string, ScanCandidate[]>();
		for (const candidate of candidateList) {
			if (candidate.kind === "agent") {
				continue;
			}
			const groupKey = `${candidate.kind}|${candidate.name}`;
			const group = groups.get(groupKey) ?? [];
			group.push(candidate);
			groups.set(groupKey, group);
		}
		for (const [groupKey, group] of groups) {
			const clients = new Set(group.map(clientOf));
			const versions = new Set(group.map(fingerprint));
			if (clients.size > 1 && versions.size > 1) {
				conflictNames.add(groupKey);
			}
		}

		return candidateList
			.filter(
				(candidate): candidate is ScanCandidate =>
					candidate.kind === "skill" || candidate.kind === "mcp",
			)
			.map((candidate) => {
				const kind = candidate.kind as "skill" | "mcp";
				const client = clientOf(candidate);
				const detail = candidate.detail;
				const version =
					typeof detail.version === "string" ? detail.version : null;
				const disabled = detail.disabled === true;
				const registered =
					kind === "skill"
						? registry.skills.has(`${candidate.name}|${version ?? "0.0.0"}`)
						: registry.mcp.has(`${candidate.name}|scan`);
				const summary =
					kind === "skill"
						? typeof detail.description === "string"
							? detail.description
							: null
						: typeof detail.endpoint === "string"
							? detail.endpoint
							: typeof detail.command === "string"
								? detail.command
								: null;
				return {
					key: candidateKey(candidate),
					candidate,
					kind,
					client,
					disabled,
					registered,
					conflict: conflictNames.has(`${candidate.kind}|${candidate.name}`),
					detail,
					version,
					summary,
				};
			});
	}, [candidateList, snapshot?.mcpServers, snapshot?.skills]);

	const clients = [
		...new Set(rows.map((row) => row.client).filter(Boolean)),
	].sort();

	const visibleRows = rows.filter((row) => {
		if (filter !== "all" && row.kind !== filter) {
			return false;
		}
		if (clientFilter !== "all" && row.client !== clientFilter) {
			return false;
		}
		const text = query.trim().toLowerCase();
		if (!text) {
			return true;
		}
		return (
			row.candidate.name.toLowerCase().includes(text) ||
			(row.summary ?? "").toLowerCase().includes(text) ||
			(row.candidate.configPath ?? "").toLowerCase().includes(text)
		);
	});

	const pendingRows = rows.filter(
		(row) => !row.registered && !row.disabled && !row.conflict,
	);
	const conflictRows = rows.filter((row) => row.conflict);
	const skillCount = rows.filter((row) => row.kind === "skill").length;
	const mcpCount = rows.filter((row) => row.kind === "mcp").length;

	const selectableKeys = new Set(
		pendingRows.map((row) => row.key).filter((key) => key !== undefined),
	);
	const selectedPending = [...selected].filter((key) =>
		selectableKeys.has(key),
	);

	const notify = (message: string) => {
		setActionMessage(message);
		setActionError(null);
		setTimeout(() => setActionMessage(null), 2600);
	};

	const fail = (cause: unknown) => {
		setActionError(cause instanceof Error ? cause.message : String(cause));
	};

	const runScan = async () => {
		setScanning(true);
		setActionError(null);
		try {
			await startDaemonScan();
			setTimeout(retry, 1200);
			notify("扫描已启动，结果约 1 秒后刷新。");
		} catch (cause) {
			fail(cause);
		} finally {
			setScanning(false);
		}
	};

	const registerManual = async () => {
		const name = manualName.trim();
		const version = manualVersion.trim() || "0.0.0";
		if (!name) {
			fail(new Error("请填写能力名称。"));
			return;
		}
		if (manualType === "skill" && !manualPath.trim()) {
			fail(new Error("请填写技能目录或 SKILL.md 路径。"));
			return;
		}
		if (
			manualType === "mcp" &&
			(manualTransport === "http"
				? !manualEndpoint.trim()
				: !manualCommand.trim())
		) {
			fail(new Error("请填写 MCP endpoint 或启动命令。"));
			return;
		}
		setManualBusy(true);
		setActionError(null);
		try {
			if (manualType === "skill") {
				await registerCapability({
					type: "skill",
					name,
					version,
					sourcePath: manualPath.trim(),
					manifest: { origin: "manual" },
				});
			} else {
				const tokens = manualCommand.trim().split(/\s+/);
				await registerCapability({
					type: "mcp",
					name,
					version,
					transport: manualTransport,
					endpoint: manualTransport === "http" ? manualEndpoint.trim() : null,
					command:
						manualTransport === "stdio"
							? { command: tokens[0], args: tokens.slice(1), envKeys: [] }
							: null,
				});
			}
			setActionMessage(`已手动加入 ${name}（不属于任何 Agent 扫描）。`);
			setManualName("");
			setManualPath("");
			setManualEndpoint("");
			setManualCommand("");
			retry();
		} catch (cause) {
			fail(cause);
		} finally {
			setManualBusy(false);
		}
	};

	const importRows = async (targets: CapabilityRow[]) => {
		const scanId = snapshot?.scan.id;
		if (!scanId) {
			fail(new Error("还没有检查记录，请先点「检查本机」。"));
			return;
		}
		if (targets.length === 0) {
			return;
		}
		setBusyKey(targets.length === 1 ? targets[0].key : "batch");
		try {
			const selectors: ScanImportSelector[] = targets.map((row) => ({
				kind: row.kind,
				client: row.client,
				name: row.candidate.name,
				configPath: row.candidate.configPath,
			}));
			const result = await importScanCandidates(scanId, selectors);
			const imported =
				result.report.imported.skills.length +
				result.report.imported.mcp.length;
			const parts = [`已加入 ${imported} 项`];
			if (result.report.skipped.length > 0) {
				parts.push(`跳过 ${result.report.skipped.length} 项`);
			}
			if (result.report.errors.length > 0) {
				parts.push(`${result.report.errors.length} 项失败`);
			}
			notify(parts.join(" · "));
			if (result.report.errors.length > 0) {
				setActionError(result.report.errors.join("；"));
			}
			setSelected(new Set());
			retry();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusyKey(null);
		}
	};

	const toggleStatus = async (
		kind: "skill" | "mcp",
		id: string,
		deprecate: boolean,
	) => {
		setBusyKey(id);
		try {
			if (deprecate) {
				await deprecateCapability(kind, id);
				notify("已停用，可随时重新启用。");
			} else {
				await activateCapability(kind, id);
				notify("已重新启用。");
			}
			retry();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusyKey(null);
		}
	};

	const copyPath = async (path: string | null) => {
		if (!path) {
			return;
		}
		try {
			await navigator.clipboard.writeText(path);
			notify("路径已复制。");
		} catch {
			setActionError("复制失败，请手动选择路径。");
		}
	};

	const toggleSelected = (key: string) => {
		setSelected((current) => {
			const next = new Set(current);
			if (next.has(key)) {
				next.delete(key);
			} else {
				next.add(key);
			}
			return next;
		});
	};

	if (status === "loading" || !snapshot) {
		return <ScreenSkeleton />;
	}
	if (status === "error") {
		return (
			<ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />
		);
	}

	const selectableVisible = visibleRows.filter((row) =>
		selectableKeys.has(row.key),
	);
	const allVisibleSelected =
		selectableVisible.length > 0 &&
		selectableVisible.every((row) => selected.has(row.key));

	const toggleSelectVisible = () => {
		setSelected((current) => {
			const next = new Set(current);
			const keys = visibleRows
				.map((row) => row.key)
				.filter((key) => selectableKeys.has(key));
			if (keys.every((key) => next.has(key))) {
				for (const key of keys) {
					next.delete(key);
				}
			} else {
				for (const key of keys) {
					next.add(key);
				}
			}
			return next;
		});
	};

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow="添加内容 · 技能与工具"
				title="技能与工具"
				description="检查本机 Qoder、Claude Code、Codex 里的技能和工具服务，列出重复和冲突，由你勾选哪些加入管理。只读配置，不会改它们。"
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={runScan}
							disabled={scanning}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? "检查中…" : "检查本机"}
						</Button>
						<span className="text-muted-foreground text-[11px]">
							最近扫描 {shortTime(snapshot.scan.startedAt)}
						</span>
					</>
				}
			/>

			{actionError ? (
				<div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-300">
					{actionError}
				</div>
			) : null}
			{actionMessage ? (
				<div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-[12px] text-emerald-600 dark:text-emerald-300">
					{actionMessage}
				</div>
			) : null}

			<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label="Skill 发现"
					value={formatNumber(skillCount)}
					unit="个"
					hint={`${snapshot.skills.length} 个已加入`}
				/>
				<StatCard
					label="MCP 发现"
					value={formatNumber(mcpCount)}
					unit="个"
					hint={`${snapshot.mcpServers.length} 个已加入`}
				/>
				<StatCard
					label="待加入"
					value={formatNumber(pendingRows.length)}
					unit="项"
					hint="未注册、未禁用且无冲突"
					badge={
						<StatusPill tone={pendingRows.length > 0 ? "attention" : "healthy"}>
							{pendingRows.length > 0 ? "待处理" : "已清空"}
						</StatusPill>
					}
				/>
				<StatCard
					label="同名冲突"
					value={formatNumber(conflictRows.length)}
					unit="项"
					hint="跨 Agent 同名但内容不一致"
					badge={
						<StatusPill tone={conflictRows.length > 0 ? "risk" : "healthy"}>
							{conflictRows.length > 0 ? "需裁决" : "无冲突"}
						</StatusPill>
					}
				/>
			</div>

			<Panel
				kicker="Unified inventory"
				title="本机检查到的技能与工具"
				description="只列名称、版本、描述和文件指纹；文件内容不离开本机。"
				badge={
					<StatusPill tone={rows.length > 0 ? "healthy" : "neutral"}>
						{rows.length} 项
					</StatusPill>
				}
				action={
					<Button
						variant="outline"
						size="xs"
						disabled={selectedPending.length === 0 || busyKey === "batch"}
						onClick={() =>
							void importRows(
								pendingRows.filter((row) => selectedPending.includes(row.key)),
							)
						}
					>
						<Check className="size-3" />
						{busyKey === "batch"
							? "加入中…"
							: `加入管理${selectedPending.length > 0 ? ` (${selectedPending.length})` : ""}`}
					</Button>
				}
			>
				<div className="mb-3 flex flex-wrap items-center gap-2">
					<div className="relative">
						<Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
						<Input
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder="搜索名称、描述或路径"
							className="h-8 w-56 pl-7 text-[12px]"
						/>
					</div>
					<div className="border-border flex items-center gap-1 rounded-lg border p-0.5">
						{(
							[
								["all", "全部"],
								["skill", "Skill"],
								["mcp", "MCP"],
							] as Array<[CapabilityFilter, string]>
						).map(([value, label]) => (
							<Button
								key={value}
								variant={filter === value ? "secondary" : "ghost"}
								size="xs"
								onClick={() => setFilter(value)}
							>
								{label}
							</Button>
						))}
					</div>
					{clients.length > 1 ? (
						<div className="flex flex-wrap items-center gap-1">
							<Button
								variant={clientFilter === "all" ? "secondary" : "ghost"}
								size="xs"
								onClick={() => setClientFilter("all")}
							>
								全部来源
							</Button>
							{clients.map((client) => (
								<Button
									key={client}
									variant={clientFilter === client ? "secondary" : "ghost"}
									size="xs"
									onClick={() => setClientFilter(client)}
								>
									{KIND_TEXT[client] ?? client}
								</Button>
							))}
						</div>
					) : null}
					<span className="text-muted-foreground ml-auto text-[11px]">
						{visibleRows.length} / {rows.length}
					</span>
				</div>

				{rows.length === 0 ? (
					<ScreenEmpty
						icon={<Blocks />}
						title="还没检查到技能或工具服务"
						description="点「检查本机」后会读三个助手的配置目录和技能说明文件。重启服务后需要再检查一次。"
						action={
							<Button size="sm" onClick={runScan} disabled={scanning}>
								<RefreshCw className="size-3.5" />
								{scanning ? "检查中…" : "检查本机"}
							</Button>
						}
					/>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full border-collapse text-left text-[11.5px]">
							<thead>
								<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
									<th className="w-8 pb-2">
										<input
											type="checkbox"
											aria-label="全选待加入项"
											checked={allVisibleSelected}
											onChange={toggleSelectVisible}
										/>
									</th>
									<th className="pb-2 font-medium">名称</th>
									<th className="pb-2 font-medium">类型</th>
									<th className="pb-2 font-medium">来源</th>
									<th className="pb-2 font-medium">版本 / 描述</th>
									<th className="pb-2 font-medium">配置路径</th>
									<th className="pb-2 font-medium">状态</th>
									<th className="pb-2 text-right font-medium">操作</th>
								</tr>
							</thead>
							<tbody className="divide-border/50 divide-y">
								{visibleRows.map((row) => {
									const busy = busyKey === row.key;
									const selectable = selectableKeys.has(row.key);
									return (
										<tr key={row.key} className="cv-row">
											<td className="py-2 pr-1">
												<input
													type="checkbox"
													aria-label={`选择 ${row.candidate.name}`}
													disabled={!selectable}
													checked={selected.has(row.key)}
													onChange={() => toggleSelected(row.key)}
												/>
											</td>
											<td className="max-w-[180px] truncate py-2 pr-2 font-medium">
												{row.candidate.name}
											</td>
											<td className="py-2 pr-2 whitespace-nowrap">
												<StatusPill
													tone={row.kind === "skill" ? "violet" : "neutral"}
												>
													{row.kind === "skill" ? "Skill" : "MCP"}
												</StatusPill>
											</td>
											<td
												className={`py-2 pr-2 whitespace-nowrap ${CLIENT_ACCENT[row.client] ?? ""}`}
											>
												{KIND_TEXT[row.client] ?? row.client}
											</td>
											<td className="text-muted-foreground max-w-[240px] truncate py-2 pr-2">
												{row.kind === "skill"
													? (row.version ?? "—")
													: (row.summary ?? row.version ?? "—")}
											</td>
											<td className="text-muted-foreground max-w-[240px] truncate py-2 pr-2 font-mono text-[10.5px]">
												{row.candidate.configPath ?? "—"}
											</td>
											<td className="py-2 pr-2">
												{row.disabled ? (
													<StatusPill tone="neutral">配置禁用</StatusPill>
												) : row.conflict ? (
													<StatusPill tone="risk">同名冲突</StatusPill>
												) : row.registered ? (
													<StatusPill tone="healthy">已加入</StatusPill>
												) : (
													<StatusPill tone="attention">待加入</StatusPill>
												)}
											</td>
											<td className="py-2 text-right">
												<div className="inline-flex items-center gap-1">
													<Button
														variant="ghost"
														size="icon-xs"
														title="复制路径"
														onClick={() =>
															void copyPath(row.candidate.configPath)
														}
													>
														<Copy className="size-3" />
													</Button>
													{row.registered ? (
														<span className="text-muted-foreground px-1">
															—
														</span>
													) : (
														<Button
															variant="outline"
															size="xs"
															disabled={row.disabled || busy}
															onClick={() => void importRows([row])}
														>
															<ShieldCheck className="size-3" />
															{busy ? "加入中…" : "加入"}
														</Button>
													)}
												</div>
											</td>
										</tr>
									);
								})}
								{visibleRows.length === 0 ? (
									<tr>
										<td className="text-muted-foreground py-3" colSpan={8}>
											当前筛选下没有匹配项。
										</td>
									</tr>
								) : null}
							</tbody>
						</table>
					</div>
				)}
			</Panel>

			<Panel
				kicker="Manual intake"
				title="手动添加"
				description="手动添加不在助手目录里的技能文件夹或工具服务地址。添加后和检查出来的能力走同一套允许流程。"
			>
				<div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">类型</span>
						<select
							className="border-border bg-background focus-visible:ring-ring/35 w-full rounded-md border px-2 py-1.5 text-[12px] outline-none focus-visible:ring-2"
							aria-label="类型"
							value={manualType}
							onChange={(event) =>
								setManualType(event.target.value as "skill" | "mcp")
							}
						>
							<option value="skill">Skill</option>
							<option value="mcp">MCP</option>
						</select>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">名称</span>
						<Input
							aria-label="名称"
							value={manualName}
							onChange={(event) => setManualName(event.target.value)}
							placeholder="例如 deal-room…"
						/>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">版本</span>
						<Input
							aria-label="版本"
							value={manualVersion}
							onChange={(event) => setManualVersion(event.target.value)}
							placeholder="0.0.0"
						/>
					</div>
					{manualType === "skill" ? (
						<div className="space-y-1 text-[12px]">
							<span className="text-muted-foreground">技能路径</span>
							<Input
								aria-label="技能路径"
								value={manualPath}
								onChange={(event) => setManualPath(event.target.value)}
								placeholder="/path/to/skill 或 SKILL.md…"
							/>
						</div>
					) : (
						<div className="space-y-1 text-[12px]">
							<span className="text-muted-foreground">传输</span>
							<select
								className="border-border bg-background focus-visible:ring-ring/35 w-full rounded-md border px-2 py-1.5 text-[12px] outline-none focus-visible:ring-2"
								aria-label="传输"
								value={manualTransport}
								onChange={(event) =>
									setManualTransport(event.target.value as "stdio" | "http")
								}
							>
								<option value="http">http</option>
								<option value="stdio">stdio</option>
							</select>
						</div>
					)}
					{manualType === "mcp" ? (
						<div className="space-y-1 text-[12px] md:col-span-2">
							<span className="text-muted-foreground">
								{manualTransport === "http" ? "Endpoint" : "启动命令"}
							</span>
							<Input
								aria-label={
									manualTransport === "http" ? "Endpoint" : "启动命令"
								}
								value={
									manualTransport === "http" ? manualEndpoint : manualCommand
								}
								onChange={(event) =>
									manualTransport === "http"
										? setManualEndpoint(event.target.value)
										: setManualCommand(event.target.value)
								}
								placeholder={
									manualTransport === "http"
										? "https://example.com/mcp"
										: "npx -y some-mcp-server"
								}
							/>
						</div>
					) : null}
					<div className="flex items-end">
						<Button size="sm" disabled={manualBusy} onClick={registerManual}>
							{manualBusy ? "加入中…" : "手动加入"}
						</Button>
					</div>
				</div>
			</Panel>

			<Panel
				kicker="Conflict diagnosis"
				title="同名但内容不同"
				description="不同助手里有同名但内容不同的技能时，这里只提醒，不自动合并；加入管理前由你选留哪一份。"
				badge={
					<StatusPill tone={conflictRows.length > 0 ? "risk" : "healthy"}>
						{conflictRows.length > 0
							? `${new Set(conflictRows.map((row) => row.candidate.name)).size} 组冲突`
							: "无冲突"}
					</StatusPill>
				}
			>
				{conflictRows.length === 0 ? (
					<div className="text-muted-foreground flex items-center gap-2 py-2 text-[12px]">
						<Check className="size-3.5 text-emerald-500" />
						未发现跨 Agent 同名但内容不一致的能力。
					</div>
				) : (
					<div className="space-y-2">
						{[...new Set(conflictRows.map((row) => row.candidate.name))].map(
							(name) => {
								const group = conflictRows.filter(
									(row) => row.candidate.name === name,
								);
								return (
									<div
										key={name}
										className="glass-row rounded-lg px-3 py-2 text-[11.5px]"
									>
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-medium">{name}</span>
											<StatusPill tone="risk">同名冲突</StatusPill>
											<span className="text-muted-foreground">
												{group.length} 份副本 · 建议先确认版本与内容再加入
											</span>
										</div>
										<ul className="text-muted-foreground mt-1 space-y-0.5 font-mono text-[10.5px]">
											{group.map((row) => (
												<li key={row.key} className="truncate">
													{KIND_TEXT[row.client] ?? row.client} ·{" "}
													{row.candidate.configPath ?? "—"} ·{" "}
													{(row.candidate.configHash ?? "").slice(0, 10)}
												</li>
											))}
										</ul>
									</div>
								);
							},
						)}
					</div>
				)}
			</Panel>

			<Panel
				kicker="Registry"
				title="已加入的能力"
				description="加入管理后还不能直接用：技能要先通过试用检查，工具服务要先登记工具清单，再给助手授权。"
				badge={
					<StatusPill tone="neutral">
						{snapshot.skills.length + snapshot.mcpServers.length} 项
					</StatusPill>
				}
			>
				{snapshot.skills.length + snapshot.mcpServers.length === 0 ? (
					<div className="text-muted-foreground py-3 text-[12px]">
						还没有加入任何能力。先在上方勾选，再点「加入管理」。
					</div>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full border-collapse text-left text-[11.5px]">
							<thead>
								<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
									<th className="pb-2 font-medium">名称</th>
									<th className="pb-2 font-medium">类型</th>
									<th className="pb-2 font-medium">版本</th>
									<th className="pb-2 font-medium">评估 / 健康</th>
									<th className="pb-2 font-medium">状态</th>
									<th className="pb-2 text-right font-medium">操作</th>
								</tr>
							</thead>
							<tbody className="divide-border/50 divide-y">
								{snapshot.skills.map((skill) => (
									<tr key={skill.id} className="cv-row">
										<td className="max-w-[220px] truncate py-2 pr-2">
											{skill.name}
										</td>
										<td className="py-2 pr-2">
											<StatusPill tone="violet">Skill</StatusPill>
										</td>
										<td className="text-muted-foreground py-2 pr-2">
											{skill.version}
										</td>
										<td className="py-2 pr-2">
											<StatusPill
												tone={
													skill.evalStatus === "passed"
														? "healthy"
														: skill.evalStatus === "failed"
															? "risk"
															: "attention"
												}
											>
												{skill.evalStatus === "passed"
													? "已评估"
													: skill.evalStatus === "failed"
														? "评估失败"
														: "未评估"}
											</StatusPill>
										</td>
										<td className="py-2 pr-2">
											<StatusPill
												tone={skill.status === "active" ? "healthy" : "neutral"}
											>
												{skill.status === "active" ? "启用" : "已停用"}
											</StatusPill>
										</td>
										<td className="py-2 text-right">
											<Button
												variant="ghost"
												size="xs"
												disabled={busyKey === skill.id}
												onClick={() =>
													void toggleStatus(
														"skill",
														skill.id,
														skill.status === "active",
													)
												}
											>
												{skill.status === "active" ? (
													<Pause className="size-3" />
												) : (
													<Play className="size-3" />
												)}
												{busyKey === skill.id
													? "处理中…"
													: skill.status === "active"
														? "停用"
														: "启用"}
											</Button>
										</td>
									</tr>
								))}
								{snapshot.mcpServers.map((server) => (
									<tr key={server.id} className="cv-row">
										<td className="max-w-[220px] truncate py-2 pr-2">
											{server.name}
										</td>
										<td className="py-2 pr-2">
											<StatusPill tone="neutral">MCP</StatusPill>
										</td>
										<td className="text-muted-foreground py-2 pr-2">
											{server.version}
										</td>
										<td className="py-2 pr-2">
											<StatusPill
												tone={
													server.health === "healthy"
														? "healthy"
														: server.health === "unhealthy"
															? "risk"
															: "attention"
												}
											>
												{server.health === "healthy"
													? "健康"
													: server.health === "unhealthy"
														? "异常"
														: "未探测"}
											</StatusPill>
										</td>
										<td className="py-2 pr-2">
											<StatusPill
												tone={
													server.status === "active" ? "healthy" : "neutral"
												}
											>
												{server.status === "active" ? "启用" : "已停用"}
											</StatusPill>
										</td>
										<td className="py-2 text-right">
											<Button
												variant="ghost"
												size="xs"
												disabled={busyKey === server.id}
												onClick={() =>
													void toggleStatus(
														"mcp",
														server.id,
														server.status === "active",
													)
												}
											>
												{server.status === "active" ? (
													<Pause className="size-3" />
												) : (
													<Play className="size-3" />
												)}
												{busyKey === server.id
													? "处理中…"
													: server.status === "active"
														? "停用"
														: "启用"}
											</Button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Panel>
		</div>
	);
}
