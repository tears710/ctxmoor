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
import { SourceBrowser, formatBytes } from "@/features/context/source-browser";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScanStrip,
	ScreenError,
	ScreenSkeleton,
	Switch,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/local-files")({
	component: LocalFilesScreen,
});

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
				if (node.kind === "dir" && filter !== "all" && visibleChildren.length === 0 && !selectable) {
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
									{node.children?.length ?? 0} 项
								</span>
							) : node.bytes !== null ? (
								<span className="text-muted-foreground shrink-0 text-[10.5px] tabular-nums">
									{formatBytes(node.bytes)}
								</span>
							) : null}
							{node.skip === "sensitive" ? (
								<StatusPill tone="attention">敏感 · 未读取</StatusPill>
							) : node.skip === "unsupported" ? (
								<StatusPill tone="neutral">不支持</StatusPill>
							) : node.skip === "depth" ? (
								<StatusPill tone="neutral">层级过深</StatusPill>
							) : node.kind === "dir" ? (
								<Switch
									label={`接入 ${node.name}`}
									checked={selected.has(node.path)}
									onChange={(checked) => onToggle(node.path, checked)}
								/>
							) : (
								<span className="text-muted-foreground shrink-0 text-[10.5px]">
									随目录接入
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
			setActionError("先勾选要加入的目录。");
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const paths = Array.from(selected);
			for (const [index, path] of paths.entries()) {
				const created = await createLocalSource({
					name: `本地扫描 · ${path.split("/").pop() || "目录"}`,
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
				eyebrow="接入 · 本地文件 · 自动扫描"
				title="本地文件接入"
				description="只读扫描常用目录的名称、大小与后缀，展示可接入的目录树。你只切换允许范围；文件正文只在你勾选并接入后才读取，敏感文件名与二进制内容一律跳过。"
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							disabled={scanning}
							onClick={() => void scan()}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "重新扫描"}
						</Button>
						<Button
							size="sm"
							disabled={busy || selected.size === 0}
							onClick={() => void connect()}
						>
							<FolderOpen className="size-3.5" />
							{busy ? "接入并同步中…" : `接入所选${selected.size > 0 ? ` (${selected.size})` : ""}`}
						</Button>
					</>
				}
			/>

			<Panel
				kicker="Auto discovery"
				title="本机目录扫描结果"
				description="扫描范围：桌面、文稿、下载。只解析目录结构与元数据，不打开文件正文，也不写回任何目录。"
				badge={<StatusPill tone="healthy">只读扫描</StatusPill>}
			>
				<ScanStrip
					className="border-t-0 pt-1"
					items={[
						{
							tone: "green",
							title: `${formatNumber(discovery.documents)} 个可接入文件`,
							sub: `${discovery.dirs} 个目录 · 扫描于 ${new Date(discovery.scannedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}`,
						},
						{
							tone: "cyan",
							title: "按目录加入",
							sub: "scope 自动生成，不手填路径",
						},
						{
							tone: "slate",
							title: `${discovery.skippedSensitive} 个敏感项已跳过`,
							sub: "密钥 / 隐藏文件 / 系统目录",
						},
						{
							tone: discovery.truncated ? "amber" : "green",
							title: discovery.truncated ? "结果已截断" : "0 个自动写回",
							sub: discovery.truncated
								? "超出扫描上限，可重新扫描"
								: "扫描器严格只读",
						},
					]}
				/>
			</Panel>

			<Panel
				kicker="Directory tree"
				title="可接入目录树"
				description="打开目录开关即纳入范围；子目录跟随父目录接入，单个文件不单独建源。"
				badge={<StatusPill tone="violet">人工只选范围</StatusPill>}
				action={
					<div className="bg-muted flex gap-0.5 rounded-md p-0.5">
						{(
							[
								["all", "全部"],
								["selectable", "可接入"],
								["skipped", "已跳过"],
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
					共 {dirs.length} 个目录可选；未勾选的目录不会被读取。
				</div>
			</Panel>

			<SourceBrowser
				kind="local_file"
				title="已加入的本地目录"
				description="同步只拉取文本内容与证据引用；暂停后临时授权不会再解析到该目录的新文档。"
				emptyTitle="还没有加入本地目录"
				emptyDescription="在上方目录树里打开要接入的目录开关，再点「接入所选」。"
				refreshToken={version}
			/>
		</div>
	);
}
