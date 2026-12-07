import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Network, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { BusinessOntologyPanel } from "@/features/context/business-ontology";
import {
	fetchOntologyExport,
	fetchOntologyStats,
	type OntologyEntity,
	type OntologyStats,
	rebuildOntology,
	searchOntology,
} from "@/features/context/daemon-client";
import { useSnapshot } from "@/features/context/mock-state";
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

export const Route = createFileRoute("/context/ontology")({
	component: OntologyScreen,
});

const TYPE_LABEL: Record<string, string> = {
	agent: "Agent",
	skill: "Skill",
	mcp_server: "MCP Server",
	document: "文档",
	source: "来源",
	person: "人员",
	organization: "组织",
	project: "项目",
	account: "客户",
	contact: "联系人",
	opportunity: "商机",
	activity: "活动",
	contract: "合同",
	delivery: "交付物",
	product: "产品",
	solution: "解决方案",
	team: "团队",
};

function splitScopes(value: string): string[] | undefined {
	const scopes = value
		.split(/[,\s]+/)
		.map((scope) => scope.trim())
		.filter(Boolean);
	return scopes.length > 0 ? scopes : undefined;
}

function OntologyScreen() {
	const { status: snapshotStatus } = useSnapshot();
	const [stats, setStats] = useState<OntologyStats | null>(null);
	const [entities, setEntities] = useState<OntologyEntity[] | null>(null);
	const [error, setError] = useState<Error | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [tab, setTab] = useState<"graph" | "business">("graph");
	const [query, setQuery] = useState("");
	const [type, setType] = useState("");
	const [scopeText, setScopeText] = useState("");

	const load = useCallback(async () => {
		try {
			const [nextStats, results] = await Promise.all([
				fetchOntologyStats(),
				searchOntology({ limit: 100 }),
			]);
			setStats(nextStats);
			setEntities(results);
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const search = async () => {
		setBusy("search");
		setActionError(null);
		try {
			setEntities(
				await searchOntology({
					query: query.trim() || undefined,
					type: type || undefined,
					scopes: splitScopes(scopeText),
					limit: 100,
				}),
			);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const rebuild = async () => {
		setBusy("rebuild");
		setActionError(null);
		try {
			const report = await rebuildOntology();
			setStats(report);
			setEntities(await searchOntology({ limit: 100 }));
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const download = async () => {
		setBusy("export");
		setActionError(null);
		try {
			const exported = await fetchOntologyExport();
			const blob = new Blob([JSON.stringify(exported, null, 2)], {
				type: "application/ld+json",
			});
			const link = document.createElement("a");
			link.href = URL.createObjectURL(blob);
			link.download = "ctxmoor-ontology.jsonld";
			link.click();
			URL.revokeObjectURL(link.href);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	if (snapshotStatus === "loading" && !stats && !error) {
		return <ScreenSkeleton stats={4} rows={1} />;
	}
	if (error && !stats) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}

	const byType = Object.entries(stats?.byType ?? {}).sort(
		(a, b) => b[1] - a[1],
	);

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow="我的资料 · 整理结果"
				title={tab === "business" ? "业务对象" : "人物、事物与它们的关系"}
				description={
					tab === "business"
						? "业务本体定义客户、项目、合同、人员等业务对象与允许的关系；Owner 手工维护的实体带 manual 证据，重建时保留。"
						: "由 capability 注册与来源文档确定性构建：实体是行，关系是边，每一行都带证据引用与 scope 标签。不支持 OWL 推理，查询结果可复现。"
				}
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							disabled={busy !== null}
							onClick={() => void download()}
						>
							<Download className="size-3.5" />
							{busy === "export" ? "导出中…" : "导出 JSON-LD"}
						</Button>
						<Button
							size="sm"
							disabled={busy !== null}
							onClick={() => void rebuild()}
						>
							<RefreshCw className="size-3.5" />
							{busy === "rebuild" ? "重建中…" : "重建本体"}
						</Button>
					</>
				}
			/>

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label="实体"
					value={formatNumber(stats?.entities ?? 0)}
					hint={`${byType.length} 种类型`}
				/>
				<StatCard
					label="关系"
					value={formatNumber(stats?.relations ?? 0)}
					hint="确定性边，无推理"
				/>
				<StatCard
					label="业务实体"
					value={formatNumber(stats?.businessEntities ?? 0)}
					hint={`人工维护 · 词表 ${stats?.terms ?? 0} 项`}
				/>
				<StatCard
					label="已扫描文档"
					value={formatNumber(stats?.documentsScanned ?? 0)}
					hint={
						stats?.lastBuiltAt
							? `最近构建 ${new Date(stats.lastBuiltAt).toLocaleTimeString("zh-CN")}`
							: "尚未构建"
					}
				/>
			</div>

			<div className="border-border bg-muted/40 inline-flex rounded-lg border p-0.5">
				{(
					[
						["graph", "实体图谱"],
						["business", "业务本体"],
					] as const
				).map(([value, label]) => (
					<button
						key={value}
						type="button"
						onClick={() => setTab(value)}
						aria-pressed={tab === value}
						className={
							tab === value
								? "bg-background text-foreground rounded-md px-3 py-1.5 text-[12px] font-medium shadow-sm"
								: "text-muted-foreground hover:text-foreground rounded-md px-3 py-1.5 text-[12px]"
						}
					>
						{label}
					</button>
				))}
			</div>

			{tab === "graph" ? (
				<>
					<Panel
						kicker="Query"
						title="检索与行级作用域"
						description="留空 scope 表示控制面完整视图；填入 scope 后只返回未打标或标签被覆盖的实体。"
						badge={
							<StatusPill tone="violet">
								{entities?.length ?? 0} 条结果
							</StatusPill>
						}
					>
						<div className="flex flex-col gap-2 sm:flex-row">
							<label className="glass-row flex flex-1 items-center gap-2 rounded-lg px-3 py-2">
								<Search className="text-muted-foreground size-3.5" />
								<input
									className="focus-visible:ring-ring/35 w-full rounded-md bg-transparent text-[12px] outline-none focus-visible:ring-2"
									placeholder="按名称或别名搜索"
									value={query}
									onChange={(event) => setQuery(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === "Enter") {
											void search();
										}
									}}
								/>
							</label>
							<select
								className="glass-row rounded-lg px-3 py-2 text-[12px]"
								value={type}
								onChange={(event) => setType(event.target.value)}
							>
								<option value="">全部类型</option>
								{Object.entries(TYPE_LABEL).map(([value, label]) => (
									<option key={value} value={value}>
										{label}
									</option>
								))}
							</select>
							<input
								className="glass-row rounded-lg px-3 py-2 font-mono text-[11.5px] sm:w-56"
								placeholder="scope 过滤，可留空"
								value={scopeText}
								onChange={(event) => setScopeText(event.target.value)}
							/>
							<Button
								size="sm"
								disabled={busy !== null}
								onClick={() => void search()}
							>
								{busy === "search" ? "检索中…" : "检索"}
							</Button>
						</div>

						<div className="mt-3 flex flex-wrap gap-1.5">
							{byType.map(([entityType, count]) => (
								<ScopeChip key={entityType} muted>
									{TYPE_LABEL[entityType] ?? entityType} · {count}
								</ScopeChip>
							))}
						</div>
					</Panel>

					<Panel
						kicker="Entities"
						title="实体列表"
						description="展开可查看属性、作用域标签与证据引用（来源 / 文档 id）。"
					>
						{!entities || entities.length === 0 ? (
							<ScreenEmpty
								icon={<Network />}
								title="没有匹配的实体"
								description="先加入来源并同步，或检查本机能力后重新整理。"
							/>
						) : (
							<div className="overflow-x-auto">
								<table className="w-full border-collapse text-left text-[11.5px]">
									<thead>
										<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
											<th className="pb-2 font-medium">名称</th>
											<th className="pb-2 font-medium">类型</th>
											<th className="pb-2 font-medium">Scope</th>
											<th className="pb-2 font-medium">证据</th>
											<th className="pb-2 font-medium">更新</th>
										</tr>
									</thead>
									<tbody className="divide-border/50 divide-y">
										{entities.map((entity) => (
											<tr key={entity.id} className="align-top">
												<td className="py-2 pr-3">
													<details>
														<summary className="cursor-pointer font-medium">
															{entity.name}
														</summary>
														<div className="text-muted-foreground mt-1 space-y-1 font-mono text-[10.5px]">
															{Object.entries(entity.attributes).length ===
															0 ? (
																<span>（无属性）</span>
															) : (
																Object.entries(entity.attributes).map(
																	([key, value]) => (
																		<div key={key}>
																			{key}: {String(value)}
																		</div>
																	),
																)
															)}
															{entity.aliases.length > 0 ? (
																<div>别名: {entity.aliases.join(" / ")}</div>
															) : null}
														</div>
													</details>
												</td>
												<td className="py-2 pr-3 whitespace-nowrap">
													{TYPE_LABEL[entity.type] ?? entity.type}
												</td>
												<td className="py-2 pr-3">
													<div className="flex flex-wrap gap-1">
														{entity.scopes.length === 0 ? (
															<span className="text-muted-foreground">
																未打标
															</span>
														) : (
															entity.scopes.map((scope) => (
																<ScopeChip key={scope} muted>
																	{scope}
																</ScopeChip>
															))
														)}
													</div>
												</td>
												<td className="text-muted-foreground max-w-[260px] truncate py-2 pr-3 font-mono text-[10.5px]">
													{entity.evidenceRef ?? "—"}
												</td>
												<td className="text-muted-foreground py-2 whitespace-nowrap">
													{new Date(entity.updatedAt).toLocaleDateString(
														"zh-CN",
													)}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						)}
					</Panel>
				</>
			) : (
				<BusinessOntologyPanel onChanged={() => void load()} />
			)}

			{actionError ? (
				<p className="text-destructive text-sm">{actionError}</p>
			) : null}
		</div>
	);
}
