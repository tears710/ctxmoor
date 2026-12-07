import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import {
	ChevronRight,
	FileText,
	Folder,
	FolderOpen,
	RefreshCw,
	ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	createLocalSource,
	discoverLocalTree,
	type LocalDiscovery,
	type LocalTreeNode,
	syncSource,
} from "@/features/context/daemon-client";
import { formatBytes, SourceBrowser } from "@/features/context/source-browser";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScanStrip,
	ScreenError,
	ScreenSkeleton,
	Switch,
} from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/local-files")({
	component: LocalFilesScreen,
});

const LOCAL_ZH = {
	items: "{count} 项",
	sensitive: "敏感 · 未读取",
	unsupported: "不支持",
	tooDeep: "层级过深",
	connectDir: "接入 {name}",
	followDir: "随目录接入",
	selectFirst: "先勾选要加入的目录。",
	scanName: "本地扫描 · {name}",
	scanNameFallback: "目录",
	eyebrow: "接入 · 本地文件 · 自动扫描",
	title: "本地文件接入",
	description:
		"只读扫描常用目录的名称、大小与后缀，展示可接入的目录树。你只切换允许范围；文件正文只在你勾选并接入后才读取，敏感文件名与二进制内容一律跳过。",
	scanning: "扫描中…",
	rescan: "重新扫描",
	connecting: "接入并同步中…",
	connectSelected: "接入所选{count}",
	scanResultTitle: "本机目录扫描结果",
	scanResultDescription:
		"扫描范围：桌面、文稿、下载。只解析目录结构与元数据，不打开文件正文，也不写回任何目录。",
	readOnlyScan: "只读扫描",
	filesIngestable: "{count} 个可接入文件",
	dirsScanned: "{count} 个目录 · 扫描于 {time}",
	byFolder: "按目录加入",
	scopeAuto: "scope 自动生成，不手填路径",
	sensitiveSkipped: "{count} 个敏感项已跳过",
	sensitiveHint: "密钥 / 隐藏文件 / 系统目录",
	truncated: "结果已截断",
	noWriteback: "0 个自动写回",
	truncatedHint: "超出扫描上限，可重新扫描",
	strictReadOnly: "扫描器严格只读",
	treeTitle: "可接入目录树",
	treeDescription:
		"打开目录开关即纳入范围；子目录跟随父目录接入，单个文件不单独建源。",
	manualScope: "人工只选范围",
	filterAll: "全部",
	filterSelectable: "可接入",
	filterSkipped: "已跳过",
	dirsAvailable: "共 {count} 个目录可选；未勾选的目录不会被读取。",
	joinedTitle: "已加入的本地目录",
	joinedDescription:
		"同步只拉取文本内容与证据引用；暂停后临时授权不会再解析到该目录的新文档。",
	joinedEmptyTitle: "还没有加入本地目录",
	joinedEmptyDescription:
		"在上方目录树里打开要接入的目录开关，再点「接入所选」。",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	items: "{count} items",
	sensitive: "Sensitive · not read",
	unsupported: "Unsupported",
	tooDeep: "Too deep",
	connectDir: "Add {name}",
	followDir: "Follows folder",
	selectFirst: "Select the folders to add first.",
	scanName: "Local scan · {name}",
	scanNameFallback: "folder",
	eyebrow: "Access · Local files · Auto scan",
	title: "Local files",
	description:
		"Read-only scan of names, sizes and extensions in common folders. You only pick the scope; bodies are read only after you select and add a folder, and sensitive names or binary content are skipped.",
	scanning: "Scanning…",
	rescan: "Scan again",
	connecting: "Adding and syncing…",
	connectSelected: "Add selected{count}",
	scanResultTitle: "Folder scan results",
	scanResultDescription:
		"Scans Desktop, Documents and Downloads for structure and metadata only. File bodies are not opened and nothing is written back.",
	readOnlyScan: "Read-only scan",
	filesIngestable: "{count} files can be added",
	dirsScanned: "{count} folders · scanned at {time}",
	byFolder: "Add by folder",
	scopeAuto: "Scopes are generated; no manual paths",
	sensitiveSkipped: "{count} sensitive items skipped",
	sensitiveHint: "Keys / hidden files / system folders",
	truncated: "Results truncated",
	noWriteback: "0 automatic writes",
	truncatedHint: "Scan limit reached; scan again for more",
	strictReadOnly: "The scanner is strictly read-only",
	treeTitle: "Folders you can add",
	treeDescription:
		"Turn on a folder to include it; subfolders follow. Individual files are not separate sources.",
	manualScope: "You pick the scope",
	filterAll: "All",
	filterSelectable: "Addable",
	filterSkipped: "Skipped",
	dirsAvailable: "{count} folders available; unchecked folders are never read.",
	joinedTitle: "Added local folders",
	joinedDescription:
		"Sync only pulls text and evidence refs; after pausing, temporary grants no longer parse new documents there.",
	joinedEmptyTitle: "No local folders added yet",
	joinedEmptyDescription:
		"Turn on a folder in the tree above, then click “Add selected”.",
};

