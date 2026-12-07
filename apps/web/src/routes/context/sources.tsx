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

export const Route = createFileRoute("/context/sources")({
	component: SourcesScreen,
});

type RecipeStep =
	| "discover"
	| "infer"
	| "generate"
	| "verify"
	| "certify"
	| "publish"
	| "monitor";

const STEP_LABEL: Array<[RecipeStep, string]> = [
	["discover", "发现"],
	["infer", "推断"],
	["generate", "生成"],
	["verify", "Dry-run"],
	["certify", "认证"],
	["publish", "发布"],
	["monitor", "监控"],
];

interface Candidate {
	id: string;
	name: string;
	kind: "local" | "cookie" | "manifest";
	detail: string;
	path?: string;
	source?: SourceDto;
	docs: number;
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

function formulaFor(candidate: Candidate | null): string[] {
	if (!candidate) return [];
	if (candidate.kind === "cookie") {
		return [
			"source: cookie.http",
			"mode: deterministic",
			"credential: keychain handle (非明文)",
			"scope: [source:http:*]",
			"cursor: last_sync_at  limit: 60/min",
			"pii: mask  idempotency: url + hash",
			"on_drift: propose_only  on_failure: isolate",
		];
	}
	return [
		"source: local.files",
		"mode: deterministic",
		"path: 选定目录（仅此目录）",
		"cursor: file hash  limit: 200 docs",
		"skip: sensitive_names / binary_ext",
		"scope: 自动生成 source:local:*",
		"on_drift: propose_only  on_failure: isolate",
	];
}

function SourcesScreen() {
	const { status, snapshot, retry } = useSnapshot();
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
				name: `本地目录 · ${root.name}`,
				kind: "local",
				detail: `${docs} 个可接入文件 · ${root.children?.length ?? 0} 个一级条目`,
				path: root.path,
				docs,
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
						? `Cookie 桥接 · ${source.configSummary.url ?? "外部系统"}`
						: source.kind === "agent_memory" ||
								source.kind === "agent_knowledge"
							? `${source.kind === "agent_memory" ? "Agent 记忆" : "Agent 知识"} · ${source.configSummary.client ?? "未知"} · ${source.configSummary.entryCount ?? 0} 项清单`
							: `本地目录 · ${source.configSummary.path ?? "—"}`,
				path: source.configSummary.path ?? source.configSummary.root,
				source,
				docs: source.documentCount,
			});
		}
		return list;
	}, [discovery, sources]);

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
				name: candidate.name.replace("本地目录 · ", "本地扫描 · "),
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
			setActionError("没有新的推荐来源；已加入的目录不用重复加。");
			return;
		}
		await run("recommend", async () => {
			for (const candidate of recommended) {
				const created = await createLocalSource({
					name: candidate.name.replace("本地目录 · ", "本地扫描 · "),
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

	const steps = formulaFor(selected);

	return (
		<div className="space-y-5">
			<PageHeader
				tone="cyan"
				eyebrow="Connector Studio · 自动发现 · 声明式 Recipe"
				title="资料来源"
				description="只读检查本机目录和已配置的连接，为每个来源列一份可看懂的同步草案。正文经加密后入库，可版本回滚和彻底删除；凭据只留代号。"
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							disabled={scanning}
							onClick={() => void load()}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "重新扫描"}
						</Button>
						<Button
							size="sm"
							disabled={busy !== null}
							onClick={() => void connectRecommended()}
						>
							<Sparkles className="size-3.5" />
							一键加入推荐
						</Button>
					</>
				}
			/>

			<div className="text-muted-foreground flex flex-wrap gap-1.5 text-[11px]">
				{[
					"只读元数据",
					"Recipe 自动生成",
					"人工只放行范围",
					"漂移只提提案",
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
				title="来源扫描结果"
				description={`最近扫描 ${shortTime(discovery.scannedAt)} · 3 个常用目录 · ${formatNumber(discovery.documents)} 个可接入文件 · 扫描只看结构；收录后正文加密入库。`}
				badge={<StatusPill tone="healthy">只读扫描</StatusPill>}
			>
				<ScanStrip
					className="border-t-0 pt-1"
					items={[
						{
							tone: "green",
							title: `${sources?.length ?? 0} 个来源已加入`,
							sub: `${active.length} 个健康`,
						},
						{
							tone: "amber",
							title: `${candidates.filter((c) => !c.source).length} 个候选建议`,
							sub: "勾选目录后可一键接入",
						},
						{
							tone: "slate",
							title: `${discovery.skippedSensitive + discovery.skippedUnsupported} 项已跳过`,
							sub: "敏感 / 不支持 / 层级过深",
						},
						{
							tone: "cyan",
							title: "0 个写权限",
							sub: "扫描器严格只读",
						},
					]}
				/>
			</Panel>

			<Panel
				kicker={`Recipe lifecycle · ${selected?.source?.id ?? "recipe_candidate"}`}
				title={selected?.name ?? "选择左侧候选来源查看 Recipe"}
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
								? "已认证"
								: selected.source.status === "error"
									? "同步失败"
									: "已暂停"}
						</StatusPill>
					) : (
						<StatusPill tone="attention">待加入</StatusPill>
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
							{busy?.startsWith("verify") ? "验证中…" : "重新同步验证"}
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
									{label}
								</span>
							</div>
						);
					})}
				</div>
			</Panel>

			<div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
				<Panel
					kicker="Discovered candidates"
					title="候选来源"
					badge={<StatusPill tone="syncing">只读元数据</StatusPill>}
				>
					<div className="space-y-2">
						{candidates.length === 0 ? (
							<p className="text-muted-foreground text-[12px]">
								没有发现新的候选来源；先运行一次扫描或在本地文件里接入目录。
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
										{candidate.source ? "已加入" : "建议"}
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
											? "Cookie · 代号"
											: candidate.kind === "manifest"
												? candidate.source?.configSummary.contentIngested
													? "清单 · 内容已收录"
													: "清单 · 待收录"
												: "本地 · hash"}
									</ScopeChip>
									<ScopeChip muted>
										{candidate.kind === "manifest"
											? `${candidate.source?.configSummary.entryCount ?? 0} 项清单`
											: `${candidate.docs} 文档`}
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
											接入并同步
										</Button>
									</div>
								) : null}
							</button>
						))}
					</div>
					<div className="text-muted-foreground border-border/70 mt-3 flex items-start gap-2 border-t pt-3 text-[11px] leading-4">
						<ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
						凭据只使用本机代号；正文与网页指令不能改变 Recipe、授权或动作策略。
					</div>
				</Panel>

				<div className="space-y-4">
					<Panel
						kicker="Inference · 可解释、可修改"
						title="认证、增量与数据边界"
						badge={
							<StatusPill tone="syncing">
								{selected?.kind === "cookie" ? "C2 · Cookie" : "C0 · 文件"}
							</StatusPill>
						}
					>
						<div className="divide-border/70 divide-y text-[12px]">
							<div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 py-2">
								<span>
									<strong className="block font-medium">
										{selected?.kind === "cookie"
											? "Cookie · 只读抓取"
											: "本地目录 · 只读"}
									</strong>
									<small className="text-muted-foreground">
										{selected?.kind === "cookie"
											? "凭据存于钥匙串，URL 先经 daemon 校验"
											: "只读取选定目录，敏感文件名与二进制跳过"}
									</small>
								</span>
								<ScopeChip>{selected?.source ? "已确认" : "待确认"}</ScopeChip>
								<span className="text-muted-foreground font-mono text-[11px]">
									0.98
								</span>
							</div>
							<div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 py-2">
								<span>
									<strong className="block font-medium">
										{selected?.kind === "cookie"
											? "增量游标 · last_sync_at"
											: "增量游标 · file hash"}
									</strong>
									<small className="text-muted-foreground">
										重复内容按 hash 去重，不重复入库
									</small>
								</span>
								<ScopeChip>checkpoint</ScopeChip>
								<span className="text-muted-foreground font-mono text-[11px]">
									0.94
								</span>
							</div>
							<div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 py-2">
								<span>
									<strong className="block font-medium">PII · 默认遮罩</strong>
									<small className="text-muted-foreground">
										进入 Context Pack 前再次收窄；不进入模型上下文
									</small>
								</span>
								<StatusPill tone="attention">默认遮罩</StatusPill>
								<span className="text-muted-foreground font-mono text-[11px]">
									0.91
								</span>
							</div>
						</div>
					</Panel>

					<Panel
						kicker="Generated contract · 非自由执行代码"
						title="SourceRecipe"
						action={<StatusPill tone="healthy">物化完成</StatusPill>}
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
						kicker="Verification · 真实同步状态"
						title="验证结果"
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
									? "需处理"
									: selected?.source
										? `${selected.source.documentCount} 文档`
										: "未加入"}
							</StatusPill>
						}
					>
						<div className="grid gap-2 sm:grid-cols-3">
							{[
								[
									"增量与哈希",
									`${selected?.source?.documentCount ?? 0} 个文档`,
								],
								["最近同步", shortTime(selected?.source?.lastSyncedAt ?? null)],
								["错误", selected?.source?.lastError ?? "无"],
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
					label="已加入来源"
					value={sources?.length ?? 0}
					unit="个"
					hint={`${active.length} 个健康`}
				/>
				<StatCard
					label="L0 文档"
					value={formatNumber(documents)}
					hint="来自已同步来源"
				/>
				<StatCard
					label="扫描候选"
					value={scanCandidates}
					unit="个"
					hint={
						errored.length > 0
							? `${errored.length} 个来源同步失败`
							: "无同步失败"
					}
				/>
			</div>
		</div>
	);
}
