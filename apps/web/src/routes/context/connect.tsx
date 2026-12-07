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
	fetchOntologyStats,
	fetchSources,
	type LocalDiscovery,
	type OntologyStats,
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
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/connect")({
	component: ConnectScreen,
});

const LOCAL_ZH = {
	eyebrow: "L5 · 采集层 · 自动扫描",
	title: "接入与数据",
	description:
		"连接器只负责把资料安全收进来。来源由检查发现，你只勾选允许读哪些目录；重复内容自动去重，单个来源失败不影响其他来源。",
	goSources: "来源加入",
	scanning: "扫描中…",
	rescan: "重新扫描来源",
	connecting: "接入中…",
	connectRecommended: "一键接入推荐",
	step1Title: "扫描本机来源",
	step1Sub: "{count} 个来源已发现",
	step2Title: "确认允许范围",
	step2Sub: "由你勾选目录",
	step3Title: "把 MCP 接给已有助手",
	step3Sub: "{count} 个助手已接入",
	step4Title: "助手开始使用任务包",
	step4Sub: "首次调用 ≤ 10 分钟",
	sourcesTitle: "来源连接",
	sourcesDesc:
		"自动扫描本机目录与已配置连接；新发现的来源默认只读，需你确认后才开始摄取正文。",
	healthy: "{active} / {total} 健康",
	scanAdded: "{count} 个来源已加入",
	scanAuthorized: "{count} 个已授权",
	scanPaused: "{count} 个已暂停",
	noPaused: "无暂停来源",
	scanSkipped: "{count} 个敏感项已跳过",
	scanNoBody: "扫描不读正文",
	scanCandidates: "本地候选 {count} 个文件",
	scanAt: "扫描于 {time}",
	emptySourcesTitle: "还没有加入任何来源",
	emptySourcesDesc: "先重新扫描本机，再在目录树里勾选要接入的范围。",
	connectRecommendedDir: "接入推荐目录",
	statusHealthy: "健康",
	statusError: "异常",
	statusPaused: "暂停",
	cookieBridgeKind: "Cookie 桥接 · {value}",
	localDirKind: "本地目录 · {value}",
	docCount: "{count} 个文档",
	pipelineTitle: "L6 → L2 数据面",
	pipelineDesc:
		"连接器只管把资料收进来；助手通过任务包拿整理后的引用，不直连源系统。",
	pipelineDegraded: "单源降级",
	pipelineHealthy: "全链路正常",
	sourceSystem: "源系统",
	connector: "读连接器",
	rawLayer: "原样层",
	canonicalLayer: "规范层",
	serviceLayer: "服务层",
	identityTitle: "身份归一",
	viewGraph: "查看图谱",
	identityGroups: "{count} 类实体已归一",
	identityAliases: "{count} 个实体带别名 · 来自 {sources} 个来源",
	fieldEntities: "实体",
	fieldRelations: "关系",
	fieldPending: "待人工确认",
	recentTitle: "最近摄取",
	live: "实时",
	noRecent: "还没有同步记录；接入目录后会显示每次摄取的时间与文档数。",
	docCountInline: "{name} · {count} 个文档",
	done: "完成",
	paused: "暂停",
	statAgent: "助手",
	unitAgents: "个",
	unitItems: "项",
	skillMcp: "技能 / MCP",
	hintOnline: "{count} 个在线",
	hintScan: "来自本机扫描",
	credentials: "凭据代号",
	hintNoPlaintext: "0 明文入库",
	footer: "来源原文留在原始层；助手只通过任务包拿到收紧后的引用。",
	noNewRecommended: "没有新的推荐来源；已接入目录无需重复接入。",
	localScanName: "本地扫描 · {name}",
	unknownError: "未知错误",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "L5 · ingestion · auto scan",
	title: "Access & data",
	description:
		"Connectors only bring material in safely. Sources are discovered by inspection and you tick which directories may be read; duplicates are deduped and one failing source does not affect others.",
	goSources: "Add sources",
	scanning: "Scanning…",
	rescan: "Rescan sources",
	connecting: "Connecting…",
	connectRecommended: "Connect recommended",
	step1Title: "Scan local sources",
	step1Sub: "{count} sources discovered",
	step2Title: "Confirm allowed scope",
	step2Sub: "You tick the directories",
	step3Title: "Connect MCP to existing Agents",
	step3Sub: "{count} agents connected",
	step4Title: "Assistants start using task packs",
	step4Sub: "First call ≤ 10 minutes",
	sourcesTitle: "Source connections",
	sourcesDesc:
		"Automatically scans local directories and configured connections; newly discovered sources are read-only until you confirm and body ingestion begins.",
	healthy: "{active} / {total} healthy",
	scanAdded: "{count} sources added",
	scanAuthorized: "{count} authorized",
	scanPaused: "{count} paused",
	noPaused: "No paused sources",
	scanSkipped: "{count} sensitive items skipped",
	scanNoBody: "Scan does not read bodies",
	scanCandidates: "{count} local candidate files",
	scanAt: "Scanned {time}",
	emptySourcesTitle: "No sources added yet",
	emptySourcesDesc:
		"Rescan this machine first, then tick the scope to connect in the directory tree.",
	connectRecommendedDir: "Connect recommended directories",
	statusHealthy: "Healthy",
	statusError: "Error",
	statusPaused: "Paused",
	cookieBridgeKind: "Cookie bridge · {value}",
	localDirKind: "Local directory · {value}",
	docCount: "{count} documents",
	pipelineTitle: "L6 → L2 data plane",
	pipelineDesc:
		"Connectors only ingest material; assistants receive curated references through task packs and never connect to source systems directly.",
	pipelineDegraded: "Single-source degraded",
	pipelineHealthy: "All links healthy",
	sourceSystem: "Source systems",
	connector: "Read connectors",
	rawLayer: "Raw layer",
	canonicalLayer: "Canonical layer",
	serviceLayer: "Service layer",
	identityTitle: "Identity normalization",
	viewGraph: "View graph",
	identityGroups: "{count} entity types normalized",
	identityAliases: "{count} entities with aliases · from {sources} sources",
	fieldEntities: "Entities",
	fieldRelations: "Relations",
	fieldPending: "Pending human review",
	recentTitle: "Recent ingestion",
	live: "Live",
	noRecent:
		"No sync records yet; after connecting directories, each ingestion shows its time and document count.",
	docCountInline: "{name} · {count} documents",
	done: "Done",
	paused: "Paused",
	statAgent: "Agent",
	unitAgents: "agents",
	unitItems: "items",
	skillMcp: "Skill / MCP",
	hintOnline: "{count} online",
	hintScan: "From local scan",
	credentials: "Credential aliases",
	hintNoPlaintext: "0 plaintext stored",
	footer:
		"Raw text stays in the raw layer; assistants only receive narrowed references through task packs.",
	noNewRecommended:
		"No new recommended sources; connected directories do not need to be reconnected.",
	localScanName: "Local scan · {name}",
	unknownError: "Unknown error",
};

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
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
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
			setLoadingError(
				cause instanceof Error ? cause : new Error(String(cause)),
			);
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
				(sources ?? [])
					.map((source) => source.configSummary.path)
					.filter(Boolean),
			);
			const roots = (discovery?.nodes ?? []).filter(
				(node) => !connected.has(node.path) && node.ingestable,
			);
			if (roots.length === 0) {
				throw new Error(t("noNewRecommended"));
			}
			for (const node of roots) {
				const created = await createLocalSource({
					name: t("localScanName", { name: node.name }),
					path: node.path,
					scopes: [slugScope(node.path)],
				});
				await syncSource(created.id);
			}
		});

	const identityCandidates = useMemo(() => {
		const byName = new Map<string, EntityLite[]>();
		for (const entity of entities) {
			if (
				!["person", "organization", "company", "customer"].includes(entity.type)
			) {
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
			.sort(
				(left, right) => (right.lastSyncedAt ?? 0) - (left.lastSyncedAt ?? 0),
			)
			.slice(0, 5);
	}, [sources]);

	if (status === "loading" || loading) {
		return <ScreenSkeleton stats={4} rows={2} />;
	}
	if (status === "error" || !snapshot) {
		return (
			<ScreenError
				error={error ?? new Error(t("unknownError"))}
				onRetry={retry}
			/>
		);
	}
	if (loadingError) {
		return <ScreenError error={loadingError} onRetry={() => void load()} />;
	}

	const active = (sources ?? []).filter((source) => source.status === "active");
	const paused = (sources ?? []).filter((source) => source.status === "paused");
	const errored = (sources ?? []).filter((source) => source.status === "error");
	const totalDocs = (sources ?? []).reduce(
		(sum, source) => sum + source.documentCount,
		0,
	);
	const steps = [
		{
			title: t("step1Title"),
			sub: t("step1Sub", { count: sources?.length ?? 0 }),
			done: (sources?.length ?? 0) > 0,
		},
		{
			title: t("step2Title"),
			sub: t("step2Sub"),
			done: (sources?.length ?? 0) > 0,
		},
		{
			title: t("step3Title"),
			sub: t("step3Sub", { count: snapshot.agents.length }),
			done: snapshot.agents.length > 0,
		},
		{
			title: t("step4Title"),
			sub: t("step4Sub"),
			done: snapshot.packs.some((pack) => pack.status === "active"),
		},
	];

	return (
		<div className="space-y-5">
			<PageHeader
				tone="cyan"
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<>
						<Link
							to="/context/sources"
							className={buttonVariants({ variant: "ghost", size: "sm" })}
						>
							<ArrowRight className="size-3.5" />
							{t("goSources")}
						</Link>
						<Button
							variant="outline"
							size="sm"
							disabled={busy !== null}
							onClick={() => void rescan()}
						>
							<RefreshCw className="size-3.5" />
							{busy === "scan" ? t("scanning") : t("rescan")}
						</Button>
						<Button
							size="sm"
							disabled={busy !== null}
							onClick={() => void connectRecommended()}
						>
							<Sparkles className="size-3.5" />
							{busy === "recommend" ? t("connecting") : t("connectRecommended")}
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
							<span className="block truncate text-[12px] font-medium">
								{step.title}
							</span>
							<span className="text-muted-foreground block truncate text-[10.5px]">
								{step.sub}
							</span>
						</span>
					</div>
				))}
			</div>

			<Panel
				kicker="Sources"
				title={t("sourcesTitle")}
				description={t("sourcesDesc")}
				badge={
					<StatusPill tone={errored.length > 0 ? "attention" : "healthy"}>
						{t("healthy", {
							active: active.length,
							total: sources?.length ?? 0,
						})}
					</StatusPill>
				}
			>
				<ScanStrip
					className="border-t-0 pt-1"
					items={[
						{
							tone: "green",
							title: t("scanAdded", { count: sources?.length ?? 0 }),
							sub: t("scanAuthorized", { count: active.length }),
						},
						{
							tone: paused.length > 0 ? "amber" : "slate",
							title: t("scanPaused", { count: paused.length }),
							sub: paused[0]?.name ?? t("noPaused"),
						},
						{
							tone: "slate",
							title: t("scanSkipped", {
								count: discovery?.skippedSensitive ?? 0,
							}),
							sub: t("scanNoBody"),
						},
						{
							tone: "cyan",
							title: t("scanCandidates", {
								count: formatNumber(countFiles(discovery)),
							}),
							sub: t("scanAt", { time: shortTime(discovery?.scannedAt) }),
						},
					]}
				/>
			</Panel>

			{(sources?.length ?? 0) === 0 ? (
				<Panel
					title={t("emptySourcesTitle")}
					description={t("emptySourcesDesc")}
				>
					<Button size="sm" onClick={() => void connectRecommended()}>
						<Sparkles className="size-3.5" />
						{t("connectRecommendedDir")}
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
										? t("statusHealthy")
										: source.status === "error"
											? t("statusError")
											: t("statusPaused")}
								</StatusPill>
							</div>
							<div className="text-muted-foreground mt-2 truncate text-[11px]">
								{source.kind === "cookie_http"
									? t("cookieBridgeKind", {
											value: source.configSummary.url ?? "—",
										})
									: t("localDirKind", {
											value: source.configSummary.path ?? "—",
										})}
							</div>
							<div className="mt-2 flex items-center justify-between text-[10.5px]">
								<span className="text-muted-foreground">
									{t("docCount", {
										count: formatNumber(source.documentCount),
									})}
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
				title={t("pipelineTitle")}
				description={t("pipelineDesc")}
				badge={
					<StatusPill tone={errored.length > 0 ? "attention" : "healthy"}>
						{errored.length > 0 ? t("pipelineDegraded") : t("pipelineHealthy")}
					</StatusPill>
				}
			>
				<div className="grid gap-2 sm:grid-cols-5">
					{[
						["L6", sources?.length ?? 0, t("sourceSystem")],
						["L5", active.length, t("connector")],
						["L0", formatNumber(totalDocs), t("rawLayer")],
						["L1", formatNumber(stats?.entities ?? 0), t("canonicalLayer")],
						["L2", snapshot.packs.length, t("serviceLayer")],
					].map(([tag, value, label]) => (
						<div
							key={String(tag)}
							className="border-border/70 rounded-md border p-3"
						>
							<div className="text-muted-foreground font-mono text-[10px]">
								{tag}
							</div>
							<div className="mt-1 text-[20px] leading-6 font-semibold tabular-nums">
								{value}
							</div>
							<div className="text-muted-foreground text-[10.5px]">{label}</div>
						</div>
					))}
				</div>
			</Panel>

			<div className="grid gap-4 xl:grid-cols-2">
				<Panel
					kicker="Identity"
					title={t("identityTitle")}
					action={
						<Link
							to="/context/identity"
							className={buttonVariants({ variant: "ghost", size: "sm" })}
						>
							{t("viewGraph")}
							<ArrowRight className="size-3.5" />
						</Link>
					}
				>
					<div className="flex items-start gap-3">
						<span className="bg-muted grid size-9 shrink-0 place-items-center rounded-full">
							<Fingerprint className="size-4" />
						</span>
						<div className="min-w-0">
							<div className="text-[12.5px] font-medium">
								{t("identityGroups", { count: identityCandidates.groups })}
							</div>
							<div className="text-muted-foreground mt-0.5 text-[11px]">
								{t("identityAliases", {
									count: identityCandidates.withAliases,
									sources: new Set(
										entities.map((entity) => entity.sourceId).filter(Boolean),
									).size,
								})}
							</div>
						</div>
					</div>
					<div className="mt-3 grid gap-2 sm:grid-cols-3">
						<div className="border-border/70 rounded-md border p-2">
							<div className="text-muted-foreground text-[10px]">
								{t("fieldEntities")}
							</div>
							<strong className="text-[13px]">
								{formatNumber(stats?.entities ?? 0)}
							</strong>
						</div>
						<div className="border-border/70 rounded-md border p-2">
							<div className="text-muted-foreground text-[10px]">
								{t("fieldRelations")}
							</div>
							<strong className="text-[13px]">
								{formatNumber(stats?.relations ?? 0)}
							</strong>
						</div>
						<div className="border-border/70 rounded-md border p-2">
							<div className="text-muted-foreground text-[10px]">
								{t("fieldPending")}
							</div>
							<strong className="text-[13px]">
								{identityCandidates.withAliases}
							</strong>
						</div>
					</div>
				</Panel>

				<Panel
					kicker="Ingestion log"
					title={t("recentTitle")}
					badge={<StatusPill tone="syncing">{t("live")}</StatusPill>}
				>
					{recent.length === 0 ? (
						<p className="text-muted-foreground text-[12px]">{t("noRecent")}</p>
					) : (
						<div className="divide-border/70 divide-y text-[12px]">
							{recent.map((source) => (
								<div key={source.id} className="flex items-center gap-2 py-1.5">
									<span className="text-muted-foreground w-10 shrink-0 font-mono text-[10.5px]">
										{shortTime(source.lastSyncedAt)}
									</span>
									<span className="min-w-0 flex-1 truncate">
										{t("docCountInline", {
											name: source.name,
											count: formatNumber(source.documentCount),
										})}
									</span>
									<StatusPill
										tone={source.status === "active" ? "healthy" : "neutral"}
									>
										{source.status === "active" ? t("done") : t("paused")}
									</StatusPill>
								</div>
							))}
						</div>
					)}
				</Panel>
			</div>

			<div className="grid gap-4 sm:grid-cols-3">
				<StatCard
					label={t("statAgent")}
					value={snapshot.agents.length}
					unit={t("unitAgents")}
					hint={t("hintOnline", {
						count: snapshot.agents.filter((agent) => agent.status === "active")
							.length,
					})}
				/>
				<StatCard
					label={t("skillMcp")}
					value={snapshot.skills.length + snapshot.mcpServers.length}
					unit={t("unitItems")}
					hint={t("hintScan")}
				/>
				<StatCard
					label={t("credentials")}
					value={snapshot.credentials.length}
					unit={t("unitAgents")}
					hint={t("hintNoPlaintext")}
				/>
			</div>

			<p className="text-muted-foreground flex items-center gap-1.5 text-[11px]">
				<Database className="size-3" />
				{t("footer")}
			</p>
		</div>
	);
}
