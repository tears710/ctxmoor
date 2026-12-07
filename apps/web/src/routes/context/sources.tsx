import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import {
	Brain,
	Check,
	Database,
	FileText,
	RefreshCw,
	ShieldCheck,
	Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	createLocalSource,
	discoverLocalTree,
	fetchSources,
	type LocalDiscovery,
	type LocalTreeNode,
	type SourceDto,
	syncSource,
} from "@/features/context/daemon-client";
import { shortTime } from "@/features/context/mock-data";
import { useSnapshot } from "@/features/context/mock-state";
import {
	formatNumber,
	PageHeader,
	Panel,
	ScanStrip,
	ScopeChip,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/sources")({
	component: SourcesScreen,
});

const LOCAL_ZH = {
	eyebrow: "连接器工作室 · 自动发现 · 声明式配方",
	title: "资料来源",
	description:
		"只读检查本机目录和已配置的连接，为每个来源列一份可看懂的同步草案。正文经加密后入库，可版本回滚和彻底删除；凭据只留代号。",
	scanning: "扫描中…",
	rescan: "重新扫描",
	connectRecommended: "一键加入推荐",
	chipReadonly: "只读元数据",
	chipRecipe: "同步方案自动生成",
	chipHuman: "人工只放行范围",
	chipDrift: "漂移只提提案",
	scanTitle: "来源扫描结果",
	scanDesc:
		"最近扫描 {time} · 3 个常用目录 · {count} 个可接入文件 · 扫描只看结构；收录后正文加密入库。",
	readonlyScan: "只读扫描",
	scanAdded: "{count} 个来源已加入",
	scanHealthySub: "{count} 个健康",
	scanCandidates: "{count} 个候选建议",
	scanCandidatesSub: "勾选目录后可一键接入",
	scanSkipped: "{count} 项已跳过",
	scanSkippedSub: "敏感 / 不支持 / 层级过深",
	scanNoWrite: "0 个写权限",
	scanNoWriteSub: "扫描器严格只读",
	candidateEmpty:
		"没有发现新的候选来源；先运行一次扫描或在本地文件里接入目录。",
	recipePlaceholder: "选择左侧候选来源查看 Recipe",
	certified: "已认证",
	syncFailed: "同步失败",
	paused: "已暂停",
	pendingJoin: "待加入",
	verifying: "验证中…",
	resync: "重新同步验证",
	discoveredTitle: "候选来源",
	readonlyMeta: "只读元数据",
	joined: "已加入",
	suggested: "建议",
	cookieAlias: "Cookie · 代号",
	manifestIngested: "清单 · 内容已收录",
	manifestPending: "清单 · 待收录",
	localHash: "本地 · 哈希",
	entryCount: "{count} 项清单",
	docCount: "{count} 文档",
	connectSync: "接入并同步",
	boundaryNote:
		"凭据只使用本机代号；正文与网页指令不能改变 Recipe、授权或动作策略。",
	boundaryTitle: "认证、增量与数据边界",
	kindCookie: "C2 · Cookie",
	kindFile: "C0 · 文件",
	cookieReadonly: "Cookie · 只读抓取",
	localReadonly: "本地目录 · 只读",
	cookieCred: "凭据存于钥匙串，URL 先经本机服务校验",
	localCred: "只读取选定目录，敏感文件名与二进制跳过",
	confirmed: "已确认",
	toConfirm: "待确认",
	cursorCookie: "增量游标 · last_sync_at",
	cursorFile: "增量游标 · 文件哈希",
	dedupe: "重复内容按哈希去重，不重复入库",
	piiTitle: "PII · 默认遮罩",
	piiDesc: "进入 Context Pack 前再次收窄；不进入模型上下文",
	masked: "默认遮罩",
	recipeMaterialized: "物化完成",
	verifyTitle: "验证结果",
	needsHandling: "需处理",
	docCountBadge: "{count} 文档",
	notJoined: "未加入",
	metricIncremental: "增量与哈希",
	metricIncrementalValue: "{count} 个文档",
	metricLastSync: "最近同步",
	metricError: "错误",
	none: "无",
	statJoined: "已加入来源",
	statDocs: "L0 文档",
	statCandidates: "扫描候选",
	statUnit: "个",
	hintHealthy: "{count} 个健康",
	hintFromSynced: "来自已同步来源",
	hintSyncFailed: "{count} 个来源同步失败",
	hintNoFail: "无同步失败",
	noRecommended: "没有新的推荐来源；已加入的目录不用重复加。",
	localScanName: "本地扫描 · {name}",
	candidateLocalDir: "本地目录 · {name}",
	candidateDetailLocal: "{docs} 个可接入文件 · {entries} 个一级条目",
	candidateCookie: "Cookie 桥接 · {value}",
	cookieExternal: "外部系统",
	candidateManifest: "{kind} · {client} · {count} 项清单",
	agentMemory: "助手记忆",
	agentKnowledge: "助手知识",
	unknown: "未知",
	stepDiscover: "发现",
	stepInfer: "推断",
	stepGenerate: "生成",
	stepVerify: "试运行",
	stepCertify: "认证",
	stepPublish: "发布",
	stepMonitor: "监控",
	fMode: "mode: deterministic",
	fCookieCred: "credential: keychain handle (非明文)",
	fPath: "path: 选定目录（仅此目录）",
	fCursorFile: "cursor: file hash  limit: 200 docs",
	fSkip: "skip: sensitive_names / binary_ext",
	fScopeLocal: "scope: 自动生成 source:local:*",
	fDrift: "on_drift: propose_only  on_failure: isolate",
	kickerInference: "Inference · 可解释、可修改",
	kickerRecipe: "Generated contract · 非自由执行代码",
	kickerVerification: "Verification · 真实同步状态",
	checkpoint: "检查点",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Connector Studio · auto discovery · declarative Recipe",
	title: "Data sources",
	description:
		"Read-only inspection of local directories and configured connections, with a readable sync draft per source. Bodies are encrypted on ingest, support version rollback and hard delete; credentials keep only an alias.",
	scanning: "Scanning…",
	rescan: "Rescan",
	connectRecommended: "Add recommended",
	chipReadonly: "Read-only metadata",
	chipRecipe: "Recipe auto-generated",
	chipHuman: "Humans only approve scope",
	chipDrift: "Drift only proposes",
	scanTitle: "Source scan results",
	scanDesc:
		"Last scan {time} · 3 common directories · {count} ingestable files · scans look only at structure; bodies are encrypted after ingestion.",
	readonlyScan: "Read-only scan",
	scanAdded: "{count} sources added",
	scanHealthySub: "{count} healthy",
	scanCandidates: "{count} candidate suggestions",
	scanCandidatesSub: "Tick a directory to add in one click",
	scanSkipped: "{count} skipped",
	scanSkippedSub: "Sensitive / unsupported / too deep",
	scanNoWrite: "0 write permissions",
	scanNoWriteSub: "Scanner is strictly read-only",
	candidateEmpty:
		"No new candidate sources found; run a scan first or add a directory under local files.",
	recipePlaceholder: "Select a candidate on the left to view its Recipe",
	certified: "Certified",
	syncFailed: "Sync failed",
	paused: "Paused",
	pendingJoin: "To add",
	verifying: "Verifying…",
	resync: "Resync to verify",
	discoveredTitle: "Candidate sources",
	readonlyMeta: "Read-only metadata",
	joined: "Added",
	suggested: "Suggested",
	cookieAlias: "Cookie · alias",
	manifestIngested: "Manifest · content ingested",
	manifestPending: "Manifest · pending ingest",
	localHash: "Local · hash",
	entryCount: "{count} manifest entries",
	docCount: "{count} docs",
	connectSync: "Add & sync",
	boundaryNote:
		"Credentials use only a local alias; bodies and web instructions cannot change the Recipe, grants or action policy.",
	boundaryTitle: "Auth, incremental sync and data boundary",
	kindCookie: "C2 · Cookie",
	kindFile: "C0 · Files",
	cookieReadonly: "Cookie · read-only fetch",
	localReadonly: "Local directory · read-only",
	cookieCred:
		"Credential lives in the keychain; the URL is validated by the daemon first",
	localCred:
		"Only the selected directory is read; sensitive names and binaries are skipped",
	confirmed: "Confirmed",
	toConfirm: "To confirm",
	cursorCookie: "Incremental cursor · last_sync_at",
	cursorFile: "Incremental cursor · file hash",
	dedupe: "Duplicates are deduped by hash and not re-ingested",
	piiTitle: "PII · masked by default",
	piiDesc:
		"Narrowed again before entering a Context Pack; never enters the model context",
	masked: "Masked by default",
	recipeMaterialized: "Materialized",
	verifyTitle: "Verification result",
	needsHandling: "Needs attention",
	docCountBadge: "{count} docs",
	notJoined: "Not added",
	metricIncremental: "Incremental & hash",
	metricIncrementalValue: "{count} docs",
	metricLastSync: "Last sync",
	metricError: "Error",
	none: "None",
	statJoined: "Connected sources",
	statDocs: "L0 documents",
	statCandidates: "Scan candidates",
	statUnit: "items",
	hintHealthy: "{count} healthy",
	hintFromSynced: "From synced sources",
	hintSyncFailed: "{count} sources failed to sync",
	hintNoFail: "No sync failures",
	noRecommended:
		"No new recommended sources; added directories do not need to be re-added.",
	localScanName: "Local scan · {name}",
	candidateLocalDir: "Local directory · {name}",
	candidateDetailLocal: "{docs} ingestable files · {entries} top-level entries",
	candidateCookie: "Cookie bridge · {value}",
	cookieExternal: "External system",
	candidateManifest: "{kind} · {client} · {count} manifest entries",
	agentMemory: "Agent memory",
	agentKnowledge: "Agent knowledge",
	unknown: "Unknown",
	stepDiscover: "Discover",
	stepInfer: "Infer",
	stepGenerate: "Generate",
	stepVerify: "Dry-run",
	stepCertify: "Certify",
	stepPublish: "Publish",
	stepMonitor: "Monitor",
	fMode: "mode: deterministic",
	fCookieCred: "credential: keychain handle (not plaintext)",
	fPath: "path: selected directory only",
	fCursorFile: "cursor: file hash  limit: 200 docs",
	fSkip: "skip: sensitive_names / binary_ext",
	fScopeLocal: "scope: auto-generate source:local:*",
	fDrift: "on_drift: propose_only  on_failure: isolate",
	kickerInference: "Inference · explainable, editable",
	kickerRecipe: "Generated contract · not free-form code",
	kickerVerification: "Verification · real sync status",
	checkpoint: "Checkpoint",
};

