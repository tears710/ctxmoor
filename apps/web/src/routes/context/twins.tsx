import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Bot, Pause, Play, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
	type AgentDto,
	createTwin,
	fetchAgents,
	fetchTwins,
	pauseTwin,
	type ResolvedTwin,
	resolveTwin,
	resumeTwin,
	type TwinDto,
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
} from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/twins")({
	component: TwinsScreen,
});

const AGENT_KIND_LABEL: Record<string, string> = {
	qoder: "Qoder",
	claude_code: "Claude Code",
	codex: "Codex",
};

function splitList(value: string): string[] {
	return value
		.split(/[,\s]+/)
		.map((item) => item.trim())
		.filter(Boolean);
}

const LOCAL_ZH = {
	needNamePack: "分身需要名称与任务包。",
	selectAgent: "先选择一个助手再做解析试运行。",
	eyebrow: "L4 · 数字分身",
	title: "场景上下文分发",
	description:
		"每个分身是挂在任务包上的一份设定：只能用其中一部分允许项，范围还有上限。实际使用时再和当时的允许设置对照；助手拿到的是限时通行证，不是长期权限。",
	refresh: "刷新",
	createTitle: "新建数字分身",
	createDescription:
		"只能从任务包已有的允许项里挑选；范围会自动收紧到包的上限，超出就拒绝。",
	packsAvailable: "{count} 个可用任务包",
	namePlaceholder: "分身名称，例如 github-reviewer",
	packPlaceholder: "选择任务包",
	scopePlaceholder: "范围上限，逗号分隔（可选）",
	grantPlaceholder: "grant id 子集，逗号分隔（留空=包内全部）",
	personaPlaceholder: "人格提示词，例如：只读审查 GitHub issue，不写入。",
	creating: "创建中…",
	create: "创建分身",
	agentPlaceholder: "解析试运行使用的助手",
	emptyTitle: "还没有数字分身",
	emptyDescription:
		"先在上方为一个已激活的任务包创建分身；助手通过 MCP context.pack 的 twin 参数获取临时授权。",
	noPack: "无任务包",
	paused: "已暂停",
	online: "在线",
	noPersona: "未设置人格提示词",
	followPack: "跟随任务包",
	resolve: "解析试运行",
	resolveSummary: "{count} 个能力 · 估算 ",
	resolving: "解析中…",
	resume: "恢复",
	pause: "暂停",
	grantCount: "{count} 个 grant",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	needNamePack: "A twin needs a name and a task pack.",
	selectAgent: "Pick an Agent before running a resolve trial.",
	eyebrow: "L4 · Digital twins",
	title: "Scenario context dispatch",
	description:
		"Each twin is a profile bound to a task pack: it can only use part of the allowed items and its scopes stay capped. At runtime it is checked against the live allow settings; the assistant gets a time-boxed pass, not a permanent grant.",
	refresh: "Refresh",
	createTitle: "New digital twin",
	createDescription:
		"Pick only from the pack's allowed items; scopes are clamped to the pack ceiling and exceeding it is rejected.",
	packsAvailable: "{count} packs available",
	namePlaceholder: "Twin name, e.g. github-reviewer",
	packPlaceholder: "Choose a task pack",
	scopePlaceholder: "scope ceiling, comma separated (optional)",
	grantPlaceholder: "Grant ID subset, comma separated (empty = all in pack)",
	personaPlaceholder:
		"Persona prompt, e.g. review GitHub issues read-only, never write.",
	creating: "Creating…",
	create: "Create twin",
	agentPlaceholder: "Agent for the resolve trial",
	emptyTitle: "No digital twins yet",
	emptyDescription:
		"Create a twin above for an active task pack; agents fetch a temporary grant through the MCP context.pack twin argument.",
	noPack: "No task pack",
	paused: "Paused",
	online: "Online",
	noPersona: "No persona prompt",
	followPack: "Follows the task pack",
	resolve: "Resolve trial",
	resolveSummary: "{count} capabilities · estimated ",
	resolving: "Resolving…",
	resume: "Resume",
	pause: "Pause",
	grantCount: "{count} grants",
};

function TwinsScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const { snapshot } = useSnapshot();
	const [twins, setTwins] = useState<TwinDto[] | null>(null);
	const [agents, setAgents] = useState<AgentDto[]>([]);
	const [error, setError] = useState<Error | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [resolved, setResolved] = useState<Record<string, ResolvedTwin>>({});
	const [resolveAgent, setResolveAgent] = useState("");

	const [name, setName] = useState("");
	const [persona, setPersona] = useState("");
	const [packId, setPackId] = useState("");
	const [scopeText, setScopeText] = useState("");
	const [grantText, setGrantText] = useState("");

	const load = useCallback(async () => {
		try {
			const [nextTwins, nextAgents] = await Promise.all([
				fetchTwins(),
				fetchAgents().catch(() => []),
			]);
			setTwins(nextTwins);
			setAgents(nextAgents);
			setResolveAgent((current) => current || (nextAgents[0]?.id ?? ""));
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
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
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const create = async () => {
		if (!name.trim() || !packId.trim()) {
			setActionError(t("needNamePack"));
			return;
		}
		const scopes = splitList(scopeText);
		const grantIds = splitList(grantText);
		await run("create", async () => {
			await createTwin({
				name: name.trim(),
				persona: persona.trim() || undefined,
				packId: packId.trim(),
				scopes: scopes.length > 0 ? scopes : undefined,
				grantIds: grantIds.length > 0 ? grantIds : undefined,
			});
			setName("");
			setPersona("");
			setScopeText("");
			setGrantText("");
		});
	};

	const resolve = async (twin: TwinDto) => {
		if (!resolveAgent) {
			setActionError(t("selectAgent"));
			return;
		}
		setBusy(`resolve-${twin.id}`);
		setActionError(null);
		try {
			const result = await resolveTwin(twin.id, resolveAgent);
			setResolved((current) => ({ ...current, [twin.id]: result }));
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	if (!twins && !error) {
		return <ScreenSkeleton stats={2} rows={2} />;
	}
	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}

	const list = twins ?? [];
	const packs = snapshot?.packs ?? [];
	const activePacks = packs.filter((pack) => pack.status === "active");

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={busy !== null}
						onClick={() => void load()}
					>
						<RefreshCw className="size-3.5" />
						{t("refresh")}
					</Button>
				}
			/>

			<Panel
				kicker="Create"
				title={t("createTitle")}
				description={t("createDescription")}
				badge={
					<StatusPill tone={activePacks.length > 0 ? "violet" : "attention"}>
						{t("packsAvailable", { count: activePacks.length })}
					</StatusPill>
				}
			>
				<div className="grid gap-2.5 md:grid-cols-2">
					<input
						className="glass-row rounded-lg px-3 py-2 text-[12px]"
						placeholder={t("namePlaceholder")}
						value={name}
						onChange={(event) => setName(event.target.value)}
					/>
					<select
						className="glass-row rounded-lg px-3 py-2 text-[12px]"
						value={packId}
						onChange={(event) => setPackId(event.target.value)}
					>
						<option value="">{t("packPlaceholder")}</option>
						{activePacks.map((pack) => (
							<option key={pack.id} value={pack.id}>
								{pack.task} · {pack.id}
							</option>
						))}
					</select>
					<input
						className="glass-row rounded-lg px-3 py-2 font-mono text-[11.5px]"
						placeholder={t("scopePlaceholder")}
						value={scopeText}
						onChange={(event) => setScopeText(event.target.value)}
					/>
					<input
						className="glass-row rounded-lg px-3 py-2 font-mono text-[11.5px]"
						placeholder={t("grantPlaceholder")}
						value={grantText}
						onChange={(event) => setGrantText(event.target.value)}
					/>
					<textarea
						className="glass-row h-16 rounded-lg px-3 py-2 text-[12px] md:col-span-2"
						placeholder={t("personaPlaceholder")}
						value={persona}
						onChange={(event) => setPersona(event.target.value)}
					/>
				</div>
				<div className="mt-3 flex flex-wrap items-center gap-2">
					<Button
						size="sm"
						disabled={busy !== null}
						onClick={() => void create()}
					>
						<Sparkles className="size-3.5" />
						{busy === "create" ? t("creating") : t("create")}
					</Button>
					<select
						className="glass-row rounded-lg px-3 py-1.5 text-[11.5px]"
						value={resolveAgent}
						onChange={(event) => setResolveAgent(event.target.value)}
					>
						<option value="">{t("agentPlaceholder")}</option>
						{agents.map((agent) => (
							<option key={agent.id} value={agent.id}>
								{agent.name} · {AGENT_KIND_LABEL[agent.kind] ?? agent.kind}
							</option>
						))}
					</select>
				</div>
			</Panel>

			{list.length === 0 ? (
				<ScreenEmpty
					icon={<Bot />}
					title={t("emptyTitle")}
					description={t("emptyDescription")}
				/>
			) : (
				<div className="grid gap-4 md:grid-cols-2">
					{list.map((twin) => {
						const resolution = resolved[twin.id];
						const paused = twin.status === "paused";
						return (
							<div key={twin.id} className="glass-card rounded-2xl p-4">
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0">
										<div className="font-heading truncate text-[13.5px] font-medium">
											{twin.name}
										</div>
										<div className="text-muted-foreground truncate font-mono text-[10.5px]">
											{twin.packId ?? t("noPack")}
										</div>
									</div>
									<StatusPill tone={paused ? "neutral" : "healthy"}>
										{paused ? t("paused") : t("online")}
									</StatusPill>
								</div>

								<p className="text-muted-foreground mt-2 line-clamp-2 text-[11.5px] leading-relaxed">
									{twin.persona || t("noPersona")}
								</p>

								<div className="mt-2 flex flex-wrap gap-1">
									{twin.scopes.length === 0 ? (
										<ScopeChip muted>{t("followPack")}</ScopeChip>
									) : (
										twin.scopes.map((scope) => (
											<ScopeChip key={scope} muted>
												{scope}
											</ScopeChip>
										))
									)}
								</div>

								{resolution ? (
									<div className="glass-row mt-3 space-y-1.5 rounded-xl p-3">
										<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
											{t("resolve")}
										</div>
										<div className="flex flex-wrap gap-1">
											{resolution.scopes.map((scope) => (
												<ScopeChip key={scope}>{scope}</ScopeChip>
											))}
										</div>
										<div className="text-muted-foreground text-[10.5px]">
											{t("resolveSummary", {
												count: resolution.capabilities.length,
											})}
											{formatNumber(resolution.estimatedTokens)} /{" "}
											{formatNumber(resolution.tokenBudget)} tokens
										</div>
									</div>
								) : null}

								<div className="border-border/50 mt-3 flex items-center gap-1.5 border-t pt-2.5">
									<Button
										variant="outline"
										size="xs"
										disabled={busy !== null || !resolveAgent}
										onClick={() => void resolve(twin)}
									>
										{busy === `resolve-${twin.id}`
											? t("resolving")
											: t("resolve")}
									</Button>
									<Button
										variant="ghost"
										size="xs"
										disabled={busy !== null}
										onClick={() =>
											void run(`toggle-${twin.id}`, () =>
												paused ? resumeTwin(twin.id) : pauseTwin(twin.id),
											)
										}
									>
										{paused ? (
											<Play className="size-3" />
										) : (
											<Pause className="size-3" />
										)}
										{paused ? t("resume") : t("pause")}
									</Button>
									<span className="text-muted-foreground ml-auto text-[10px]">
										{t("grantCount", { count: twin.grantIds.length })}
									</span>
								</div>
							</div>
						);
					})}
				</div>
			)}

			{actionError ? (
				<p className="text-destructive text-sm">{actionError}</p>
			) : null}
		</div>
	);
}
