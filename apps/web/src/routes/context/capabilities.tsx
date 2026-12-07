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

const KIND_LABEL = {
	skill: "Skill",
	mcp: "MCP",
	credential: "本地凭据",
	source: "记忆/知识来源",
} as const;

const MODE_OPTIONS: Array<{ value: GrantMode; label: string }> = [
	{ value: "allow", label: "允许" },
	{ value: "readonly", label: "只读" },
	{ value: "draft", label: "草稿" },
	{ value: "deny", label: "拒绝" },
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
			setDialogError("请填写明文密钥；它只会写入本机钥匙串。");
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
				succeed("凭据已换新，旧代号立即失效。");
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
			setDialogError("请填写 provider，例如 dingtalk / crm / smtp。");
			return;
		}
		if (scopes.length === 0) {
			setDialogError("至少需要一个 scope。");
			return;
		}
		if (!Number.isInteger(ttlMinutes) || ttlMinutes <= 0) {
			setDialogError("TTL 必须是正整数分钟。");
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
			succeed("凭据已存进本机钥匙串，页面只留代号。");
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
			setDialogError("允许 / 只读 / 草稿都需要至少一个 scope。");
			return;
		}
		const minutes = grantDialog.expiresMinutes.trim();
		if (minutes.length > 0) {
			const value = Number(minutes);
			if (!Number.isInteger(value) || value <= 0) {
				setDialogError("过期时间必须是正整数分钟，留空表示永久。");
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
					? "已将该组合设为拒绝，运行时不可见。"
					: `已更新授权：${grantDialog.agentName} × ${grantDialog.capabilityName}。`,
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
			succeed("凭据已撤销，钥匙串项已删除并保留审计。");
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
			<ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />
		);
	}

	const items = buildRegistryItems(snapshot, t);
	if (items.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow="能力与权限"
					title="能力注册表与授权矩阵"
					description="每项能力分四档：允许 / 只读 / 草稿 / 不允许。凭据在调用链里只以代号出现。"
				/>
				<ScreenEmpty
					icon={<ShieldCheck />}
					title="还没有注册任何能力"
					description="先扫描本机 Skills 与 MCP 服务，再逐项确认授权范围。"
					action={
						<Button size="sm" onClick={runScan} disabled={scanning}>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "开始扫描"}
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
				eyebrow="能力与权限"
				title="能力注册表与授权矩阵"
				description="每项能力分四档：允许 / 只读 / 草稿 / 不允许。凭据在调用链里只以代号出现。"
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={runScan}
							disabled={scanning}
						>
							<RefreshCw className="size-3.5" />
							{scanning ? "扫描中…" : "刷新扫描"}
						</Button>
						<Button size="sm" onClick={openCredentialCreate}>
							<KeyRound className="size-3.5" />
							新增本地凭据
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
					label="Skill"
					value={snapshot.skills.length}
					unit="个"
					hint={`${snapshot.skills.filter((s) => s.evalStatus === "passed").length} 个已评估`}
				/>
				<StatCard
					label="MCP 服务"
					value={snapshot.mcpServers.length}
					unit="个"
					hint={`${snapshot.mcpServers.filter((s) => s.health === "healthy").length} 个健康`}
				/>
				<StatCard
					label="本地凭据"
					value={snapshot.credentials.length}
					unit="个"
					hint="仅钥匙串保存"
				/>
				<StatCard
					label="授权条目"
					value={snapshot.grants.length}
					unit="条"
					badge={<StatusPill tone="healthy">默认拒绝</StatusPill>}
				/>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
				<div className="space-y-4">
					<Panel
						kicker="Registry"
						title="能力注册表"
						description="同一能力可被多个 Agent 复用，授权按 Agent 独立计算。"
					>
						<div className="mb-3">
							<Input
								value={capabilityQuery}
								onChange={(event) => setCapabilityQuery(event.target.value)}
								placeholder="搜索能力名称、路径或类型"
								aria-label="搜索能力"
							/>
						</div>
						{filteredItems.length === 0 ? (
							<p className="text-muted-foreground py-6 text-center text-[12px]">
								没有匹配的能力，换个关键词试试。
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
						title="Agent × 能力 授权矩阵"
						description="点格子改当前档位；生成任务包时还会再收紧一次。"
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

					<Panel kicker="Audit" title="最近能力事件">
						<ul className="divide-border/50 divide-y">
							{recentAudit.length === 0 ? (
								<p className="text-muted-foreground py-4 text-center text-[12px]">
									暂无能力调用事件。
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
						title={selected?.name ?? "能力详情"}
						badge={
							selected ? (
								<span className="text-muted-foreground text-[10.5px]">
									{KIND_LABEL[selected.kind]}
								</span>
							) : null
						}
					>
						{selected ? (
							<div className="space-y-3">
								<p className="text-muted-foreground text-[11.5px] leading-relaxed">
									{meta?.description ?? "暂无能力描述。"}
								</p>
								<div className="grid grid-cols-2 gap-2 text-[11px]">
									<div className="glass-row rounded-lg px-3 py-2">
										<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
											评估分
										</div>
										<div className="font-heading mt-0.5 text-sm tabular-nums">
											{meta?.evalScore ?? "未评估"}
										</div>
									</div>
									<div className="glass-row rounded-lg px-3 py-2">
										<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
											最近使用
										</div>
										<div className="font-heading mt-0.5 text-sm">
											{meta?.lastUsed ?? "未调用"}
										</div>
									</div>
								</div>
								<div>
									<div className="text-muted-foreground mb-1.5 text-[10px] tracking-[0.14em] uppercase">
										已授予 Scope
									</div>
									<div className="flex flex-wrap gap-1">
										{selectedScopes.length === 0 ? (
											<span className="text-muted-foreground text-[11px]">
												尚未授权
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
										可用 Agent
									</div>
									<div className="flex flex-wrap gap-1.5">
										{selectedGrants.length === 0 ? (
											<span className="text-muted-foreground text-[11px]">
												无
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
							title="任务包放行预演"
							description="按当前任务包实时计算共同允许的范围；任何一层为空就拦下。"
							badge={<Sparkles className="size-3.5 text-violet-400" />}
						>
							<EffectiveGrant view={activeGrantView} />
						</Panel>
					) : null}

					<Panel
						kicker="Credential broker"
						title="本地凭据代理"
						description="明文只存在本机钥匙串；对外只发限时凭据代号。"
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

					<Panel kicker="Grant health" title="授权健康度">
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
											{grant.expiresAt ? shortTime(grant.expiresAt) : "永久"}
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
						? `轮换凭据 · ${credentialDialog.name}`
						: "新增本地凭据"
				}
				description="明文只在存进本机钥匙串时经过一次，不进返回值、日志或页面；列表里只留代号。"
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setCredentialDialog(null)}
							disabled={busy}
						>
							取消
						</Button>
						<Button size="sm" onClick={submitCredential} disabled={busy}>
							{busy ? "保存中…" : "保存到钥匙串"}
						</Button>
					</>
				}
			>
				<FormError message={dialogError} />
				{credentialDialog?.mode === "create" ? (
					<FormField label="Provider">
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
							label="Scope"
							hint="逗号或空格分隔，例如 chat.read, contact.read。"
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
						<FormField label="TTL（分钟）">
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
					label="明文密钥"
					hint="换新后旧代号立即失效；该值不会再显示。"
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
						: "调整授权"
				}
				description="默认拒绝；允许 / 只读 / 草稿都需要显式 scope，且不能超过能力出厂上限。"
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setGrantDialog(null)}
							disabled={busy}
						>
							取消
						</Button>
						<Button size="sm" onClick={submitGrant} disabled={busy}>
							{busy ? "保存中…" : "保存授权"}
						</Button>
					</>
				}
			>
				<FormError message={dialogError} />
				{grantDialog ? (
					<>
						<FormField label="模式">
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
							label="Scope"
							hint="逗号或空格分隔；收窄已有授权可直接保存，扩大需先在能力端重新注册。"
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
						<FormField label="过期（分钟，留空为永久）">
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
							能力类型：{KIND_LABEL[grantDialog.capabilityType]}
						</p>
					</>
				) : null}
			</Modal>

			<Modal
				open={credentialToRevoke !== null}
				onClose={() => setCredentialToRevoke(null)}
				title={`撤销凭据 · ${credentialToRevoke?.name ?? ""}`}
				description="撤销会删掉本机钥匙串里的这条凭据，旧代号立即失效；操作记录保留。"
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setCredentialToRevoke(null)}
							disabled={busy}
						>
							取消
						</Button>
						<Button
							variant="destructive"
							size="sm"
							onClick={submitCredentialRevoke}
							disabled={busy}
						>
							{busy ? "撤销中…" : "确认撤销"}
						</Button>
					</>
				}
			>
				<FormError message={dialogError} />
				<p className="text-muted-foreground text-[11.5px]">
					使用该凭据的 Agent 会立刻失去访问；可以在本机重新录入。
				</p>
			</Modal>
		</div>
	);
}