type RecipeStep =
	| "discover"
	| "infer"
	| "generate"
	| "verify"
	| "certify"
	| "publish"
	| "monitor";

const STEP_LABEL: Array<[RecipeStep, keyof typeof LOCAL_ZH]> = [
	["discover", "stepDiscover"],
	["infer", "stepInfer"],
	["generate", "stepGenerate"],
	["verify", "stepVerify"],
	["certify", "stepCertify"],
	["publish", "stepPublish"],
	["monitor", "stepMonitor"],
];

type Localize = (
	key: keyof typeof LOCAL_ZH,
	vars?: Record<string, string | number>,
) => string;

interface Candidate {
	id: string;
	name: string;
	kind: "local" | "cookie" | "manifest";
	detail: string;
	path?: string;
	source?: SourceDto;
	docs: number;
	rootName?: string;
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

function sourceSteps(source: SourceDto | undefined): RecipeStep {
	if (!source) return "discover";
	if (source.status === "active" && source.lastSyncedAt) return "monitor";
	if (source.lastError) return "verify";
	if (source.documentCount > 0) return "certify";
	return "verify";
}

function stepState(
	step: RecipeStep,
	current: RecipeStep,
): "done" | "current" | "todo" {
	const order = STEP_LABEL.map(([id]) => id);
	const index = order.indexOf(step);
	const at = order.indexOf(current);
	if (index < at) return "done";
	if (index === at) return "current";
	return "todo";
}

function countIngestable(nodes: LocalTreeNode[]): number {
	return nodes.reduce((sum, node) => {
		if (node.kind === "file") return sum + (node.ingestable ? 1 : 0);
		return sum + countIngestable(node.children ?? []);
	}, 0);
}

function formulaFor(candidate: Candidate | null, t: Localize): string[] {
	if (!candidate) return [];
	if (candidate.kind === "cookie") {
		return [
			"source: cookie.http",
			t("fMode"),
			t("fCookieCred"),
			"scope: [source:http:*]",
			"cursor: last_sync_at  limit: 60/min",
			"pii: mask  idempotency: url + hash",
			t("fDrift"),
		];
	}
	return [
		"source: local.files",
		t("fMode"),
		t("fPath"),
		t("fCursorFile"),
		t("fSkip"),
		t("fScopeLocal"),
		t("fDrift"),
	];
}

function SourcesScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const { snapshot, retry } = useSnapshot();
	const [sources, setSources] = useState<SourceDto[] | null>(null);
	const [discovery, setDiscovery] = useState<LocalDiscovery | null>(null);
	const [error, setError] = useState<Error | null>(null);
	const [scanning, setScanning] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [selectedId, setSelectedId] = useState<string | null>(null);

