import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { BookOpen, Brain, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	type AgentDto,
	fetchAgents,
	fetchSources,
	importScanCandidates,
	pauseSource,
	resumeSource,
	type SourceDto,
	startDaemonScan,
	upsertGrant,
} from "@/features/context/daemon-client";
import { useSnapshot } from "@/features/context/mock-state";
import {
	PageHeader,
	Panel,
	ScreenError,
	ScreenSkeleton,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/memory-knowledge")({
	component: MemoryKnowledgeScreen,
});

const CLIENT_LABEL: Record<string, string> = {
	qoder: "Qoder",
	claude_code: "Claude Code",
	codex: "Codex",
};

interface ManifestRow {
	key: string;
	kind: "memory" | "knowledge";
	client: string;
	name: string;
	configPath: string | null;
	scope: string;
	root: string;
	entryCount: number;
	totalBytes: number;
	registered: boolean;
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function MemoryKnowledgeScreen() {
	const { status, snapshot, error, retry } = useSnapshot();
	const [sources, setSources] = useState<SourceDto[]>([]);
	const [agents, setAgents] = useState<AgentDto[]>([]);
	const [grantAgent, setGrantAgent] = useState<Record<string, string>>({});
	const [scanning, setScanning] = useState(false);
	const [busy, setBusy] = useState(false);
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionMessage, setActionMessage] = useState<string | null>(null);

	const refreshSources = useCallback(() => {
		fetchSources()
			.then(setSources)
			.catch(() => setSources([]));
	}, []);

	useEffect(refreshSources, [refreshSources]);

	useEffect(() => {
		fetchAgents()
			.then(setAgents)
			.catch(() => setAgents([]));
	}, []);

	const manifests = useMemo(
		() =>
			sources.filter(
				(item) =>
					item.kind === "agent_memory" || item.kind === "agent_knowledge",
			),
		[sources],
	);

	const rows = useMemo<ManifestRow[]>(() => {
		const registered = new Set(manifests.map((item) => item.name));
		return (snapshot?.candidates ?? [])
			.filter(
				(candidate) =>
					candidate.kind === "memory" || candidate.kind === "knowledge",
			)
			.map((candidate) => {
				const detail = candidate.detail as Record<string, unknown>;
				const client =
					typeof detail.client === "string" ? detail.client : "unknown";
				return {
					key: `${candidate.kind}|${client}|${candidate.name}|${candidate.configPath ?? ""}`,
					kind: candidate.kind as "memory" | "knowledge",
					client,
					name: candidate.name,
					configPath: candidate.configPath,
					scope: typeof detail.scope === "string" ? detail.scope : "user",
					root: typeof detail.root === "string" ? detail.root : "",
					entryCount:
						typeof detail.entryCount === "number" ? detail.entryCount : 0,
					totalBytes:
						typeof detail.totalBytes === "number" ? detail.totalBytes : 0,
					registered: registered.has(`${client}:${candidate.name}`),
				};
			});
	}, [snapshot, manifests]);

	const selectable = rows.filter((row) => !row.registered);
	const allSelected =
		selectable.length > 0 && selectable.every((row) => selected.has(row.key));

	const fail = (cause: unknown) => {
		setActionError(cause instanceof Error ? cause.message : String(cause));
		setActionMessage(null);
	};

	const runScan = async () => {
		setScanning(true);
		setActionError(null);
		try {
			await startDaemonScan();
			setTimeout(retry, 1200);
			setActionMessage("扫描已启动，结果约 1 秒后刷新。");
		} catch (cause) {
			fail(cause);
		} finally {
			setScanning(false);
		}
	};