type TreeFilter = "all" | "selectable" | "skipped";

function slugScope(path: string, index: number): string {
	const slug = path
		.split(/[\\/]/)
		.pop()
		?.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return `source:local:${slug || `files-${index}`}`.slice(0, 80);
}

function collectDirs(nodes: LocalTreeNode[]): LocalTreeNode[] {
	const out: LocalTreeNode[] = [];
	const walk = (items: LocalTreeNode[]) => {
		for (const node of items) {
			if (node.kind === "dir" && node.skip !== "depth") {
				out.push(node);
				if (node.children) walk(node.children);
			}
		}
	};
	walk(nodes);
	return out;
}

function matchesFilter(node: LocalTreeNode, filter: TreeFilter): boolean {
	if (filter === "all") return true;
	if (filter === "selectable") return node.ingestable;
	return node.skip === "sensitive" || node.skip === "unsupported";
}

function TreeRows({
	nodes,
	depth,
	filter,
	selected,
	onToggle,
}: {
	nodes: LocalTreeNode[];
	depth: number;
	filter: TreeFilter;
	selected: Set<string>;
	onToggle: (path: string, checked: boolean) => void;
}) {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	return (
		<>
			{nodes.map((node) => {
				const selectable = node.kind === "dir" && node.ingestable;
				const visibleChildren =
					node.children?.filter((child) => matchesFilter(child, filter)) ?? [];
				const visible = matchesFilter(node, filter);
				if (!visible) {
					return null;
				}
				if (
					node.kind === "dir" &&
					filter !== "all" &&
					visibleChildren.length === 0 &&
					!selectable
				) {
					return null;
				}
				return (
					<div key={node.path}>
						<div
							className={cn(
								"flex items-center gap-2 rounded-md px-2 py-[5px] text-[12px]",
								selected.has(node.path) ? "bg-muted/70" : "hover:bg-muted/40",
							)}
							style={{ paddingLeft: 8 + depth * 14 }}
						>
							{node.kind === "dir" ? (
								<Folder className="text-muted-foreground size-3.5 shrink-0" />
							) : node.skip === "sensitive" ? (
								<ShieldAlert className="size-3.5 shrink-0 text-amber-500" />
							) : (
								<FileText className="text-muted-foreground size-3.5 shrink-0" />
							)}
							<span className="min-w-0 flex-1 truncate">{node.name}</span>
							{node.kind === "dir" ? (
								<span className="text-muted-foreground shrink-0 text-[10.5px]">
									{t("items", { count: node.children?.length ?? 0 })}
								</span>
							) : node.bytes !== null ? (
								<span className="text-muted-foreground shrink-0 text-[10.5px] tabular-nums">
									{formatBytes(node.bytes)}
								</span>
							) : null}
							{node.skip === "sensitive" ? (
								<StatusPill tone="attention">{t("sensitive")}</StatusPill>
							) : node.skip === "unsupported" ? (
								<StatusPill tone="neutral">{t("unsupported")}</StatusPill>
							) : node.skip === "depth" ? (
								<StatusPill tone="neutral">{t("tooDeep")}</StatusPill>
							) : node.kind === "dir" ? (
								<Switch
									label={t("connectDir", { name: node.name })}
									checked={selected.has(node.path)}
									onChange={(checked) => onToggle(node.path, checked)}
								/>
							) : (
								<span className="text-muted-foreground shrink-0 text-[10.5px]">
									{t("followDir")}
								</span>
							)}
						</div>
						{visibleChildren.length > 0 ? (
							<TreeRows
								nodes={visibleChildren}
								depth={depth + 1}
								filter={filter}
								selected={selected}
								onToggle={onToggle}
							/>
						) : null}
					</div>
				);
			})}
		</>
	);
}

function LocalFilesScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const [discovery, setDiscovery] = useState<LocalDiscovery | null>(null);
	const [error, setError] = useState<Error | null>(null);
	const [scanning, setScanning] = useState(false);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [filter, setFilter] = useState<TreeFilter>("all");
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [version, setVersion] = useState(0);

	const scan = useCallback(async () => {
		setScanning(true);
		setError(null);
		try {
			setDiscovery(await discoverLocalTree());
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		} finally {
			setScanning(false);
		}
	}, []);

	useEffect(() => {
		void scan();
	}, [scan]);

	const toggle = (path: string, checked: boolean) => {
		setSelected((current) => {
			const next = new Set(current);
			if (checked) next.add(path);
			else next.delete(path);
			return next;
		});
	};

	const connect = async () => {
		if (!discovery || selected.size === 0) {
			setActionError(t("selectFirst"));
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const paths = Array.from(selected);
			for (const [index, path] of paths.entries()) {
				const created = await createLocalSource({
					name: t("scanName", {
						name: path.split("/").pop() || t("scanNameFallback"),
					}),
					path,
					scopes: [slugScope(path, index)],
				});
				await syncSource(created.id);
			}
			setSelected(new Set());
			setVersion((current) => current + 1);
			await scan();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const dirs = useMemo(
		() => (discovery ? collectDirs(discovery.nodes) : []),
		[discovery],
	);

	if (!discovery && !error) {
		return <ScreenSkeleton stats={3} rows={2} />;
	}
	if (error) {
		return <ScreenError error={error} onRetry={() => void scan()} />;
	}
	if (!discovery) {
		return null;
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="cyan"
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							disabled={scanning}
							onClick={() => void scan()}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? t("scanning") : t("rescan")}
						</Button>
						<Button
							size="sm"
							disabled={busy || selected.size === 0}
							onClick={() => void connect()}
						>
							<FolderOpen className="size-3.5" />
							{busy
								? t("connecting")
								: t("connectSelected", {
										count: selected.size > 0 ? ` (${selected.size})` : "",
									})}
						</Button>
					</>
				}
			/>

			<Panel
				kicker="Auto discovery"
				title={t("scanResultTitle")}
				description={t("scanResultDescription")}
				badge={<StatusPill tone="healthy">{t("readOnlyScan")}</StatusPill>}
			>
				<ScanStrip
					className="border-t-0 pt-1"
					items={[
						{
							tone: "green",
							title: t("filesIngestable", {
								count: formatNumber(discovery.documents),
							}),
							sub: t("dirsScanned", {
								count: discovery.dirs,
								time: new Date(discovery.scannedAt).toLocaleTimeString(
									undefined,
									{
										hour: "2-digit",
										minute: "2-digit",
										hour12: false,
									},
								),
							}),
						},
						{
							tone: "cyan",
							title: t("byFolder"),
							sub: t("scopeAuto"),
						},
						{
							tone: "slate",
							title: t("sensitiveSkipped", {
								count: discovery.skippedSensitive,
							}),
							sub: t("sensitiveHint"),
						},
						{
							tone: discovery.truncated ? "amber" : "green",
							title: discovery.truncated ? t("truncated") : t("noWriteback"),
							sub: discovery.truncated
								? t("truncatedHint")
								: t("strictReadOnly"),
						},
					]}
				/>
			</Panel>

			<Panel
				kicker="Directory tree"
				title={t("treeTitle")}
				description={t("treeDescription")}
				badge={<StatusPill tone="violet">{t("manualScope")}</StatusPill>}
				action={
					<div className="bg-muted flex gap-0.5 rounded-md p-0.5">
						{(
							[
								["all", t("filterAll")],
								["selectable", t("filterSelectable")],
								["skipped", t("filterSkipped")],
							] as Array<[TreeFilter, string]>
						).map(([value, label]) => (
							<button
								key={value}
								type="button"
								onClick={() => setFilter(value)}
								className={cn(
									"rounded px-2 py-0.5 text-[11px]",
									filter === value
										? "bg-background text-foreground font-medium shadow-[var(--surface-shadow)]"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								{label}
							</button>
						))}
					</div>
				}
			>
				{actionError ? (
					<p className="text-destructive mb-2 text-[12px]">{actionError}</p>
				) : null}
				<div className="border-border/70 overflow-hidden rounded-md border">
					<TreeRows
						nodes={discovery.nodes}
						depth={0}
						filter={filter}
						selected={selected}
						onToggle={toggle}
					/>
				</div>
				<div className="text-muted-foreground mt-2 flex items-center gap-1.5 text-[11px]">
					<ChevronRight className="size-3" />
					{t("dirsAvailable", { count: dirs.length })}
				</div>
			</Panel>

			<SourceBrowser
				kind="local_file"
				title={t("joinedTitle")}
				description={t("joinedDescription")}
				emptyTitle={t("joinedEmptyTitle")}
				emptyDescription={t("joinedEmptyDescription")}
				refreshToken={version}
			/>
		</div>
	);
}
