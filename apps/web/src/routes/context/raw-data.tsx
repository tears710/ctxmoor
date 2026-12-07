import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { Database, FileText, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	fetchSourceDocuments,
	fetchSources,
	type OntologyEntity,
	type SourceDocumentDto,
	type SourceDto,
	searchOntology,
} from "@/features/context/daemon-client";
import { formatBytes } from "@/features/context/source-browser";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScopeChip,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/raw-data")({
	component: RawDataScreen,
});

interface Row extends SourceDocumentDto {
	sourceName: string;
	sourceKind: string;
}

function RawDataScreen() {
	const [sources, setSources] = useState<SourceDto[] | null>(null);
	const [rows, setRows] = useState<Row[]>([]);
	const [entities, setEntities] = useState<OntologyEntity[]>([]);
	const [error, setError] = useState<Error | null>(null);
	const [loading, setLoading] = useState(true);
	const [sourceFilter, setSourceFilter] = useState("all");
	const [kindFilter, setKindFilter] = useState("all");
	const [query, setQuery] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [preview, setPreview] = useState<Record<string, string>>({});
	const [previewBusy, setPreviewBusy] = useState(false);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [nextSources, nextEntities] = await Promise.all([
				fetchSources(),
				searchOntology({ limit: 200 }).catch(() => []),
			]);
			const documents = await Promise.all(
				nextSources.map(async (source) => {
					try {
						const docs = await fetchSourceDocuments(source.id);
						return docs.map((doc) => ({
							...doc,
							sourceName: source.name,
							sourceKind: source.kind,
						}));
					} catch {
						return [];
					}
				}),
			);
			setSources(nextSources);
			setEntities(nextEntities);
			setRows(
				documents
					.flat()
					.sort((left, right) => right.fetchedAt - left.fetchedAt),
			);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const derived = useMemo(() => {
		const map = new Map<string, number>();
		for (const entity of entities) {
			if (!entity.documentId) continue;
			map.set(entity.documentId, (map.get(entity.documentId) ?? 0) + 1);
		}
		return map;
	}, [entities]);

	const visible = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return rows.filter((row) => {
			if (sourceFilter !== "all" && row.sourceId !== sourceFilter) return false;
			if (kindFilter !== "all" && row.sourceKind !== kindFilter) return false;
			if (!needle) return true;
			return row.path.toLowerCase().includes(needle);
		});
	}, [kindFilter, query, rows, sourceFilter]);

	const selected =
		visible.find((row) => row.id === selectedId) ?? visible[0] ?? null;

	const openPreview = async (row: Row) => {
		if (preview[row.id] !== undefined) return;
		setPreviewBusy(true);
		try {
			const docs = await fetchSourceDocuments(row.sourceId, true);
			const doc = docs.find((item) => item.id === row.id);
			setPreview((current) => ({ ...current, [row.id]: doc?.content ?? "" }));
		} catch {
			setPreview((current) => ({ ...current, [row.id]: "" }));
		} finally {
			setPreviewBusy(false);
		}
	};

	const totalBytes = rows.reduce((sum, row) => sum + row.bytes, 0);

	if (loading && sources === null) {
		return <ScreenSkeleton stats={4} rows={1} />;
	}
	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="cyan"
				eyebrow="我的资料 · 原始文件"
				title="原始文件"
				description="把接入后的文档从「顺着来源找」升级为「按数据找」：跨来源浏览、检索证据引用与派生实体。正文按需读取；来源移除后可彻底删除。"
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={loading}
						onClick={() => void load()}
					>
						<RefreshCw className="size-3.5" />
						{loading ? "加载中…" : "刷新"}
					</Button>
				}
			/>

			<div className="grid gap-3 sm:grid-cols-4">
				<StatCard
					label="文档总数"
					value={formatNumber(rows.length)}
					hint="全部来源合计"
				/>
				<StatCard
					label="占用"
					value={formatBytes(totalBytes)}
					hint="正文 + 元数据"
				/>
				<StatCard
					label="来源"
					value={formatNumber(sources?.length ?? 0)}
					hint={
						sources
							?.map((source) => source.name)
							.slice(0, 2)
							.join(" · ") || "暂无来源"
					}
				/>
				<StatCard
					label="派生实体"
					value={formatNumber(
						entities.filter((entity) => entity.documentId).length,
					)}
					hint="可从证据反查"
				/>
			</div>

			<Panel
				kicker="Browse"
				title="跨来源文档"
				description="按来源与类型筛选；路径可检索，正文按需读取，不批量展开。"
				badge={<StatusPill tone="syncing">{visible.length} 条</StatusPill>}
			>
				<div className="flex flex-wrap items-center gap-2">
					<label className="border-border text-muted-foreground flex min-w-[220px] flex-1 items-center gap-1.5 rounded border px-2 py-1 text-[11.5px]">
						<Search className="size-3.5" />
						<input
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder="搜索路径"
							className="text-foreground placeholder:text-muted-foreground focus-visible:ring-ring/35 w-full rounded-md bg-transparent outline-none focus-visible:ring-2"
						/>
					</label>
					<select
						value={sourceFilter}
						onChange={(event) => setSourceFilter(event.target.value)}
						className="border-border bg-background rounded border px-2 py-1 text-[11.5px]"
					>
						<option value="all">全部来源</option>
						{(sources ?? []).map((source) => (
							<option key={source.id} value={source.id}>
								{source.name}
							</option>
						))}
					</select>
					<select
						value={kindFilter}
						onChange={(event) => setKindFilter(event.target.value)}
						className="border-border bg-background rounded border px-2 py-1 text-[11.5px]"
					>
						<option value="all">全部类型</option>
						<option value="local_file">本地文件</option>
						<option value="cookie_http">Cookie</option>
					</select>
				</div>

				{visible.length > 0 ? (
					<div className="mt-3 overflow-x-auto">
						<div className="min-w-[680px] text-[11.5px]">
							<div className="text-muted-foreground grid grid-cols-[1fr_1.6fr_0.8fr_0.7fr_0.7fr] gap-2 border-b py-1.5">
								<span>来源</span>
								<span>路径</span>
								<span>类型 / 大小</span>
								<span>抓取</span>
								<span>派生</span>
							</div>
							{visible.map((row) => (
								<button
									key={row.id}
									type="button"
									onClick={() => setSelectedId(row.id)}
									className={cn(
										"grid w-full grid-cols-[1fr_1.6fr_0.8fr_0.7fr_0.7fr] items-center gap-2 rounded py-1.5 text-left",
										selected?.id === row.id
											? "bg-foreground/[0.05] text-foreground"
											: "text-muted-foreground hover:bg-muted/40",
									)}
								>
									<span className="truncate font-medium">{row.sourceName}</span>
									<span className="truncate font-mono text-[10.5px]">
										{row.path}
									</span>
									<span className="text-muted-foreground truncate">
										{(row.mime ?? "text").split(";")[0]} ·{" "}
										{formatBytes(row.bytes)}
									</span>
									<span className="whitespace-nowrap">
										{new Date(row.fetchedAt).toLocaleString()}
									</span>
									<span>{derived.get(row.id) ?? 0} 实体</span>
								</button>
							))}
						</div>
					</div>
				) : (
					<ScreenEmpty
						className="mt-3"
						icon={<FileText />}
						title="还没有已接入的文档"
						description="先到「本地文件」或「来源加入」接入目录并同步。"
					/>
				)}
			</Panel>

			<Panel
				kicker="Evidence"
				title="文档详情"
				badge={
					selected ? <StatusPill tone="syncing">L0 原文</StatusPill> : null
				}
			>
				{selected ? (
					<div className="space-y-3">
						<div className="grid gap-1.5 text-[11.5px]">
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">来源</span>
								<span className="font-mono text-[10.5px]">
									{selected.sourceName} · {selected.sourceKind}
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">路径</span>
								<span className="max-w-[70%] truncate font-mono text-[10.5px]">
									{selected.path}
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">哈希</span>
								<span className="font-mono text-[10.5px]">
									{selected.hash.slice(0, 24)}…
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">证据引用</span>
								<span className="font-mono text-[10.5px]">
									source:{selected.sourceId}/doc:{selected.hash.slice(0, 8)}
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">派生</span>
								<span className="font-mono">
									{derived.get(selected.id) ?? 0} 个实体
								</span>
							</div>
						</div>

						<div>
							<div className="mb-1 flex items-center justify-between">
								<span className="text-muted-foreground text-[10.5px]">
									正文预览
								</span>
								<Button
									variant="outline"
									size="sm"
									disabled={previewBusy}
									onClick={() => void openPreview(selected)}
								>
									读取正文
								</Button>
							</div>
							<pre className="border-border/70 bg-muted/30 max-h-[220px] overflow-auto rounded border p-2 font-mono text-[10.5px] leading-4 whitespace-pre-wrap">
								{preview[selected.id] === undefined
									? "正文未加载 · 点击「读取正文」按需读取"
									: preview[selected.id] || "（空文档）"}
							</pre>
						</div>

						<p className="text-muted-foreground text-[10.5px] leading-4">
							删除与级联清理尚未开放；当前版本只读浏览，人工维护（origin=manual）的对象不会被重建删除。
						</p>
					</div>
				) : (
					<ScreenEmpty
						icon={<Database />}
						title="选择一篇文档"
						description="从上方列表选择文档查看证据引用与派生实体。"
					/>
				)}
			</Panel>
		</div>
	);
}
