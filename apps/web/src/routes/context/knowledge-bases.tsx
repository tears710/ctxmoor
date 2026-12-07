import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { BookOpen, Database, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	createKnowledgeBaseSource,
	deleteSource,
	fetchKnowledgeProviders,
	fetchSources,
	type KnowledgeProvider,
	type KnowledgeProviderStatus,
	pauseSource,
	resumeSource,
	type SourceDto,
	syncSource,
} from "@/features/context/daemon-client";
import {
	PageHeader,
	Panel,
	ScreenError,
	ScreenSkeleton,
} from "@/features/context/ui";

export const Route = createFileRoute("/context/knowledge-bases")({
	component: KnowledgeBasesScreen,
});

const PROVIDER_ORDER: KnowledgeProvider[] = [
	"obsidian",
	"dingtalk_doc",
	"feishu_doc",
	"qmind",
	"bailian",
	"ima",
];

const PROVIDER_HINT: Record<KnowledgeProvider, string> = {
	obsidian: "选择本地 vault 目录，读取 .md / .txt",
	dingtalk_doc: "输入钉钉知识库 workspaceId；正文走本机 dws 登录态",
	feishu_doc: "输入飞书 wiki spaceId；正文走本机 lark-cli 登录态",
	qmind: "配置 QMind MCP 桥后可读取笔记本来源",
	bailian: "按查询词拉取已发布检索服务的知识切片",
	ima: "选择 ima 导出目录，读取 Markdown / 文本",
};

function slug(value: string): string {
	const text = value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return text || "default";
}

