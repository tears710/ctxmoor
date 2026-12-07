import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import {
	BookOpen,
	Brain,
	GitBranch,
	History,
	Package,
	RefreshCw,
	Sparkles,
	Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	type AgentDto,
	approveClaim,
	archiveMemoryPack,
	type ClaimConflictGroupDto,
	type ClaimDto,
	cleanupMemoryPackVersion,
	createMemoryPack,
	deleteMemoryPack,
	deleteSource,
	deriveClaims,
	enableMemoryPackFollow,
	fetchAgents,
	fetchClaimConflicts,
	fetchClaims,
	fetchMemoryPacks,
	fetchMemoryPackVersions,
	fetchSimilarClaims,
	fetchSources,
	fetchSourceVersions,
	importScanCandidates,
	type MemoryPackDto,
	type MemoryPackVersionDto,
	mergeClaims,
	pauseSource,
	publishMemoryPack,
	purgeMemoryPack,
	purgeSource,
	rejectClaim,
	reopenClaim,
	republishMemoryPackVersion,
	restoreSourceVersion,
	resumeSource,
	retractClaim,
	type SimilarClaimPairDto,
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
	const [claims, setClaims] = useState<ClaimDto[]>([]);
	const [similarPairs, setSimilarPairs] = useState<SimilarClaimPairDto[]>([]);
	const [claimConflicts, setClaimConflicts] = useState<ClaimConflictGroupDto[]>(
		[],
	);
	const [packs, setPacks] = useState<MemoryPackDto[]>([]);
	const [deletedPacks, setDeletedPacks] = useState<MemoryPackDto[]>([]);
	const [packVersions, setPackVersions] = useState<
		Record<string, MemoryPackVersionDto[]>
	>({});
	const [claimView, setClaimView] = useState<
		"candidate" | "approved" | "rejected"
	>("candidate");
	const [supersede, setSupersede] = useState<Record<string, string>>({});
	const [newPackName, setNewPackName] = useState("");
	const [newPackScopeKey, setNewPackScopeKey] = useState("");
	const [packAgent, setPackAgent] = useState<Record<string, string>>({});
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionMessage, setActionMessage] = useState<string | null>(null);

	const refreshSources = useCallback(() => {
		fetchSources(true)
			.then(setSources)
			.catch(() => setSources([]));
	}, []);

	const refreshClaims = useCallback(() => {
		fetchClaims()
			.then(setClaims)
			.catch(() => setClaims([]));
		fetchSimilarClaims({ limit: 20 })
			.then(setSimilarPairs)
			.catch(() => setSimilarPairs([]));
		fetchClaimConflicts()
			.then(setClaimConflicts)
			.catch(() => setClaimConflicts([]));
	}, []);

	const refreshPacks = useCallback(async () => {
		const all = await fetchMemoryPacks(true).catch(() => [] as MemoryPackDto[]);
		const visible = all.filter((pack) => pack.status !== "deleted");
		setPacks(visible);
		setDeletedPacks(all.filter((pack) => pack.status === "deleted"));
		const entries = await Promise.all(
			visible.map(async (pack) => {
				const versions = await fetchMemoryPackVersions(pack.id).catch(
					() => [] as MemoryPackVersionDto[],
				);
				return [pack.id, versions] as const;
			}),
		);
		setPackVersions(Object.fromEntries(entries));
	}, []);

	useEffect(refreshSources, [refreshSources]);
	useEffect(() => {
		refreshClaims();
		refreshPacks();
	}, [refreshClaims, refreshPacks]);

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

	const organize = async () => {
		setBusy(true);
		setActionError(null);
		try {
			const report = await deriveClaims();
			setActionMessage(
				`整理完成：读取 ${report.sources} 个来源，新增 ${report.created} 条候选，合并 ${report.merged} 条重复证据${
					report.skipped > 0 ? `，跳过 ${report.skipped} 条` : ""
				}。批准后会进入记忆包。`,
			);
			if (report.errors.length > 0) {
				setActionError(report.errors.slice(0, 3).join("；"));
			}
			refreshClaims();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const decideClaim = async (
		claim: ClaimDto,
		action: "approve" | "reject" | "retract" | "reopen",
	) => {
		setBusy(true);
		setActionError(null);
		try {
			if (action === "approve") {
				await approveClaim(claim.id, {
					supersedesId: supersede[claim.id] || null,
				});
				setActionMessage("已批准；到下方记忆包发布一个新版本即可分发。");
			} else if (action === "reject") {
				await rejectClaim(claim.id, "owner rejected");
				setActionMessage("已标记为不用，重新整理时不会自动恢复。");
			} else if (action === "reopen") {
				await reopenClaim(claim.id);
				setActionMessage("已恢复为待批准。");
			} else {
				await retractClaim(claim.id, "owner retracted");
				setActionMessage(
					"已撤回；已发布的旧版本不受影响，需要再发新版才会同步。",
				);
			}
			refreshClaims();
		} catch (cause) {
			const message = cause instanceof Error ? cause.message : String(cause);
			setActionError(
				message.includes("already exists")
					? "同一主题已有批准项。先在「被取代的已批准项」里选一条，再批准；或驳回这条。"
					: message,
			);
			setActionMessage(null);
		} finally {
			setBusy(false);
		}
	};

	const mergePair = async (targetId: string, sourceId: string) => {
		setBusy(true);
		setActionError(null);
		try {
			await mergeClaims(targetId, sourceId);
			setActionMessage("已合并：证据归到保留的那条，另一条留作历史。");
			refreshClaims();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const createPack = async () => {
		const scopes = newPackScopeKey ? newPackScopeKey.split("|") : [];
		if (!newPackName.trim() || scopes.length === 0) {
			fail(new Error("先填记忆包名称，并选择一个范围。"));
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await createMemoryPack({ name: newPackName.trim(), scopes });
			setNewPackName("");
			setActionMessage("记忆包已建好。发布第一个版本后会生成可授权的来源。");
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const publishPack = async (pack: MemoryPackDto) => {
		setBusy(true);
		setActionError(null);
		try {
			const version = await publishMemoryPack(pack.id);
			setActionMessage(
				`已发布 v${version.version}：${version.claimCount} 条声明，约 ${version.tokenEstimate} tokens。到下方给 Agent 授权该版本即可读取。`,
			);
			await refreshPacks();
		} catch (cause) {
			const message = cause instanceof Error ? cause.message : String(cause);
			setActionError(
				message.includes("unchanged")
					? "内容和当前版本一致，没有需要发布的改动。"
					: message,
			);
			setActionMessage(null);
		} finally {
			setBusy(false);
		}
	};

	const rollbackPack = async (
		pack: MemoryPackDto,
		version: MemoryPackVersionDto,
	) => {
		if (
			!window.confirm(
				`把 v${version.version} 的内容作为新版本发布？历史版本不会删除，已授权的 Agent 不受影响。`,
			)
		) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const next = await republishMemoryPackVersion(pack.id, version.id);
			setActionMessage(
				`已按 v${version.version} 的内容发布 v${next.version}。`,
			);
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const archivePack = async (pack: MemoryPackDto) => {
		if (!window.confirm(`归档「${pack.name}」？归档后不能再发布新版本。`)) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await archiveMemoryPack(pack.id);
			setActionMessage("记忆包已归档，历史版本与授权仍保留。");
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const grantPack = async (pack: MemoryPackDto) => {
		const agentId = packAgent[pack.id];
		const current = (packVersions[pack.id] ?? []).find(
			(version) => version.id === pack.currentVersionId,
		);
		if (!agentId || !current?.derivedSourceId) {
			fail(new Error("先发布版本并选择 Agent。"));
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await upsertGrant({
				agentId,
				capabilityType: "source",
				capabilityId: current.derivedSourceId,
				mode: "readonly",
				scopes: pack.scopes,
			});
			setActionMessage(
				`已授权当前版本 v${current.version}。到任务包勾选这条授权与对应来源即可分发。`,
			);
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const grantFollowPack = async (pack: MemoryPackDto) => {
		const agentId = packAgent[pack.id];
		if (!agentId) {
			fail(new Error("先选择要授权的 Agent。"));
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const sourceId =
				pack.channelSourceId ??
				(await enableMemoryPackFollow(pack.id)).sourceId;
			await upsertGrant({
				agentId,
				capabilityType: "source",
				capabilityId: sourceId,
				mode: "readonly",
				scopes: pack.scopes,
			});
			setActionMessage(
				"已授权自动跟随版：以后发布新版本，这个 Agent 会自动读到最新内容。",
			);
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const removePack = async (pack: MemoryPackDto) => {
		if (
			!window.confirm(
				`把「${pack.name}」移入隔离区？会撤销所有授权；加密内容暂留，可再做彻底删除。`,
			)
		) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await deleteMemoryPack(pack.id);
			setActionMessage("已移入隔离区并撤销授权；可在隔离区彻底删除。");
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const purgePackFully = async (pack: MemoryPackDto) => {
		if (
			!window.confirm(
				`彻底删除「${pack.name}」的全部版本与加密内容？删后无法恢复。`,
			)
		) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const report = await purgeMemoryPack(pack.id);
			setActionMessage(
				`已清除 ${report.versions} 个版本、${report.sources} 个来源。`,
			);
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const cleanupVersion = async (
		pack: MemoryPackDto,
		version: MemoryPackVersionDto,
	) => {
		if (
			!window.confirm(
				`清理 v${version.version} 的正文？版本记录会保留，但内容与来源会删除。`,
			)
		) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await cleanupMemoryPackVersion(pack.id, version.id);
			setActionMessage(`已清理 v${version.version} 的内容。`);
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const scopeOptions = useMemo(
		() => [
			...new Set(
				claims
					.filter((claim) => claim.status === "approved")
					.map((claim) => claim.scopeKey),
			),
		],
		[claims],
	);
	const visibleClaims = claims.filter((claim) => claim.status === claimView);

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

			<Panel
				title="优化提案"
				badge={
					<span className="text-muted-foreground text-[11px]">
						{claims.filter((claim) => claim.status === "candidate").length}{" "}
						条待批准
					</span>
				}
				description="把各助手记忆里声明的条目合并去重，相似的只留一条、证据累加；批准后才会进入记忆包。"
				action={
					<>
						<Button
							variant={claimView === "candidate" ? "default" : "outline"}
							size="sm"
							onClick={() => setClaimView("candidate")}
						>
							待批准
						</Button>
						<Button
							variant={claimView === "approved" ? "default" : "outline"}
							size="sm"
							onClick={() => setClaimView("approved")}
						>
							已批准
						</Button>
						<Button
							variant={claimView === "rejected" ? "default" : "outline"}
							size="sm"
							onClick={() => setClaimView("rejected")}
						>
							已驳回
						</Button>
						<Button size="sm" disabled={busy} onClick={organize}>
							<Sparkles className="size-3.5" />
							整理候选
						</Button>
					</>
				}
			>
				{similarPairs.length > 0 ? (
					<div className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[12px]">
						<div className="font-medium">
							可能重复（本地近似匹配，需你确认）
						</div>
						<div className="mt-1 space-y-1.5">
							{similarPairs.map((pair) => (
								<div
									key={`${pair.left.id}:${pair.right.id}`}
									className="flex flex-wrap items-center gap-2"
								>
									<span className="text-muted-foreground font-mono">
										{Math.round(pair.score * 100)}%
									</span>
									<span className="min-w-0 flex-1 truncate">
										{pair.left.statementPreview}
									</span>
									<span className="text-muted-foreground">对比</span>
									<span className="min-w-0 flex-1 truncate">
										{pair.right.statementPreview}
									</span>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => mergePair(pair.left.id, pair.right.id)}
									>
										保留左项
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => mergePair(pair.right.id, pair.left.id)}
									>
										保留右项
									</Button>
								</div>
							))}
						</div>
					</div>
				) : null}
				{claimConflicts.length > 0 ? (
					<div className="mb-2 rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-300">
						<div className="font-medium">
							发现 {claimConflicts.length} 组说法不一致，发布前要处理
						</div>
						<div className="mt-1 space-y-1">
							{claimConflicts.map((group) => (
								<div
									key={`${group.subject}:${group.predicate}:${group.scopeKey}`}
								>
									<span className="font-medium">
										{group.subject} · {group.predicate}
									</span>
									<span className="ml-2">
										{group.claims
											.map((claim) => claim.statementPreview)
											.join(" / ")}
									</span>
								</div>
							))}
						</div>
					</div>
				) : null}
				{visibleClaims.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">
						{claimView === "candidate"
							? "没有待批准的条目。先给来源「收录内容」，再点「整理候选」。"
							: claimView === "approved"
								? "还没有批准过的条目。"
								: "没有驳回过的条目。"}
					</p>
				) : (
					<div className="space-y-2">
						{visibleClaims.map((claim) => {
							const alternatives = claims.filter(
								(other) =>
									other.status === "approved" &&
									other.subject === claim.subject &&
									other.predicate === claim.predicate,
							);
							return (
								<div
									key={claim.id}
									className="cv-row border-border/70 flex flex-wrap items-start gap-3 rounded-lg border px-3 py-2"
								>
									<div className="min-w-64 flex-1 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="text-[13px] font-medium">
												{claim.statementPreview}
											</span>
											<StatusPill
												tone={
													claim.status === "approved"
														? "healthy"
														: claim.status === "candidate"
															? "attention"
															: "neutral"
												}
											>
												{claim.status === "approved"
													? "已批准"
													: claim.status === "candidate"
														? "待批准"
														: "已驳回"}
											</StatusPill>
										</div>
										<div className="text-muted-foreground text-[11px]">
											{claim.subject} · {claim.predicate} · 置信度{" "}
											{claim.confidence} · 证据 {claim.evidenceCount} 条
										</div>
									</div>
									{claim.status === "candidate" ? (
										<div className="flex flex-wrap items-center gap-2">
											{alternatives.length > 0 ? (
												<select
													aria-label={`取代 ${claim.subject} 的已批准项`}
													className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
													value={supersede[claim.id] ?? ""}
													onChange={(event) =>
														setSupersede((prev) => ({
															...prev,
															[claim.id]: event.target.value,
														}))
													}
												>
													<option value="">不取代…</option>
													{alternatives.map((other) => (
														<option key={other.id} value={other.id}>
															取代：{other.statementPreview}
														</option>
													))}
												</select>
											) : null}
											<Button
												size="sm"
												disabled={busy}
												onClick={() => decideClaim(claim, "approve")}
											>
												{supersede[claim.id] ? "取代并批准" : "批准"}
											</Button>
											<Button
												variant="outline"
												size="sm"
												disabled={busy}
												onClick={() => decideClaim(claim, "reject")}
											>
												不用
											</Button>
										</div>
									) : claim.status === "approved" ? (
										<Button
											variant="outline"
											size="sm"
											disabled={busy}
											onClick={() => decideClaim(claim, "retract")}
										>
											撤回
										</Button>
									) : (
										<Button
											variant="outline"
											size="sm"
											disabled={busy}
											onClick={() => decideClaim(claim, "reopen")}
										>
											恢复为待批准
										</Button>
									)}
								</div>
							);
						})}
					</div>
				)}
			</Panel>

			<Panel
				title="记忆包"
				badge={
					<span className="text-muted-foreground text-[11px]">
						{packs.length} 个包
					</span>
				}
				description="一个记忆包是一条可分发的内容线：发布后冻结成版本，再授权给不同 Agent；历史版本不丢失。"
			>
				<div className="flex flex-wrap items-center gap-2">
					<input
						aria-label="记忆包名称"
						className="border-border bg-background focus-visible:ring-ring/35 min-w-48 rounded-md border px-2 py-1 text-[12px] outline-none focus-visible:ring-2"
						placeholder="记忆包名称，如「工作偏好」"
						value={newPackName}
						onChange={(event) => setNewPackName(event.target.value)}
					/>
					<select
						aria-label="记忆包范围"
						className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
						value={newPackScopeKey}
						onChange={(event) => setNewPackScopeKey(event.target.value)}
					>
						<option value="">选择范围…</option>
						{scopeOptions.map((scopeKey) => (
							<option key={scopeKey} value={scopeKey}>
								{scopeKey}
							</option>
						))}
					</select>
					<Button size="sm" disabled={busy} onClick={createPack}>
						<Package className="size-3.5" />
						创建记忆包
					</Button>
					{scopeOptions.length === 0 ? (
						<span className="text-muted-foreground text-[11px]">
							先批准候选条目，才会出现可选范围。
						</span>
					) : null}
				</div>

				{packs.length === 0 ? (
					<p className="text-muted-foreground mt-3 text-[12px]">
						还没有记忆包。批准几条候选后新建一个，再发布第一个版本。
					</p>
				) : (
					<div className="mt-3 space-y-2">
						{packs.map((pack) => {
							const versions = packVersions[pack.id] ?? [];
							const current = versions.find(
								(version) => version.id === pack.currentVersionId,
							);
							return (
								<div key={pack.id} className="space-y-2">
									<div className="cv-row border-border/70 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
										<div className="min-w-64 flex-1 space-y-0.5">
											<div className="flex flex-wrap items-center gap-2">
												<GitBranch className="size-3.5 text-sky-500" />
												<span className="text-[13px] font-medium">
													{pack.name}
												</span>
												<StatusPill
													tone={
														pack.status === "active" ? "healthy" : "neutral"
													}
												>
													{pack.status === "active" ? "使用中" : "已归档"}
												</StatusPill>
												<span className="text-muted-foreground text-[11px]">
													{current ? `当前 v${current.version}` : "还没有发布"}
												</span>
												{pack.channelSourceId ? (
													<StatusPill tone="healthy">自动跟随已启用</StatusPill>
												) : null}
											</div>
											<div className="text-muted-foreground text-[11px]">
												范围：{pack.scopes.join(", ")}
											</div>
										</div>
										<Button
											variant="outline"
											size="sm"
											disabled={busy || pack.status !== "active"}
											onClick={() => publishPack(pack)}
										>
											发布新版本
										</Button>
										<select
											aria-label={`授权 ${pack.name} 给 Agent`}
											className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
											value={packAgent[pack.id] ?? ""}
											onChange={(event) =>
												setPackAgent((prev) => ({
													...prev,
													[pack.id]: event.target.value,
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
											disabled={
												busy || !packAgent[pack.id] || !current?.derivedSourceId
											}
											onClick={() => grantPack(pack)}
										>
											授权固定版
										</Button>
										<Button
											variant="outline"
											size="sm"
											disabled={busy || !packAgent[pack.id] || !current}
											onClick={() => grantFollowPack(pack)}
										>
											授权自动跟随
										</Button>
										<Button
											variant="outline"
											size="sm"
											disabled={busy || pack.status === "archived"}
											onClick={() => archivePack(pack)}
										>
											归档
										</Button>
										<Button
											variant="outline"
											size="sm"
											disabled={busy}
											onClick={() => removePack(pack)}
										>
											<Trash2 className="size-3.5" />
											移除
										</Button>
									</div>
									<div className="border-border/70 bg-muted/20 ml-3 space-y-1.5 rounded-lg border px-3 py-2">
										{versions.length === 0 ? (
											<p className="text-muted-foreground text-[11px]">
												还没有版本。点「发布新版本」冻结当前批准内容。
											</p>
										) : (
											versions.map((version) => (
												<div
													key={version.id}
													className="flex flex-wrap items-center gap-2 text-[11px]"
												>
													<span className="font-mono">v{version.version}</span>
													<StatusPill
														tone={
															version.status === "archived"
																? "neutral"
																: version.id === pack.currentVersionId
																	? "healthy"
																	: "neutral"
														}
													>
														{version.status === "archived"
															? "内容已清理"
															: version.id === pack.currentVersionId
																? "当前"
																: "历史"}
													</StatusPill>
													<span className="text-muted-foreground">
														{version.claimCount} 条 · 约 {version.tokenEstimate}{" "}
														tokens
													</span>
													{version.note ? (
														<span className="text-muted-foreground truncate">
															{version.note}
														</span>
													) : null}
													{version.id !== pack.currentVersionId &&
													version.derivedSourceId &&
													version.status !== "archived" ? (
														<Button
															variant="outline"
															size="sm"
															disabled={busy || pack.status !== "active"}
															onClick={() => rollbackPack(pack, version)}
														>
															回滚为新版本
														</Button>
													) : null}
													{version.id !== pack.currentVersionId &&
													version.status !== "archived" ? (
														<Button
															variant="outline"
															size="sm"
															disabled={busy || pack.status === "deleted"}
															onClick={() => cleanupVersion(pack, version)}
														>
															清理内容
														</Button>
													) : null}
												</div>
											))
										)}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</Panel>

			{deletedPacks.length > 0 ? (
				<Panel
					title="隔离区 · 记忆包"
					badge={
						<span className="text-muted-foreground text-[11px]">
							{deletedPacks.length} 个已移除记忆包
						</span>
					}
					description="已移入隔离区并撤销授权；加密内容暂留，确认后可彻底删除。"
				>
					<div className="space-y-2">
						{deletedPacks.map((pack) => (
							<div
								key={pack.id}
								className="cv-row border-border/70 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2"
							>
								<div className="min-w-0 flex-1 space-y-0.5">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-[13px] font-medium">{pack.name}</span>
										<StatusPill tone="risk">已移除</StatusPill>
									</div>
									<div className="text-muted-foreground truncate text-[11px]">
										范围：{pack.scopes.join(", ")} · 密文保留中
									</div>
								</div>
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => purgePackFully(pack)}
								>
									<Trash2 className="size-3.5" />
									彻底删除
								</Button>
							</div>
						))}
					</div>
				</Panel>
			) : null}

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
