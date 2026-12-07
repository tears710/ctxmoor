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
import { type TranslationKey, useT } from "@/lib/i18n";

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

const PROVIDER_LABEL_KEY: Record<KnowledgeProvider, TranslationKey> = {
	obsidian: "console.knowledgeBases.providers.obsidian",
	dingtalk_doc: "console.knowledgeBases.providers.dingtalk",
	feishu_doc: "console.knowledgeBases.providers.feishu",
	qmind: "console.knowledgeBases.providers.qmind",
	bailian: "console.knowledgeBases.providers.bailian",
	ima: "console.knowledgeBases.providers.ima",
};

const PROVIDER_HINT: Record<KnowledgeProvider, TranslationKey> = {
	obsidian: "console.knowledgeBases.hints.obsidian",
	dingtalk_doc: "console.knowledgeBases.hints.dingtalk",
	feishu_doc: "console.knowledgeBases.hints.feishu",
	qmind: "console.knowledgeBases.hints.qmind",
	bailian: "console.knowledgeBases.hints.bailian",
	ima: "console.knowledgeBases.hints.ima",
};

function slug(value: string): string {
	const text = value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return text || "default";
}

function KnowledgeBasesScreen() {
	const t = useT();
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
				t("console.knowledgeBases.created", {
					name: created.name,
					docs: report.documents,
					removed: report.removed,
				}),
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
				eyebrow={t("console.knowledgeBases.eyebrow")}
				title={t("console.knowledgeBases.title")}
				description={t("console.knowledgeBases.description")}
				actions={
					<Button variant="outline" size="sm" onClick={() => void load()}>
						<RefreshCw className="size-3.5" />
						{t("console.knowledgeBases.redetect")}
					</Button>
				}
			/>

			<Panel
				kicker="Providers"
				title={t("console.knowledgeBases.providersTitle")}
				description={t("console.knowledgeBases.providersDescription")}
				badge={
					<StatusPill tone="healthy">
						{t("console.knowledgeBases.localFirst")}
					</StatusPill>
				}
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
										{t(PROVIDER_LABEL_KEY[provider])}
									</span>
									<StatusPill tone={entry.ready ? "healthy" : "attention"}>
										{entry.ready
											? t("console.knowledgeBases.ready")
											: t("console.knowledgeBases.needsSetup")}
									</StatusPill>
								</div>
								<p className="text-muted-foreground mt-1 text-[11.5px]">
									{t(PROVIDER_HINT[provider])}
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
				title={t("console.knowledgeBases.configureTitle", {
					name: t(PROVIDER_LABEL_KEY[selected]),
				})}
				description={
					status?.ready
						? t("console.knowledgeBases.configureReady")
						: t("console.knowledgeBases.configureBlocked", {
								detail: status?.detail ?? "",
							})
				}
				badge={
					<StatusPill tone={status?.ready ? "healthy" : "attention"}>
						{status?.ready
							? t("console.knowledgeBases.canConnect")
							: t("console.knowledgeBases.prepareFirst")}
					</StatusPill>
				}
			>
				<div className="grid gap-3 sm:grid-cols-2">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">
							{t("console.knowledgeBases.name")}
						</span>
						<Input
							value={name}
							onChange={(event) => setName(event.target.value)}
							placeholder={t("console.knowledgeBases.namePlaceholder")}
						/>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">
							{t("console.knowledgeBases.maxDocs")}
						</span>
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
								{selected === "obsidian"
									? t("console.knowledgeBases.vaultPath")
									: t("console.knowledgeBases.imaPath")}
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
								{isBailian
									? t("console.knowledgeBases.bailianWorkspace")
									: t("console.knowledgeBases.workspaceId")}
							</span>
							<Input
								value={workspaceId}
								onChange={(event) => setWorkspaceId(event.target.value)}
								placeholder={t("console.knowledgeBases.workspaceIdHint")}
							/>
						</div>
					) : null}
					{needsSpace ? (
						<div className="space-y-1 text-[12px]">
							<span className="text-muted-foreground">
								{t("console.knowledgeBases.folder")}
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
								<span className="text-muted-foreground">
									{t("console.knowledgeBases.agentId")}
								</span>
								<Input
									value={agentId}
									onChange={(event) => setAgentId(event.target.value)}
									placeholder="agent id"
								/>
							</div>
							<div className="space-y-1 text-[12px]">
								<span className="text-muted-foreground">
									{t("console.knowledgeBases.apiKeyEnv")}
								</span>
								<Input
									value={apiKeyEnv}
									onChange={(event) => setApiKeyEnv(event.target.value)}
									placeholder="DASHSCOPE_API_KEY"
								/>
							</div>
							<div className="space-y-1 text-[12px] sm:col-span-2">
								<span className="text-muted-foreground">
									{t("console.knowledgeBases.queries")}
								</span>
								<textarea
									value={queries}
									onChange={(event) => setQueries(event.target.value)}
									className="border-input bg-background min-h-20 w-full rounded-md border px-3 py-2 text-[12px]"
									placeholder={t("console.knowledgeBases.queriesPlaceholder")}
								/>
							</div>
							<div className="space-y-1 text-[12px] sm:col-span-2">
								<span className="text-muted-foreground">
									{t("console.knowledgeBases.endpoint")}
								</span>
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
								<span className="text-muted-foreground">
									{t("console.knowledgeBases.mcpCommand")}
								</span>
								<Input
									value={command}
									onChange={(event) => setCommand(event.target.value)}
									placeholder={t(
										"console.knowledgeBases.mcpCommandPlaceholder",
									)}
								/>
							</div>
							<div className="space-y-1 text-[12px]">
								<span className="text-muted-foreground">
									{t("console.knowledgeBases.notebookId")}
								</span>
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
						{busy
							? t("console.knowledgeBases.saving")
							: t("console.knowledgeBases.saveSync")}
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
				title={t("console.knowledgeBases.listTitle")}
				description={t("console.knowledgeBases.listDescription")}
				badge={<StatusPill tone="neutral">{sources.length} 个</StatusPill>}
			>
				{sources.length === 0 ? (
					<p className="text-muted-foreground text-[12px]">
						{t("console.knowledgeBases.empty")}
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
										{t("console.knowledgeBases.sourceMeta", {
											provider: String(
												source.configSummary.provider ?? source.kind,
											),
											count: source.documentCount,
										})}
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
										{t("console.knowledgeBases.resync")}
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
										{source.status === "paused"
											? t("console.knowledgeBases.resume")
											: t("console.knowledgeBases.pause")}
									</Button>
									<Button
										variant="ghost"
										size="sm"
										disabled={rowBusy === source.id}
										onClick={() => {
											if (
												!window.confirm(
													t("console.knowledgeBases.confirmRemove", {
														name: source.name,
													}),
												)
											) {
												return;
											}
											void runRow(source.id, () => deleteSource(source.id));
										}}
									>
										{t("console.knowledgeBases.remove")}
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