function KnowledgeBasesScreen() {
	const [providers, setProviders] = useState<KnowledgeProviderStatus[] | null>(
		null,
	);
	const [sources, setSources] = useState<SourceDto[]>([]);
	const [error, setError] = useState<Error | null>(null);
	const [selected, setSelected] = useState<KnowledgeProvider>("obsidian");
	const [name, setName] = useState("");
	const [path, setPath] = useState("");
	const [workspaceId, setWorkspaceId] = useState("");
	const [folderId, setFolderId] = useState("");
	const [agentId, setAgentId] = useState("");
	const [queries, setQueries] = useState("");
	const [command, setCommand] = useState("");
	const [notebookId, setNotebookId] = useState("");
	const [endpoint, setEndpoint] = useState("");
	const [apiKeyEnv, setApiKeyEnv] = useState("");
	const [maxDocs, setMaxDocs] = useState("50");
	const [busy, setBusy] = useState(false);
	const [rowBusy, setRowBusy] = useState<string | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const [statuses, list] = await Promise.all([
				fetchKnowledgeProviders(),
				fetchSources(),
			]);
			setProviders(statuses);
			setSources(list.filter((source) => source.kind === "knowledge_base"));
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const status = useMemo(
		() => providers?.find((entry) => entry.provider === selected) ?? null,
		[providers, selected],
	);

	const needsPath = selected === "obsidian" || selected === "ima";
	const needsSpace =
		selected === "dingtalk_doc" ||
		selected === "feishu_doc" ||
		selected === "bailian";
	const isBailian = selected === "bailian";
	const isQmind = selected === "qmind";

	const create = async () => {
		setBusy(true);
		setActionError(null);
		setMessage(null);
		try {
			const displayName =
				name.trim() ||
				`${status?.label ?? selected} · ${new Date().toLocaleDateString("zh-CN")}`;
			const created = await createKnowledgeBaseSource({
				name: displayName,
				provider: selected,
				path: needsPath ? path.trim() : undefined,
				workspaceId: needsSpace ? workspaceId.trim() : undefined,
				folderId: folderId.trim() || undefined,
				agentId: isBailian ? agentId.trim() : undefined,
				queries: isBailian
					? queries
							.split(/\n|,/)
							.map((entry) => entry.trim())
							.filter(Boolean)
					: undefined,
				command: isQmind ? command.trim() || undefined : undefined,
				notebookId: isQmind ? notebookId.trim() || undefined : undefined,
				endpoint: isBailian ? endpoint.trim() || undefined : undefined,
				apiKeyEnv: isBailian ? apiKeyEnv.trim() || undefined : undefined,
				maxDocs: Number(maxDocs) > 0 ? Number(maxDocs) : undefined,
				scopes: [`source:kb:${selected}:${slug(displayName)}`.slice(0, 80)],
			});
			const report = await syncSource(created.id);
			setMessage(
				`已接入「${created.name}」，收录 ${report.documents} 个文件，错过多余 ${report.removed} 个。`,
			);
			await load();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const runRow = async (sourceId: string, action: () => Promise<unknown>) => {
		setRowBusy(sourceId);
		setActionError(null);
		try {
			await action();
			await load();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setRowBusy(null);
		}
	};

	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}
	if (!providers) {
		return <ScreenSkeleton stats={3} rows={2} />;
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="violet"
				eyebrow="接入 · 知识库"
				title="知识库接入"
				description="一次性接好六类知识库：本地目录、钉钉/飞书文档、QMind、百炼与 ima。正文仍先加密再入库，只读取你授权的范围。"
				actions={
					<Button variant="outline" size="sm" onClick={() => void load()}>
						<RefreshCw className="size-3.5" />
						重新检测
					</Button>
				}
			/>

			<Panel
				kicker="Providers"
				title="选择知识库来源"
				description="状态来自本机真实检测；未就绪的项会在卡片上给出下一步。"
				badge={<StatusPill tone="healthy">本地优先</StatusPill>}
			>
				<div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
					{PROVIDER_ORDER.map((provider) => {
						const entry = providers.find((item) => item.provider === provider);
						if (!entry) return null;
						const active = provider === selected;
						return (
							<button
								key={provider}
								type="button"
								onClick={() => {
									setSelected(provider);
									setMessage(null);
									setActionError(null);
								}}
								className={`rounded-lg border p-3 text-left transition ${
									active
										? "border-foreground/40 bg-muted/60"
										: "border-border hover:bg-muted/30"
								}`}
							>
								<div className="flex items-center justify-between gap-2">
									<span className="flex items-center gap-2 text-[13px] font-medium">
										<BookOpen className="size-4" />
										{entry.label}
									</span>
									<StatusPill tone={entry.ready ? "healthy" : "attention"}>
										{entry.ready ? "就绪" : "待配置"}
									</StatusPill>
								</div>
								<p className="text-muted-foreground mt-1 text-[11.5px]">
									{PROVIDER_HINT[provider]}
								</p>
								<p className="text-muted-foreground mt-1 text-[11px]">
									{entry.detail}
								</p>
							</button>
						);
					})}
				</div>
			</Panel>

			<Panel
				kicker="Configure"
				title={`接入 ${status?.label ?? selected}`}
				description={
					status?.ready
						? "填写范围后保存并同步；正文只读，不会修改源端内容。"
						: `当前未就绪：${status?.detail ?? ""}`
				}
				badge={
					<StatusPill tone={status?.ready ? "healthy" : "attention"}>
						{status?.ready ? "可以接入" : "先完成准备"}
					</StatusPill>
				}
			>
				<div className="grid gap-3 sm:grid-cols-2">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">接入名称</span>
						<Input
							value={name}
							onChange={(event) => setName(event.target.value)}
							placeholder="例如：Obsidian 工作笔记"
						/>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">最多收录文件数</span>
						<Input
							value={maxDocs}
							onChange={(event) => setMaxDocs(event.target.value)}
							inputMode="numeric"
							placeholder="50"
						/>
					</div>
					{needsPath ? (
						<div className="space-y-1 text-[12px] sm:col-span-2">
							<span className="text-muted-foreground">
								{selected === "obsidian" ? "Vault 目录" : "ima 导出目录"}
							</span>
							<Input
								value={path}
								onChange={(event) => setPath(event.target.value)}
								placeholder="/Users/you/Documents/vault"
							/>
						</div>
					) : null}
					{needsSpace ? (
						<div className="space-y-1 text-[12px]">
							<span className="text-muted-foreground">
								{isBailian ? "业务空间 workspaceId" : "知识库 workspaceId"}
							</span>
							<Input
								value={workspaceId}
								onChange={(event) => setWorkspaceId(event.target.value)}
								placeholder="workspace id"
							/>
						</div>
					) : null}
					{needsSpace ? (
						<div className="space-y-1 text-[12px]">
							<span className="text-muted-foreground">
								目录 / 父节点（可选）
							</span>
							<Input
								value={folderId}
								onChange={(event) => setFolderId(event.target.value)}
								placeholder="folder id"
							/>
						</div>
					) : null}
					{isBailian ? (
						<>
							<div className="space-y-1 text-[12px]">
								<span className="text-muted-foreground">检索服务 agentId</span>
								<Input
									value={agentId}
									onChange={(event) => setAgentId(event.target.value)}
									placeholder="agent id"
								/>
							</div>
							<div className="space-y-1 text-[12px]">
								<span className="text-muted-foreground">
									API Key 环境变量名
								</span>
								<Input
									value={apiKeyEnv}
									onChange={(event) => setApiKeyEnv(event.target.value)}
									placeholder="DASHSCOPE_API_KEY"
								/>
							</div>
							<div className="space-y-1 text-[12px] sm:col-span-2">
								<span className="text-muted-foreground">
									检索查询词（每行一个，最多 20 个）
								</span>
								<textarea
									value={queries}
									onChange={(event) => setQueries(event.target.value)}
									className="border-input bg-background min-h-20 w-full rounded-md border px-3 py-2 text-[12px]"
									placeholder={"部署方式\n权限边界"}
								/>
							</div>
							<div className="space-y-1 text-[12px] sm:col-span-2">
								<span className="text-muted-foreground">Endpoint（可选）</span>
								<Input
									value={endpoint}
									onChange={(event) => setEndpoint(event.target.value)}
									placeholder="https://{workspaceId}.cn-beijing.maas.aliyuncs.com"
								/>
							</div>
						</>
					) : null}
					{isQmind ? (
						<>
							<div className="space-y-1 text-[12px]">
								<span className="text-muted-foreground">MCP 可执行文件</span>
								<Input
									value={command}
									onChange={(event) => setCommand(event.target.value)}
									placeholder="留空读取 CTXMOOR_QMIND_MCP"
								/>
							</div>
							<div className="space-y-1 text-[12px]">
								<span className="text-muted-foreground">笔记本 ID（可选）</span>
								<Input
									value={notebookId}
									onChange={(event) => setNotebookId(event.target.value)}
									placeholder="notebook id"
								/>
							</div>
						</>
					) : null}
				</div>

				<div className="mt-4 flex flex-wrap items-center gap-2">
					<Button
						size="sm"
						disabled={
							busy ||
							(needsPath ? !path.trim() : false) ||
							(needsSpace ? !workspaceId.trim() : false) ||
							(isBailian && (!agentId.trim() || !queries.trim()))
						}
						onClick={() => void create()}
					>
						<Database className="size-3.5" />
						{busy ? "接入并同步中…" : "保存并同步"}
					</Button>
					{message ? (
						<span className="text-[12px] text-emerald-600 dark:text-emerald-300">
							{message}
						</span>
					) : null}
					{actionError ? (
						<span className="text-[12px] text-rose-600 dark:text-rose-300">
							{actionError}
						</span>
					) : null}
				</div>
			</Panel>

			<Panel
				kicker="Sources"
				title="已接入的知识库"
				description="同步会为每个文件生成加密版本；再次同步只追加变化。"
				badge={<StatusPill tone="neutral">{sources.length} 个</StatusPill>}
			>
				{sources.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">
						还没有知识库来源。选择上方任一平台接入。
					</p>
				) : (
					<div className="divide-border divide-y">
						{sources.map((source) => (
							<div
								key={source.id}
								className="flex items-center justify-between gap-3 py-2 text-[12px]"
							>
								<div className="min-w-0">
									<p className="truncate font-medium">{source.name}</p>
									<p className="text-muted-foreground truncate">
										{String(source.configSummary.provider ?? source.kind)} ·{" "}
										{source.documentCount} 个文件
									</p>
								</div>
								<div className="flex shrink-0 items-center gap-1.5">
									<StatusPill
										tone={
											source.status === "active"
												? "healthy"
												: source.status === "error"
													? "risk"
													: "neutral"
										}
									>
										{source.status}
									</StatusPill>
									<Button
										variant="ghost"
										size="sm"
										disabled={rowBusy === source.id}
										onClick={() =>
											void runRow(source.id, () => syncSource(source.id))
										}
									>
										重新同步
									</Button>
									<Button
										variant="ghost"
										size="sm"
										disabled={rowBusy === source.id}
										onClick={() =>
											void runRow(source.id, () =>
												source.status === "paused"
													? resumeSource(source.id)
													: pauseSource(source.id),
											)
										}
									>
										{source.status === "paused" ? "恢复" : "暂停"}
									</Button>
									<Button
										variant="ghost"
										size="sm"
										disabled={rowBusy === source.id}
										onClick={() => {
											if (
												!window.confirm(
													`移除「${source.name}」？会进入隔离区。`,
												)
											) {
												return;
											}
											void runRow(source.id, () => deleteSource(source.id));
										}}
									>
										移除
									</Button>
								</div>
							</div>
						))}
					</div>
				)}
			</Panel>
		</div>
	);
}
