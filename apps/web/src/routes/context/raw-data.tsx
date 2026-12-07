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
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/raw-data")({
	component: RawDataScreen,
});

interface Row extends SourceDocumentDto {
	sourceName: string;
	sourceKind: string;
}

const LOCAL_ZH = {
	eyebrow: "我的资料 · 原始文件",
	title: "原始文件",
	description:
		"把接入后的文档从「顺着来源找」升级为「按数据找」：跨来源浏览、检索证据引用与派生实体。正文按需读取；来源移除后可彻底删除。",
	loading: "加载中…",
	refresh: "刷新",
	docsTotal: "文档总数",
	docsHint: "全部来源合计",
	storage: "占用",
	storageHint: "正文 + 元数据",
	source: "来源",
	noSources: "暂无来源",
	derived: "派生实体",
	derivedHint: "可从证据反查",
	listTitle: "跨来源文档",
	listDescription: "按来源与类型筛选；路径可检索，正文按需读取，不批量展开。",
	count: "{count} 条",
	searchPath: "搜索路径",
	allSources: "全部来源",
	allTypes: "全部类型",
	localFile: "本地文件",
	webSession: "网页登录态",
	colSource: "来源",
	colPath: "路径",
	colType: "类型 / 大小",
	colFetched: "抓取",
	colDerived: "派生",
	entityCount: "{count} 实体",
	emptyTitle: "还没有已接入的文档",
	emptyDescription: "先到「本地文件」或「来源加入」接入目录并同步。",
	detailTitle: "文档详情",
	l0: "L0 原文",
	hashLabel: "哈希",
	evidenceLabel: "证据引用",
	derivedLabel: "派生",
	entitiesCount: "{count} 个实体",
	preview: "正文预览",
	readBody: "读取正文",
	notLoaded: "正文未加载 · 点击「读取正文」按需读取",
	emptyDoc: "（空文档）",
	readOnlyNote:
		"删除与级联清理尚未开放；当前版本只读浏览，人工维护（origin=manual）的对象不会被重建删除。",
	pickTitle: "选择一篇文档",
	pickDescription: "从上方列表选择文档查看证据引用与派生实体。",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Assets · Raw files",
	title: "Raw files",
	description:
		"Browse ingested documents across sources instead of source by source: search evidence refs and derived entities. Bodies are read on demand; removing a source purges them.",
	loading: "Loading…",
	refresh: "Refresh",
	docsTotal: "Documents",
	docsHint: "Across all sources",
	storage: "Storage",
	storageHint: "Bodies + metadata",
	source: "Source",
	noSources: "No sources",
	derived: "Derived entities",
	derivedHint: "Look up from evidence",
	listTitle: "Documents across sources",
	listDescription:
		"Filter by source and type; paths are searchable and bodies load on demand.",
	count: "{count} rows",
	searchPath: "Search paths",
	allSources: "All sources",
	allTypes: "All types",
	localFile: "Local file",
	webSession: "Cookie",
	colSource: "Source",
	colPath: "Path",
	colType: "Type / size",
	colFetched: "Fetched",
	colDerived: "Derived",
	entityCount: "{count} entities",
	emptyTitle: "No ingested documents yet",
	emptyDescription: "Add a folder under Local files or Sources, then sync.",
	detailTitle: "Document detail",
	l0: "L0 body",
	hashLabel: "Hash",
	evidenceLabel: "Evidence ref",
	derivedLabel: "Derived",
	entitiesCount: "{count} entities",
	preview: "Body preview",
	readBody: "Read body",
	notLoaded: "Body not loaded · click “Read body” to fetch it",
	emptyDoc: "(empty document)",
	readOnlyNote:
		"Deletion and cascade cleanup are not open yet; this view is read-only and manually maintained (origin=manual) objects are never rebuilt or deleted.",
	pickTitle: "Pick a document",
	pickDescription:
		"Select a document above to inspect evidence refs and derived entities.",
};

function RawDataScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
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
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={loading}
						onClick={() => void load()}
					>
						<RefreshCw className="size-3.5" />
						{loading ? t("loading") : t("refresh")}
					</Button>
				}
			/>

			<div className="grid gap-3 sm:grid-cols-4">
				<StatCard
					label={t("docsTotal")}
					value={formatNumber(rows.length)}
					hint={t("docsHint")}
				/>
				<StatCard
					label={t("storage")}
					value={formatBytes(totalBytes)}
					hint={t("storageHint")}
				/>
				<StatCard
					label={t("source")}
					value={formatNumber(sources?.length ?? 0)}
					hint={
						sources
							?.map((source) => source.name)
							.slice(0, 2)
							.join(" · ") || t("noSources")
					}
				/>
				<StatCard
					label={t("derived")}
					value={formatNumber(
						entities.filter((entity) => entity.documentId).length,
					)}
					hint={t("derivedHint")}
				/>
			</div>

			<Panel
				kicker="Browse"
				title={t("listTitle")}
				description={t("listDescription")}
				badge={
					<StatusPill tone="syncing">
						{t("count", { count: visible.length })}
					</StatusPill>
				}
			>
				<div className="flex flex-wrap items-center gap-2">
					<label className="border-border text-muted-foreground flex min-w-[220px] flex-1 items-center gap-1.5 rounded border px-2 py-1 text-[11.5px]">
						<Search className="size-3.5" />
						<input
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder={t("searchPath")}
							className="text-foreground placeholder:text-muted-foreground focus-visible:ring-ring/35 w-full rounded-md bg-transparent outline-none focus-visible:ring-2"
						/>
					</label>
					<select
						value={sourceFilter}
						onChange={(event) => setSourceFilter(event.target.value)}
						className="border-border bg-background rounded border px-2 py-1 text-[11.5px]"
					>
						<option value="all">{t("allSources")}</option>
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
						<option value="all">{t("allTypes")}</option>
						<option value="local_file">{t("localFile")}</option>
						<option value="cookie_http">{t("webSession")}</option>
					</select>
				</div>

				{visible.length > 0 ? (
					<div className="mt-3 overflow-x-auto">
						<div className="min-w-[680px] text-[11.5px]">
							<div className="text-muted-foreground grid grid-cols-[1fr_1.6fr_0.8fr_0.7fr_0.7fr] gap-2 border-b py-1.5">
								<span>{t("colSource")}</span>
								<span>{t("colPath")}</span>
								<span>{t("colType")}</span>
								<span>{t("colFetched")}</span>
								<span>{t("colDerived")}</span>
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
									<span>
										{t("entityCount", { count: derived.get(row.id) ?? 0 })}
									</span>
								</button>
							))}
						</div>
					</div>
				) : (
					<ScreenEmpty
						className="mt-3"
						icon={<FileText />}
						title={t("emptyTitle")}
						description={t("emptyDescription")}
					/>
				)}
			</Panel>

			<Panel
				kicker="Evidence"
				title={t("detailTitle")}
				badge={
					selected ? <StatusPill tone="syncing">{t("l0")}</StatusPill> : null
				}
			>
				{selected ? (
					<div className="space-y-3">
						<div className="grid gap-1.5 text-[11.5px]">
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">{t("colSource")}</span>
								<span className="font-mono text-[10.5px]">
									{selected.sourceName} · {selected.sourceKind}
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">{t("colPath")}</span>
								<span className="max-w-[70%] truncate font-mono text-[10.5px]">
									{selected.path}
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">{t("hashLabel")}</span>
								<span className="font-mono text-[10.5px]">
									{selected.hash.slice(0, 24)}…
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">
									{t("evidenceLabel")}
								</span>
								<span className="font-mono text-[10.5px]">
									source:{selected.sourceId}/doc:{selected.hash.slice(0, 8)}
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">
									{t("derivedLabel")}
								</span>
								<span className="font-mono">
									{t("entitiesCount", { count: derived.get(selected.id) ?? 0 })}
								</span>
							</div>
						</div>

						<div>
							<div className="mb-1 flex items-center justify-between">
								<span className="text-muted-foreground text-[10.5px]">
									{t("preview")}
								</span>
								<Button
									variant="outline"
									size="sm"
									disabled={previewBusy}
									onClick={() => void openPreview(selected)}
								>
									{t("readBody")}
								</Button>
							</div>
							<pre className="border-border/70 bg-muted/30 max-h-[220px] overflow-auto rounded border p-2 font-mono text-[10.5px] leading-4 whitespace-pre-wrap">
								{preview[selected.id] === undefined
									? t("notLoaded")
									: preview[selected.id] || t("emptyDoc")}
							</pre>
						</div>

						<p className="text-muted-foreground text-[10.5px] leading-4">
							{t("readOnlyNote")}
						</p>
					</div>
				) : (
					<ScreenEmpty
						icon={<Database />}
						title={t("pickTitle")}
						description={t("pickDescription")}
					/>
				)}
			</Panel>
		</div>
	);
}
