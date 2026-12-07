import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { Fingerprint, RefreshCw, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	fetchOntologyStats,
	type OntologyEntity,
	type OntologyStats,
	rebuildOntology,
	searchOntology,
} from "@/features/context/daemon-client";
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

export const Route = createFileRoute("/context/identity")({
	component: IdentityScreen,
});

interface Group {
	key: string;
	name: string;
	type: string;
	members: OntologyEntity[];
	aliases: string[];
	sources: number;
	confidence: number;
}

function normalize(value: string): string {
	return value.trim().toLowerCase().replace(/\s+/g, "");
}

function buildGroups(entities: OntologyEntity[]): Group[] {
	const map = new Map<string, OntologyEntity[]>();
	for (const entity of entities) {
		const key = normalize(entity.name);
		if (!key) continue;
		map.set(key, [...(map.get(key) ?? []), entity]);
	}
	const groups: Group[] = [];
	for (const [key, members] of map) {
		const aliases = Array.from(
			new Set(members.flatMap((member) => [member.name, ...member.aliases])),
		);
		const sources = new Set(
			members.map((member) => member.sourceId).filter(Boolean),
		).size;
		const completeness = Math.min(
			1,
			members.length / 2 + aliases.length / 6 + sources / 4,
		);
		groups.push({
			key,
			name: members[0].name,
			type: members[0].type,
			members,
			aliases,
			sources,
			confidence: Math.round((0.55 + completeness * 0.35) * 100),
		});
	}
	return groups.sort((left, right) => right.confidence - left.confidence);
}