	const importSelected = async () => {
		const scanId = snapshot?.scan.id;
		if (!scanId) {
			fail(new Error("还没有检查记录，请先点「检查本机」。"));
			return;
		}
		const targets = selectable.filter((row) => selected.has(row.key));
		if (targets.length === 0) return;
		setBusy(true);
		setActionError(null);
		try {
			const result = await importScanCandidates(
				scanId,
				targets.map((row) => ({
					kind: row.kind,
					client: row.client,
					name: row.name,
					configPath: row.configPath,
				})),
			);
			const count =
				result.report.imported.memory.length +
				result.report.imported.knowledge.length;
			setActionMessage(
				`已加入 ${count} 份清单。文件内容等加密和删除功能做好后再收。`,
			);
			if (result.report.errors.length > 0) {
				setActionError(result.report.errors.join("；"));
			}
			setSelected(new Set());
			retry();
			refreshSources();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const grantToAgent = async (source: SourceDto) => {
		const agentId = grantAgent[source.id];
		if (!agentId) {
			fail(new Error("先选择要授权的 Agent。"));
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await upsertGrant({
				agentId,
				capabilityType: "source",
				capabilityId: source.id,
				mode: "readonly",
				scopes: source.scopes,
			});
			setActionMessage(
				`已授权 ${source.name}；到任务包勾选该授权与清单即可打包分发。`,
			);
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const toggleStatus = async (source: SourceDto) => {
		setBusy(true);
		setActionError(null);
		try {
			if (source.status === "paused") await resumeSource(source.id);
			else await pauseSource(source.id);
			refreshSources();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	if (status === "loading") return <ScreenSkeleton />;
	if (status === "error") {
		return (
			<ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />
		);
	}

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow="添加内容 · 记忆与知识"
				title="记忆与知识库"
				description="检查各助手的记忆和知识库，先记下有哪些文件、允许读哪些目录。文件内容要等加密和删除功能做好后才收进来。只读，不改助手配置。"
				actions={
					<Button
						variant="outline"
						size="sm"
						onClick={runScan}
						disabled={scanning}
					>
						<RefreshCw className="size-3.5" />
						{scanning ? "扫描中…" : "扫描本机"}
					</Button>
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

			<Panel
				title="检查到的清单"
				badge={
					<span className="text-muted-foreground text-[11px]">
						{rows.length} 份清单
					</span>
				}
				description="勾选后加入管理；已加入的不能重复选。"
				action={
					<>
						<Button
							variant="outline"
							size="sm"
							disabled={selectable.length === 0}
							onClick={() =>
								setSelected(
									allSelected
										? new Set()
										: new Set(selectable.map((row) => row.key)),
								)
							}
						>
							{allSelected ? "取消全选" : "全选"}
						</Button>
						<Button
							size="sm"
							disabled={busy || selected.size === 0}
							onClick={importSelected}
						>
							加入管理（{selected.size}）
						</Button>
					</>
				}
			>
				{rows.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">
						还没检查到记忆或知识库。先点「检查本机」，或到「本地文件」手动加目录。
					</p>
				) : (
					<div className="space-y-2">
						{rows.map((row) => (
							<label
								key={row.key}
								className="cv-row border-border/70 flex items-start gap-3 rounded-lg border px-3 py-2"
							>
								<input
									type="checkbox"
									className="mt-1"
									checked={selected.has(row.key)}
									disabled={row.registered || busy}
									onChange={(event) => {
										const next = new Set(selected);
										if (event.target.checked) next.add(row.key);
										else next.delete(row.key);
										setSelected(next);
									}}
								/>
								<div className="min-w-0 flex-1 space-y-0.5">
									<div className="flex flex-wrap items-center gap-2">
										{row.kind === "memory" ? (
											<Brain className="size-3.5 text-violet-500" />
										) : (
											<BookOpen className="size-3.5 text-emerald-500" />
										)}
										<span className="text-[13px] font-medium">{row.name}</span>
										<span className="text-muted-foreground text-[11px]">
											{CLIENT_LABEL[row.client] ?? row.client} ·{" "}
											{row.scope === "project" ? "项目级" : "用户级"} ·{" "}
											{row.entryCount} 项 · {formatBytes(row.totalBytes)}
										</span>
										{row.registered ? (
											<StatusPill tone="healthy">已加入</StatusPill>
										) : null}
									</div>
									<div className="text-muted-foreground truncate text-[11px]">
										{row.root}
									</div>
								</div>
							</label>
						))}
					</div>
				)}
			</Panel>

			<Panel
				title="已加入的清单"
				badge={
					<span className="text-muted-foreground text-[11px]">
						{manifests.length} 个来源
					</span>
				}
				description="在这里暂停或恢复某个来源。文件内容目前不收，只管理清单和允许范围。"
			>
				{manifests.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">
						还没有加入的记忆或知识来源。
					</p>
				) : (
					<div className="space-y-2">
						{manifests.map((source) => (
							<div
								key={source.id}
								className="cv-row border-border/70 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2"
							>
								<div className="min-w-0 flex-1 space-y-0.5">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-[13px] font-medium">
											{source.name}
										</span>
										<StatusPill
											tone={source.status === "active" ? "healthy" : "neutral"}
										>
											{source.status === "active" ? "启用" : "暂停"}
										</StatusPill>
										<StatusPill tone="attention">内容未收录</StatusPill>
									</div>
									<div className="text-muted-foreground truncate text-[11px]">
										{source.configSummary.root ?? ""} ·{" "}
										{source.configSummary.entryCount ?? 0} 项 ·{" "}
										{formatBytes(source.configSummary.totalBytes ?? 0)}
									</div>
								</div>
								<select
									aria-label={`授权 ${source.name} 给 Agent`}
									className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
									value={grantAgent[source.id] ?? ""}
									onChange={(event) =>
										setGrantAgent((prev) => ({
											...prev,
											[source.id]: event.target.value,
										}))
									}
								>
									<option value="">选择 Agent…</option>
									{agents.map((agent) => (
										<option key={agent.id} value={agent.id}>
											{agent.name}
										</option>
									))}
								</select>
								<Button
									variant="outline"
									size="sm"
									disabled={busy || !grantAgent[source.id]}
									onClick={() => grantToAgent(source)}
								>
									授权
								</Button>
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => toggleStatus(source)}
								>
									{source.status === "paused" ? "恢复" : "暂停"}
								</Button>
							</div>
						))}
					</div>
				)}
			</Panel>
		</div>
	);
}
