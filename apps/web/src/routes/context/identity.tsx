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

function IdentityScreen() {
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
		(group) => group.members.length > 1 || group.aliases.length > 1 || group.sources > 1,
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
				eyebrow="L4 · 身份归一 · 只读派生"
				title="身份归一"
				description="微信张三 = 钉钉张三 = CRM 张三。按实体名、别名与来源数量派生归一候选；合并建议只读展示，不自动改写 L1。"
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() => void rebuild()}
					>
						<RefreshCw className="size-3.5" />
						{busy ? "重建中…" : "重建图谱"}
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
						title="图谱里还没有可归一的实体"
						description="接入来源并同步后，本体服务会抽取人物与组织。先到「来源纳管」接入一个目录。"
					/>
				</Panel>
			) : (
				<>
					<div className="grid gap-3 sm:grid-cols-4">
						<StatCard label="实体" value={formatNumber(stats?.entities ?? 0)} hint="来自本体服务" />
						<StatCard label="关系" value={formatNumber(stats?.relations ?? 0)} hint="解析出的实体关系" />
						<StatCard label="归一候选" value={candidates.length} unit="组" hint="多来源或带别名" />
						<StatCard label="已扫文档" value={formatNumber(stats?.documentsScanned ?? 0)} hint="只读元数据" />
					</div>

					<div className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
						<Panel
							kicker="Entity graph · 派生视图"
							title={selected ? `${selected.name} · 归一候选` : "实体图谱"}
							description={selected ? `${selected.members.length} 条实体记录、${selected.aliases.length} 个别名、来自 ${selected.sources} 个来源。` : undefined}
							badge={<StatusPill tone="healthy">{formatNumber(stats?.entities ?? 0)} 实体</StatusPill>}
						>
							{selected ? (
								<div className="relative min-h-[260px] overflow-hidden rounded-md border border-dashed p-4">
									<div className="flex flex-wrap items-center justify-center gap-2">
										<span className="border-border bg-background grid min-w-[180px] place-items-center rounded-lg border p-3 text-center shadow-[var(--surface-shadow)]">
											<span className="bg-primary text-primary-foreground grid size-9 place-items-center rounded-full text-[12px] font-semibold">
												{selected.name.slice(0, 1)}
											</span>
											<span className="mt-1.5 text-[13px] font-medium">{selected.name}</span>
											<span className="text-muted-foreground text-[10.5px]">
												{selected.type} · {selected.sources} 来源
											</span>
										</span>
									</div>
									<div className="mt-4 grid gap-2 sm:grid-cols-2">
										{selected.members.map((member) => (
											<div
												key={member.id}
												className="border-border/70 flex items-center gap-2 rounded-md border bg-muted/30 p-2"
											>
												<span className="border-border bg-background grid size-7 place-items-center rounded-md border text-[10px] font-semibold">
													{member.name.slice(0, 1)}
												</span>
												<span className="min-w-0 flex-1">
													<span className="block truncate text-[11.5px] font-medium">
														{member.name}
													</span>
													<span className="text-muted-foreground block truncate text-[10px]">
														{member.sourceId ?? "手动录入"} · {member.origin}
													</span>
												</span>
												<StatusPill tone={member.aliases.length > 0 ? "healthy" : "neutral"}>
													{member.aliases.length > 0 ? `${member.aliases.length} 别名` : "无别名"}
												</StatusPill>
											</div>
										))}
									</div>
									<div className="text-muted-foreground mt-3 flex flex-wrap gap-2 text-[10.5px]">
										{selected.aliases.slice(0, 12).map((alias) => (
											<span key={alias} className="border-border rounded border px-1.5 py-0.5">
												{alias}
											</span>
										))}
									</div>
								</div>
							) : null}
						</Panel>

						<div className="space-y-4">
							<Panel
								kicker="Merge suggestion · 只读"
								title={selected?.name ?? "选择候选"}
								badge={
									selected ? (
										candidates.some((group) => group.key === selected.key) ? (
											<StatusPill tone={selected.confidence >= 85 ? "healthy" : "attention"}>
												置信度 {selected.confidence}%
											</StatusPill>
										) : (
											<StatusPill tone="neutral">单条记录</StatusPill>
										)
									) : null
								}
							>
								{selected ? (
									<>
										<div className="border-border/70 h-1.5 overflow-hidden rounded-full border">
											<div
												className="bg-emerald-500 h-full"
												style={{ width: `${selected.confidence}%` }}
											/>
										</div>
										<div className="mt-3 space-y-1.5 text-[11.5px]">
											<div className="flex items-center gap-1.5">
												<span className="size-1.5 rounded-full bg-emerald-500" />
												实体名一致：{selected.name}
											</div>
											<div className="flex items-center gap-1.5">
												<span className="size-1.5 rounded-full bg-emerald-500" />
												来源数：{selected.sources} 个
											</div>
											<div className="flex items-center gap-1.5">
												<span className="size-1.5 rounded-full bg-amber-500" />
												别名：{selected.aliases.join(" / ") || "无"}
											</div>
										</div>
										<div className="text-muted-foreground border-border/70 mt-3 border-t pt-2 text-[10.5px] leading-4">
											{candidates.some((group) => group.key === selected.key)
												? "合并写入尚未开放：当前版本只展示派生建议，不自动改写 L1 实体。"
												: "当前只有一条记录；等待更多来源出现同名实体后才会进入归一候选。"}
										</div>
									</>
								) : null}
							</Panel>

							<Panel
								kicker="Merge queue"
								title="待确认合并"
								badge={<StatusPill tone="attention">{candidates.length} 组</StatusPill>}
							>
								<div className="divide-border/70 divide-y text-[11.5px]">
									{candidates.slice(0, 6).map((group) => (
										<button
											key={group.key}
											type="button"
											onClick={() => setSelectedKey(group.key)}
											className={cn(
												"flex w-full items-center gap-2 py-1.5 text-left",
												selected?.key === group.key ? "text-foreground" : "text-muted-foreground",
											)}
										>
											<span className="min-w-0 flex-1 truncate">
												{group.name} · {group.type}
											</span>
											<span className="font-mono text-[10.5px]">{group.confidence}%</span>
											<StatusPill tone={group.confidence >= 85 ? "healthy" : "attention"}>
												{group.confidence >= 85 ? "可合并" : "需人工"}
											</StatusPill>
										</button>
									))}
									{candidates.length === 0 ? (
										<p className="text-muted-foreground py-2 text-[11.5px]">
											暂未发现跨来源重复实体。
										</p>
									) : null}
								</div>
							</Panel>
						</div>
					</div>

					<Panel
						kicker="Derived queue"
						title="全部归一候选"
						description="按实体名归并的派生结果；置信度来自实体数、别名数与来源数，不代表自动合并结论。"
					>
						<div className="overflow-x-auto">
							<div className="min-w-[560px] text-[11.5px]">
								<div className="text-muted-foreground grid grid-cols-[1.4fr_1fr_0.6fr_0.6fr] border-b py-1.5">
									<span>实体</span>
									<span>别名</span>
									<span>来源</span>
									<span>置信度</span>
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
										<span className="text-muted-foreground">{group.sources}</span>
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
				归一结果来自本机本体服务，不读取来源正文。
			</p>
		</div>
	);
}
