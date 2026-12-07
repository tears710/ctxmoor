import { Button, buttonVariants } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Bot, Pause, Play, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
	type AgentDto,
	decidePersonaVersion,
	fetchAgents,
	fetchPersonaVersions,
	fetchTwins,
	type PersonaVersionDto,
	pauseTwin,
	proposePersonaVersion,
	type ResolvedTwin,
	resolveTwin,
	resumeTwin,
	rollbackPersonaVersion,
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
	StatCard,
} from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/persona")({
	component: PersonaScreen,
});

const LOCAL_ZH = {
	eyebrow: "助手性格",
	title: "性格与试用检查",
	description:
		"每个分身一份性格档案：绑定任务包和允许范围。性格只给默认偏好；每个动作仍按风险单独判断。",
	refresh: "刷新",
	emptyTitle: "还没有性格档案",
	emptyDesc: "性格档案跟着分身走：先到「任务包」确认模板，再在分身里绑定性格。",
	gotoPacks: "前往任务包",
	statPersonas: "人格档案",
	statActive: "启用中",
	statPacks: "任务包",
	statBudget: "已选预算",
	unitSets: "套",
	unitTokens: "tokens",
	hintFromTwins: "来自分身定义",
	hintResolvable: "可被 Agent 解析",
	hintBoundFrom: "绑定来源",
	hintUsed: "已用 {count}",
	panelTitle: "人格档案",
	personaCount: "{count} 套",
	emptyPersonaDesc: "未填写人格描述",
	statusActive: "启用",
	statusPaused: "暂停",
	unboundPack: "未绑定包",
	capLabel: "能力",
	budgetLabel: "预算",
	governLabel: "治理",
	governByAction: "按动作计算",
	notResolved: "未解析",
	personaNote:
		"人格只提供默认治理偏好；每个动作仍按风险计算 G1 / G2 / G3，Agent 不可自改等级。",
	selectPersona: "选择人格",
	statusActiveLong: "启用中",
	statusPausedLong: "已暂停",
	pause: "暂停",
	enable: "启用",
	fieldPack: "任务包",
	fieldAgent: "解析 Agent",
	fieldGrants: "授权条目",
	noAgent: "暂无 Agent",
	tokenUsage: "Token 预算占用",
	resolvedCaps: "解析出的能力 · {count}",
	noCaps: "该人格当前解析不到能力，检查任务包与授权。",
	needAgent: "需要先接入一个 Agent 才能解析人格。",
	resolving: "解析中…",
	constitutionTitle: "宪法 · 永不自动修改",
	fixed: "固定",
	coreConcepts: "内核概念",
	rawImmutable: "原样层不可变",
	traceable: "结论可溯源",
	noWeightChange: "模型权重改动",
	constitutionNote:
		"人格调整只改词表、包模板与蒸馏权重，经提案人工放行后生效。",
	modeAllow: "可执行",
	modeReadonly: "只读",
	modeDraft: "仅草稿",
	modeDeny: "禁用",
	versionTitle: "人格版本",
	versionDesc:
		"提案只改人格文字，不动任务包、授权或模型权重。批准后进入试用，接受后归档旧版本；回滚会生成新的当前版本。",
	versionPlaceholder:
		"新的性格描述，例如：先给结论，再给依据；不代替我做外部写入。",
	versionNotePlaceholder: "变更原因（可选）",
	versionPropose: "提交提案",
	versionEmpty: "还没有版本记录。提交第一个提案。",
	versionInFlight: "已有提案在试用或待批准，先处理后再提交。",
	versionApprove: "批准试用",
	versionAccept: "接受",
	versionReject: "拒绝",
	versionRollback: "回滚",
	versionProposedLabel: "待批准",
	versionTrialLabel: "试用中",
	versionActiveLabel: "当前",
	versionArchivedLabel: "历史",
	versionRejectedLabel: "已拒绝",
	versionProposer: "{who} · v{version}",
	versionActiveNote: "当前生效版本",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Assistant persona",
	title: "Persona & trial check",
	description:
		"Each twin has a persona profile bound to a task pack and allowed scope. The persona only supplies default preferences; every action is still judged by risk individually.",
	refresh: "Refresh",
	emptyTitle: "No persona profiles yet",
	emptyDesc:
		"Persona profiles follow twins: confirm a template in Task packs, then bind a persona in the twin.",
	gotoPacks: "Go to task packs",
	statPersonas: "Persona profiles",
	statActive: "Enabled",
	statPacks: "Task packs",
	statBudget: "Selected budget",
	unitSets: "sets",
	unitTokens: "tokens",
	hintFromTwins: "From twin definitions",
	hintResolvable: "Resolvable by an Agent",
	hintBoundFrom: "Bound source",
	hintUsed: "{count} used",
	panelTitle: "Persona profiles",
	personaCount: "{count} sets",
	emptyPersonaDesc: "No persona description",
	statusActive: "Enabled",
	statusPaused: "Paused",
	unboundPack: "No pack bound",
	capLabel: "Capabilities",
	budgetLabel: "Budget",
	governLabel: "Governance",
	governByAction: "Per action",
	notResolved: "Unresolved",
	personaNote:
		"The persona only provides default governance preferences; every action is still graded G1 / G2 / G3 by risk, and Agents cannot change the level.",
	selectPersona: "Select a persona",
	statusActiveLong: "Enabled",
	statusPausedLong: "Paused",
	pause: "Pause",
	enable: "Enable",
	fieldPack: "Task pack",
	fieldAgent: "Resolving Agent",
	fieldGrants: "Grant entries",
	noAgent: "No Agent yet",
	tokenUsage: "Token budget usage",
	resolvedCaps: "Resolved capabilities · {count}",
	noCaps:
		"This persona resolves no capabilities; check the task pack and grants.",
	needAgent: "Connect an Agent first to resolve the persona.",
	resolving: "Resolving…",
	constitutionTitle: "Constitution · never auto-modified",
	fixed: "Fixed",
	coreConcepts: "Core concepts",
	rawImmutable: "Raw layer immutable",
	traceable: "Conclusions traceable",
	noWeightChange: "Model weight changes",
	constitutionNote:
		"Persona adjustments only change the lexicon, pack templates and distillation weights, taking effect after human approval.",
	modeAllow: "Executable",
	modeReadonly: "Read-only",
	modeDraft: "Draft only",
	modeDeny: "Disabled",
	versionTitle: "Persona versions",
	versionDesc:
		"Proposals only change persona text; packs, grants and model weights stay untouched. Approval starts a trial, acceptance archives the old version, and rollback creates a new current version.",
	versionPlaceholder:
		"New persona text, e.g. lead with the conclusion, then evidence; never write externally for me.",
	versionNotePlaceholder: "Reason for the change (optional)",
	versionPropose: "Propose",
	versionEmpty: "No versions yet. Submit the first proposal.",
	versionInFlight:
		"A proposal is already pending or in trial; resolve it first.",
	versionApprove: "Approve trial",
	versionAccept: "Accept",
	versionReject: "Reject",
	versionRollback: "Roll back",
	versionProposedLabel: "Proposed",
	versionTrialLabel: "In trial",
	versionActiveLabel: "Active",
	versionArchivedLabel: "History",
	versionRejectedLabel: "Rejected",
	versionProposer: "{who} · v{version}",
	versionActiveNote: "Currently active",
};

