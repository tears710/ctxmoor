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

export const Route = createFileRoute("/context/memory")({
	component: MemoryScreen,
});

type KindFilter = "all" | "entity" | "relation";

function MemoryScreen() {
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
				eyebrow="我的资料 · 词条"
				title="词条整理"
				description="整理出的人物、主题与关系词条。可以随时全部重新整理，不会改动原始文件；这里只读展示词表和覆盖范围。"
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() => void rebuild()}
					>
						<RefreshCw className="size-3.5" />
						{busy ? "重建中…" : "全量重建"}
					</Button>
				}
			/>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			<div className="grid gap-3 sm:grid-cols-4">
				<StatCard
					label="活跃词条"
					value={formatNumber(terms?.length ?? 0)}
					hint="实体词 + 关系词"
				/>
				<StatCard
					label="实体词"
					value={formatNumber(entityTerms.length)}
					hint="抽取自来源文档"
				/>
				<StatCard
					label="关系词"
					value={formatNumber(relationTerms.length)}
					hint="谓词与关系类型"
				/>
				<StatCard
					label="覆盖范围"
					value={formatNumber(scopeSet.size)}
					unit="个 scope"
					hint={`已扫 ${formatNumber(stats?.documentsScanned ?? 0)} 篇文档`}
				/>
			</div>

			<div className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
				<Panel
					kicker="Terms"
					title="词条列表"
					badge={<StatusPill tone="violet">{visible.length} 条</StatusPill>}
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
										? "全部"
										: kind === "entity"
											? "实体"
											: "关系"}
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
							placeholder="搜索词条名、标签或描述"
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
										{term.kind} · {term.name}
									</span>
								</span>
								<span className="text-muted-foreground text-[10.5px]">
									{term.kind === "entity"
										? `${typeCounts.get(term.name) ?? 0} 实体`
										: `${term.scopes.length} scope`}
								</span>
							</button>
						))}
						{visible.length === 0 ? (
							<p className="text-muted-foreground py-6 text-center text-[11.5px]">
								没有匹配的词条。
							</p>
						) : null}
					</div>
				</Panel>

				<Panel
					kicker="Term detail"
					title={selected ? (selected.label ?? selected.name) : "选择词条"}
					badge={
						selected ? (
							<StatusPill
								tone={selected.kind === "entity" ? "healthy" : "syncing"}
							>
								{selected.kind === "entity" ? "实体词" : "关系词"}
							</StatusPill>
						) : null
					}
				>
					{selected ? (
						<div className="space-y-3">
							<div className="grid gap-1.5 text-[11.5px]">
								<div className="flex items-center justify-between gap-2">
									<span className="text-muted-foreground">词条名</span>
									<span className="font-mono">{selected.name}</span>
								</div>
								<div className="flex items-center justify-between gap-2">
									<span className="text-muted-foreground">最近更新</span>
									<span className="font-mono text-[10.5px]">
										{new Date(selected.updatedAt).toLocaleString()}
									</span>
								</div>
								{selected.kind === "entity" ? (
									<div className="flex items-center justify-between gap-2">
										<span className="text-muted-foreground">已抽实体</span>
										<span className="font-mono">
											{formatNumber(typeCounts.get(selected.name) ?? 0)} 条
										</span>
									</div>
								) : null}
							</div>

							<div>
								<div className="text-muted-foreground text-[10.5px]">描述</div>
								<p className="mt-1 text-[11.5px] leading-5">
									{selected.description || "该词条暂无描述。"}
								</p>
							</div>

							<div>
								<div className="text-muted-foreground text-[10.5px]">
									覆盖范围
								</div>
								<div className="mt-1 flex flex-wrap gap-1">
									{selected.scopes.length > 0 ? (
										selected.scopes.map((scope) => (
											<ScopeChip key={scope}>{scope}</ScopeChip>
										))
									) : (
										<span className="text-muted-foreground text-[11px]">
											全域
										</span>
									)}
								</div>
							</div>

							<div className="border-border/70 border-t pt-2">
								<div className="text-muted-foreground mb-1 text-[10.5px]">
									证据链
								</div>
								<p className="text-muted-foreground text-[11px] leading-5">
									词条由 L1 文档确定性抽取，聚合证据随实体记录保存；此处不展示
									L0 原文。
								</p>
							</div>
						</div>
					) : (
						<ScreenEmpty
							icon={<FileText />}
							title="尚未生成词条"
							description="加入来源并同步后，点「全部重新整理」生成词条。"
						/>
					)}
				</Panel>
			</div>

			<Panel
				kicker="Rebuild policy"
				title="重建与取代"
				description="词条可以全部重新整理，不修改原始文件；新结果覆盖旧词条，不删除来源文档。"
			>
				<div className="grid gap-2 text-[11.5px] sm:grid-cols-3">
					<div className="border-border/70 rounded border p-2">
						<div className="font-medium">L0 原文</div>
						<p className="text-muted-foreground mt-0.5 text-[10.5px]">
							接入即冻结，重建不影响原文与元数据。
						</p>
					</div>
					<div className="border-border/70 rounded border p-2">
						<div className="font-medium">L1 本体</div>
						<p className="text-muted-foreground mt-0.5 text-[10.5px]">
							{formatNumber(stats?.entities ?? 0)} 实体 ·{" "}
							{formatNumber(stats?.relations ?? 0)} 关系。
						</p>
					</div>
					<div className="border-border/70 rounded border p-2">
						<div className="font-medium">L3 词条</div>
						<p className="text-muted-foreground mt-0.5 text-[10.5px]">
							{formatNumber(terms?.length ?? 0)} 条，覆盖 {scopeSet.size} 个
							scope。
						</p>
					</div>
				</div>
			</Panel>
		</div>
	);
}
