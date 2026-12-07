import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { FileText, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	fetchOntologyStats,
	fetchOntologyTerms,
	type OntologyEntity,
	type OntologyStats,
	type OntologyTerm,
	rebuildOntology,
	searchOntology,
} from "@/features/context/daemon-client";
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
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/memory")({
	component: MemoryScreen,
});

type KindFilter = "all" | "entity" | "relation";

const LOCAL_ZH = {
	eyebrow: "我的资料 · 词条",
	title: "词条整理",
	description:
		"整理出的人物、主题与关系词条。可以随时全部重新整理，不会改动原始文件；这里只读展示词表和覆盖范围。",
	rebuilding: "重建中…",
	rebuild: "全量重建",
	activeTerms: "活跃词条",
	activeTermsHint: "实体词 + 关系词",
	entityTerms: "实体词",
	entityTermsHint: "抽取自来源文档",
	relationTerms: "关系词",
	relationTermsHint: "谓词与关系类型",
	coverage: "覆盖范围",
	coverageUnit: "个范围",
	coverageHint: "已扫 {count} 篇文档",
	listTitle: "词条列表",
	listCount: "{count} 条",
	filterAll: "全部",
	filterEntity: "实体",
	filterRelation: "关系",
	searchPlaceholder: "搜索词条名、标签或描述",
	entityCount: "{count} 实体",
	noMatch: "没有匹配的词条。",
	selectTerm: "选择词条",
	entityWord: "实体词",
	relationWord: "关系词",
	termName: "词条名",
	lastUpdated: "最近更新",
	extractedEntities: "已抽实体",
	extractedCount: "{count} 条",
	descriptionLabel: "描述",
	noDescription: "该词条暂无描述。",
	coverageLabel: "覆盖范围",
	global: "全域",
	evidenceChain: "证据链",
	evidenceNote:
		"词条由 L1 文档确定性抽取，聚合证据随实体记录保存；此处不展示 L0 原文。",
	emptyTitle: "尚未生成词条",
	emptyDescription: "加入来源并同步后，点「全部重新整理」生成词条。",
	rebuildTitle: "重建与取代",
	rebuildDescription:
		"词条可以全部重新整理，不修改原始文件；新结果覆盖旧词条，不删除来源文档。",
	l0: "L0 原文",
	l0Note: "接入即冻结，重建不影响原文与元数据。",
	l1: "L1 本体",
	l1Note: "{entities} 实体 · {relations} 关系。",
	l3: "L3 词条",
	l3Note: "{terms} 条，覆盖 {scopes} 个范围。",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Assets · Terms",
	title: "Entry cleanup",
	description:
		"People, topics and relation terms derived from sources. You can rebuild everything at any time without touching raw files; this view is read-only.",
	rebuilding: "Rebuilding…",
	rebuild: "Rebuild all",
	activeTerms: "Active terms",
	activeTermsHint: "Entity + relation terms",
	entityTerms: "Entity terms",
	entityTermsHint: "Extracted from source documents",
	relationTerms: "Relation terms",
	relationTermsHint: "Predicates and relation types",
	coverage: "Coverage",
	coverageUnit: "scopes",
	coverageHint: "{count} documents scanned",
	listTitle: "Terms",
	listCount: "{count} rows",
	filterAll: "All",
	filterEntity: "Entity",
	filterRelation: "Relation",
	searchPlaceholder: "Search term, tag or description",
	entityCount: "{count} entities",
	noMatch: "No matching terms.",
	selectTerm: "Select a term",
	entityWord: "Entity term",
	relationWord: "Relation term",
	termName: "Term",
	lastUpdated: "Last updated",
	extractedEntities: "Extracted entities",
	extractedCount: "{count} rows",
	descriptionLabel: "Description",
	noDescription: "This term has no description yet.",
	coverageLabel: "Coverage",
	global: "Global",
	evidenceChain: "Evidence chain",
	evidenceNote:
		"Terms are extracted deterministically from L1 documents; aggregated evidence lives on entity records and raw L0 bodies are not shown here.",
	emptyTitle: "No terms yet",
	emptyDescription:
		"Add and sync a source, then click “Rebuild all” to generate terms.",
	rebuildTitle: "Rebuild and replace",
	rebuildDescription:
		"Terms can be rebuilt without touching raw files; new results replace old terms and source documents are never deleted.",
	l0: "L0 raw",
	l0Note:
		"Frozen on ingest; rebuilding does not affect raw bodies or metadata.",
	l1: "L1 ontology",
	l1Note: "{entities} entities · {relations} relations.",
	l3: "L3 terms",
	l3Note: "{terms} rows across {scopes} scopes.",
};

function MemoryScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const [terms, setTerms] = useState<OntologyTerm[] | null>(null);
	const [entities, setEntities] = useState<OntologyEntity[]>([]);
	const [stats, setStats] = useState<OntologyStats | null>(null);
	const [error, setError] = useState<Error | null>(null);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [filter, setFilter] = useState<KindFilter>("all");
	const [query, setQuery] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const [nextTerms, nextEntities, nextStats] = await Promise.all([
				fetchOntologyTerms(),
				searchOntology({ limit: 200 }),
				fetchOntologyStats(),
			]);
			setTerms(nextTerms);
			setEntities(nextEntities);
			setStats(nextStats);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const rebuild = async () => {
		setBusy(true);
		setActionError(null);
		try {
			await rebuildOntology();
			await load();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const typeCounts = useMemo(() => {
		const map = new Map<string, number>();
		for (const entity of entities) {
			map.set(entity.type, (map.get(entity.type) ?? 0) + 1);
		}
		return map;
	}, [entities]);

	const visible = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return (terms ?? []).filter((term) => {
			if (filter !== "all" && term.kind !== filter) return false;
			if (!needle) return true;
			return `${term.name} ${term.label ?? ""} ${term.description ?? ""}`
				.toLowerCase()
				.includes(needle);
		});
	}, [filter, query, terms]);

	const selected =
		visible.find((term) => term.id === selectedId) ?? visible[0] ?? null;
	const entityTerms = (terms ?? []).filter((term) => term.kind === "entity");
	const relationTerms = (terms ?? []).filter(
		(term) => term.kind === "relation",
	);
	const scopeSet = new Set((terms ?? []).flatMap((term) => term.scopes));

	if (!terms && !error) {
		return <ScreenSkeleton stats={4} rows={1} />;
	}
	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="violet"
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() => void rebuild()}
					>
						<RefreshCw className="size-3.5" />
						{busy ? t("rebuilding") : t("rebuild")}
					</Button>
				}
			/>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			<div className="grid gap-3 sm:grid-cols-4">
				<StatCard
					label={t("activeTerms")}
					value={formatNumber(terms?.length ?? 0)}
					hint={t("activeTermsHint")}
				/>
				<StatCard
					label={t("entityTerms")}
					value={formatNumber(entityTerms.length)}
					hint={t("entityTermsHint")}
				/>
				<StatCard
					label={t("relationTerms")}
					value={formatNumber(relationTerms.length)}
					hint={t("relationTermsHint")}
				/>
				<StatCard
					label={t("coverage")}
					value={formatNumber(scopeSet.size)}
					unit={t("coverageUnit")}
					hint={t("coverageHint", {
						count: formatNumber(stats?.documentsScanned ?? 0),
					})}
				/>
			</div>

			<div className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
				<Panel
					kicker="Terms"
					title={t("listTitle")}
					badge={
						<StatusPill tone="violet">
							{t("listCount", { count: visible.length })}
						</StatusPill>
					}
					action={
						<div className="flex items-center gap-1.5">
							{(["all", "entity", "relation"] as const).map((kind) => (
								<button
									key={kind}
									type="button"
									onClick={() => setFilter(kind)}
									className={cn(
										"rounded border px-1.5 py-0.5 text-[10.5px]",
										filter === kind
											? "border-foreground/30 bg-foreground/10 font-medium"
											: "border-border text-muted-foreground",
									)}
								>
									{kind === "all"
										? t("filterAll")
										: kind === "entity"
											? t("filterEntity")
											: t("filterRelation")}
								</button>
							))}
						</div>
					}
				>
					<label className="border-border text-muted-foreground flex items-center gap-1.5 rounded border px-2 py-1 text-[11.5px]">
						<Search className="size-3.5" />
						<input
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder={t("searchPlaceholder")}
							className="text-foreground placeholder:text-muted-foreground focus-visible:ring-ring/35 w-full rounded-md bg-transparent outline-none focus-visible:ring-2"
						/>
					</label>
					<div className="divide-border/70 mt-2 max-h-[420px] divide-y overflow-y-auto">
						{visible.map((term) => (
							<button
								key={term.id}
								type="button"
								onClick={() => setSelectedId(term.id)}
								className={cn(
									"flex w-full items-center gap-2 py-2 text-left",
									selected?.id === term.id
										? "text-foreground"
										: "text-muted-foreground",
								)}
							>
								<span
									className={cn(
										"size-1.5 shrink-0 rounded-full",
										term.kind === "entity" ? "bg-emerald-500" : "bg-cyan-500",
									)}
								/>
								<span className="min-w-0 flex-1">
									<span className="block truncate text-[12px] font-medium">
										{term.label ?? term.name}
									</span>
									<span className="text-muted-foreground block truncate font-mono text-[10.5px]">
										{term.kind === "entity"
											? t("entityWord")
											: t("relationWord")}{" "}
										· {term.name}
									</span>
								</span>
								<span className="text-muted-foreground text-[10.5px]">
									{term.kind === "entity"
										? t("entityCount", {
												count: typeCounts.get(term.name) ?? 0,
											})
										: `${term.scopes.length} scope`}
								</span>
							</button>
						))}
						{visible.length === 0 ? (
							<p className="text-muted-foreground py-6 text-center text-[11.5px]">
								{t("noMatch")}
							</p>
						) : null}
					</div>
				</Panel>

				<Panel
					kicker="Term detail"
					title={selected ? (selected.label ?? selected.name) : t("selectTerm")}
					badge={
						selected ? (
							<StatusPill
								tone={selected.kind === "entity" ? "healthy" : "syncing"}
							>
								{selected.kind === "entity"
									? t("entityWord")
									: t("relationWord")}
							</StatusPill>
						) : null
					}
				>
					{selected ? (
						<div className="space-y-3">
							<div className="grid gap-1.5 text-[11.5px]">
								<div className="flex items-center justify-between gap-2">
									<span className="text-muted-foreground">{t("termName")}</span>
									<span className="font-mono">{selected.name}</span>
								</div>
								<div className="flex items-center justify-between gap-2">
									<span className="text-muted-foreground">
										{t("lastUpdated")}
									</span>
									<span className="font-mono text-[10.5px]">
										{new Date(selected.updatedAt).toLocaleString()}
									</span>
								</div>
								{selected.kind === "entity" ? (
									<div className="flex items-center justify-between gap-2">
										<span className="text-muted-foreground">
											{t("extractedEntities")}
										</span>
										<span className="font-mono">
											{t("extractedCount", {
												count: formatNumber(typeCounts.get(selected.name) ?? 0),
											})}
										</span>
									</div>
								) : null}
							</div>

							<div>
								<div className="text-muted-foreground text-[10.5px]">
									{t("descriptionLabel")}
								</div>
								<p className="mt-1 text-[11.5px] leading-5">
									{selected.description || t("noDescription")}
								</p>
							</div>

							<div>
								<div className="text-muted-foreground text-[10.5px]">
									{t("coverageLabel")}
								</div>
								<div className="mt-1 flex flex-wrap gap-1">
									{selected.scopes.length > 0 ? (
										selected.scopes.map((scope) => (
											<ScopeChip key={scope}>{scope}</ScopeChip>
										))
									) : (
										<span className="text-muted-foreground text-[11px]">
											{t("global")}
										</span>
									)}
								</div>
							</div>

							<div className="border-border/70 border-t pt-2">
								<div className="text-muted-foreground mb-1 text-[10.5px]">
									{t("evidenceChain")}
								</div>
								<p className="text-muted-foreground text-[11px] leading-5">
									{t("evidenceNote")}
								</p>
							</div>
						</div>
					) : (
						<ScreenEmpty
							icon={<FileText />}
							title={t("emptyTitle")}
							description={t("emptyDescription")}
						/>
					)}
				</Panel>
			</div>

			<Panel
				kicker="Rebuild policy"
				title={t("rebuildTitle")}
				description={t("rebuildDescription")}
			>
				<div className="grid gap-2 text-[11.5px] sm:grid-cols-3">
					<div className="border-border/70 rounded border p-2">
						<div className="font-medium">{t("l0")}</div>
						<p className="text-muted-foreground mt-0.5 text-[10.5px]">
							{t("l0Note")}
						</p>
					</div>
					<div className="border-border/70 rounded border p-2">
						<div className="font-medium">{t("l1")}</div>
						<p className="text-muted-foreground mt-0.5 text-[10.5px]">
							{t("l1Note", {
								entities: formatNumber(stats?.entities ?? 0),
								relations: formatNumber(stats?.relations ?? 0),
							})}
						</p>
					</div>
					<div className="border-border/70 rounded border p-2">
						<div className="font-medium">{t("l3")}</div>
						<p className="text-muted-foreground mt-0.5 text-[10.5px]">
							{t("l3Note", {
								terms: formatNumber(terms?.length ?? 0),
								scopes: scopeSet.size,
							})}
						</p>
					</div>
				</div>
			</Panel>
		</div>
	);
}
