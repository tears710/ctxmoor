import { Button } from "@ctxmoor/ui/components/button";
import { Checkbox } from "@ctxmoor/ui/components/checkbox";
import { EffectiveGrant } from "@ctxmoor/ui/components/effective-grant";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	ArrowRight,
	Brain,
	KeyRound,
	Package,
	Plus,
	Server,
	ShieldCheck,
	Sparkles,
	Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
	activatePack,
	createPack,
	fetchSources,
	previewPack,
	revokeGrant,
	revokePack,
	type SourceDto,
} from "@/features/context/daemon-client";
import { FormError, FormField, Modal } from "@/features/context/dialog";
import { computeEffectiveGrantView } from "@/features/context/grants";
import type { ContextSnapshot } from "@/features/context/mock-data";
import { useSnapshot } from "@/features/context/mock-state";
import {
	capsClass,
	formatNumber,
	PageHeader,
	Panel,
	ScopeChip,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";
import {
	DIFF_RISK_META,
	MODE_META,
	PACK_STATUS_TONE,
} from "@/features/context/view-models";
import { type TranslateFn, useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/context/packs")({
	validateSearch: (search: Record<string, unknown>): { new?: boolean } => {
		const wantsNew =
			search.new === "1" || search.new === 1 || search.new === true;
		return wantsNew ? { new: true } : {};
	},
	component: PacksScreen,
});

const PERSONA_KEY: Record<
	string,
	| "console.packs.personaManager"
	| "console.packs.personaOffice"
	| "console.packs.personaExecutive"
> = {
	manager: "console.packs.personaManager",
	office: "console.packs.personaOffice",
	executive: "console.packs.personaExecutive",
};

const MOUNT_ICON = {
	skill: Zap,
	source: Brain,
	tool: Server,
	credential: KeyRound,
	policy: ShieldCheck,
} as const;

const PROVIDER_KEY: Record<
	string,
	| "console.packs.providerDingtalk"
	| "console.packs.providerSmtp"
	| "console.packs.providerCrm"
> = {
	dingtalk: "console.packs.providerDingtalk",
	smtp: "console.packs.providerSmtp",
	crm: "console.packs.providerCrm",
};

const RISK_BY_MODE = {
	allow: "low",
	readonly: "low",
	draft: "medium",
	deny: "high",
} as const;

const TEMPLATES = [
	{
		id: "meeting",
		labelKey: "console.packs.templateMeeting",
		taskKey: "console.packs.templateMeetingTask",
		persona: "manager",
		ttlMinutes: "30",
	},
	{
		id: "weekly",
		labelKey: "console.packs.templateWeekly",
		taskKey: "console.packs.templateWeeklyTask",
		persona: "office",
		ttlMinutes: "60",
	},
	{
		id: "brief",
		labelKey: "console.packs.templateBrief",
		taskKey: "console.packs.templateBriefTask",
		persona: "executive",
		ttlMinutes: "120",
	},
] as const;

function parseScopes(text: string): string[] {
	return [
		...new Set(
			text
				.split(/[,\s]+/)
				.map((scope) => scope.trim())
				.filter(Boolean),
		),
	];
}

function capabilityName(
	snapshot: ContextSnapshot,
	capabilityId: string,
	t: TranslateFn,
): string {
	const skill = snapshot.skills.find((item) => item.id === capabilityId);
	if (skill) {
		return skill.name;
	}
	const server = snapshot.mcpServers.find((item) => item.id === capabilityId);
	if (server) {
		return server.name;
	}
	const credential = snapshot.credentials.find(
		(item) => item.id === capabilityId,
	);
	if (credential) {
		const providerKey = PROVIDER_KEY[credential.provider];
		return providerKey ? t(providerKey) : credential.provider;
	}
	return capabilityId;
}

interface PackFormState {
	task: string;
	persona: string;
	ttlMinutes: string;
	tokenBudget: string;
	scopes: string;
	capabilityRefs: string[];
	grantIds: string[];
	sourceRefs: string[];
}

function blankPackForm(): PackFormState {
	return {
		task: "",
		persona: "manager",
		ttlMinutes: "30",
		tokenBudget: "4000",
		scopes: "",
		capabilityRefs: [],
		grantIds: [],
		sourceRefs: [],
	};
}

