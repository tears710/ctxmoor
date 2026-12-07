import { Button } from "@ctxmoor/ui/components/button";
import { CapabilityRegistry } from "@ctxmoor/ui/components/capability-registry";
import {
	type BrokerCredential,
	CredentialBroker,
} from "@ctxmoor/ui/components/credential-broker";
import { EffectiveGrant } from "@ctxmoor/ui/components/effective-grant";
import { GrantMatrix } from "@ctxmoor/ui/components/grant-matrix";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { KeyRound, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { useState } from "react";
import {
	type CapabilityType,
	createCredential,
	type GrantMode,
	revokeCredential,
	rotateCredential,
	startDaemonScan,
	upsertGrant,
} from "@/features/context/daemon-client";
import { FormError, FormField, Modal } from "@/features/context/dialog";
import { computeEffectiveGrantView } from "@/features/context/grants";
import { type ContextSnapshot, shortTime } from "@/features/context/mock-data";
import { useSnapshot } from "@/features/context/mock-state";
import {
	PageHeader,
	Panel,
	ScopeChip,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";
import {
	AUDIT_RESULT_META,
	actorLabel,
	agentInitial,
	buildBrokerCredentials,
	buildMatrix,
	buildRegistryItems,
	defaultCapabilityId,
	MODE_META,
	primaryPackId,
} from "@/features/context/view-models";
import { useT } from "@/lib/i18n";

export const Route = createFileRoute("/context/capabilities")({
	component: CapabilitiesScreen,
});

const KIND_KEY = {
	skill: "console.capabilities.kindSkill",
	mcp: "console.capabilities.kindMcp",
	credential: "console.capabilities.kindCredential",
	source: "console.capabilities.kindSource",
} as const;

const MODE_OPTIONS: Array<{ value: GrantMode }> = [
	{ value: "allow" },
	{ value: "readonly" },
	{ value: "draft" },
	{ value: "deny" },
];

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

function capabilityTypeOf(
	snapshot: ContextSnapshot,
	capabilityId: string,
): CapabilityType {
	if (snapshot.skills.some((skill) => skill.id === capabilityId)) {
		return "skill";
	}
	if (snapshot.mcpServers.some((server) => server.id === capabilityId)) {
		return "mcp";
	}
	return "credential";
}

type CredentialDialog =
	| { mode: "create" }
	| { mode: "rotate"; credentialId: string; name: string };

interface CredentialFormState {
	provider: string;
	secret: string;
	scopes: string;
	ttlMinutes: string;
}

interface GrantDialogState {
	agentId: string;
	agentName: string;
	capabilityId: string;
	capabilityName: string;
	capabilityType: CapabilityType;
	mode: GrantMode;
	scopes: string;
	expiresMinutes: string;
}

function CapabilitiesScreen() {
	const t = useT();
	const { status, snapshot, error, retry } = useSnapshot();
	const [selectedId, setSelectedId] = useState<string>("");
	const [capabilityQuery, setCapabilityQuery] = useState("");
	const [scanning, setScanning] = useState(false);
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [actionMessage, setActionMessage] = useState<string | null>(null);
	const [credentialDialog, setCredentialDialog] =
		useState<CredentialDialog | null>(null);
	const [credentialForm, setCredentialForm] = useState<CredentialFormState>({
		provider: "",
		secret: "",
		scopes: "",
		ttlMinutes: "120",
	});
	const [grantDialog, setGrantDialog] = useState<GrantDialogState | null>(null);
	const [dialogError, setDialogError] = useState<string | null>(null);
	const [credentialToRevoke, setCredentialToRevoke] = useState<{
		id: string;
		name: string;
	} | null>(null);

	const fail = (cause: unknown) => {
		setActionMessage(null);
		setActionError(cause instanceof Error ? cause.message : String(cause));
	};

	const succeed = (message: string) => {
		setActionError(null);
		setActionMessage(message);
		retry();
	};

	const runScan = async () => {
		setScanning(true);
		setActionError(null);
		try {
			await startDaemonScan();
			setTimeout(retry, 1200);
		} catch (cause) {
			fail(cause);
		} finally {
			setScanning(false);
		}
	};

	const openCredentialCreate = () => {
		setDialogError(null);
		setCredentialForm({
			provider: "",
			secret: "",
			scopes: "",
			ttlMinutes: "120",
		});
		setCredentialDialog({ mode: "create" });
	};

	const openCredentialRotate = (credential: BrokerCredential) => {
		setDialogError(null);
		setCredentialForm({
			provider: credential.provider ?? "",
			secret: "",
			scopes: credential.scopes.join(", "),
			ttlMinutes: String(Math.max(1, Math.round(credential.ttlSeconds / 60))),
		});
		setCredentialDialog({
			mode: "rotate",
			credentialId: credential.id,
			name: credential.name,
		});
	};

	const submitCredential = async () => {
		if (!credentialDialog) {
			return;
		}
		const secret = credentialForm.secret.trim();
		if (secret.length === 0) {
			setDialogError(t("console.capabilities.errSecret"));
			return;
		}
		if (credentialDialog.mode === "rotate") {
			setBusy(true);
			setDialogError(null);
			try {
				await rotateCredential({
					id: credentialDialog.credentialId,
					secret,
				});
				setCredentialDialog(null);
				succeed(t("console.capabilities.rotated"));
			} catch (cause) {
				setDialogError(cause instanceof Error ? cause.message : String(cause));
			} finally {
				setBusy(false);
			}
			return;
		}
		const provider = credentialForm.provider.trim();
		const scopes = parseScopes(credentialForm.scopes);
		const ttlMinutes = Number(credentialForm.ttlMinutes);
		if (provider.length === 0) {
			setDialogError(t("console.capabilities.errProvider"));
			return;
		}
		if (scopes.length === 0) {
			setDialogError(t("console.capabilities.errScope"));
			return;
		}
		if (!Number.isInteger(ttlMinutes) || ttlMinutes <= 0) {
			setDialogError(t("console.capabilities.errTtl"));
			return;
		}
		setBusy(true);
		setDialogError(null);
		try {
			await createCredential({
				provider,
				secret,
				scopes,
				ttlSeconds: ttlMinutes * 60,
			});
			setCredentialDialog(null);
			succeed(t("console.capabilities.savedKeychain"));
		} catch (cause) {
			setDialogError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const openGrantDialog = (
		agent: { id: string; name: string },
		capability: { id: string; name: string },
	) => {
		if (!snapshot) {
			return;
		}
		const existing = snapshot.grants.find(
			(grant) =>
				grant.agentId === agent.id &&
				grant.capabilityId === capability.id &&
				grant.status === "active",
		);
		setDialogError(null);
		setGrantDialog({
			agentId: agent.id,
			agentName: agent.name,
			capabilityId: capability.id,
			capabilityName: capability.name,
			capabilityType: capabilityTypeOf(snapshot, capability.id),
			mode: existing?.mode ?? "deny",
			scopes: existing?.scopes.join(", ") ?? "",
			expiresMinutes: existing?.expiresAt
				? String(
						Math.max(1, Math.round((existing.expiresAt - Date.now()) / 60000)),
					)
				: "",
		});
	};

	const submitGrant = async () => {
		if (!grantDialog) {
			return;
		}
		const scopes = parseScopes(grantDialog.scopes);
		if (grantDialog.mode !== "deny" && scopes.length === 0) {
			setDialogError(t("console.capabilities.errGrantScope"));
			return;
		}
		const minutes = grantDialog.expiresMinutes.trim();
		if (minutes.length > 0) {
			const value = Number(minutes);
			if (!Number.isInteger(value) || value <= 0) {
				setDialogError(t("console.capabilities.errExpiry"));
				return;
			}
		}
		setBusy(true);
		setDialogError(null);
		try {
			await upsertGrant({
				agentId: grantDialog.agentId,
				capabilityType: grantDialog.capabilityType,
				capabilityId: grantDialog.capabilityId,
				mode: grantDialog.mode,
				scopes: grantDialog.mode === "deny" ? [] : scopes,
				expiresAt:
					minutes.length > 0 ? Date.now() + Number(minutes) * 60000 : null,
			});
			setGrantDialog(null);
			succeed(
				grantDialog.mode === "deny"
					? t("console.capabilities.setDeny")
					: t("console.capabilities.grantUpdated", {
							agent: grantDialog.agentName,
							capability: grantDialog.capabilityName,
						}),
			);
		} catch (cause) {
			setDialogError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const submitCredentialRevoke = async () => {
		if (!credentialToRevoke) {
			return;
		}
		setBusy(true);
		setDialogError(null);
		try {
			await revokeCredential(credentialToRevoke.id);
			setCredentialToRevoke(null);
			succeed(t("console.capabilities.credentialRevoked"));
		} catch (cause) {
			setDialogError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	if (status === "loading") {
		return <ScreenSkeleton stats={4} rows={2} />;
	}
	if (status === "error" || !snapshot) {
		return (
			<ScreenError
				error={error ?? new Error(t("console.capabilities.unknownError"))}
				onRetry={retry}
			/>
		);
	}

	const items = buildRegistryItems(snapshot, t);
	if (items.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow={t("console.capabilities.eyebrow")}
					title={t("console.capabilities.title")}
					description={t("console.capabilities.description")}
				/>
				<ScreenEmpty
					icon={<ShieldCheck />}
					title={t("console.capabilities.emptyTitle")}
					description={t("console.capabilities.emptyDesc")}
					action={
						<Button size="sm" onClick={runScan} disabled={scanning}>
							<RefreshCw className="size-3.5" />
							{scanning
								? t("console.capabilities.scanning")
								: t("console.capabilities.startScan")}
						</Button>
					}
				/>
				{actionError ? (
					<p className="text-destructive text-[12px]">{actionError}</p>
				) : null}
			</div>
		);
	}

	const needle = capabilityQuery.trim().toLowerCase();
	const filteredItems = needle
		? items.filter((item) =>
				`${item.name} ${item.subtitle} ${item.kind} ${item.version}`
					.toLowerCase()
					.includes(needle),
			)
		: items;

	const fallbackId = defaultCapabilityId(snapshot);
	const selected =
		filteredItems.find((item) => item.id === selectedId) ??
		filteredItems.find((item) => item.id === fallbackId) ??
		filteredItems[0] ??
		null;
	const meta = selected ? snapshot.capabilityMeta[selected.id] : undefined;
	const matrix = buildMatrix(snapshot, t);
	const brokerCredentials = buildBrokerCredentials(snapshot, t);
	const selectedGrants = snapshot.grants.filter(
		(grant) => grant.capabilityId === selected?.id && grant.mode !== "deny",
	);
	const selectedScopes = [
		...new Set(selectedGrants.flatMap((grant) => grant.scopes)),
	];
	const meetingPreview = snapshot.packPreviews[primaryPackId(snapshot)];
	const activeGrantView = meetingPreview
		? computeEffectiveGrantView(meetingPreview.grantInput, t)
		: null;
	const recentAudit = snapshot.audit
		.filter(
			(event) => event.policy.tool != null || event.policy.activation != null,
		)
		.slice(0, 4);

	return (
		<div className="space-y-6">
			<PageHeader
				eyebrow={t("console.capabilities.eyebrow")}
				title={t("console.capabilities.title")}
				description={t("console.capabilities.description")}
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={runScan}
							disabled={scanning}
						>
							<RefreshCw className="size-3.5" />
							{scanning
								? t("console.capabilities.scanning")
								: t("console.capabilities.refreshScan")}
						</Button>
						<Button size="sm" onClick={openCredentialCreate}>
							<KeyRound className="size-3.5" />
							{t("console.capabilities.addCredential")}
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

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label={t("common.skill")}
					value={snapshot.skills.length}
					unit={t("console.capabilities.unitItems")}
					hint={t("console.capabilities.hintEvaluated", {
						count: snapshot.skills.filter((s) => s.evalStatus === "passed")
							.length,
					})}
				/>
				<StatCard
					label={t("console.capabilities.statMcp")}
					value={snapshot.mcpServers.length}
					unit={t("console.capabilities.unitItems")}
					hint={t("console.capabilities.hintHealthy", {
						count: snapshot.mcpServers.filter((s) => s.health === "healthy")
							.length,
					})}
				/>
				<StatCard
					label={t("console.capabilities.statCredentials")}
					value={snapshot.credentials.length}
					unit={t("console.capabilities.unitItems")}
					hint={t("console.capabilities.hintKeychain")}
				/>
				<StatCard
					label={t("console.capabilities.statGrants")}
					value={snapshot.grants.length}
					unit={t("console.capabilities.unitRows")}
					badge={
						<StatusPill tone="healthy">
							{t("console.capabilities.defaultDeny")}
						</StatusPill>
					}
				/>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
				<div className="space-y-4">
					<Panel
						kicker="Registry"
						title={t("console.capabilities.registryTitle")}
						description={t("console.capabilities.registryDesc")}
					>
						<div className="mb-3">
							<Input
								value={capabilityQuery}
								onChange={(event) => setCapabilityQuery(event.target.value)}
								placeholder={t("console.capabilities.searchPlaceholder")}
								aria-label={t("console.capabilities.searchAria")}
							/>
						</div>
						{filteredItems.length === 0 ? (
							<p className="text-muted-foreground py-6 text-center text-[12px]">
								{t("console.capabilities.noMatch")}
							</p>
						) : (
							<CapabilityRegistry
								items={filteredItems}
								selectedId={selected?.id}
								onSelect={setSelectedId}
							/>
						)}
					</Panel>

					<Panel
						kicker="Grant matrix"
						title={t("console.capabilities.matrixTitle")}
						description={t("console.capabilities.matrixDesc")}
					>
						<GrantMatrix
							agents={matrix.agents}
							capabilities={matrix.capabilities}
							cells={matrix.cells}
							onCellClick={(agent, capability) =>
								openGrantDialog(agent, capability)
							}
						/>
					</Panel>

					<Panel kicker="Audit" title={t("console.capabilities.auditTitle")}>
						<ul className="divide-border/50 divide-y">
							{recentAudit.length === 0 ? (
								<p className="text-muted-foreground py-4 text-center text-[12px]">
									{t("console.capabilities.noAudit")}
								</p>
							) : (
								recentAudit.map((event) => {
									const actor = actorLabel(snapshot, event.actor);
									const result = AUDIT_RESULT_META[event.result] ?? {
										label: event.result,
										tone: "neutral" as const,
									};
									return (
										<li
											key={event.id}
											className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0"
										>
											<span className="text-muted-foreground w-12 shrink-0 text-[10.5px] tabular-nums">
												{shortTime(event.occurredAt)}
											</span>
											<span className="w-16 shrink-0 truncate text-[11.5px]">
												{actor.label}
											</span>
											<code className="min-w-0 flex-1 truncate font-mono text-[10.5px]">
												{Object.entries(event.policy)
													.map(([key, value]) => `${key}=${String(value)}`)
													.join(" ")}
											</code>
											<StatusPill tone={result.tone}>
												{t(result.labelKey)}
											</StatusPill>
										</li>
									);
								})
							)}
						</ul>
					</Panel>
				</div>

				<div className="space-y-4">
					<Panel
						kicker="Detail"
						title={selected?.name ?? t("console.capabilities.detailTitle")}
						badge={
							selected ? (
								<span className="text-muted-foreground text-[10.5px]">
									{t(KIND_KEY[selected.kind])}
								</span>
							) : null
						}
					>
						{selected ? (
							<div className="space-y-3">
								<p className="text-muted-foreground text-[11.5px] leading-relaxed">
									{meta?.description ?? t("console.capabilities.noDesc")}
								</p>
								<div className="grid grid-cols-2 gap-2 text-[11px]">
									<div className="glass-row rounded-lg px-3 py-2">
										<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
											{t("console.capabilities.evalScore")}
										</div>
										<div className="font-heading mt-0.5 text-sm tabular-nums">
											{meta?.evalScore ??
												t("console.capabilities.notEvaluated")}
										</div>
									</div>
									<div className="glass-row rounded-lg px-3 py-2">
										<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
											{t("console.capabilities.lastUsed")}
										</div>
										<div className="font-heading mt-0.5 text-sm">
											{meta?.lastUsed ?? t("console.capabilities.notCalled")}
										</div>
									</div>
								</div>
								<div>
									<div className="text-muted-foreground mb-1.5 text-[10px] tracking-[0.14em] uppercase">
										{t("console.capabilities.grantedScopes")}
									</div>
									<div className="flex flex-wrap gap-1">
										{selectedScopes.length === 0 ? (
											<span className="text-muted-foreground text-[11px]">
												{t("console.capabilities.notGranted")}
											</span>
										) : (
											selectedScopes.map((scope) => (
												<ScopeChip key={scope}>{scope}</ScopeChip>
											))
										)}
									</div>
								</div>
								<div>
									<div className="text-muted-foreground mb-1.5 text-[10px] tracking-[0.14em] uppercase">
										{t("console.capabilities.availableAgents")}
									</div>
									<div className="flex flex-wrap gap-1.5">
										{selectedGrants.length === 0 ? (
											<span className="text-muted-foreground text-[11px]">
												{t("console.capabilities.none")}
											</span>
										) : (
											selectedGrants.map((grant) => {
												const agent = snapshot.agents.find(
													(a) => a.id === grant.agentId,
												);
												const mode = MODE_META[grant.mode];
												return (
													<StatusPill key={grant.id} tone={mode.tone}>
														{agent ? agentInitial(agent.name) : "?"} ·{" "}
														{t(mode.labelKey)}
													</StatusPill>
												);
											})
										)}
									</div>
								</div>
							</div>
						) : null}
					</Panel>

					{activeGrantView ? (
						<Panel
							kicker="Policy"
							title={t("console.capabilities.policyTitle")}
							description={t("console.capabilities.policyDesc")}
							badge={<Sparkles className="size-3.5 text-violet-400" />}
						>
							<EffectiveGrant view={activeGrantView} />
						</Panel>
					) : null}

					<Panel
						kicker="Credential broker"
						title={t("console.capabilities.brokerTitle")}
						description={t("console.capabilities.brokerDesc")}
					>
						<CredentialBroker
							credentials={brokerCredentials}
							onCreate={openCredentialCreate}
							onRotate={openCredentialRotate}
							onRevoke={(credential) => {
								setDialogError(null);
								setCredentialToRevoke({
									id: credential.id,
									name: credential.name,
								});
							}}
						/>
					</Panel>

					<Panel
						kicker="Grant health"
						title={t("console.capabilities.healthTitle")}
					>
						<ul className="divide-border/50 divide-y">
							{snapshot.grants.slice(0, 6).map((grant) => {
								const item = items.find((i) => i.id === grant.capabilityId);
								const agent = snapshot.agents.find(
									(a) => a.id === grant.agentId,
								);
								const mode = MODE_META[grant.mode];
								const expired =
									grant.expiresAt != null && grant.expiresAt <= Date.now();
								return (
									<li
										key={grant.id}
										className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0"
									>
										<span className="min-w-0 flex-1 truncate text-[11.5px]">
											{item?.name ?? grant.capabilityId}
										</span>
										<span className="text-muted-foreground w-20 shrink-0 truncate text-[10.5px]">
											{agent?.name ?? grant.agentId}
										</span>
										<StatusPill tone={mode.tone}>{t(mode.labelKey)}</StatusPill>
										<StatusPill tone={expired ? "attention" : "neutral"}>
											{grant.expiresAt
												? shortTime(grant.expiresAt)
												: t("console.capabilities.permanent")}
										</StatusPill>
									</li>
								);
							})}
						</ul>
					</Panel>
				</div>
			</div>

			<Modal
				open={credentialDialog !== null}
				onClose={() => setCredentialDialog(null)}
				title={
					credentialDialog?.mode === "rotate"
						? t("console.capabilities.rotateCredential", {
								name: credentialDialog.name,
							})
						: t("console.capabilities.addCredential")
				}
				description={t("console.capabilities.credentialDesc")}
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setCredentialDialog(null)}
							disabled={busy}
						>
							{t("console.capabilities.cancel")}
						</Button>
						<Button size="sm" onClick={submitCredential} disabled={busy}>
							{busy
								? t("console.capabilities.saving")
								: t("console.capabilities.saveToKeychain")}
						</Button>
					</>
				}
			>
				<FormError message={dialogError} />
				{credentialDialog?.mode === "create" ? (
					<FormField label={t("common.provider")}>
						<Input
							value={credentialForm.provider}
							placeholder="dingtalk / crm / smtp"
							onChange={(event) =>
								setCredentialForm((form) => ({
									...form,
									provider: event.target.value,
								}))
							}
						/>
					</FormField>
				) : null}
				{credentialDialog?.mode === "create" ? (
					<>
						<FormField
							label={t("common.scope")}
							hint={t("console.capabilities.scopeHintCred")}
						>
							<Input
								value={credentialForm.scopes}
								placeholder="chat.read, contact.read"
								onChange={(event) =>
									setCredentialForm((form) => ({
										...form,
										scopes: event.target.value,
									}))
								}
							/>
						</FormField>
						<FormField label={t("console.capabilities.fieldTtl")}>
							<Input
								type="number"
								min={1}
								value={credentialForm.ttlMinutes}
								onChange={(event) =>
									setCredentialForm((form) => ({
										...form,
										ttlMinutes: event.target.value,
									}))
								}
							/>
						</FormField>
					</>
				) : null}
				<FormField
					label={t("console.capabilities.fieldSecret")}
					hint={t("console.capabilities.secretHint")}
				>
					<Input
						type="password"
						autoComplete="off"
						value={credentialForm.secret}
						onChange={(event) =>
							setCredentialForm((form) => ({
								...form,
								secret: event.target.value,
							}))
						}
					/>
				</FormField>
			</Modal>

			<Modal
				open={grantDialog !== null}
				onClose={() => setGrantDialog(null)}
				title={
					grantDialog
						? `${grantDialog.agentName} × ${grantDialog.capabilityName}`
						: t("console.capabilities.adjustGrant")
				}
				description={t("console.capabilities.grantDesc")}
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setGrantDialog(null)}
							disabled={busy}
						>
							{t("console.capabilities.cancel")}
						</Button>
						<Button size="sm" onClick={submitGrant} disabled={busy}>
							{busy
								? t("console.capabilities.saving")
								: t("console.capabilities.saveGrant")}
						</Button>
					</>
				}
			>
				<FormError message={dialogError} />
				{grantDialog ? (
					<>
						<FormField label={t("console.capabilities.fieldMode")}>
							<div className="flex flex-wrap gap-1.5">
								{MODE_OPTIONS.map((option) => {
									const active = grantDialog.mode === option.value;
									return (
										<button
											key={option.value}
											type="button"
											aria-pressed={active}
											onClick={() =>
												setGrantDialog((form) =>
													form ? { ...form, mode: option.value } : form,
												)
											}
											className={
												active
													? "rounded-lg border border-violet-400/40 bg-violet-400/12 px-2.5 py-1 text-[11px] font-medium"
													: "text-muted-foreground hover:text-foreground border-border/50 rounded-lg border px-2.5 py-1 text-[11px]"
											}
										>
											{t(MODE_META[option.value].labelKey)}
										</button>
									);
								})}
							</div>
						</FormField>
						<FormField
							label={t("common.scope")}
							hint={t("console.capabilities.scopeHintGrant")}
						>
							<Input
								value={grantDialog.scopes}
								placeholder="pack:read, calendar.read"
								disabled={grantDialog.mode === "deny"}
								onChange={(event) =>
									setGrantDialog((form) =>
										form ? { ...form, scopes: event.target.value } : form,
									)
								}
							/>
						</FormField>
						<FormField label={t("console.capabilities.fieldExpiry")}>
							<Input
								type="number"
								min={1}
								value={grantDialog.expiresMinutes}
								onChange={(event) =>
									setGrantDialog((form) =>
										form
											? { ...form, expiresMinutes: event.target.value }
											: form,
									)
								}
							/>
						</FormField>
						<p className="text-muted-foreground text-[10.5px]">
							{t("console.capabilities.capabilityType", {
								kind: t(KIND_KEY[grantDialog.capabilityType]),
							})}
						</p>
					</>
				) : null}
			</Modal>

			<Modal
				open={credentialToRevoke !== null}
				onClose={() => setCredentialToRevoke(null)}
				title={t("console.capabilities.revokeCredentialTitle", {
					name: credentialToRevoke?.name ?? "",
				})}
				description={t("console.capabilities.revokeCredentialDesc")}
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setCredentialToRevoke(null)}
							disabled={busy}
						>
							{t("console.capabilities.cancel")}
						</Button>
						<Button
							variant="destructive"
							size="sm"
							onClick={submitCredentialRevoke}
							disabled={busy}
						>
							{busy
								? t("console.capabilities.revoking")
								: t("console.capabilities.confirmRevoke")}
						</Button>
					</>
				}
			>
				<FormError message={dialogError} />
				<p className="text-muted-foreground text-[11.5px]">
					{t("console.capabilities.revokeCredentialNote")}
				</p>
			</Modal>
		</div>
	);
}