const LOCAL_ZH = {
	eyebrow: "我的资料 · 重复项合并",
	title: "重复项合并",
	description:
		"微信张三 = 钉钉张三 = CRM 张三。按实体名、别名与来源数量派生归一候选；合并建议只读展示，不自动改写 L1。",
	rebuilding: "重建中…",
	rebuild: "重建图谱",
	emptyTitle: "图谱里还没有可归一的实体",
	emptyDescription:
		"加入来源并同步后，系统会整理出人物与组织。先到「资料来源」加一个目录。",
	statEntities: "实体",
	statEntitiesHint: "来自整理结果",
	statRelations: "关系",
	statRelationsHint: "解析出的实体关系",
	statCandidates: "归一候选",
	statCandidatesUnit: "组",
	statCandidatesHint: "多来源或带别名",
	statDocs: "已扫文档",
	statDocsHint: "只读元数据",
	graphKicker: "实体图谱 · 派生视图",
	graphTitle: "实体图谱",
	graphTitleSelected: "{name} · 归一候选",
	graphDescription:
		"{members} 条实体记录、{aliases} 个别名、来自 {sources} 个来源。",
	entitiesCount: "{count} 实体",
	memberOrigin: "{source} · {origin}",
	manualEntry: "手动录入",
	aliasCount: "{count} 别名",
	noAlias: "无别名",
	suggestionKicker: "合并建议 · 只读",
	selectCandidate: "选择候选",
	confidence: "置信度 {value}%",
	singleRecord: "单条记录",
	nameSame: "实体名一致：{name}",
	sourcesCount: "来源数：{count} 个",
	aliasesLabel: "别名：{value}",
	noAliases: "无",
	mergeLocked: "合并写入尚未开放：当前版本只展示派生建议，不自动改写 L1 实体。",
	singleRecordHint:
		"当前只有一条记录；等待更多来源出现同名实体后才会进入归一候选。",
	queueTitle: "待确认合并",
	queueCount: "{count} 组",
	canMerge: "可合并",
	needHuman: "需人工",
	noDuplicates: "暂未发现跨来源重复实体。",
	allTitle: "全部归一候选",
	allDescription:
		"按实体名归并的派生结果；置信度来自实体数、别名数与来源数，不代表自动合并结论。",
	colEntity: "实体",
	typePerson: "人员",
	typeOrganization: "组织",
	typeCompany: "公司",
	typeCustomer: "客户",
	typeProject: "项目",
	colAliases: "别名",
	colSources: "来源",
	colConfidence: "置信度",
	footer: "归一结果来自本机本体服务，不读取来源正文。",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Assets · Merge duplicates",
	title: "Merge duplicates",
	description:
		"WeChat Zhang = DingTalk Zhang = CRM Zhang. Candidates are derived from entity names, aliases and source counts; suggestions are read-only and never rewrite L1 automatically.",
	rebuilding: "Rebuilding…",
	rebuild: "Rebuild graph",
	emptyTitle: "No entities to merge yet",
	emptyDescription:
		"After adding and syncing sources, people and organizations appear here. Start under Sources.",
	statEntities: "Entities",
	statEntitiesHint: "From the derived graph",
	statRelations: "Relations",
	statRelationsHint: "Parsed entity relations",
	statCandidates: "Merge candidates",
	statCandidatesUnit: "groups",
	statCandidatesHint: "Multi-source or aliased",
	statDocs: "Documents scanned",
	statDocsHint: "Metadata only",
	graphKicker: "Entity graph · derived",
	graphTitle: "Entity graph",
	graphTitleSelected: "{name} · merge candidates",
	graphDescription:
		"{members} entity records, {aliases} aliases from {sources} sources.",
	entitiesCount: "{count} entities",
	memberOrigin: "{source} · {origin}",
	manualEntry: "Manual entry",
	aliasCount: "{count} aliases",
	noAlias: "No aliases",
	suggestionKicker: "Merge suggestion · read-only",
	selectCandidate: "Select a candidate",
	confidence: "Confidence {value}%",
	singleRecord: "Single record",
	nameSame: "Same entity name: {name}",
	sourcesCount: "Sources: {count}",
	aliasesLabel: "Aliases: {value}",
	noAliases: "None",
	mergeLocked:
		"Merge writes are not open yet: this version only shows derived suggestions and never rewrites L1 entities.",
	singleRecordHint:
		"Only one record so far; it becomes a candidate once another source exposes the same name.",
	queueTitle: "Pending merges",
	queueCount: "{count} groups",
	canMerge: "Mergeable",
	needHuman: "Needs review",
	noDuplicates: "No cross-source duplicates found yet.",
	allTitle: "All merge candidates",
	allDescription:
		"Derived groups keyed by entity name; confidence comes from entity, alias and source counts and is not an automatic merge decision.",
	colEntity: "Entity",
	typePerson: "Person",
	typeOrganization: "Organization",
	typeCompany: "Company",
	typeCustomer: "Customer",
	typeProject: "Project",
	colAliases: "Aliases",
	colSources: "Sources",
	colConfidence: "Confidence",
	footer:
		"Derived locally by the ontology service; source bodies are not read.",
};

const ENTITY_TYPE_KEY: Record<string, keyof typeof LOCAL_ZH> = {
	person: "typePerson",
	organization: "typeOrganization",
	company: "typeCompany",
	customer: "typeCustomer",
	project: "typeProject",
};

function IdentityScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const [entities, setEntities] = useState<OntologyEntity[] | null>(null);
	const [stats, setStats] = useState<OntologyStats | null>(null);
	const [error, setError] = useState<Error | null>(null);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [selectedKey, setSelectedKey] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const [nextEntities, nextStats] = await Promise.all([
				searchOntology({ limit: 200 }),
				fetchOntologyStats(),
			]);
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

	const groups = useMemo(() => buildGroups(entities ?? []), [entities]);
	const selected =
		groups.find((group) => group.key === selectedKey) ?? groups[0] ?? null;
	const candidates = groups.filter(
		(group) =>
			group.members.length > 1 || group.aliases.length > 1 || group.sources > 1,
	);

	if (!entities && !error) {
		return <ScreenSkeleton stats={3} rows={2} />;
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

			{groups.length === 0 ? (
				<Panel>
					<ScreenEmpty
						icon={<Users />}
						title={t("emptyTitle")}
						description={t("emptyDescription")}
					/>
				</Panel>
			) : (
				<>
					<div className="grid gap-3 sm:grid-cols-4">
						<StatCard
							label={t("statEntities")}
							value={formatNumber(stats?.entities ?? 0)}
							hint={t("statEntitiesHint")}
						/>
						<StatCard
							label={t("statRelations")}
							value={formatNumber(stats?.relations ?? 0)}
							hint={t("statRelationsHint")}
						/>
						<StatCard
							label={t("statCandidates")}
							value={candidates.length}
							unit={t("statCandidatesUnit")}
							hint={t("statCandidatesHint")}
						/>
						<StatCard
							label={t("statDocs")}
							value={formatNumber(stats?.documentsScanned ?? 0)}
							hint={t("statDocsHint")}
						/>
					</div>

					<div className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
						<Panel
							kicker={t("graphKicker")}
							title={
								selected
									? t("graphTitleSelected", { name: selected.name })
									: t("graphTitle")
							}
							description={
								selected
									? t("graphDescription", {
											members: selected.members.length,
											aliases: selected.aliases.length,
											sources: selected.sources,
										})
									: undefined
							}
							badge={
								<StatusPill tone="healthy">
									{t("entitiesCount", {
										count: formatNumber(stats?.entities ?? 0),
									})}
								</StatusPill>
							}
						>
							{selected ? (
								<div className="relative min-h-[260px] overflow-hidden rounded-md border border-dashed p-4">
									<div className="flex flex-wrap items-center justify-center gap-2">
										<span className="border-border bg-background grid min-w-[180px] place-items-center rounded-lg border p-3 text-center shadow-[var(--surface-shadow)]">
											<span className="bg-primary text-primary-foreground grid size-9 place-items-center rounded-full text-[12px] font-semibold">
												{selected.name.slice(0, 1)}
											</span>
											<span className="mt-1.5 text-[13px] font-medium">
												{selected.name}
											</span>
											<span className="text-muted-foreground text-[10.5px]">
												{selected.type} ·{" "}
												{t("sourcesCount", { count: selected.sources })}
											</span>
										</span>
									</div>
									<div className="mt-4 grid gap-2 sm:grid-cols-2">
										{selected.members.map((member) => (
											<div
												key={member.id}
												className="border-border/70 bg-muted/30 flex items-center gap-2 rounded-md border p-2"
											>
												<span className="border-border bg-background grid size-7 place-items-center rounded-md border text-[10px] font-semibold">
													{member.name.slice(0, 1)}
												</span>
												<span className="min-w-0 flex-1">
													<span className="block truncate text-[11.5px] font-medium">
														{member.name}
													</span>
													<span className="text-muted-foreground block truncate text-[10px]">
														{t("memberOrigin", {
															source: member.sourceId ?? t("manualEntry"),
															origin: member.origin,
														})}
													</span>
												</span>
												<StatusPill
													tone={
														member.aliases.length > 0 ? "healthy" : "neutral"
													}
												>
													{member.aliases.length > 0
														? t("aliasCount", { count: member.aliases.length })
														: t("noAlias")}
												</StatusPill>
											</div>
										))}
									</div>
									<div className="text-muted-foreground mt-3 flex flex-wrap gap-2 text-[10.5px]">
										{selected.aliases.slice(0, 12).map((alias) => (
											<span
												key={alias}
												className="border-border rounded border px-1.5 py-0.5"
											>
												{alias}
											</span>
										))}
									</div>
								</div>
							) : null}
						</Panel>

						<div className="space-y-4">
							<Panel
								kicker={t("suggestionKicker")}
								title={selected?.name ?? t("selectCandidate")}
								badge={
									selected ? (
										candidates.some((group) => group.key === selected.key) ? (
											<StatusPill
												tone={
													selected.confidence >= 85 ? "healthy" : "attention"
												}
											>
												{t("confidence", { value: selected.confidence })}
											</StatusPill>
										) : (
											<StatusPill tone="neutral">
												{t("singleRecord")}
											</StatusPill>
										)
									) : null
								}
							>
								{selected ? (
									<>
										<div className="border-border/70 h-1.5 overflow-hidden rounded-full border">
											<div
												className="h-full bg-emerald-500"
												style={{ width: `${selected.confidence}%` }}
											/>
										</div>
										<div className="mt-3 space-y-1.5 text-[11.5px]">
											<div className="flex items-center gap-1.5">
												<span className="size-1.5 rounded-full bg-emerald-500" />
												{t("nameSame", { name: selected.name })}
											</div>
											<div className="flex items-center gap-1.5">
												<span className="size-1.5 rounded-full bg-emerald-500" />
												{t("sourcesCount", { count: selected.sources })}
											</div>
											<div className="flex items-center gap-1.5">
												<span className="size-1.5 rounded-full bg-amber-500" />
												{t("aliasesLabel", {
													value: selected.aliases.join(" / ") || t("noAliases"),
												})}
											</div>
										</div>
										<div className="text-muted-foreground border-border/70 mt-3 border-t pt-2 text-[10.5px] leading-4">
											{candidates.some((group) => group.key === selected.key)
												? t("mergeLocked")
												: t("singleRecordHint")}
										</div>
									</>
								) : null}
							</Panel>

							<Panel
								kicker="Merge queue"
								title={t("queueTitle")}
								badge={
									<StatusPill tone="attention">
										{t("queueCount", { count: candidates.length })}
									</StatusPill>
								}
							>
								<div className="divide-border/70 divide-y text-[11.5px]">
									{candidates.slice(0, 6).map((group) => (
										<button
											key={group.key}
											type="button"
											onClick={() => setSelectedKey(group.key)}
											className={cn(
												"flex w-full items-center gap-2 py-1.5 text-left",
												selected?.key === group.key
													? "text-foreground"
													: "text-muted-foreground",
											)}
										>
											<span className="min-w-0 flex-1 truncate">
												{group.name} ·{" "}
												{ENTITY_TYPE_KEY[group.type]
													? t(ENTITY_TYPE_KEY[group.type])
													: group.type}
											</span>
											<span className="font-mono text-[10.5px]">
												{group.confidence}%
											</span>
											<StatusPill
												tone={group.confidence >= 85 ? "healthy" : "attention"}
											>
												{group.confidence >= 85
													? t("canMerge")
													: t("needHuman")}
											</StatusPill>
										</button>
									))}
									{candidates.length === 0 ? (
										<p className="text-muted-foreground py-2 text-[11.5px]">
											{t("noDuplicates")}
										</p>
									) : null}
								</div>
							</Panel>
						</div>
					</div>

					<Panel
						kicker="Derived queue"
						title={t("allTitle")}
						description={t("allDescription")}
					>
						<div className="overflow-x-auto">
							<div className="min-w-[560px] text-[11.5px]">
								<div className="text-muted-foreground grid grid-cols-[1.4fr_1fr_0.6fr_0.6fr] border-b py-1.5">
									<span>{t("colEntity")}</span>
									<span>{t("colAliases")}</span>
									<span>{t("colSources")}</span>
									<span>{t("colConfidence")}</span>
								</div>
								{candidates.map((group) => (
									<button
										key={group.key}
										type="button"
										onClick={() => setSelectedKey(group.key)}
										className="hover:bg-muted/40 grid w-full grid-cols-[1.4fr_1fr_0.6fr_0.6fr] items-center gap-2 rounded px-0 py-1.5 text-left"
									>
										<span className="truncate font-medium">{group.name}</span>
										<span className="text-muted-foreground truncate">
											{group.aliases.join(" / ")}
										</span>
										<span className="text-muted-foreground">
											{group.sources}
										</span>
										<span className="font-mono">{group.confidence}%</span>
									</button>
								))}
							</div>
						</div>
					</Panel>
				</>
			)}

			<p className="text-muted-foreground flex items-center gap-1.5 text-[11px]">
				<Fingerprint className="size-3" />
				{t("footer")}
			</p>
		</div>
	);
}
