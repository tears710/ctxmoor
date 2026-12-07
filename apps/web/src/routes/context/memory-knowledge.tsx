import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { BookOpen, Brain, History, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	type AgentDto,
	deleteSource,
	fetchAgents,
	fetchSources,
	fetchSourceVersions,
	importScanCandidates,
	pauseSource,
	purgeSource,
	restoreSourceVersion,
	resumeSource,
	type SourceDto,
	type SourceVersionDto,
	startDaemonScan,
	syncSource,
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
	const [versionsOpen, setVersionsOpen] = useState<string | null>(null);
	const [versions, setVersions] = useState<Record<string, SourceVersionDto[]>>(
		{},
	);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionMessage, setActionMessage] = useState<string | null>(null);

	const refreshSources = useCallback(() => {
		fetchSources(true)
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
					(item.kind === "agent_memory" || item.kind === "agent_knowledge") &&
					item.status !== "deleted",
			),
		[sources],
	);
	const deletedManifests = useMemo(
		() =>
			sources.filter(
				(item) =>
					(item.kind === "agent_memory" || item.kind === "agent_knowledge") &&
					item.status === "deleted",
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
				`已加入 ${count} 份清单。点「收录内容」会把文件加密存好，之后可回滚版本、可彻底删除。`,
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

	const ingest = async (source: SourceDto) => {
		setBusy(true);
		setActionError(null);
		try {
			if (source.status === "paused") await resumeSource(source.id);
			const report = await syncSource(source.id);
			setActionMessage(
				`已加密收录 ${report.documents} 个文件${
					report.versions > 0 ? `，新增 ${report.versions} 个版本` : ""
				}${report.errors.length > 0 ? `；${report.errors.length} 个文件被跳过` : ""}。`,
			);
			refreshSources();
			if (versionsOpen === source.id) {
				const list = await fetchSourceVersions(source.id);
				setVersions((prev) => ({ ...prev, [source.id]: list }));
			}
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const loadVersions = async (sourceId: string) => {
		const list = await fetchSourceVersions(sourceId);
		setVersions((prev) => ({ ...prev, [sourceId]: list }));
		return list;
	};

	const toggleVersions = async (source: SourceDto) => {
		setActionError(null);
		if (versionsOpen === source.id) {
			setVersionsOpen(null);
			return;
		}
		setVersionsOpen(source.id);
		try {
			await loadVersions(source.id);
		} catch (cause) {
			fail(cause);
		}
	};

	const restore = async (source: SourceDto, versionId: string) => {
		setBusy(true);
		setActionError(null);
		try {
			await restoreSourceVersion(source.id, versionId);
			setActionMessage(
				`已把「${source.name}」恢复到所选版本，下次同步前一直生效。`,
			);
			refreshSources();
			await loadVersions(source.id);
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const remove = async (source: SourceDto) => {
		if (
			!window.confirm(
				`把「${source.name}」移出管理？会撤销所有授权；已加密内容先放进隔离区。`,
			)
		) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const report = await deleteSource(source.id);
			setActionMessage(
				`已移出管理并撤销 ${report.revokedGrants} 条授权；加密内容仍在隔离区，可彻底删除。`,
			);
			setVersionsOpen(null);
			refreshSources();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const purge = async (source: SourceDto) => {
		if (
			!window.confirm(
				`彻底删除「${source.name}」的全部加密内容？删后无法恢复。`,
			)
		) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const report = await purgeSource(source.id);
			setActionMessage(
				`已彻底清除 ${report.documents} 个文件、${report.versions} 个版本，并从 ${report.detachedPacks} 个任务包中移除。`,
			);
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
				description="检查各助手的记忆和知识库，挑选要管理的清单。收录后正文加密保存，可回滚版本、可彻底删除；只读，不改助手配置。"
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
				description="收录后正文加密入库，可版本回滚；移除后进入隔离区，可再做彻底删除。"
			>
				{manifests.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">
						还没有加入的记忆或知识来源。
					</p>
				) : (
					<div className="space-y-2">
						{manifests.map((source) => (
							<div key={source.id} className="space-y-2">
								<div className="cv-row border-border/70 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
									<div className="min-w-64 flex-1 space-y-0.5">
										<div className="flex flex-wrap items-center gap-2">
											<span className="text-[13px] font-medium">
												{source.name}
											</span>
											<StatusPill
												tone={
													source.status === "active" ? "healthy" : "neutral"
												}
											>
												{source.status === "active" ? "启用" : "暂停"}
											</StatusPill>
											<StatusPill
												tone={
													source.configSummary.contentIngested
														? "healthy"
														: "attention"
												}
											>
												{source.configSummary.contentIngested
													? `内容已收录 · ${source.documentCount} 个文件`
													: "内容未收录"}
											</StatusPill>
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
										onClick={() => ingest(source)}
									>
										<RefreshCw className="size-3.5" />
										{source.configSummary.contentIngested
											? "更新内容"
											: "收录内容"}
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => toggleStatus(source)}
									>
										{source.status === "paused" ? "恢复" : "暂停"}
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy || !source.configSummary.contentIngested}
										onClick={() => toggleVersions(source)}
									>
										<History className="size-3.5" />
										版本
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => remove(source)}
									>
										<Trash2 className="size-3.5" />
										移除
									</Button>
								</div>
								{versionsOpen === source.id ? (
									<div className="border-border/70 bg-muted/20 ml-3 space-y-1.5 rounded-lg border px-3 py-2">
										{(versions[source.id] ?? []).length === 0 ? (
											<p className="text-muted-foreground text-[11px]">
												还没有版本记录。
											</p>
										) : (
											(versions[source.id] ?? []).map((version) => (
												<div
													key={version.id}
													className="flex flex-wrap items-center gap-2 text-[11px]"
												>
													<span className="font-mono">v{version.version}</span>
													<span className="text-muted-foreground truncate">
														{version.path}
													</span>
													<span className="text-muted-foreground font-mono">
														{version.hash.slice(0, 10)}…
													</span>
													<span className="text-muted-foreground">
														{formatBytes(version.bytes)}
													</span>
													{version.isCurrent ? (
														<StatusPill tone="healthy">当前</StatusPill>
													) : (
														<Button
															variant="outline"
															size="sm"
															disabled={busy || version.status !== "active"}
															onClick={() => restore(source, version.id)}
														>
															恢复此版本
														</Button>
													)}
												</div>
											))
										)}
									</div>
								) : null}
							</div>
						))}
					</div>
				)}
			</Panel>

			{deletedManifests.length > 0 ? (
				<Panel
					title="隔离区"
					badge={
						<span className="text-muted-foreground text-[11px]">
							{deletedManifests.length} 个已移除来源
						</span>
					}
					description="已移出管理且撤销授权；加密内容还在这里，确认后可彻底清除。"
				>
					<div className="space-y-2">
						{deletedManifests.map((source) => (
							<div
								key={source.id}
								className="cv-row border-border/70 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2"
							>
								<div className="min-w-0 flex-1 space-y-0.5">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-[13px] font-medium">
											{source.name}
										</span>
										<StatusPill tone="risk">已移除</StatusPill>
									</div>
									<div className="text-muted-foreground truncate text-[11px]">
										{source.configSummary.root ?? ""} · 密文保留中
									</div>
								</div>
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => purge(source)}
								>
									<Trash2 className="size-3.5" />
									彻底删除
								</Button>
							</div>
						))}
					</div>
				</Panel>
			) : null}
		</div>
	);
}
