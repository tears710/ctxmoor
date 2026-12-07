import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { BookOpen, Database, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	type CreateKnowledgeBaseInput,
	createKnowledgeBaseSource,
	deleteSource,
	fetchKnowledgeDiscovery,
	fetchKnowledgeProviders,
	fetchSources,
	type KnowledgeDiscovery,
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
import { type TranslateFn, type TranslationKey, useT } from "@/lib/i18n";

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

type CreateInput = Omit<CreateKnowledgeBaseInput, "name" | "scopes">;

function slug(value: string): string {
	const text = value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return text || "default";
}

const CREATE_ERROR_KEYS: Record<string, TranslationKey> = {
	SOURCE_NAME_EXISTS: "console.knowledgeBases.errNameTaken",
	INVALID_INPUT: "console.knowledgeBases.errInvalidConfig",
};

function createErrorMessage(cause: unknown, t: TranslateFn): string {
	const message = cause instanceof Error ? cause.message : String(cause);
	for (const [code, key] of Object.entries(CREATE_ERROR_KEYS)) {
		if (message.includes(code)) return t(key);
	}
	return message;
}

function KnowledgeBasesScreen() {
	const t = useT();
	const [providers, setProviders] = useState<KnowledgeProviderStatus[] | null>(
		null,
	);
	const [discovery, setDiscovery] = useState<KnowledgeDiscovery | null>(null);
	const [sources, setSources] = useState<SourceDto[]>([]);
	const [error, setError] = useState<Error | null>(null);
	const [selected, setSelected] = useState<KnowledgeProvider>("obsidian");
	const [targetId, setTargetId] = useState("");
	const [manual, setManual] = useState(false);
	const [agentId, setAgentId] = useState("");
	const [command, setCommand] = useState("");
	const [busy, setBusy] = useState(false);
	const [rowBusy, setRowBusy] = useState<string | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const [statuses, list, found] = await Promise.all([
				fetchKnowledgeProviders(),
				fetchSources(),
				fetchKnowledgeDiscovery(),
			]);
			setProviders(statuses);
			setDiscovery(found);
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
	const needsSpace = selected === "dingtalk_doc" || selected === "feishu_doc";
	const isBailian = selected === "bailian";
	const isQmind = selected === "qmind";

	const targetOptions = useMemo(() => {
		if (!discovery) return [];
		if (selected === "obsidian") return discovery.obsidian;
		if (selected === "ima") return discovery.ima;
		if (selected === "dingtalk_doc") return discovery.dingtalk;
		if (selected === "feishu_doc") return discovery.feishu;
		return [];
	}, [discovery, selected]);

	const qmindCommand = discovery?.qmind.command ?? null;
	const bailianWorkspace = discovery?.bailian.workspaceId ?? null;
	const displayName = `${status?.label ?? selected} · ${new Date().toLocaleDateString("zh-CN")}`;

	const quickConfig = (): { label: string; config: CreateInput } | null => {
		if (needsPath && targetOptions[0]) {
			return {
				label: targetOptions[0].name,
				config: { provider: selected, path: targetOptions[0].id },
			};
		}
		if (needsSpace && targetOptions[0]) {
			return {
				label: targetOptions[0].name,
				config: { provider: selected, workspaceId: targetOptions[0].id },
			};
		}
		if (isQmind && qmindCommand) {
			return {
				label: t("console.knowledgeBases.qmindAllNotebooks"),
				config: { provider: selected, command: qmindCommand },
			};
		}
		return null;
	};

	const createWith = async (config: CreateInput) => {
		const created = await createKnowledgeBaseSource({
			...config,
			name: displayName,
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
	};

	const quickCreate = async () => {
		const quick = quickConfig();
		if (!quick) return;
		setBusy(true);
		setActionError(null);
		setMessage(null);
		try {
			await createWith(quick.config);
		} catch (cause) {
			setActionError(createErrorMessage(cause, t));
		} finally {
			setBusy(false);
		}
	};

	const create = async () => {
		setBusy(true);
		setActionError(null);
		setMessage(null);
		try {
			const config: CreateInput = { provider: selected };
			if (needsPath) config.path = targetId.trim();
			if (needsSpace) config.workspaceId = targetId.trim();
			if (isBailian) {
				const workspace = bailianWorkspace ?? targetId.trim();
				if (workspace) config.workspaceId = workspace;
				config.agentId = agentId.trim();
			}
			if (isQmind) {
				const cmd = qmindCommand ?? command.trim();
				if (cmd) config.command = cmd;
			}
			await createWith(config);
		} catch (cause) {
			setActionError(createErrorMessage(cause, t));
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
			setActionError(createErrorMessage(cause, t));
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

	const quick = quickConfig();
	const missingTarget = needsPath || needsSpace ? !targetId.trim() : false;
	const manualDisabled =
		busy ||
		missingTarget ||
		(isBailian &&
			(!agentId.trim() || !(bailianWorkspace ?? targetId.trim()))) ||
		(isQmind && !(qmindCommand ?? command.trim()));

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
									setTargetId("");
									setManual(false);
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
						? quick
							? t("console.knowledgeBases.autoDiscovered", {
									label: quick.label,
								})
							: t("console.knowledgeBases.configureReady")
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
				{quick ? (
					<div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-[12px]">
						<span>
							{t("console.knowledgeBases.autoDiscoveredLabel", {
								label: quick.label,
							})}
						</span>
						<Button
							size="sm"
							disabled={busy}
							onClick={() => void quickCreate()}
						>
							<Database className="size-3.5" />
							{t("console.knowledgeBases.oneClickConnect")}
						</Button>
					</div>
				) : null}

				<div className="grid gap-3 sm:grid-cols-2">
					{needsPath || (needsSpace && !isBailian) ? (
						<div className="space-y-1 text-[12px] sm:col-span-2">
							<span className="text-muted-foreground">
								{needsPath
									? selected === "obsidian"
										? t("console.knowledgeBases.vaultPath")
										: t("console.knowledgeBases.imaPath")
									: t("console.knowledgeBases.workspaceId")}
							</span>
							{targetOptions.length > 0 && !manual ? (
								<select
									className="border-input bg-background w-full rounded-md border px-3 py-2 text-[12px]"
									value={targetId}
									onChange={(event) => {
										if (event.target.value === "__manual__") {
											setManual(true);
											setTargetId("");
										} else {
											setTargetId(event.target.value);
										}
									}}
								>
									<option value="">
										{t("console.knowledgeBases.selectPlaceholder")}
									</option>
									{targetOptions.map((option) => (
										<option key={option.id} value={option.id}>
											{option.name}
										</option>
									))}
									<option value="__manual__">
										{t("console.knowledgeBases.manualPlaceholder")}
									</option>
								</select>
							) : (
								<Input
									value={targetId}
									onChange={(event) => setTargetId(event.target.value)}
									placeholder={
										needsPath
											? "/Users/you/Documents/vault"
											: t("console.knowledgeBases.workspaceIdHint")
									}
								/>
							)}
						</div>
					) : null}

					{isBailian ? (
						<>
							<div className="space-y-1 text-[12px]">
								<span className="text-muted-foreground">
									{t("console.knowledgeBases.bailianWorkspace")}
								</span>
								{bailianWorkspace ? (
									<p className="text-muted-foreground rounded-md border border-dashed px-3 py-2">
										{t("console.knowledgeBases.autoRecognized", {
											workspace: bailianWorkspace,
										})}
									</p>
								) : (
									<Input
										value={targetId}
										onChange={(event) => setTargetId(event.target.value)}
										placeholder="workspace id"
									/>
								)}
							</div>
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
						</>
					) : null}

					{isQmind ? (
						<div className="space-y-1 text-[12px] sm:col-span-2">
							<span className="text-muted-foreground">
								{t("console.knowledgeBases.mcpCommand")}
							</span>
							{qmindCommand ? (
								<p className="text-muted-foreground rounded-md border border-dashed px-3 py-2">
									{t("console.knowledgeBases.qmindEnvHint")}
								</p>
							) : (
								<Input
									value={command}
									onChange={(event) => setCommand(event.target.value)}
									placeholder={t(
										"console.knowledgeBases.mcpCommandPlaceholder",
									)}
								/>
							)}
						</div>
					) : null}
				</div>

				{discovery && discovery.errors.length > 0 ? (
					<p className="text-muted-foreground mt-2 text-[11px]">
						{discovery.errors.join("；")}
					</p>
				) : null}

				<div className="mt-4 flex flex-wrap items-center gap-2">
					<Button
						size="sm"
						disabled={manualDisabled}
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
				badge={
					<StatusPill tone="neutral">
						{t("console.knowledgeBases.countUnit", { count: sources.length })}
					</StatusPill>
				}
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
										{source.status === "active"
											? t("console.knowledgeBases.statusActive")
											: source.status === "error"
												? t("console.knowledgeBases.statusError")
												: source.status === "deleted"
													? t("console.knowledgeBases.statusDeleted")
													: t("console.knowledgeBases.statusPaused")}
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