function PacksScreen() {
	const { t, locale } = useI18n();
	const { status, snapshot, error, retry } = useSnapshot();
	const search = Route.useSearch();
	const [selectedId, setSelectedId] = useState<string>("");
	const [createOpen, setCreateOpen] = useState(search.new === true);
	const [packForm, setPackForm] = useState<PackFormState>(blankPackForm);
	const [busy, setBusy] = useState(false);
	const [dialogError, setDialogError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionMessage, setActionMessage] = useState<string | null>(null);
	const [manifestSources, setManifestSources] = useState<SourceDto[]>([]);
	const [grantToRevoke, setGrantToRevoke] = useState<{
		id: string;
		label: string;
	} | null>(null);
	const [revokePackId, setRevokePackId] = useState<string | null>(null);

	const openCreate = () => {
		setDialogError(null);
		setPackForm(blankPackForm());
		setCreateOpen(true);
	};

	const fail = (cause: unknown) => {
		setActionMessage(null);
		setActionError(cause instanceof Error ? cause.message : String(cause));
	};

	const refreshWith = (message: string) => {
		setActionError(null);
		setActionMessage(message);
		retry();
	};

	const toggleGrant = (grantId: string, scopes: string[], checked: boolean) => {
		setPackForm((form) => {
			const grantIds = checked
				? [...new Set([...form.grantIds, grantId])]
				: form.grantIds.filter((id) => id !== grantId);
			const mergedScopes = checked
				? [...new Set([...parseScopes(form.scopes), ...scopes])]
				: parseScopes(form.scopes);
			return {
				...form,
				grantIds,
				scopes: mergedScopes.join(", "),
			};
		});
	};

	const toggleCapability = (capabilityId: string, checked: boolean) => {
		setPackForm((form) => ({
			...form,
			capabilityRefs: checked
				? [...new Set([...form.capabilityRefs, capabilityId])]
				: form.capabilityRefs.filter((id) => id !== capabilityId),
		}));
	};

	const toggleSource = (source: SourceDto, checked: boolean) => {
		setPackForm((form) => {
			const sourceRefs = checked
				? [...new Set([...form.sourceRefs, source.id])]
				: form.sourceRefs.filter((id) => id !== source.id);
			const sourceScopes = source.scopes;
			const mergedScopes = checked
				? [...new Set([...parseScopes(form.scopes), ...sourceScopes])]
				: parseScopes(form.scopes);
			return {
				...form,
				sourceRefs,
				scopes: mergedScopes.join(", "),
			};
		});
	};

	const submitPack = async () => {
		const task = packForm.task.trim();
		const scopes = parseScopes(packForm.scopes);
		const ttlMinutes = Number(packForm.ttlMinutes);
		const tokenBudget = Number(packForm.tokenBudget);
		if (task.length === 0) {
			setDialogError(t("console.packs.errTask"));
			return;
		}
		if (scopes.length === 0) {
			setDialogError(t("console.packs.errScopes"));
			return;
		}
		if (!Number.isInteger(ttlMinutes) || ttlMinutes <= 0) {
			setDialogError(t("console.packs.errTtl"));
			return;
		}
		if (!Number.isInteger(tokenBudget) || tokenBudget < 0) {
			setDialogError(t("console.packs.errBudget"));
			return;
		}
		setBusy(true);
		setDialogError(null);
		try {
			const created = await createPack({
				task,
				persona: packForm.persona || null,
				scopes,
				capabilityRefs: packForm.capabilityRefs,
				grantIds: packForm.grantIds,
				sourceRefs: packForm.sourceRefs,
				ttlSeconds: ttlMinutes * 60,
				tokenBudget,
			});
			setCreateOpen(false);
			setSelectedId(created.id);
			refreshWith(
				t("console.packs.created", {
					status: t(`console.packStatus.${created.status}`),
				}),
			);
		} catch (cause) {
			setDialogError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const runPreview = async (packId: string) => {
		setBusy(true);
		try {
			const preview = await previewPack(packId);
			refreshWith(
				t("console.packs.previewDone", {
					tokens: formatNumber(preview.estimatedTokens),
					count: preview.effectiveScopes.length,
				}),
			);
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const runActivate = async (packId: string) => {
		setBusy(true);
		try {
			await activatePack(packId);
			refreshWith(t("console.packs.activated"));
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const runRevoke = async (packId: string) => {
		setBusy(true);
		try {
			await revokePack(packId);
			refreshWith(t("console.packs.revoked"));
		} catch (cause) {
			fail(cause);
		} finally {
			setBusy(false);
		}
	};

	const submitGrantRevoke = async () => {
		if (!grantToRevoke) {
			return;
		}
		setBusy(true);
		setDialogError(null);
		try {
			await revokeGrant(grantToRevoke.id);
			setGrantToRevoke(null);
			refreshWith(t("console.packs.grantRevoked"));
		} catch (cause) {
			setDialogError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const capabilityOptions = snapshot
		? [
				...snapshot.skills.map((skill) => ({
					id: skill.id,
					label: `${skill.name} · Skill`,
				})),
				...snapshot.mcpServers.map((server) => ({
					id: server.id,
					label: `${server.name} · MCP`,
				})),
			]
		: [];
	const grantOptions =
		snapshot?.grants
			.filter((grant) => grant.status === "active" && grant.mode !== "deny")
			.map((grant) => ({
				id: grant.id,
				label: `${snapshot.agents.find((agent) => agent.id === grant.agentId)?.name ?? grant.agentId} × ${capabilityName(snapshot, grant.capabilityId, t)}`,
				scopes: grant.scopes,
			})) ?? [];

	useEffect(() => {
		fetchSources()
			.then((all) =>
				setManifestSources(
					all.filter(
						(item) =>
							item.kind === "agent_memory" || item.kind === "agent_knowledge",
					),
				),
			)
			.catch(() => setManifestSources([]));
	}, []);

	const createModal = (
		<Modal
			open={createOpen}
			onClose={() => setCreateOpen(false)}
			title={t("console.packs.createTitle")}
			description={t("console.packs.createDesc")}
			wide
			footer={
				<>
					<Button
						variant="outline"
						size="sm"
						onClick={() => setCreateOpen(false)}
						disabled={busy}
					>
						{t("console.packs.cancel")}
					</Button>
					<Button size="sm" onClick={submitPack} disabled={busy}>
						{busy
							? t("console.packs.creating")
							: t("console.packs.createDraft")}
					</Button>
				</>
			}
		>
			<FormError message={dialogError} />
			<div className="flex flex-wrap gap-1.5">
				{TEMPLATES.map((template) => (
					<Button
						key={template.id}
						variant="outline"
						size="xs"
						onClick={() =>
							setPackForm((form) => ({
								...form,
								task: t(template.taskKey),
								persona: template.persona,
								ttlMinutes: template.ttlMinutes,
							}))
						}
					>
						{t(template.labelKey)}
					</Button>
				))}
			</div>
			<FormField label={t("console.packs.fieldTask")}>
				<Input
					value={packForm.task}
					placeholder={t("console.packs.taskPlaceholder")}
					onChange={(event) =>
						setPackForm((form) => ({ ...form, task: event.target.value }))
					}
				/>
			</FormField>
			<div className="grid gap-3 sm:grid-cols-3">
				<FormField label={t("console.packs.fieldPersona")}>
					<Input
						value={packForm.persona}
						placeholder="manager / office / executive"
						onChange={(event) =>
							setPackForm((form) => ({
								...form,
								persona: event.target.value,
							}))
						}
					/>
				</FormField>
				<FormField label={t("console.packs.fieldTtl")}>
					<Input
						type="number"
						min={1}
						value={packForm.ttlMinutes}
						onChange={(event) =>
							setPackForm((form) => ({
								...form,
								ttlMinutes: event.target.value,
							}))
						}
					/>
				</FormField>
				<FormField label={t("console.packs.fieldBudget")}>
					<Input
						type="number"
						min={0}
						value={packForm.tokenBudget}
						onChange={(event) =>
							setPackForm((form) => ({
								...form,
								tokenBudget: event.target.value,
							}))
						}
					/>
				</FormField>
			</div>
			<FormField
				label={t("console.packs.fieldScopeLabel")}
				hint={t("console.packs.fieldScopeHint")}
			>
				<Input
					value={packForm.scopes}
					placeholder="pack:read, calendar.read"
					onChange={(event) =>
						setPackForm((form) => ({ ...form, scopes: event.target.value }))
					}
				/>
			</FormField>
			<FormField
				label={t("console.packs.fieldMount")}
				hint={t("console.packs.fieldMountHint")}
			>
				{capabilityOptions.length === 0 ? (
					<p className="text-muted-foreground text-[11px]">
						{t("console.packs.noCapabilities")}
					</p>
				) : (
					<div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
						{capabilityOptions.map((option) => (
							<div
								key={option.id}
								className="glass-row flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px]"
							>
								<Checkbox
									aria-label={option.label}
									checked={packForm.capabilityRefs.includes(option.id)}
									onCheckedChange={(checked) =>
										toggleCapability(option.id, checked === true)
									}
								/>
								<span className="min-w-0 truncate">{option.label}</span>
							</div>
						))}
					</div>
				)}
			</FormField>
			<FormField
				label={t("console.packs.fieldGrants")}
				hint={t("console.packs.fieldGrantsHint")}
			>
				{grantOptions.length === 0 ? (
					<p className="text-muted-foreground text-[11px]">
						{t("console.packs.noGrants")}
					</p>
				) : (
					<div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
						{grantOptions.map((option) => (
							<div
								key={option.id}
								className="glass-row flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px]"
							>
								<Checkbox
									aria-label={option.label}
									checked={packForm.grantIds.includes(option.id)}
									onCheckedChange={(checked) =>
										toggleGrant(option.id, option.scopes, checked === true)
									}
								/>
								<span className="min-w-0 truncate">{option.label}</span>
							</div>
						))}
					</div>
				)}
			</FormField>
			<FormField
				label={t("console.packs.fieldSources")}
				hint={t("console.packs.fieldSourcesHint")}
			>
				{manifestSources.length === 0 ? (
					<p className="text-muted-foreground text-[11px]">
						{t("console.packs.noSources")}
					</p>
				) : (
					<div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
						{manifestSources.map((source) => (
							<div
								key={source.id}
								className="glass-row flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px]"
							>
								<Checkbox
									aria-label={source.name}
									checked={packForm.sourceRefs.includes(source.id)}
									onCheckedChange={(checked) =>
										toggleSource(source, checked === true)
									}
								/>
								<span className="min-w-0 truncate">
									{t("console.packs.manifestInline", {
										name: source.name,
										count: source.configSummary.entryCount ?? 0,
									})}
									{source.status !== "active"
										? t("console.packs.pausedSuffix")
										: ""}
								</span>
							</div>
						))}
					</div>
				)}
			</FormField>
		</Modal>
	);

	if (status === "loading") {
		return <ScreenSkeleton stats={3} rows={2} />;
	}
	if (status === "error" || !snapshot) {
		return (
			<ScreenError
				error={error ?? new Error(t("console.packs.unknownError"))}
				onRetry={retry}
			/>
		);
	}
	if (snapshot.packs.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow={t("console.packs.eyebrow")}
					title={t("console.packs.title")}
					description={t("console.packs.descEmpty")}
				/>
				<ScreenEmpty
					icon={<Package />}
					title={t("console.packs.emptyTitle")}
					description={t("console.packs.emptyDesc")}
					action={
						<Button size="sm" onClick={openCreate}>
							<Plus className="size-3.5" />
							{t("console.packs.newPack")}
						</Button>
					}
				/>
				{actionError ? (
					<p className="text-destructive text-[12px]">{actionError}</p>
				) : null}
				{createModal}
			</div>
		);
	}

	const selected =
		snapshot.packs.find((pack) => pack.id === selectedId) ?? snapshot.packs[0];
	if (!selected) {
		return null;
	}
	const preview = snapshot.packPreviews[selected.id];
	const grantView = preview
		? computeEffectiveGrantView(preview.grantInput, t)
		: null;
	const activeCount = snapshot.packs.filter(
		(p) => p.status === "active",
	).length;
	const draftCount = snapshot.packs.filter((p) => p.status === "draft").length;
	const closedCount = snapshot.packs.length - activeCount - draftCount;
	const activeGrants = snapshot.grants.filter(
		(grant) => grant.status === "active",
	);

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow={t("console.packs.eyebrow")}
				title={t("console.packs.title")}
				description={t("console.packs.desc")}
				actions={
					<>
						<Button variant="outline" size="sm" onClick={openCreate}>
							{t("console.packs.fromTemplate")}
						</Button>
						<Button size="sm" onClick={openCreate}>
							<Plus className="size-3.5" />
							{t("console.packs.newPack")}
						</Button>
					</>
				}
			/>

			<FormError message={actionError} />
			{actionMessage ? (
				<p className="text-[12px] text-emerald-600 dark:text-emerald-300">
					{actionMessage}
				</p>
			) : null}

			<div className="grid gap-4 sm:grid-cols-3">
				<StatCard
					label={t("console.packs.statActive")}
					value={activeCount}
					unit={t("console.packs.unitCount")}
				/>
				<StatCard
					label={t("console.packs.statDraft")}
					value={draftCount}
					unit={t("console.packs.unitCount")}
					hint={t("console.packs.hintDraft")}
				/>
				<StatCard
					label={t("console.packs.statClosed")}
					value={closedCount}
					unit={t("console.packs.unitCount")}
					hint={t("console.packs.hintClosed")}
				/>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
				<Panel
					kicker="Packs"
					title={t("console.packs.listTitle")}
					description={t("console.packs.listDesc")}
				>
					<ul className="space-y-2">
						{snapshot.packs.map((pack) => {
							const active = pack.id === selected.id;
							return (
								<li key={pack.id}>
									<button
										type="button"
										onClick={() => setSelectedId(pack.id)}
										aria-pressed={active}
										className={
											active
												? "rounded-xl border border-violet-400/35 bg-violet-400/8 p-3 text-left transition-colors"
												: "glass-row hover:border-border w-full rounded-xl p-3 text-left transition-colors"
										}
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-heading text-[12.5px] font-medium">
												{pack.task}
											</span>
											<StatusPill tone={PACK_STATUS_TONE[pack.status]}>
												{t(`console.packStatus.${pack.status}`)}
											</StatusPill>
										</div>
										<div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] tabular-nums">
											<span>
												{PERSONA_KEY[pack.persona ?? ""]
													? t(PERSONA_KEY[pack.persona ?? ""])
													: t("console.packs.personaGeneric")}
											</span>
											<span>
												{t("console.packs.ttlInline", {
													minutes: Math.round(pack.ttlSeconds / 60),
												})}
											</span>
											<span>
												{t("console.packs.budgetInline", {
													tokens: formatNumber(pack.tokenBudget),
												})}
											</span>
										</div>
										<div className="mt-1.5 flex flex-wrap gap-1">
											{pack.scopes.map((scope) => (
												<ScopeChip key={scope} muted>
													{scope}
												</ScopeChip>
											))}
										</div>
									</button>
								</li>
							);
						})}
					</ul>
				</Panel>

				<div className="space-y-4">
					<Panel
						kicker="Preview"
						title={selected.task}
						badge={
							<StatusPill tone={PACK_STATUS_TONE[selected.status]}>
								{t(`console.packStatus.${selected.status}`)}
							</StatusPill>
						}
						description={
							preview
								? t("console.packs.mountSummary", {
										count: preview.mounts.length,
										evidence: preview.evidenceCount,
									})
								: t("console.packs.noPreview")
						}
					>
						{preview ? (
							<div className="space-y-3">
								<ul className="space-y-1.5">
									{preview.mounts.map((mount) => {
										const Icon = MOUNT_ICON[mount.kind];
										return (
											<li
												key={`${mount.kind}-${mount.label}`}
												className="glass-row flex items-center gap-3 rounded-xl px-3 py-2.5"
											>
												<span className="border-border/50 bg-background/40 grid size-7 shrink-0 place-items-center rounded-lg border">
													<Icon className="text-muted-foreground size-3.5" />
												</span>
												<div className="min-w-0">
													<div className="text-[11.5px] font-medium">
														{mount.label}
													</div>
													<div className="text-muted-foreground truncate text-[10.5px]">
														{mount.detail}
													</div>
												</div>
											</li>
										);
									})}
								</ul>
								<div className="flex flex-wrap items-center gap-1.5">
									<span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
										{t("console.packs.dataSources")}
									</span>
									{preview.sources.map((source) => (
										<ScopeChip key={source} muted>
											{source}
										</ScopeChip>
									))}
								</div>
								<div className="text-muted-foreground border-border/50 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-[10.5px] tabular-nums">
									<span>
										{t("console.packs.tokenBudget", {
											tokens: formatNumber(selected.tokenBudget),
										})}
									</span>
									<span>
										{t("console.packs.leaseInline", {
											minutes: Math.round(selected.ttlSeconds / 60),
										})}
									</span>
									<span>
										{t("console.packs.evidenceInline", {
											count: preview.evidenceCount,
										})}
									</span>
								</div>
							</div>
						) : (
							<div className="border-border/50 bg-card/20 rounded-xl border border-dashed p-5 text-center">
								<p className="text-muted-foreground text-xs">
									{t("console.packs.noPreviewHint")}
								</p>
							</div>
						)}

						<div className="mt-4 flex flex-wrap gap-2">
							{selected.status === "draft" ? (
								<Button
									size="sm"
									onClick={() => void runPreview(selected.id)}
									disabled={busy}
								>
									<Sparkles className="size-3.5" />
									{t("console.packs.previewScopes")}
								</Button>
							) : null}
							{selected.status === "preview" ? (
								<>
									<Button
										size="sm"
										onClick={() => void runActivate(selected.id)}
										disabled={busy}
									>
										{t("console.packs.activate")}
									</Button>
									<Button
										variant="outline"
										size="sm"
										onClick={() => void runPreview(selected.id)}
										disabled={busy}
									>
										{t("console.packs.repreview")}
									</Button>
								</>
							) : null}
							{selected.status === "active" ? (
								<Button
									variant="destructive"
									size="sm"
									onClick={() => setRevokePackId(selected.id)}
									disabled={busy}
								>
									{t("console.packs.revokePack")}
								</Button>
							) : null}
							{selected.status === "expired" ||
							selected.status === "revoked" ? (
								<p className="text-muted-foreground text-[10.5px]">
									{t("console.packs.terminated")}
								</p>
							) : null}
						</div>
					</Panel>

					{grantView ? (
						<Panel
							kicker="Effective grant"
							title={t("console.packs.grantPreviewTitle")}
							description={t("console.packs.grantPreviewDesc")}
							badge={<Sparkles className="size-3.5 text-violet-400" />}
						>
							<EffectiveGrant view={grantView} />
						</Panel>
					) : null}

					<Panel kicker="Lease" title={t("console.packs.leaseTitle")}>
						<div className="grid grid-cols-2 gap-2 text-[11px]">
							<div className="glass-row rounded-lg px-3 py-2">
								<div
									className={cn(
										"text-muted-foreground text-[10px]",
										capsClass(locale),
									)}
								>
									{t("console.packs.capRefs")}
								</div>
								<div className="font-heading mt-0.5 text-sm tabular-nums">
									{selected.capabilityRefs.length}
								</div>
							</div>
							<div className="glass-row rounded-lg px-3 py-2">
								<div
									className={cn(
										"text-muted-foreground text-[10px]",
										capsClass(locale),
									)}
								>
									{t("console.packs.grantEntries")}
								</div>
								<div className="font-heading mt-0.5 text-sm tabular-nums">
									{selected.grantIds.length}
								</div>
							</div>
						</div>
						<div className="text-muted-foreground mt-3 text-[10.5px]">
							{t("console.packs.policy")}
							{Object.entries(selected.policy).length === 0
								? t("console.packs.noPolicy")
								: Object.entries(selected.policy)
										.map(([key, value]) => `${key}=${String(value)}`)
										.join(" · ")}
						</div>
					</Panel>
				</div>
			</div>

			<Panel
				kicker="Grants"
				title={t("console.packs.activeGrantsTitle")}
				description={t("console.packs.activeGrantsDesc")}
				badge={
					<StatusPill tone="attention">
						{t("console.packs.grantCount", { count: activeGrants.length })}
					</StatusPill>
				}
				action={
					<Link to="/context/capabilities">
						<Button variant="ghost" size="xs">
							{t("console.packs.adjustGrants")}
							<ArrowRight className="size-3" />
						</Button>
					</Link>
				}
			>
				{activeGrants.length === 0 ? (
					<p className="text-muted-foreground py-4 text-center text-[12px]">
						{t("console.packs.noActiveGrants")}
					</p>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full min-w-[720px] border-collapse text-left text-[11.5px]">
							<thead>
								<tr
									className={cn(
										"text-muted-foreground text-[10px]",
										capsClass(locale),
									)}
								>
									<th className="pb-2 font-medium">{t("common.agent")}</th>
									<th className="pb-2 font-medium">
										{t("console.packs.colCapability")}
									</th>
									<th className="pb-2 font-medium">
										{t("console.packs.colMode")}
									</th>
									<th className="pb-2 font-medium">{t("common.scope")}</th>
									<th className="pb-2 font-medium">{t("common.ttl")}</th>
									<th className="pb-2 font-medium">
										{t("console.packs.colRisk")}
									</th>
									<th className="pb-2 text-right font-medium">
										{t("console.packs.colActions")}
									</th>
								</tr>
							</thead>
							<tbody className="divide-border/50 divide-y">
								{activeGrants.map((grant) => {
									const mode = MODE_META[grant.mode];
									const risk = DIFF_RISK_META[RISK_BY_MODE[grant.mode]];
									const ttlSeconds =
										grant.expiresAt === null
											? null
											: Math.max(
													0,
													Math.round((grant.expiresAt - Date.now()) / 1000),
												);
									return (
										<tr key={grant.id}>
											<td className="py-2 pr-2 whitespace-nowrap">
												{snapshot.agents.find((a) => a.id === grant.agentId)
													?.name ?? grant.agentId}
											</td>
											<td className="py-2 pr-2">
												{capabilityName(snapshot, grant.capabilityId, t)}
											</td>
											<td className="py-2 pr-2">
												<StatusPill tone={mode.tone}>
													{t(mode.labelKey)}
												</StatusPill>
											</td>
											<td className="py-2 pr-2">
												<div className="flex flex-wrap gap-1">
													{grant.scopes.length === 0 ? (
														<span className="text-muted-foreground">—</span>
													) : (
														grant.scopes.map((scope) => (
															<ScopeChip key={scope} muted>
																{scope}
															</ScopeChip>
														))
													)}
												</div>
											</td>
											<td className="text-muted-foreground py-2 pr-2 text-[10.5px] tabular-nums">
												{ttlSeconds === null
													? "—"
													: t("console.packs.ttlMinutes", {
															minutes: Math.round(ttlSeconds / 60),
														})}
											</td>
											<td className="py-2 pr-2">
												<StatusPill tone={risk.tone}>
													{t(risk.labelKey)}
												</StatusPill>
											</td>
											<td className="py-2 text-right">
												<Button
													variant="ghost"
													size="xs"
													onClick={() => {
														setDialogError(null);
														setGrantToRevoke({
															id: grant.id,
															label: `${snapshot.agents.find((a) => a.id === grant.agentId)?.name ?? grant.agentId} × ${capabilityName(snapshot, grant.capabilityId, t)}`,
														});
													}}
												>
													{t("console.packs.revoke")}
												</Button>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</Panel>

			{createModal}

			<Modal
				open={grantToRevoke !== null}
				onClose={() => setGrantToRevoke(null)}
				title={t("console.packs.revokeGrantTitle")}
				description={grantToRevoke?.label}
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setGrantToRevoke(null)}
							disabled={busy}
						>
							{t("console.packs.cancel")}
						</Button>
						<Button
							variant="destructive"
							size="sm"
							onClick={submitGrantRevoke}
							disabled={busy}
						>
							{busy
								? t("console.packs.revoking")
								: t("console.packs.confirmRevoke")}
						</Button>
					</>
				}
			>
				<FormError message={dialogError} />
				<p className="text-muted-foreground text-[11.5px]">
					{t("console.packs.revokeGrantNote")}
				</p>
			</Modal>

			<Modal
				open={revokePackId !== null}
				onClose={() => setRevokePackId(null)}
				title={t("console.packs.revokePackTitle")}
				description={t("console.packs.revokePackDesc")}
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setRevokePackId(null)}
							disabled={busy}
						>
							{t("console.packs.cancel")}
						</Button>
						<Button
							variant="destructive"
							size="sm"
							disabled={busy}
							onClick={() => {
								const id = revokePackId;
								setRevokePackId(null);
								if (id) void runRevoke(id);
							}}
						>
							{busy
								? t("console.packs.revoking")
								: t("console.packs.confirmRevoke")}
						</Button>
					</>
				}
			>
				<p className="text-muted-foreground text-[11.5px]">
					{t("console.packs.revokePackNote")}
				</p>
			</Modal>
		</div>
	);
}
