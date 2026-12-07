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
	type EvaluationGate,
	enableMemoryPackFollow,
	fetchAgents,
	fetchClaimConflicts,
	fetchClaims,
	fetchEvaluationGate,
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
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/memory-knowledge")({
	component: MemoryKnowledgeScreen,
});

const LOCAL_ZH = {
	eyebrow: "添加内容 · 记忆与知识",
	title: "记忆与知识库",
	description:
		"检查各助手的记忆和知识库，挑选要管理的清单。收录后正文加密保存，可回滚版本、可彻底删除；只读，不改助手配置。",
	scanning: "扫描中…",
	scanMachine: "扫描本机",
	scanStarted: "扫描已启动，结果约 1 秒后刷新。",
	errNoScan: "还没有检查记录，请先点「检查本机」。",
	importedManifests:
		"已加入 {count} 份清单。点「收录内容」会把文件加密存好，之后可回滚版本、可彻底删除。",
	errPickAgent: "先选择要授权的 Agent。",
	granted: "已授权 {name}；到任务包勾选该授权与清单即可打包分发。",
	ingested: "已加密收录 {docs} 个文件{versions}{skipped}。",
	ingestedVersions: "，新增 {count} 个版本",
	ingestedSkipped: "；{count} 个文件被跳过",
	restored: "已把「{name}」恢复到所选版本，下次同步前一直生效。",
	removeConfirm:
		"把「{name}」移出管理？会撤销所有授权；已加密内容先放进隔离区。",
	removed: "已移出管理并撤销 {count} 条授权；加密内容仍在隔离区，可彻底删除。",
	purgeConfirm: "彻底删除「{name}」的全部加密内容？删后无法恢复。",
	purged:
		"已彻底清除 {docs} 个文件、{versions} 个版本，并从 {packs} 个任务包中移除。",
	organizeDone:
		"整理完成：读取 {sources} 个来源，新增 {created} 条候选，合并 {merged} 条重复证据{skipped}。批准后会进入记忆包。",
	organizeSkipped: "，跳过 {count} 条",
	approvedMsg: "已批准；到下方记忆包发布一个新版本即可分发。",
	rejectedMsg: "已标记为不用，重新整理时不会自动恢复。",
	reopenedMsg: "已恢复为待批准。",
	retractedMsg: "已撤回；已发布的旧版本不受影响，需要再发新版才会同步。",
	approveConflict:
		"同一主题已有批准项。先在「被取代的已批准项」里选一条，再批准；或驳回这条。",
	mergedMsg: "已合并：证据归到保留的那条，另一条留作历史。",
	errPackFields: "先填记忆包名称，并选择一个范围。",
	packCreated: "记忆包已建好。发布第一个版本后会生成可授权的来源。",
	published:
		"已发布 v{version}：{claims} 条声明，约 {tokens} tokens。到下方给 Agent 授权该版本即可读取。",
	unchangedMsg: "内容和当前版本一致，没有需要发布的改动。",
	rollbackConfirm:
		"把 v{version} 的内容作为新版本发布？历史版本不会删除，已授权的 Agent 不受影响。",
	rollbackDone: "已按 v{from} 的内容发布 v{to}。",
	archiveConfirm: "归档「{name}」？归档后不能再发布新版本。",
	archivedMsg: "记忆包已归档，历史版本与授权仍保留。",
	errPublishFirst: "先发布版本并选择 Agent。",
	grantedVersion:
		"已授权当前版本 v{version}。到任务包勾选这条授权与对应来源即可分发。",
	grantedFollow:
		"已授权自动跟随版：以后发布新版本，这个 Agent 会自动读到最新内容。",
	removePackConfirm:
		"把「{name}」移入隔离区？会撤销所有授权；加密内容暂留，可再做彻底删除。",
	removedPack: "已移入隔离区并撤销授权；可在隔离区彻底删除。",
	purgePackConfirm: "彻底删除「{name}」的全部版本与加密内容？删后无法恢复。",
	purgedPack: "已清除 {versions} 个版本、{sources} 个来源。",
	cleanupConfirm:
		"清理 v{version} 的正文？版本记录会保留，但内容与来源会删除。",
	cleaned: "已清理 v{version} 的内容。",
	unknownError: "未知错误",
	scopeProject: "项目级",
	scopeUser: "用户级",
	checkedTitle: "检查到的清单",
	countManifests: "{count} 份清单",
	checkedDesc: "勾选后加入管理；已加入的不能重复选。",
	selectAll: "全选",
	deselectAll: "取消全选",
	addManage: "加入管理（{count}）",
	emptyChecked:
		"还没检查到记忆或知识库。先点「检查本机」，或到「本地文件」手动加目录。",
	registered: "已加入",
	joinedTitle: "已加入的清单",
	countSources: "{count} 个来源",
	joinedDesc:
		"收录后正文加密入库，可版本回滚；移除后进入隔离区，可再做彻底删除。",
	emptyJoined: "还没有加入的记忆或知识来源。",
	statusActive: "启用",
	statusPaused: "暂停",
	ingestedTag: "内容已收录 · {count} 个文件",
	notIngested: "内容未收录",
	entriesInline: "{count} 项",
	grantAria: "授权 {name} 给 Agent",
	selectAgent: "选择 Agent…",
	authorize: "授权",
	updateContent: "更新内容",
	ingestContent: "收录内容",
	resume: "恢复",
	pause: "暂停",
	versions: "版本",
	remove: "移除",
	noVersions: "还没有版本记录。",
	current: "当前",
	restoreVersion: "恢复此版本",
	optimizeTitle: "优化提案",
	pendingCount: "{count} 条待批准",
	optimizeDesc:
		"把各助手记忆里声明的条目合并去重，相似的只留一条、证据累加；批准后才会进入记忆包。",
	tabPending: "待批准",
	tabApproved: "已批准",
	tabRejected: "已驳回",
	organize: "整理候选",
	similarTitle: "可能重复（本地近似匹配，需你确认）",
	compare: "对比",
	keepLeft: "保留左项",
	keepRight: "保留右项",
	conflictsTitle: "发现 {count} 组说法不一致，发布前要处理",
	emptyCandidates: "没有待批准的条目。先给来源「收录内容」，再点「整理候选」。",
	emptyApproved: "还没有批准过的条目。",
	emptyRejected: "没有驳回过的条目。",
	claimApproved: "已批准",
	claimCandidate: "待批准",
	claimRejected: "已驳回",
	claimMeta: "置信度 {confidence} · 证据 {count} 条",
	supersedeAria: "取代 {subject} 的已批准项",
	noSupersede: "不取代…",
	supersedeOption: "取代：{preview}",
	approve: "批准",
	approveReplace: "取代并批准",
	rejectUse: "不用",
	retract: "撤回",
	reopen: "恢复为待批准",
	packsTitle: "记忆包",
	packCount: "{count} 个包",
	packsDesc:
		"一个记忆包是一条可分发的内容线：发布后冻结成版本，再授权给不同 Agent；历史版本不丢失。",
	packNameAria: "记忆包名称",
	packNamePlaceholder: "记忆包名称，如「工作偏好」",
	packScopeAria: "记忆包范围",
	selectScope: "选择范围…",
	createPack: "创建记忆包",
	scopeHint: "先批准候选条目，才会出现可选范围。",
	emptyPacks: "还没有记忆包。批准几条候选后新建一个，再发布第一个版本。",
	packActive: "使用中",
	packArchived: "已归档",
	currentVersion: "当前 v{version}",
	notPublished: "还没有发布",
	followEnabled: "自动跟随已启用",
	gateBlocked: "质量阻断",
	gateUnverified: "未验证",
	scopeLabel: "范围：{scopes}",
	publishNew: "发布新版本",
	packGrantAria: "授权 {name} 给 Agent",
	grantFixed: "授权固定版",
	grantFollow: "自动跟随",
	archive: "归档",
	removeLabel: "移除",
	noPackVersions: "还没有版本。点「发布新版本」冻结当前批准内容。",
	versionArchived: "内容已清理",
	versionCurrent: "当前",
	versionHistory: "历史",
	versionMeta: "{count} 条 · 约 {tokens} tokens",
	rollback: "回滚为新版本",
	cleanup: "清理内容",
	quarantinePacksTitle: "隔离区 · 记忆包",
	quarantinePacksCount: "{count} 个已移除记忆包",
	quarantinePacksDesc:
		"已移入隔离区并撤销授权；加密内容暂留，确认后可彻底删除。",
	removedMark: "已移除",
	scopeCipher: "范围：{scopes} · 密文保留中",
	purgeFully: "彻底删除",
	quarantineTitle: "隔离区",
	quarantineCount: "{count} 个已移除来源",
	quarantineDesc: "已移出管理且撤销授权；加密内容还在这里，确认后可彻底清除。",
	cipherKept: "密文保留中",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Add content · memory & knowledge",
	title: "Memory & knowledge",
	description:
		"Inspect assistants' memory and knowledge bases and pick manifests to manage. Bodies are encrypted after ingestion, support version rollback and hard delete; read-only, never modifying assistant config.",
	scanning: "Scanning…",
	scanMachine: "Scan this machine",
	scanStarted: "Scan started; results refresh in about 1 second.",
	errNoScan: "No scan record yet; click “Check this machine” first.",
	importedManifests:
		"Added {count} manifests. “Ingest content” encrypts the files, after which you can roll back versions or hard delete.",
	errPickAgent: "Select an Agent to authorize first.",
	granted:
		"Authorized {name}; tick this grant and manifest in a task pack to package and distribute.",
	ingested: "Encrypted and ingested {docs} files{versions}{skipped}.",
	ingestedVersions: ", {count} new versions",
	ingestedSkipped: "; {count} files skipped",
	restored:
		"Restored “{name}” to the selected version; effective until the next sync.",
	removeConfirm:
		"Remove “{name}” from management? All grants are revoked; encrypted content goes to quarantine first.",
	removed:
		"Removed from management and revoked {count} grants; encrypted content stays in quarantine for hard delete.",
	purgeConfirm:
		"Hard delete all encrypted content of “{name}”? This cannot be undone.",
	purged:
		"Permanently cleared {docs} files, {versions} versions, and removed them from {packs} task packs.",
	organizeDone:
		"Organized: read {sources} sources, created {created} candidates, merged {merged} duplicate evidence{skipped}. Approved items enter memory packs.",
	organizeSkipped: ", skipped {count}",
	approvedMsg:
		"Approved; publish a new version in a memory pack below to distribute.",
	rejectedMsg:
		"Marked as not used; re-organizing will not restore it automatically.",
	reopenedMsg: "Restored to pending approval.",
	retractedMsg:
		"Retracted; published old versions are unaffected and require a new publish to sync.",
	approveConflict:
		"An approved item already exists for this subject. Pick one under “superseded approved items” before approving, or reject this one.",
	mergedMsg:
		"Merged: evidence goes to the kept item and the other stays as history.",
	errPackFields: "Enter a pack name and choose a scope first.",
	packCreated:
		"Memory pack created. Publishing the first version produces an authorizable source.",
	published:
		"Published v{version}: {claims} claims, about {tokens} tokens. Authorize this version to an Agent below to read it.",
	unchangedMsg: "Content matches the current version; nothing to publish.",
	rollbackConfirm:
		"Publish the content of v{version} as a new version? Historical versions are kept and authorized Agents are unaffected.",
	rollbackDone: "Published v{to} based on the content of v{from}.",
	archiveConfirm:
		"Archive “{name}”? No new versions can be published after archiving.",
	archivedMsg: "Memory pack archived; historical versions and grants are kept.",
	errPublishFirst: "Publish a version and select an Agent first.",
	grantedVersion:
		"Authorized current version v{version}. Tick this grant and the source in a task pack to distribute.",
	grantedFollow:
		"Authorized auto-follow: future versions are read by this Agent automatically.",
	removePackConfirm:
		"Move “{name}” to quarantine? All grants are revoked; encrypted content stays for optional hard delete.",
	removedPack:
		"Moved to quarantine and revoked grants; hard delete from quarantine if needed.",
	purgePackConfirm:
		"Hard delete all versions and encrypted content of “{name}”? This cannot be undone.",
	purgedPack: "Cleared {versions} versions and {sources} sources.",
	cleanupConfirm:
		"Clean the body of v{version}? The version record remains but content and sources are deleted.",
	cleaned: "Cleaned the content of v{version}.",
	unknownError: "Unknown error",
	scopeProject: "Project",
	scopeUser: "User",
	checkedTitle: "Manifests found",
	countManifests: "{count} manifests",
	checkedDesc:
		"Tick to add to management; already added items cannot be selected again.",
	selectAll: "Select all",
	deselectAll: "Deselect all",
	addManage: "Add to manage ({count})",
	emptyChecked:
		"No memory or knowledge base found. Click “Check this machine” or add a directory under Local files.",
	registered: "Added",
	joinedTitle: "Added manifests",
	countSources: "{count} sources",
	joinedDesc:
		"Bodies are encrypted on ingestion with version rollback; removal moves them to quarantine for optional hard delete.",
	emptyJoined: "No memory or knowledge sources added yet.",
	statusActive: "Active",
	statusPaused: "Paused",
	ingestedTag: "Content ingested · {count} files",
	notIngested: "Content not ingested",
	entriesInline: "{count} items",
	grantAria: "Authorize {name} to an Agent",
	selectAgent: "Select an Agent…",
	authorize: "Authorize",
	updateContent: "Update content",
	ingestContent: "Ingest content",
	resume: "Resume",
	pause: "Pause",
	versions: "Versions",
	remove: "Remove",
	noVersions: "No version records yet.",
	current: "Current",
	restoreVersion: "Restore this version",
	optimizeTitle: "Optimization proposals",
	pendingCount: "{count} pending approval",
	optimizeDesc:
		"Merge and dedupe claims declared in assistants' memory; similar ones keep one with accumulated evidence. Only approved claims enter memory packs.",
	tabPending: "Pending",
	tabApproved: "Approved",
	tabRejected: "Rejected",
	organize: "Organize candidates",
	similarTitle: "Possible duplicates (local fuzzy match; confirm yourself)",
	compare: "vs",
	keepLeft: "Keep left",
	keepRight: "Keep right",
	conflictsTitle:
		"Found {count} groups of inconsistent statements; resolve before publishing",
	emptyCandidates:
		"No pending claims. Ingest a source's content first, then click “Organize candidates”.",
	emptyApproved: "No approved claims yet.",
	emptyRejected: "No rejected claims.",
	claimApproved: "Approved",
	claimCandidate: "Pending",
	claimRejected: "Rejected",
	claimMeta: "Confidence {confidence} · evidence {count}",
	supersedeAria: "Supersede approved item of {subject}",
	noSupersede: "Do not supersede…",
	supersedeOption: "Supersede: {preview}",
	approve: "Approve",
	approveReplace: "Supersede & approve",
	rejectUse: "Not used",
	retract: "Retract",
	reopen: "Restore to pending",
	packsTitle: "Memory packs",
	packCount: "{count} packs",
	packsDesc:
		"A memory pack is a distributable content line: publish it into a frozen version, then authorize different Agents; historical versions are never lost.",
	packNameAria: "Memory pack name",
	packNamePlaceholder: "Pack name, e.g. “Work preferences”",
	packScopeAria: "Memory pack scope",
	selectScope: "Select a scope…",
	createPack: "Create memory pack",
	scopeHint: "Approve candidate claims to see selectable scopes.",
	emptyPacks:
		"No memory packs yet. Approve a few candidates, create one, then publish its first version.",
	packActive: "In use",
	packArchived: "Archived",
	currentVersion: "Current v{version}",
	notPublished: "Not published yet",
	followEnabled: "Auto-follow enabled",
	gateBlocked: "Quality blocked",
	gateUnverified: "Unverified",
	scopeLabel: "Scopes: {scopes}",
	publishNew: "Publish new version",
	packGrantAria: "Authorize {name} to an Agent",
	grantFixed: "Authorize fixed version",
	grantFollow: "Authorize auto-follow",
	archive: "Archive",
	removeLabel: "Remove",
	noPackVersions:
		"No versions yet. Click “Publish new version” to freeze the current approved content.",
	versionArchived: "Content cleaned",
	versionCurrent: "Current",
	versionHistory: "History",
	versionMeta: "{count} claims · ~{tokens} tokens",
	rollback: "Roll back as new version",
	cleanup: "Clean content",
	quarantinePacksTitle: "Quarantine · memory packs",
	quarantinePacksCount: "{count} removed memory packs",
	quarantinePacksDesc:
		"Moved to quarantine and grants revoked; encrypted content is kept until you hard delete.",
	removedMark: "Removed",
	scopeCipher: "Scopes: {scopes} · ciphertext kept",
	purgeFully: "Hard delete",
	quarantineTitle: "Quarantine",
	quarantineCount: "{count} removed sources",
	quarantineDesc:
		"Removed from management and grants revoked; encrypted content is still here for optional hard delete.",
	cipherKept: "Ciphertext kept",
};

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
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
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
	const [packGates, setPackGates] = useState<
		Record<string, EvaluationGate | null>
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
				const current = versions.find(
					(version) => version.id === pack.currentVersionId,
				);
				const gate = current
					? await fetchEvaluationGate(current.id).catch(() => null)
					: null;
				return { packId: pack.id, versions, gate };
			}),
		);
		setPackVersions(
			Object.fromEntries(
				entries.map((entry) => [entry.packId, entry.versions]),
			),
		);
		setPackGates(
			Object.fromEntries(entries.map((entry) => [entry.packId, entry.gate])),
		);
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
			setActionMessage(t("scanStarted"));
		} catch (cause) {
			fail(cause);
		} finally {
			setScanning(false);
		}
	};

	const importSelected = async () => {
		const scanId = snapshot?.scan.id;
		if (!scanId) {
			fail(new Error(t("errNoScan")));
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
			setActionMessage(t("importedManifests", { count }));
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
			fail(new Error(t("errPickAgent")));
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
			setActionMessage(t("granted", { name: source.name }));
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
				t("ingested", {
					docs: report.documents,
					versions:
						report.versions > 0
							? t("ingestedVersions", { count: report.versions })
							: "",
					skipped:
						report.errors.length > 0
							? t("ingestedSkipped", { count: report.errors.length })
							: "",
				}),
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
			setActionMessage(t("restored", { name: source.name }));
			refreshSources();
			await loadVersions(source.id);
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const remove = async (source: SourceDto) => {
		if (!window.confirm(t("removeConfirm", { name: source.name }))) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const report = await deleteSource(source.id);
			setActionMessage(t("removed", { count: report.revokedGrants }));
			setVersionsOpen(null);
			refreshSources();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const purge = async (source: SourceDto) => {
		if (!window.confirm(t("purgeConfirm", { name: source.name }))) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const report = await purgeSource(source.id);
			setActionMessage(
				t("purged", {
					docs: report.documents,
					versions: report.versions,
					packs: report.detachedPacks,
				}),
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
				t("organizeDone", {
					sources: report.sources,
					created: report.created,
					merged: report.merged,
					skipped:
						report.skipped > 0
							? t("organizeSkipped", { count: report.skipped })
							: "",
				}),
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
				setActionMessage(t("approvedMsg"));
			} else if (action === "reject") {
				await rejectClaim(claim.id, "owner rejected");
				setActionMessage(t("rejectedMsg"));
			} else if (action === "reopen") {
				await reopenClaim(claim.id);
				setActionMessage(t("reopenedMsg"));
			} else {
				await retractClaim(claim.id, "owner retracted");
				setActionMessage(t("retractedMsg"));
			}
			refreshClaims();
		} catch (cause) {
			const message = cause instanceof Error ? cause.message : String(cause);
			setActionError(
				message.includes("already exists") ? t("approveConflict") : message,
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
			setActionMessage(t("mergedMsg"));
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
			fail(new Error(t("errPackFields")));
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await createMemoryPack({ name: newPackName.trim(), scopes });
			setNewPackName("");
			setActionMessage(t("packCreated"));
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
				t("published", {
					version: version.version,
					claims: version.claimCount,
					tokens: version.tokenEstimate,
				}),
			);
			await refreshPacks();
		} catch (cause) {
			const message = cause instanceof Error ? cause.message : String(cause);
			setActionError(
				message.includes("unchanged") ? t("unchangedMsg") : message,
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
		if (!window.confirm(t("rollbackConfirm", { version: version.version }))) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const next = await republishMemoryPackVersion(pack.id, version.id);
			setActionMessage(
				t("rollbackDone", { from: version.version, to: next.version }),
			);
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const archivePack = async (pack: MemoryPackDto) => {
		if (!window.confirm(t("archiveConfirm", { name: pack.name }))) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await archiveMemoryPack(pack.id);
			setActionMessage(t("archivedMsg"));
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
			fail(new Error(t("errPublishFirst")));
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
			setActionMessage(t("grantedVersion", { version: current.version }));
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const grantFollowPack = async (pack: MemoryPackDto) => {
		const agentId = packAgent[pack.id];
		if (!agentId) {
			fail(new Error(t("errPickAgent")));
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
			setActionMessage(t("grantedFollow"));
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const removePack = async (pack: MemoryPackDto) => {
		if (!window.confirm(t("removePackConfirm", { name: pack.name }))) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await deleteMemoryPack(pack.id);
			setActionMessage(t("removedPack"));
			await refreshPacks();
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const purgePackFully = async (pack: MemoryPackDto) => {
		if (!window.confirm(t("purgePackConfirm", { name: pack.name }))) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const report = await purgeMemoryPack(pack.id);
			setActionMessage(
				t("purgedPack", { versions: report.versions, sources: report.sources }),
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
		if (!window.confirm(t("cleanupConfirm", { version: version.version }))) {
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			await cleanupMemoryPackVersion(pack.id, version.id);
			setActionMessage(t("cleaned", { version: version.version }));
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
			<ScreenError
				error={error ?? new Error(t("unknownError"))}
				onRetry={retry}
			/>
		);
	}

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<Button
						variant="outline"
						size="sm"
						onClick={runScan}
						disabled={scanning}
					>
						<RefreshCw className="size-3.5" />
						{scanning ? t("scanning") : t("scanMachine")}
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
				title={t("checkedTitle")}
				badge={
					<span className="text-muted-foreground text-[11px]">
						{t("countManifests", { count: rows.length })}
					</span>
				}
				description={t("checkedDesc")}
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
							{allSelected ? t("deselectAll") : t("selectAll")}
						</Button>
						<Button
							size="sm"
							disabled={busy || selected.size === 0}
							onClick={importSelected}
						>
							{t("addManage", { count: selected.size })}
						</Button>
					</>
				}
			>
				{rows.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">
						{t("emptyChecked")}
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
											{row.scope === "project"
												? t("scopeProject")
												: t("scopeUser")}{" "}
											· {t("entriesInline", { count: row.entryCount })} ·{" "}
											{formatBytes(row.totalBytes)}
										</span>
										{row.registered ? (
											<StatusPill tone="healthy">{t("registered")}</StatusPill>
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
				title={t("joinedTitle")}
				badge={
					<span className="text-muted-foreground text-[11px]">
						{t("countSources", { count: manifests.length })}
					</span>
				}
				description={t("joinedDesc")}
			>
				{manifests.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">
						{t("emptyJoined")}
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
												{source.status === "active"
													? t("statusActive")
													: t("statusPaused")}
											</StatusPill>
											<StatusPill
												tone={
													source.configSummary.contentIngested
														? "healthy"
														: "attention"
												}
											>
												{source.configSummary.contentIngested
													? t("ingestedTag", { count: source.documentCount })
													: t("notIngested")}
											</StatusPill>
										</div>
										<div className="text-muted-foreground truncate text-[11px]">
											{source.configSummary.root ?? ""} ·{" "}
											{t("entriesInline", {
												count: source.configSummary.entryCount ?? 0,
											})}{" "}
											· {formatBytes(source.configSummary.totalBytes ?? 0)}
										</div>
									</div>
									<select
										aria-label={t("grantAria", { name: source.name })}
										className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
										value={grantAgent[source.id] ?? ""}
										onChange={(event) =>
											setGrantAgent((prev) => ({
												...prev,
												[source.id]: event.target.value,
											}))
										}
									>
										<option value="">{t("selectAgent")}</option>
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
										{t("authorize")}
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => ingest(source)}
									>
										<RefreshCw className="size-3.5" />
										{source.configSummary.contentIngested
											? t("updateContent")
											: t("ingestContent")}
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => toggleStatus(source)}
									>
										{source.status === "paused" ? t("resume") : t("pause")}
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy || !source.configSummary.contentIngested}
										onClick={() => toggleVersions(source)}
									>
										<History className="size-3.5" />
										{t("versions")}
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => remove(source)}
									>
										<Trash2 className="size-3.5" />
										{t("remove")}
									</Button>
								</div>
								{versionsOpen === source.id ? (
									<div className="border-border/70 bg-muted/20 ml-3 space-y-1.5 rounded-lg border px-3 py-2">
										{(versions[source.id] ?? []).length === 0 ? (
											<p className="text-muted-foreground text-[11px]">
												{t("noVersions")}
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
														<StatusPill tone="healthy">
															{t("current")}
														</StatusPill>
													) : (
														<Button
															variant="outline"
															size="sm"
															disabled={busy || version.status !== "active"}
															onClick={() => restore(source, version.id)}
														>
															{t("restoreVersion")}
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
				title={t("optimizeTitle")}
				badge={
					<span className="text-muted-foreground text-[11px]">
						{t("pendingCount", {
							count: claims.filter((claim) => claim.status === "candidate")
								.length,
						})}
					</span>
				}
				description={t("optimizeDesc")}
				action={
					<>
						<Button
							variant={claimView === "candidate" ? "default" : "outline"}
							size="sm"
							onClick={() => setClaimView("candidate")}
						>
							{t("tabPending")}
						</Button>
						<Button
							variant={claimView === "approved" ? "default" : "outline"}
							size="sm"
							onClick={() => setClaimView("approved")}
						>
							{t("tabApproved")}
						</Button>
						<Button
							variant={claimView === "rejected" ? "default" : "outline"}
							size="sm"
							onClick={() => setClaimView("rejected")}
						>
							{t("tabRejected")}
						</Button>
						<Button size="sm" disabled={busy} onClick={organize}>
							<Sparkles className="size-3.5" />
							{t("organize")}
						</Button>
					</>
				}
			>
				{similarPairs.length > 0 ? (
					<div className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[12px]">
						<div className="font-medium">{t("similarTitle")}</div>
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
									<span className="text-muted-foreground">{t("compare")}</span>
									<span className="min-w-0 flex-1 truncate">
										{pair.right.statementPreview}
									</span>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => mergePair(pair.left.id, pair.right.id)}
									>
										{t("keepLeft")}
									</Button>
									<Button
										variant="outline"
										size="sm"
										disabled={busy}
										onClick={() => mergePair(pair.right.id, pair.left.id)}
									>
										{t("keepRight")}
									</Button>
								</div>
							))}
						</div>
					</div>
				) : null}
				{claimConflicts.length > 0 ? (
					<div className="mb-2 rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-300">
						<div className="font-medium">
							{t("conflictsTitle", { count: claimConflicts.length })}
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
							? t("emptyCandidates")
							: claimView === "approved"
								? t("emptyApproved")
								: t("emptyRejected")}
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
													? t("claimApproved")
													: claim.status === "candidate"
														? t("claimCandidate")
														: t("claimRejected")}
											</StatusPill>
										</div>
										<div className="text-muted-foreground text-[11px]">
											{claim.subject} · {claim.predicate} ·{" "}
											{t("claimMeta", {
												confidence: claim.confidence,
												count: claim.evidenceCount,
											})}
										</div>
									</div>
									{claim.status === "candidate" ? (
										<div className="flex flex-wrap items-center gap-2">
											{alternatives.length > 0 ? (
												<select
													aria-label={t("supersedeAria", {
														subject: claim.subject,
													})}
													className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
													value={supersede[claim.id] ?? ""}
													onChange={(event) =>
														setSupersede((prev) => ({
															...prev,
															[claim.id]: event.target.value,
														}))
													}
												>
													<option value="">{t("noSupersede")}</option>
													{alternatives.map((other) => (
														<option key={other.id} value={other.id}>
															{t("supersedeOption", {
																preview: other.statementPreview,
															})}
														</option>
													))}
												</select>
											) : null}
											<Button
												size="sm"
												disabled={busy}
												onClick={() => decideClaim(claim, "approve")}
											>
												{supersede[claim.id]
													? t("approveReplace")
													: t("approve")}
											</Button>
											<Button
												variant="outline"
												size="sm"
												disabled={busy}
												onClick={() => decideClaim(claim, "reject")}
											>
												{t("rejectUse")}
											</Button>
										</div>
									) : claim.status === "approved" ? (
										<Button
											variant="outline"
											size="sm"
											disabled={busy}
											onClick={() => decideClaim(claim, "retract")}
										>
											{t("retract")}
										</Button>
									) : (
										<Button
											variant="outline"
											size="sm"
											disabled={busy}
											onClick={() => decideClaim(claim, "reopen")}
										>
											{t("reopen")}
										</Button>
									)}
								</div>
							);
						})}
					</div>
				)}
			</Panel>

			<Panel
				title={t("packsTitle")}
				badge={
					<span className="text-muted-foreground text-[11px]">
						{t("packCount", { count: packs.length })}
					</span>
				}
				description={t("packsDesc")}
			>
				<div className="flex flex-wrap items-center gap-2">
					<input
						aria-label={t("packNameAria")}
						className="border-border bg-background focus-visible:ring-ring/35 min-w-48 rounded-md border px-2 py-1 text-[12px] outline-none focus-visible:ring-2"
						placeholder={t("packNamePlaceholder")}
						value={newPackName}
						onChange={(event) => setNewPackName(event.target.value)}
					/>
					<select
						aria-label={t("packScopeAria")}
						className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
						value={newPackScopeKey}
						onChange={(event) => setNewPackScopeKey(event.target.value)}
					>
						<option value="">{t("selectScope")}</option>
						{scopeOptions.map((scopeKey) => (
							<option key={scopeKey} value={scopeKey}>
								{scopeKey}
							</option>
						))}
					</select>
					<Button size="sm" disabled={busy} onClick={createPack}>
						<Package className="size-3.5" />
						{t("createPack")}
					</Button>
					{scopeOptions.length === 0 ? (
						<span className="text-muted-foreground text-[11px]">
							{t("scopeHint")}
						</span>
					) : null}
				</div>

				{packs.length === 0 ? (
					<p className="text-muted-foreground mt-3 text-[12px]">
						{t("emptyPacks")}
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
													{pack.status === "active"
														? t("packActive")
														: t("packArchived")}
												</StatusPill>
												<span className="text-muted-foreground text-[11px]">
													{current
														? t("currentVersion", { version: current.version })
														: t("notPublished")}
												</span>
												{pack.channelSourceId ? (
													<StatusPill tone="healthy">
														{t("followEnabled")}
													</StatusPill>
												) : null}
												{packGates[pack.id]?.hardBlocked ? (
													<StatusPill tone="risk">
														{t("gateBlocked")}
													</StatusPill>
												) : packGates[pack.id] &&
													!packGates[pack.id]?.allowed ? (
													<StatusPill tone="attention">
														{t("gateUnverified")}
													</StatusPill>
												) : null}
											</div>
											<div className="text-muted-foreground text-[11px]">
												{t("scopeLabel", { scopes: pack.scopes.join(", ") })}
											</div>
										</div>
										<Button
											variant="outline"
											size="sm"
											disabled={busy || pack.status !== "active"}
											onClick={() => publishPack(pack)}
										>
											{t("publishNew")}
										</Button>
										<select
											aria-label={t("packGrantAria", { name: pack.name })}
											className="border-border bg-background focus-visible:ring-ring/35 rounded-md border px-2 py-1 text-[11px] outline-none focus-visible:ring-2"
											value={packAgent[pack.id] ?? ""}
											onChange={(event) =>
												setPackAgent((prev) => ({
													...prev,
													[pack.id]: event.target.value,
												}))
											}
										>
											<option value="">{t("selectAgent")}</option>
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
											{t("grantFixed")}
										</Button>
										<Button
											variant="outline"
											size="sm"
											disabled={
												busy ||
												!packAgent[pack.id] ||
												!current ||
												packGates[pack.id]?.hardBlocked === true
											}
											onClick={() => grantFollowPack(pack)}
										>
											{t("grantFollow")}
										</Button>
										<Button
											variant="outline"
											size="sm"
											disabled={busy || pack.status === "archived"}
											onClick={() => archivePack(pack)}
										>
											{t("archive")}
										</Button>
										<Button
											variant="outline"
											size="sm"
											disabled={busy}
											onClick={() => removePack(pack)}
										>
											<Trash2 className="size-3.5" />
											{t("remove")}
										</Button>
									</div>
									<div className="border-border/70 bg-muted/20 ml-3 space-y-1.5 rounded-lg border px-3 py-2">
										{versions.length === 0 ? (
											<p className="text-muted-foreground text-[11px]">
												{t("noPackVersions")}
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
															? t("versionArchived")
															: version.id === pack.currentVersionId
																? t("versionCurrent")
																: t("versionHistory")}
													</StatusPill>
													<span className="text-muted-foreground">
														{t("versionMeta", {
															claims: version.claimCount,
															tokens: version.tokenEstimate,
														})}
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
															{t("rollback")}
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
															{t("cleanup")}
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
					title={t("quarantinePacksTitle")}
					badge={
						<span className="text-muted-foreground text-[11px]">
							{t("quarantinePacksCount", { count: deletedPacks.length })}
						</span>
					}
					description={t("quarantinePacksDesc")}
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
										<StatusPill tone="risk">{t("removedMark")}</StatusPill>
									</div>
									<div className="text-muted-foreground truncate text-[11px]">
										{t("scopeCipher", { scopes: pack.scopes.join(", ") })}
									</div>
								</div>
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => purgePackFully(pack)}
								>
									<Trash2 className="size-3.5" />
									{t("purgeFully")}
								</Button>
							</div>
						))}
					</div>
				</Panel>
			) : null}

			{deletedManifests.length > 0 ? (
				<Panel
					title={t("quarantineTitle")}
					badge={
						<span className="text-muted-foreground text-[11px]">
							{t("quarantineCount", { count: deletedManifests.length })}
						</span>
					}
					description={t("quarantineDesc")}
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
										<StatusPill tone="risk">{t("removedMark")}</StatusPill>
									</div>
									<div className="text-muted-foreground truncate text-[11px]">
										{source.configSummary.root ?? ""} · {t("cipherKept")}
									</div>
								</div>
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => purge(source)}
								>
									<Trash2 className="size-3.5" />
									{t("purgeFully")}
								</Button>
							</div>
						))}
					</div>
				</Panel>
			) : null}
		</div>
	);
}