const VERSION_LABEL: Record<
	PersonaVersionDto["status"],
	keyof typeof LOCAL_ZH
> = {
	proposed: "versionProposedLabel",
	trial: "versionTrialLabel",
	active: "versionActiveLabel",
	archived: "versionArchivedLabel",
	rejected: "versionRejectedLabel",
};

const MODE_LABEL: Record<string, keyof typeof LOCAL_ZH> = {
	allow: "modeAllow",
	readonly: "modeReadonly",
	draft: "modeDraft",
	deny: "modeDeny",
};

function PersonaScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const { snapshot } = useSnapshot();
	const [twins, setTwins] = useState<TwinDto[] | null>(null);
	const [agents, setAgents] = useState<AgentDto[]>([]);
	const [error, setError] = useState<Error | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [resolved, setResolved] = useState<Record<string, ResolvedTwin>>({});
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [personaVersions, setPersonaVersions] = useState<PersonaVersionDto[]>(
		[],
	);
	const [versionDraft, setVersionDraft] = useState("");
	const [versionNote, setVersionNote] = useState("");
	const [versionBusy, setVersionBusy] = useState(false);
	const [versionError, setVersionError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const [nextTwins, nextAgents] = await Promise.all([
				fetchTwins(),
				fetchAgents().catch(() => []),
			]);
			setTwins(nextTwins);
			setAgents(nextAgents);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const agentId = agents[0]?.id ?? "";

	const [resolvedVersion, setResolvedVersion] = useState(0);
	useEffect(() => {
		if (!agentId || !twins) return;
		let cancelled = false;
		void (async () => {
			const entries = await Promise.all(
				twins.map(async (twin) => {
					try {
						const result = await resolveTwin(twin.id, agentId);
						return [twin.id, result] as const;
					} catch {
						return null;
					}
				}),
			);
			if (cancelled) return;
			setResolved(
				Object.fromEntries(entries.filter((entry) => entry !== null)),
			);
		})();
		return () => {
			cancelled = true;
		};
	}, [agentId, twins, resolvedVersion]);

	const toggle = async (twin: TwinDto) => {
		setBusy(twin.id);
		setActionError(null);
		try {
			if (twin.status === "active") await pauseTwin(twin.id);
			else await resumeTwin(twin.id);
			await load();
			setResolvedVersion((value) => value + 1);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const selected =
		twins?.find((twin) => twin.id === selectedId) ?? twins?.[0] ?? null;

	useEffect(() => {
		const twinId = selected?.id;
		if (!twinId) {
			setPersonaVersions([]);
			return;
		}
		let cancelled = false;
		void fetchPersonaVersions(twinId)
			.then((list) => {
				if (!cancelled) setPersonaVersions(list);
			})
			.catch((cause) => {
				if (!cancelled) {
					setVersionError(
						cause instanceof Error ? cause.message : String(cause),
					);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [selected?.id]);

	const refreshVersions = async (twinId: string) => {
		setPersonaVersions(await fetchPersonaVersions(twinId));
	};

	const proposeVersion = async () => {
		if (!selected || !versionDraft.trim()) return;
		setVersionBusy(true);
		setVersionError(null);
		try {
			await proposePersonaVersion({
				twinId: selected.id,
				content: versionDraft.trim(),
				note: versionNote.trim() || undefined,
			});
			setVersionDraft("");
			setVersionNote("");
			await refreshVersions(selected.id);
		} catch (cause) {
			setVersionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setVersionBusy(false);
		}
	};

	const decideVersion = async (
		id: string,
		action: "approve" | "accept" | "reject",
	) => {
		if (!selected) return;
		setVersionBusy(true);
		setVersionError(null);
		try {
			await decidePersonaVersion(id, action);
			await refreshVersions(selected.id);
		} catch (cause) {
			setVersionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setVersionBusy(false);
		}
	};

	const rollbackVersion = async () => {
		if (!selected) return;
		setVersionBusy(true);
		setVersionError(null);
		try {
			await rollbackPersonaVersion(selected.id);
			await refreshVersions(selected.id);
		} catch (cause) {
			setVersionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setVersionBusy(false);
		}
	};
	const resolvedSelected = selected ? resolved[selected.id] : undefined;
	const activeCount = (twins ?? []).filter(
		(twin) => twin.status === "active",
	).length;
	const packName = new Map(
		(snapshot?.packs ?? []).map((pack) => [pack.id, pack.task]),
	);
	const versionInFlight = personaVersions.some(
		(version) => version.status === "proposed" || version.status === "trial",
	);
	const budget = resolvedSelected?.tokenBudget ?? 0;
	const used = resolvedSelected?.estimatedTokens ?? 0;
	const ratio =
		budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;

	if (!twins && !error) {
		return <ScreenSkeleton stats={4} rows={1} />;
	}
	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="violet"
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

			{actionError ? (
				<p className="text-destructive text-[12px]">{actionError}</p>
			) : null}

			{twins && twins.length === 0 ? (
				<Panel>
					<ScreenEmpty
						icon={<Bot />}
						title={t("emptyTitle")}
						description={t("emptyDesc")}
						action={
							<Link
								to="/context/packs"
								className={buttonVariants({ size: "sm" })}
							>
								{t("gotoPacks")}
							</Link>
						}
					/>
				</Panel>
			) : (
				<>
					<div className="grid gap-3 sm:grid-cols-4">
						<StatCard
							label={t("statPersonas")}
							value={formatNumber(twins?.length ?? 0)}
							unit={t("unitSets")}
							hint={t("hintFromTwins")}
						/>
						<StatCard
							label={t("statActive")}
							value={formatNumber(activeCount)}
							hint={t("hintResolvable")}
						/>
						<StatCard
							label={t("statPacks")}
							value={formatNumber(snapshot?.packs.length ?? 0)}
							hint={t("hintBoundFrom")}
						/>
						<StatCard
							label={t("statBudget")}
							value={formatNumber(budget)}
							unit={t("unitTokens")}
							hint={t("hintUsed", { count: formatNumber(used) })}
						/>
					</div>

					<div className="grid gap-4 xl:grid-cols-[0.95fr_1.05fr]">
						<Panel
							kicker="Personas"
							title={t("panelTitle")}
							badge={
								<StatusPill tone="violet">
									{t("personaCount", { count: twins?.length ?? 0 })}
								</StatusPill>
							}
						>
							<div className="space-y-2">
								{(twins ?? []).map((twin) => {
									const resolvedTwin = resolved[twin.id];
									return (
										<button
											key={twin.id}
											type="button"
											onClick={() => setSelectedId(twin.id)}
											className={cn(
												"border-border/70 w-full rounded-lg border p-2.5 text-left transition-colors",
												selected?.id === twin.id
													? "border-foreground/25 bg-foreground/[0.04]"
													: "hover:bg-muted/40",
											)}
										>
											<div className="flex items-center gap-2">
												<span className="border-border bg-background grid size-8 place-items-center rounded-md border">
													<Bot className="size-4" />
												</span>
												<span className="min-w-0 flex-1">
													<span className="block truncate text-[12.5px] font-medium">
														{twin.name}
													</span>
													<span className="text-muted-foreground block truncate text-[10.5px]">
														{twin.persona ?? t("emptyPersonaDesc")}
													</span>
												</span>
												<StatusPill
													tone={
														twin.status === "active" ? "healthy" : "neutral"
													}
												>
													{twin.status === "active"
														? t("statusActive")
														: t("statusPaused")}
												</StatusPill>
											</div>
											<div className="mt-2 flex flex-wrap gap-1">
												<ScopeChip muted>
													{packName.get(twin.packId ?? "") ??
														twin.packId ??
														t("unboundPack")}
												</ScopeChip>
												{twin.scopes.slice(0, 3).map((scope) => (
													<ScopeChip key={scope} muted>
														{scope}
													</ScopeChip>
												))}
												{twin.scopes.length > 3 ? (
													<ScopeChip muted>+{twin.scopes.length - 3}</ScopeChip>
												) : null}
											</div>
											<div className="text-muted-foreground mt-2 flex items-center gap-3 text-[10.5px]">
												<span>
													{t("capLabel")}{" "}
													<strong>
														{resolvedTwin?.capabilities.length ?? "—"}
													</strong>
												</span>
												<span>
													{t("budgetLabel")}{" "}
													<strong>
														{formatNumber(resolvedTwin?.tokenBudget ?? 0)}
													</strong>
												</span>
												<span>
													{t("governLabel")}{" "}
													<strong>
														{resolvedTwin
															? t("governByAction")
															: t("notResolved")}
													</strong>
												</span>
											</div>
										</button>
									);
								})}
							</div>
							<p className="text-muted-foreground mt-3 text-[10.5px] leading-4">
								{t("personaNote")}
							</p>
						</Panel>

						<div className="space-y-4">
							<Panel
								kicker="Resolution"
								title={selected?.name ?? t("selectPersona")}
								badge={
									selected ? (
										<StatusPill
											tone={
												selected.status === "active" ? "healthy" : "neutral"
											}
										>
											{selected.status === "active"
												? t("statusActiveLong")
												: t("statusPausedLong")}
										</StatusPill>
									) : null
								}
								action={
									selected ? (
										<Button
											variant="outline"
											size="sm"
											disabled={busy === selected.id}
											onClick={() => void toggle(selected)}
										>
											{selected.status === "active" ? (
												<Pause className="size-3.5" />
											) : (
												<Play className="size-3.5" />
											)}
											{selected.status === "active" ? t("pause") : t("enable")}
										</Button>
									) : null
								}
							>
								{selected ? (
									<div className="space-y-3">
										<div className="grid gap-1.5 text-[11.5px]">
											<div className="flex items-center justify-between gap-2">
												<span className="text-muted-foreground">
													{t("fieldPack")}
												</span>
												<span className="font-mono text-[10.5px]">
													{packName.get(selected.packId ?? "") ??
														selected.packId ??
														"—"}
												</span>
											</div>
											<div className="flex items-center justify-between gap-2">
												<span className="text-muted-foreground">
													{t("fieldAgent")}
												</span>
												<span className="font-mono text-[10.5px]">
													{agents[0]?.name ?? t("noAgent")}
												</span>
											</div>
											<div className="flex items-center justify-between gap-2">
												<span className="text-muted-foreground">
													{t("fieldGrants")}
												</span>
												<span className="font-mono">
													{selected.grantIds.length}
												</span>
											</div>
										</div>

										<div>
											<div className="text-muted-foreground flex items-center justify-between text-[10.5px]">
												<span>{t("tokenUsage")}</span>
												<span className="font-mono">
													{formatNumber(used)} / {formatNumber(budget)}
												</span>
											</div>
											<div className="border-border/70 mt-1 h-1.5 overflow-hidden rounded-full border">
												<div
													className={cn(
														"h-full",
														ratio > 90 ? "bg-amber-500" : "bg-emerald-500",
													)}
													style={{ width: `${ratio}%` }}
												/>
											</div>
										</div>

										{resolvedSelected ? (
											<div>
												<div className="text-muted-foreground mb-1 text-[10.5px]">
													{t("resolvedCaps", {
														count: resolvedSelected.capabilities.length,
													})}
												</div>
												<div className="divide-border/70 max-h-[220px] divide-y overflow-y-auto text-[11.5px]">
													{resolvedSelected.capabilities.map((capability) => (
														<div
															key={`${capability.type}:${capability.id}`}
															className="flex items-center gap-2 py-1.5"
														>
															<span className="text-muted-foreground w-14 shrink-0 font-mono text-[10px]">
																{capability.type}
															</span>
															<span className="min-w-0 flex-1 truncate font-mono text-[10.5px]">
																{capability.id}
															</span>
															<StatusPill
																tone={
																	capability.mode === "deny"
																		? "risk"
																		: capability.mode === "allow"
																			? "healthy"
																			: "attention"
																}
															>
																{MODE_LABEL[capability.mode]
																	? t(MODE_LABEL[capability.mode])
																	: capability.mode}
															</StatusPill>
														</div>
													))}
													{resolvedSelected.capabilities.length === 0 ? (
														<p className="text-muted-foreground py-2 text-[11px]">
															{t("noCaps")}
														</p>
													) : null}
												</div>
											</div>
										) : (
											<p className="text-muted-foreground text-[11px]">
												{agents.length === 0 ? t("needAgent") : t("resolving")}
											</p>
										)}
									</div>
								) : null}
							</Panel>

							<Panel
								kicker="Persona versions"
								title={t("versionTitle")}
								description={t("versionDesc")}
								badge={
									<StatusPill tone="violet">
										{personaVersions.length}
									</StatusPill>
								}
							>
								{selected ? (
									<div className="space-y-3">
										<div className="space-y-2">
											<textarea
												value={versionDraft}
												onChange={(event) =>
													setVersionDraft(event.target.value)
												}
												placeholder={t("versionPlaceholder")}
												className="border-input bg-background min-h-20 w-full rounded-md border px-2.5 py-2 text-[12px]"
											/>
											<input
												value={versionNote}
												onChange={(event) => setVersionNote(event.target.value)}
												placeholder={t("versionNotePlaceholder")}
												className="border-input bg-background h-8 w-full rounded-md border px-2.5 text-[11.5px]"
											/>
											<div className="flex flex-wrap items-center gap-2">
												<Button
													size="sm"
													disabled={
														versionBusy ||
														versionInFlight ||
														!versionDraft.trim()
													}
													onClick={() => void proposeVersion()}
												>
													{t("versionPropose")}
												</Button>
												{personaVersions.some(
													(version) =>
														version.status === "active" &&
														version.parentVersionId,
												) ? (
													<Button
														variant="outline"
														size="sm"
														disabled={versionBusy}
														onClick={() => void rollbackVersion()}
													>
														{t("versionRollback")}
													</Button>
												) : null}
												{versionInFlight ? (
													<span className="text-muted-foreground text-[10.5px]">
														{t("versionInFlight")}
													</span>
												) : null}
											</div>
											{versionError ? (
												<p className="text-[11.5px] text-rose-600 dark:text-rose-300">
													{versionError}
												</p>
											) : null}
										</div>

										{personaVersions.length === 0 ? (
											<p className="text-muted-foreground text-[11.5px]">
												{t("versionEmpty")}
											</p>
										) : (
											<div className="divide-border/70 divide-y text-[11.5px]">
												{personaVersions.map((version) => (
													<div key={version.id} className="py-2">
														<div className="flex flex-wrap items-center gap-2">
															<StatusPill
																tone={
																	version.status === "active"
																		? "healthy"
																		: version.status === "trial"
																			? "syncing"
																			: version.status === "proposed"
																				? "attention"
																				: "neutral"
																}
																dot={false}
															>
																{t(VERSION_LABEL[version.status])}
															</StatusPill>
															<span className="text-muted-foreground text-[10.5px]">
																{t("versionProposer", {
																	who: version.proposedBy,
																	version: version.version,
																})}
															</span>
															{version.status === "proposed" ? (
																<>
																	<Button
																		variant="outline"
																		size="sm"
																		disabled={versionBusy}
																		onClick={() =>
																			void decideVersion(version.id, "approve")
																		}
																	>
																		{t("versionApprove")}
																	</Button>
																	<Button
																		variant="ghost"
																		size="sm"
																		disabled={versionBusy}
																		onClick={() =>
																			void decideVersion(version.id, "reject")
																		}
																	>
																		{t("versionReject")}
																	</Button>
																</>
															) : null}
															{version.status === "trial" ? (
																<>
																	<Button
																		size="sm"
																		disabled={versionBusy}
																		onClick={() =>
																			void decideVersion(version.id, "accept")
																		}
																	>
																		{t("versionAccept")}
																	</Button>
																	<Button
																		variant="ghost"
																		size="sm"
																		disabled={versionBusy}
																		onClick={() =>
																			void decideVersion(version.id, "reject")
																		}
																	>
																		{t("versionReject")}
																	</Button>
																</>
															) : null}
														</div>
														<p className="text-muted-foreground mt-1 line-clamp-3 text-[11px] leading-4">
															{version.content || t("emptyPersonaDesc")}
														</p>
														{version.note ? (
															<p className="text-muted-foreground mt-0.5 text-[10.5px]">
																{version.note}
															</p>
														) : null}
													</div>
												))}
											</div>
										)}
									</div>
								) : null}
							</Panel>

							<Panel
								kicker="Constitution"
								title={t("constitutionTitle")}
								badge={
									<StatusPill tone="violet">
										<Sparkles className="size-3" />
										{t("fixed")}
									</StatusPill>
								}
							>
								<div className="grid grid-cols-2 gap-2 text-[11.5px]">
									<div className="border-border/70 rounded border p-2">
										<strong className="block text-[16px]">6</strong>
										<span className="text-muted-foreground text-[10.5px]">
											{t("coreConcepts")}
										</span>
									</div>
									<div className="border-border/70 rounded border p-2">
										<strong className="block text-[16px]">L0</strong>
										<span className="text-muted-foreground text-[10.5px]">
											{t("rawImmutable")}
										</span>
									</div>
									<div className="border-border/70 rounded border p-2">
										<strong className="block text-[16px]">100%</strong>
										<span className="text-muted-foreground text-[10.5px]">
											{t("traceable")}
										</span>
									</div>
									<div className="border-border/70 rounded border p-2">
										<strong className="block text-[16px]">0</strong>
										<span className="text-muted-foreground text-[10.5px]">
											{t("noWeightChange")}
										</span>
									</div>
								</div>
								<p className="text-muted-foreground mt-3 text-[10.5px] leading-4">
									{t("constitutionNote")}
								</p>
							</Panel>
						</div>
					</div>
				</>
			)}
		</div>
	);
}
