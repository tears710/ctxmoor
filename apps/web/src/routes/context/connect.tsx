import { Button, buttonVariants } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	ArrowRight,
	Check,
	Database,
	FileText,
	Fingerprint,
	RefreshCw,
	Server,
	Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	createLocalSource,
	discoverLocalTree,
	fetchSources,
	type LocalDiscovery,
	type OntologyStats,
	fetchOntologyStats,
	type SourceDto,
	searchOntology,
	startDaemonScan,
	syncSource,
} from "@/features/context/daemon-client";
import { shortTime } from "@/features/context/mock-data";
import { useSnapshot } from "@/features/context/mock-state";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScanStrip,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/connect")({
	component: ConnectScreen,
});

interface EntityLite {
	id: string;
	type: string;
	name: string;
	aliases: string[];
	sourceId: string | null;
}

function slugScope(path: string): string {
	const slug = path
		.split(/[\\/]/)
		.pop()
		?.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return `source:local:${slug || "files"}`.slice(0, 80);
}

function countFiles(discovery: LocalDiscovery | null): number {
	return discovery?.documents ?? 0;
}

function ConnectScreen() {
	const { status, snapshot, error, retry } = useSnapshot();
	const [sources, setSources] = useState<SourceDto[] | null>(null);
	const [discovery, setDiscovery] = useState<LocalDiscovery | null>(null);
	const [stats, setStats] = useState<OntologyStats | null>(null);
	const [entities, setEntities] = useState<EntityLite[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingError, setLoadingError] = useState<Error | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		setLoadingError(null);
		try {
			const [nextSources, nextDiscovery, nextStats, nextEntities] =
				await Promise.all([
					fetchSources(),
					discoverLocalTree(),
					fetchOntologyStats().catch(() => null),
					searchOntology({ limit: 200 }).catch(() => []),
				]);
			setSources(nextSources);
			setDiscovery(nextDiscovery);
			setStats(nextStats);
			setEntities(
				nextEntities.map((entity) => ({
					id: entity.id,
					type: entity.type,
					name: entity.name,
					aliases: entity.aliases,
					sourceId: entity.sourceId,
				})),
			);
		} catch (cause) {
			setLoadingError(cause instanceof Error ? cause : new Error(String(cause)));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const run = async (key: string, action: () => Promise<unknown>) => {
		setBusy(key);
		setActionError(null);
		try {
			await action();
			await load();
			retry();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const rescan = () =>
		run("scan", async () => {
			await startDaemonScan().catch(() => undefined);
			await new Promise((resolve) => setTimeout(resolve, 600));
		});

	const connectRecommended = () =>
		run("recommend", async () => {
			const connected = new Set(
				(sources ?? []).map((source) => source.configSummary.path).filter(Boolean),
			);
			const roots = (discovery?.nodes ?? []).filter(
				(node) => !connected.has(node.path) && node.ingestable,
			);
			if (roots.length === 0) {
				throw new Error("没有新的推荐来源；已接入目录无需重复接入。");
			}
			for (const node of roots) {
				const created = await createLocalSource({
					name: `本地扫描 · ${node.name}`,
					path: node.path,
					scopes: [slugScope(node.path)],
				});
				await syncSource(created.id);
			}
		});

	const identityCandidates = useMemo(() => {
		const byName = new Map<string, EntityLite[]>();
		for (const entity of entities) {
			if (!["person", "organization", "company", "customer"].includes(entity.type)) {
				continue;
			}
			const key = entity.name.trim().toLowerCase();
			byName.set(key, [...(byName.get(key) ?? []), entity]);
		}
		const aliasHits = entities.filter((entity) => entity.aliases.length > 0);
		return { groups: byName.size, withAliases: aliasHits.length };
	}, [entities]);

	const recent = useMemo(() => {
		return [...(sources ?? [])]
			.filter((source) => source.lastSyncedAt)
			.sort((left, right) => (right.lastSyncedAt ?? 0) - (left.lastSyncedAt ?? 0))
			.slice(0, 5);
	}, [sources]);

	if (status === "loading" || loading) {
		return <ScreenSkeleton stats={4} rows={2} />;
	}
	if (status === "error" || !snapshot) {
		return <ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />;
	}
	if (loadingError) {
		return (
			<ScreenError error={loadingError} onRetry={() => void load()} />
		);
	}

	const active = (sources ?? []).filter((source) => source.status === "active");
	const paused = (sources ?? []).filter((source) => source.status === "paused");
	const errored = (sources ?? []).filter((source) => source.status === "error");
	const totalDocs = (sources ?? []).reduce(
		(sum, source) => sum + source.documentCount,
		0,
	);
	const steps = [
		{ title: "扫描本机来源", sub: `${sources?.length ?? 0} 个来源已发现`, done: (sources?.length ?? 0) > 0 },
		{ title: "确认纳管范围", sub: "人工只勾选目录", done: (sources?.length ?? 0) > 0 },
		{ title: "把 MCP 接给已有 Agent", sub: `${snapshot.agents.length} 个 Agent 已接入`, done: snapshot.agents.length > 0 },
		{ title: "开始消费场景包", sub: "首次调用 ≤ 10 分钟", done: snapshot.packs.some((pack) => pack.status === "active") },
	];

	return (
		<div className="space-y-5">
			<PageHeader
				tone="cyan"
				eyebrow="L5 · 采集层 · 自动扫描"
				title="接入与数据"
				description="连接器只负责把数据安全地送进 L0/L1。来源由扫描发现，你只确认纳管范围；幂等去重、单源降级与身份归一都在这条数据面上完成。"
				actions={
					<>
						<Link to="/context/sources" className={buttonVariants({ variant: "ghost", size: "sm" })}>
								<ArrowRight className="size-3.5" />
								来源纳管
							</Link>
						<Button
							variant="outline"
							size="sm"
							disabled={busy !== null}
							onClick={() => void rescan()}
						>
							<RefreshCw className="size-3.5" />
							{busy === "scan" ? "扫描中…" : "重新扫描来源"}
						</Button>
						<Button
							size="sm"
							disabled={busy !== null}
							onClick={() => void connectRecommended()}
						>
							<Sparkles className="size-3.5" />
							{busy === "recommend" ? "接入中…" : "一键接入推荐"}
						</Button>
					</>
				}
			/>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			<div className="border-border/70 grid gap-2 rounded-lg border border-dashed p-3 sm:grid-cols-4">
				{steps.map((step, index) => (
					<div key={step.title} className="flex items-center gap-2">
						<span
							className={
								step.done
									? "grid size-6 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-600"
									: "border-border text-muted-foreground grid size-6 shrink-0 place-items-center rounded-full border text-[10px] font-medium"
							}
						>
							{step.done ? <Check className="size-3" /> : `0${index + 1}`}
						</span>
						<span className="min-w-0">
							<span className="block truncate text-[12px] font-medium">{step.title}</span>
							<span className="text-muted-foreground block truncate text-[10.5px]">
								{step.sub}
							</span>
						</span>
					</div>
				))}
			</div>

			<Panel
				kicker="Sources"
				title="来源连接"
				description="自动扫描本机目录与已配置连接；新发现的来源默认只读，需你确认后才开始摄取正文。"
				badge={
					<StatusPill tone={errored.length > 0 ? "attention" : "healthy"}>
						{active.length} / {sources?.length ?? 0} 健康
					</StatusPill>
				}
			>
				<ScanStrip
					className="border-t-0 pt-1"
					items={[
						{
							tone: "green",
							title: `${sources?.length ?? 0} 个来源已纳管`,
							sub: `${active.length} 个已授权`,
						},
						{
							tone: paused.length > 0 ? "amber" : "slate",
							title: `${paused.length} 个已暂停`,
							sub: paused[0]?.name ?? "无暂停来源",
						},
						{
							tone: "slate",
							title: `${discovery?.skippedSensitive ?? 0} 个敏感项已跳过`,
							sub: "扫描不读正文",
						},
						{
							tone: "cyan",
							title: `本地候选 ${formatNumber(countFiles(discovery))} 个文件`,
							sub: `扫描于 ${shortTime(discovery?.scannedAt)}`,
						},
					]}
				/>
			</Panel>

			{(sources?.length ?? 0) === 0 ? (
				<Panel
					title="还没有纳管任何来源"
					description="先重新扫描本机，再在目录树里勾选要接入的范围。"
				>
					<Button size="sm" onClick={() => void connectRecommended()}>
						<Sparkles className="size-3.5" />
						接入推荐目录
					</Button>
				</Panel>
			) : (
				<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
					{(sources ?? []).map((source) => (
						<div key={source.id} className="glass-panel rounded-lg p-3">
							<div className="flex items-center gap-2">
								<span className="border-border bg-muted/60 grid size-7 place-items-center rounded-md border">
									{source.kind === "cookie_http" ? (
										<Server className="size-3.5" />
									) : (
										<FileText className="size-3.5" />
									)}
								</span>
								<span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
									{source.name}
								</span>
								<StatusPill
									tone={
										source.status === "active"
											? "healthy"
											: source.status === "error"
												? "risk"
												: "neutral"
									}
								>
									{source.status === "active"
										? "健康"
										: source.status === "error"
											? "异常"
											: "暂停"}
								</StatusPill>
							</div>
							<div className="text-muted-foreground mt-2 truncate text-[11px]">
								{source.kind === "cookie_http"
									? `Cookie 桥接 · ${source.configSummary.url ?? "—"}`
									: `本地目录 · ${source.configSummary.path ?? "—"}`}
							</div>
							<div className="mt-2 flex items-center justify-between text-[10.5px]">
								<span className="text-muted-foreground">
									{formatNumber(source.documentCount)} 个文档
								</span>
								<span className="text-muted-foreground">
									{shortTime(source.lastSyncedAt)}
								</span>
							</div>
						</div>
					))}
				</div>
			)}

			<Panel
				kicker="Ingestion pipeline"
				title="L6 → L2 数据面"
				description="连接器只管进 L0/L1；场景包从 L2 取数，Agent 永远不直连源系统。"
				badge={<StatusPill tone={errored.length > 0 ? "attention" : "healthy"}>{errored.length > 0 ? "单源降级" : "全链路正常"}</StatusPill>}
			>
				<div className="grid gap-2 sm:grid-cols-5">
					{[
						["L6", sources?.length ?? 0, "源系统"],
						["L5", active.length, "读连接器"],
						["L0", formatNumber(totalDocs), "原样层"],
						["L1", formatNumber(stats?.entities ?? 0), "规范层"],
						["L2", snapshot.packs.length, "服务层"],
					].map(([tag, value, label]) => (
						<div key={String(tag)} className="border-border/70 rounded-md border p-3">
							<div className="text-muted-foreground font-mono text-[10px]">{tag}</div>
							<div className="mt-1 text-[20px] leading-6 font-semibold tabular-nums">{value}</div>
							<div className="text-muted-foreground text-[10.5px]">{label}</div>
						</div>
					))}
				</div>
			</Panel>

			<div className="grid gap-4 xl:grid-cols-2">
				<Panel
					kicker="Identity"
					title="身份归一"
					action={
						<Link to="/context/identity" className={buttonVariants({ variant: "ghost", size: "sm" })}>
								查看图谱
								<ArrowRight className="size-3.5" />
							</Link>
					}
				>
					<div className="flex items-start gap-3">
						<span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
							<Fingerprint className="size-4" />
						</span>
						<div className="min-w-0">
							<div className="text-[12.5px] font-medium">
								{identityCandidates.groups} 类实体已归一
							</div>
							<div className="text-muted-foreground mt-0.5 text-[11px]">
								{identityCandidates.withAliases} 个实体带别名 · 来自 {new Set(entities.map((entity) => entity.sourceId).filter(Boolean)).size} 个来源
							</div>
						</div>
					</div>
					<div className="mt-3 grid gap-2 sm:grid-cols-3">
						<div className="border-border/70 rounded-md border p-2">
							<div className="text-muted-foreground text-[10px]">实体</div>
							<strong className="text-[13px]">{formatNumber(stats?.entities ?? 0)}</strong>
						</div>
						<div className="border-border/70 rounded-md border p-2">
							<div className="text-muted-foreground text-[10px]">关系</div>
							<strong className="text-[13px]">{formatNumber(stats?.relations ?? 0)}</strong>
						</div>
						<div className="border-border/70 rounded-md border p-2">
							<div className="text-muted-foreground text-[10px]">待人工确认</div>
							<strong className="text-[13px]">{identityCandidates.withAliases}</strong>
						</div>
					</div>
				</Panel>

				<Panel
					kicker="Ingestion log"
					title="最近摄取"
					badge={<StatusPill tone="syncing">实时</StatusPill>}
				>
					{recent.length === 0 ? (
						<p className="text-muted-foreground text-[12px]">
							还没有同步记录；接入目录后会显示每次摄取的时间与文档数。
						</p>
					) : (
						<div className="divide-border/70 divide-y text-[12px]">
							{recent.map((source) => (
								<div key={source.id} className="flex items-center gap-2 py-1.5">
									<span className="text-muted-foreground w-10 shrink-0 font-mono text-[10.5px]">
										{shortTime(source.lastSyncedAt)}
									</span>
									<span className="min-w-0 flex-1 truncate">
										{source.name} · {formatNumber(source.documentCount)} 个文档
									</span>
									<StatusPill tone={source.status === "active" ? "healthy" : "neutral"}>
										{source.status === "active" ? "完成" : "暂停"}
									</StatusPill>
								</div>
							))}
						</div>
					)}
				</Panel>
			</div>

			<div className="grid gap-4 sm:grid-cols-3">
				<StatCard label="Agent" value={snapshot.agents.length} unit="个" hint={`${snapshot.agents.filter((agent) => agent.status === "active").length} 个在线`} />
				<StatCard label="Skill / MCP" value={snapshot.skills.length + snapshot.mcpServers.length} unit="项" hint="来自本机扫描" />
				<StatCard label="凭据句柄" value={snapshot.credentials.length} unit="个" hint="0 明文入库" />
			</div>

			<p className="text-muted-foreground flex items-center gap-1.5 text-[11px]">
				<Database className="size-3" />
				来源正文留在 L0；Agent 只通过场景包拿到收窄后的引用。
			</p>
		</div>
	);
}