	const load = useCallback(async () => {
		setScanning(true);
		setError(null);
		try {
			const [nextSources, nextDiscovery] = await Promise.all([
				fetchSources(),
				discoverLocalTree(),
			]);
			setSources(nextSources);
			setDiscovery(nextDiscovery);
			setSelectedId((current) => current ?? nextSources[0]?.id ?? null);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		} finally {
			setScanning(false);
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

	const candidates = useMemo<Candidate[]>(() => {
		const list: Candidate[] = [];
		const connected = new Set(
			(sources ?? [])
				.map((source) => source.configSummary.path)
				.filter(Boolean),
		);
		for (const root of discovery?.nodes ?? []) {
			if (connected.has(root.path)) continue;
			const docs = countIngestable(root.children ?? []);
			if (docs === 0 && root.children?.length === 0) continue;
			list.push({
				id: `local:${root.path}`,
				name: t("candidateLocalDir", { name: root.name }),
				kind: "local",
				detail: t("candidateDetailLocal", {
					docs,
					entries: root.children?.length ?? 0,
				}),
				path: root.path,
				docs,
				rootName: root.name,
			});
		}
		for (const source of sources ?? []) {
			list.push({
				id: source.id,
				name: source.name,
				kind:
					source.kind === "cookie_http"
						? "cookie"
						: source.kind === "agent_memory" ||
								source.kind === "agent_knowledge"
							? "manifest"
							: "local",
				detail:
					source.kind === "cookie_http"
						? t("candidateCookie", {
								value: source.configSummary.url ?? t("cookieExternal"),
							})
						: source.kind === "agent_memory" ||
								source.kind === "agent_knowledge"
							? t("candidateManifest", {
									kind:
										source.kind === "agent_memory"
											? t("agentMemory")
											: t("agentKnowledge"),
									client: source.configSummary.client ?? t("unknown"),
									count: source.configSummary.entryCount ?? 0,
								})
							: t("candidateLocalDir", {
									name: source.configSummary.path ?? "—",
								}),
				path: source.configSummary.path ?? source.configSummary.root,
				source,
				docs: source.documentCount,
			});
		}
		return list;
		// t 随语言变化，需要重新生成候选文案
	}, [discovery, sources, t]);

	const selected =
		candidates.find((candidate) => candidate.id === selectedId) ??
		candidates.find((candidate) => candidate.source) ??
		candidates[0] ??
		null;
	const currentStep = sourceSteps(selected?.source);
	const active = (sources ?? []).filter((source) => source.status === "active");
	const errored = (sources ?? []).filter((source) => source.status === "error");
	const documents = (sources ?? []).reduce(
		(sum, source) => sum + source.documentCount,
		0,
	);
	const scanCandidates = snapshot?.candidates.length ?? 0;

	const connectCandidate = async (candidate: Candidate) => {
		if (candidate.source || !candidate.path) {
			return;
		}
		await run(`connect-${candidate.id}`, async () => {
			const created = await createLocalSource({
				name: t("localScanName", {
					name: candidate.rootName ?? candidate.name,
				}),
				path: candidate.path as string,
				scopes: [slugScope(candidate.path as string)],
			});
			await syncSource(created.id);
			setSelectedId(created.id);
		});
	};

	const verify = async () => {
		if (!selected?.source) return;
		const id = selected.source.id;
		await run(`verify-${id}`, () => syncSource(id));
	};

	const connectRecommended = async () => {
		const recommended = candidates.filter(
			(candidate) =>
				!candidate.source && candidate.kind === "local" && candidate.docs > 0,
		);
		if (recommended.length === 0) {
			setActionError(t("noRecommended"));
			return;
		}
		await run("recommend", async () => {
			for (const candidate of recommended) {
				const created = await createLocalSource({
					name: t("localScanName", {
						name: candidate.rootName ?? candidate.name,
					}),
					path: candidate.path as string,
					scopes: [slugScope(candidate.path as string)],
				});
				await syncSource(created.id);
			}
		});
	};

	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}
	if (!sources || !discovery) {
		return <ScreenSkeleton stats={3} rows={2} />;
	}

	const steps = formulaFor(selected, t);

	return (
		<div className="space-y-5">
			<PageHeader
				tone="cyan"
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							disabled={scanning}
							onClick={() => void load()}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? t("scanning") : t("rescan")}
						</Button>
						<Button
							size="sm"
							disabled={busy !== null}
							onClick={() => void connectRecommended()}
						>
							<Sparkles className="size-3.5" />
							{t("connectRecommended")}
						</Button>
					</>
				}
			/>

			<div className="text-muted-foreground flex flex-wrap gap-1.5 text-[11px]">
				{[
					t("chipReadonly"),
					t("chipRecipe"),
					t("chipHuman"),
					t("chipDrift"),
				].map((item) => (
					<span
						key={item}
						className="border-border bg-muted/50 rounded border px-1.5 py-0.5"
					>
						{item}
					</span>
				))}
			</div>

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			<Panel
				kicker="Auto discovery"
				title={t("scanTitle")}
				description={t("scanDesc", {
					time: shortTime(discovery.scannedAt),
					count: formatNumber(discovery.documents),
				})}
				badge={<StatusPill tone="healthy">{t("readonlyScan")}</StatusPill>}
			>
				<ScanStrip
					className="border-t-0 pt-1"
					items={[
						{
							tone: "green",
							title: t("scanAdded", { count: sources?.length ?? 0 }),
							sub: t("scanHealthySub", { count: active.length }),
						},
						{
							tone: "amber",
							title: t("scanCandidates", {
								count: candidates.filter((c) => !c.source).length,
							}),
							sub: t("scanCandidatesSub"),
						},
						{
							tone: "slate",
							title: t("scanSkipped", {
								count:
									discovery.skippedSensitive + discovery.skippedUnsupported,
							}),
							sub: t("scanSkippedSub"),
						},
						{
							tone: "cyan",
							title: t("scanNoWrite"),
							sub: t("scanNoWriteSub"),
						},
					]}
				/>
			</Panel>

			<Panel
				kicker={`Recipe lifecycle · ${selected?.source?.id ?? "recipe_candidate"}`}
				title={selected?.name ?? t("recipePlaceholder")}
				badge={
					selected?.source ? (
						<StatusPill
							tone={
								selected.source.status === "active"
									? "healthy"
									: selected.source.status === "error"
										? "risk"
										: "neutral"
							}
						>
							{selected.source.status === "active"
								? t("certified")
								: selected.source.status === "error"
									? t("syncFailed")
									: t("paused")}
						</StatusPill>
					) : (
						<StatusPill tone="attention">{t("pendingJoin")}</StatusPill>
					)
				}
				action={
					selected?.source ? (
						<Button
							variant="outline"
							size="sm"
							disabled={busy !== null}
							onClick={() => void verify()}
						>
							<RefreshCw className="size-3.5" />
							{busy?.startsWith("verify") ? t("verifying") : t("resync")}
						</Button>
					) : null
				}
			>
				<div className="grid gap-1.5 sm:grid-cols-7">
					{STEP_LABEL.map(([step, label]) => {
						const state = stepState(step, currentStep);
						return (
							<div
								key={step}
								className={cn(
									"flex h-14 flex-col justify-center rounded-md border px-2.5",
									state === "done" && "border-emerald-400/30 bg-emerald-400/5",
									state === "current" && "border-amber-400/40 bg-amber-400/10",
									state === "todo" && "border-border/60 bg-muted/20",
								)}
							>
								<span className="text-muted-foreground font-mono text-[9.5px]">
									0{STEP_LABEL.findIndex(([id]) => id === step) + 1}
								</span>
								<span className="flex items-center gap-1 text-[12px] font-medium">
									{state === "done" ? (
										<Check className="size-3 text-emerald-500" />
									) : null}
									{t(label)}
								</span>
							</div>
						);
					})}
				</div>
			</Panel>

			<div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
				<Panel
					kicker="Discovered candidates"
					title={t("discoveredTitle")}
					badge={<StatusPill tone="syncing">{t("readonlyMeta")}</StatusPill>}
				>
					<div className="space-y-2">
						{candidates.length === 0 ? (
							<p className="text-muted-foreground text-[12px]">
								{t("candidateEmpty")}
							</p>
						) : null}
						{candidates.map((candidate) => (
							<button
								key={candidate.id}
								type="button"
								onClick={() => setSelectedId(candidate.id)}
								className={cn(
									"w-full rounded-md border p-3 text-left transition-colors",
									selected?.id === candidate.id
										? "border-primary/40 bg-muted/60"
										: "border-border/70 hover:bg-muted/30",
								)}
							>
								<div className="flex items-center gap-2">
									<span className="border-border bg-background grid size-7 place-items-center rounded-md border">
										{candidate.kind === "cookie" ? (
											<Database className="size-3.5" />
										) : candidate.kind === "manifest" ? (
											<Brain className="size-3.5" />
										) : (
											<FileText className="size-3.5" />
										)}
									</span>
									<strong className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
										{candidate.name}
									</strong>
									<StatusPill tone={candidate.source ? "healthy" : "attention"}>
										{candidate.source ? t("joined") : t("suggested")}
									</StatusPill>
								</div>
								<p className="text-muted-foreground mt-1.5 truncate text-[11.5px]">
									{candidate.detail}
								</p>
								<div className="mt-1.5 flex items-center gap-1">
									<ScopeChip>
										{candidate.kind === "cookie"
											? "C2"
											: candidate.kind === "manifest"
												? "M0"
												: "C0"}
									</ScopeChip>
									<ScopeChip muted>
										{candidate.kind === "cookie"
											? t("cookieAlias")
											: candidate.kind === "manifest"
												? candidate.source?.configSummary.contentIngested
													? t("manifestIngested")
													: t("manifestPending")
												: t("localHash")}
									</ScopeChip>
									<ScopeChip muted>
										{candidate.kind === "manifest"
											? t("entryCount", {
													count:
														candidate.source?.configSummary.entryCount ?? 0,
												})
											: t("docCount", { count: candidate.docs })}
									</ScopeChip>
								</div>
								{!candidate.source && candidate.path ? (
									<div className="mt-2">
										<Button
											size="sm"
											variant="outline"
											disabled={busy !== null}
											onClick={(event) => {
												event.stopPropagation();
												void connectCandidate(candidate);
											}}
										>
											<Check className="size-3.5" />
											{t("connectSync")}
										</Button>
									</div>
								) : null}
							</button>
						))}
					</div>
					<div className="text-muted-foreground border-border/70 mt-3 flex items-start gap-2 border-t pt-3 text-[11px] leading-4">
						<ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
						{t("boundaryNote")}
					</div>
				</Panel>

				<div className="space-y-4">
					<Panel
						kicker={t("kickerInference")}
						title={t("boundaryTitle")}
						badge={
							<StatusPill tone="syncing">
								{selected?.kind === "cookie" ? t("kindCookie") : t("kindFile")}
							</StatusPill>
						}
					>
						<div className="divide-border/70 divide-y text-[12px]">
							<div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 py-2">
								<span>
									<strong className="block font-medium">
										{selected?.kind === "cookie"
											? t("cookieReadonly")
											: t("localReadonly")}
									</strong>
									<small className="text-muted-foreground">
										{selected?.kind === "cookie"
											? t("cookieCred")
											: t("localCred")}
									</small>
								</span>
								<ScopeChip>
									{selected?.source ? t("confirmed") : t("toConfirm")}
								</ScopeChip>
								<span className="text-muted-foreground font-mono text-[11px]">
									0.98
								</span>
							</div>
							<div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 py-2">
								<span>
									<strong className="block font-medium">
										{selected?.kind === "cookie"
											? t("cursorCookie")
											: t("cursorFile")}
									</strong>
									<small className="text-muted-foreground">{t("dedupe")}</small>
								</span>
								<ScopeChip>{t("checkpoint")}</ScopeChip>
								<span className="text-muted-foreground font-mono text-[11px]">
									0.94
								</span>
							</div>
							<div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 py-2">
								<span>
									<strong className="block font-medium">{t("piiTitle")}</strong>
									<small className="text-muted-foreground">
										{t("piiDesc")}
									</small>
								</span>
								<StatusPill tone="attention">{t("masked")}</StatusPill>
								<span className="text-muted-foreground font-mono text-[11px]">
									0.91
								</span>
							</div>
						</div>
					</Panel>

					<Panel
						kicker={t("kickerRecipe")}
						title="SourceRecipe"
						action={
							<StatusPill tone="healthy">{t("recipeMaterialized")}</StatusPill>
						}
					>
						<div className="bg-muted/40 border-border/70 overflow-hidden rounded-md border">
							{steps.map((line, index) => (
								<div
									key={index}
									className="flex gap-3 px-3 py-0.5 font-mono text-[11px]"
								>
									<span className="text-muted-foreground w-4 text-right">
										{index + 1}
									</span>
									<code className="truncate">{line}</code>
								</div>
							))}
						</div>
					</Panel>

					<Panel
						kicker={t("kickerVerification")}
						title={t("verifyTitle")}
						badge={
							<StatusPill
								tone={
									selected?.source?.lastError
										? "risk"
										: selected?.source
											? "healthy"
											: "neutral"
								}
							>
								{selected?.source?.lastError
									? t("needsHandling")
									: selected?.source
										? t("docCountBadge", {
												count: selected.source.documentCount,
											})
										: t("notJoined")}
							</StatusPill>
						}
					>
						<div className="grid gap-2 sm:grid-cols-3">
							{[
								[
									t("metricIncremental"),
									t("metricIncrementalValue", {
										count: selected?.source?.documentCount ?? 0,
									}),
								],
								[
									t("metricLastSync"),
									shortTime(selected?.source?.lastSyncedAt ?? null),
								],
								[t("metricError"), selected?.source?.lastError ?? t("none")],
							].map(([label, value]) => (
								<div
									key={label}
									className="border-border/70 rounded-md border p-2.5"
								>
									<div className="text-muted-foreground text-[10.5px]">
										{label}
									</div>
									<div className="mt-0.5 truncate text-[12px] font-medium">
										{value}
									</div>
								</div>
							))}
						</div>
					</Panel>
				</div>
			</div>

			<div className="grid gap-4 sm:grid-cols-3">
				<StatCard
					label={t("statJoined")}
					value={sources?.length ?? 0}
					unit={t("statUnit")}
					hint={t("hintHealthy", { count: active.length })}
				/>
				<StatCard
					label={t("statDocs")}
					value={formatNumber(documents)}
					hint={t("hintFromSynced")}
				/>
				<StatCard
					label={t("statCandidates")}
					value={scanCandidates}
					unit={t("statUnit")}
					hint={
						errored.length > 0
							? t("hintSyncFailed", { count: errored.length })
							: t("hintNoFail")
					}
				/>
			</div>
		</div>
	);
}
