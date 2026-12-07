import { Button } from "@ctxmoor/ui/components/button";
import { Checkbox } from "@ctxmoor/ui/components/checkbox";
import { EffectiveGrant } from "@ctxmoor/ui/components/effective-grant";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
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
import {
	type ContextSnapshot,
	PACK_STATUS_LABEL,
} from "@/features/context/mock-data";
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
import {
	DIFF_RISK_META,
	MODE_META,
	PACK_STATUS_TONE,
} from "@/features/context/view-models";
import { useT } from "@/lib/i18n";

export const Route = createFileRoute("/context/packs")({
	validateSearch: (search: Record<string, unknown>): { new?: boolean } => {
		const wantsNew =
			search.new === "1" || search.new === 1 || search.new === true;
		return wantsNew ? { new: true } : {};
	},
	component: PacksScreen,
});

const PERSONA_LABEL: Record<string, string> = {
	manager: "管理者",
	office: "办公",
	executive: "高管",
};

const MOUNT_ICON = {
	skill: Zap,
	source: Brain,
	tool: Server,
	credential: KeyRound,
	policy: ShieldCheck,
} as const;

const PROVIDER_LABEL: Record<string, string> = {
	dingtalk: "钉钉 OA",
	crm: "CRM API",
	smtp: "SMTP 发信",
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
		label: "客户会议准备",
		task: "准备周三 14:00 与客户的续约沟通",
		persona: "manager",
		ttlMinutes: "30",
	},
	{
		id: "weekly",
		label: "周报生成",
		task: "汇总本周工作并生成周报",
		persona: "office",
		ttlMinutes: "60",
	},
	{
		id: "brief",
		label: "高管决策简报",
		task: "为客户经营会生成高管决策简报",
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
		return PROVIDER_LABEL[credential.provider] ?? credential.provider;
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
	const t = useT();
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
			setDialogError("请填写任务目标。");
			return;
		}
		if (scopes.length === 0) {
			setDialogError("至少需要一个 scope；勾选授权会自动合并其 scope。");
			return;
		}
		if (!Number.isInteger(ttlMinutes) || ttlMinutes <= 0) {
			setDialogError("TTL 必须是正整数分钟。");
			return;
		}
		if (!Number.isInteger(tokenBudget) || tokenBudget < 0) {
			setDialogError("Token 预算必须是非负整数。");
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
			refreshWith(`已创建任务包，状态 ${PACK_STATUS_LABEL[created.status]}。`);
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
				`预览完成：预计 ${formatNumber(preview.estimatedTokens)} tokens，共同允许的范围 ${preview.effectiveScopes.length} 个 scope。`,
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
			refreshWith("任务包已启用，并发了一条限时临时授权。");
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
			refreshWith("任务包已作废，临时授权与凭据代号立即失效。");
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
			refreshWith("授权已撤销，运行时立即生效。");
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
				label: `${snapshot.agents.find((agent) => agent.id === grant.agentId)?.name ?? grant.agentId} × ${capabilityName(snapshot, grant.capabilityId)}`,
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
			title="新建任务包"
			description="任务包先存草稿：预演允许范围，范围不为空才能启用。"
			wide
			footer={
				<>
					<Button
						variant="outline"
						size="sm"
						onClick={() => setCreateOpen(false)}
						disabled={busy}
					>
						取消
					</Button>
					<Button size="sm" onClick={submitPack} disabled={busy}>
						{busy ? "创建中…" : "创建草稿"}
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
								task: template.task,
								persona: template.persona,
								ttlMinutes: template.ttlMinutes,
							}))
						}
					>
						{template.label}
					</Button>
				))}
			</div>
			<FormField label="任务目标">
				<Input
					value={packForm.task}
					placeholder="例如：准备周三 14:00 与客户的续约沟通"
					onChange={(event) =>
						setPackForm((form) => ({ ...form, task: event.target.value }))
					}
				/>
			</FormField>
			<div className="grid gap-3 sm:grid-cols-3">
				<FormField label="人格">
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
				<FormField label="TTL（分钟）">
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
				<FormField label="Token 预算">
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
				label="Scope（共同允许的范围来源）"
				hint="逗号或空格分隔；勾选授权会自动合并其 scope，最终共同允许的范围由 daemon 计算。"
			>
				<Input
					value={packForm.scopes}
					placeholder="pack:read, calendar.read"
					onChange={(event) =>
						setPackForm((form) => ({ ...form, scopes: event.target.value }))
					}
				/>
			</FormField>
			<FormField label="挂载能力" hint="只挂载已注册、已评测且授权的能力。">
				{capabilityOptions.length === 0 ? (
					<p className="text-muted-foreground text-[11px]">
						还没有已加入的能力，先到「技能与工具」页检查并加入。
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
				label="授权条目"
				hint="勾选后会合并该授权的 scope；没有授权条目时共同允许的范围为空，无法激活。"
			>
				{grantOptions.length === 0 ? (
					<p className="text-muted-foreground text-[11px]">
						还没有生效授权，先到能力页授权。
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
				label="记忆与知识来源"
				hint="勾选已加入的清单；同时要勾对应允许条目。正文按加密版本提供。"
			>
				{manifestSources.length === 0 ? (
					<p className="text-muted-foreground text-[11px]">
						还没有已加入的记忆或知识清单，先到「记忆与知识」页检查并加入。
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
									{source.name} · {source.configSummary.entryCount ?? 0} 项
									{source.status !== "active" ? "（暂停）" : ""}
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
			<ScreenError error={error ?? new Error("未知错误")} onRetry={retry} />
		);
	}
	if (snapshot.packs.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader
					eyebrow="任务包"
					title="按任务签发最小上下文"
					description="任务包把一件事要用的技能、工具、凭据和允许范围打在一起，发一条限时临时授权；到期自动失效。"
				/>
				<ScreenEmpty
					icon={<Package />}
					title="还没有任务包"
					description="从一件具体的事开始：写清任务，勾选技能和凭据，系统先预演双方都允许的范围。"
					action={
						<Button size="sm" onClick={openCreate}>
							<Plus className="size-3.5" />
							新建任务包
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
				eyebrow="任务包"
				title="按任务签发最小上下文"
				description="任务包把一件事要用的技能、工具、凭据和允许范围打在一起；范围逐层收紧，到期自动失效。"
				actions={
					<>
						<Button variant="outline" size="sm" onClick={openCreate}>
							从模板创建
						</Button>
						<Button size="sm" onClick={openCreate}>
							<Plus className="size-3.5" />
							新建任务包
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
				<StatCard label="生效中" value={activeCount} unit="个" />
				<StatCard
					label="草稿"
					value={draftCount}
					unit="个"
					hint="还没发临时授权"
				/>
				<StatCard
					label="已失效"
					value={closedCount}
					unit="个"
					hint="过期或撤销"
				/>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
				<Panel
					kicker="Packs"
					title="任务包列表"
					description="点开看包里装了什么、允许范围预演结果。"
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
												{PACK_STATUS_LABEL[pack.status]}
											</StatusPill>
										</div>
										<div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] tabular-nums">
											<span>{PERSONA_LABEL[pack.persona ?? ""] ?? "通用"}</span>
											<span>TTL {Math.round(pack.ttlSeconds / 60)} 分钟</span>
											<span>预算 {formatNumber(pack.tokenBudget)} tokens</span>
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
								{PACK_STATUS_LABEL[selected.status]}
							</StatusPill>
						}
						description={
							preview
								? `${preview.mounts.length} 项挂载 · 证据 ${preview.evidenceCount} 条`
								: "这个任务包还没生成内容预览"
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
										数据源
									</span>
									{preview.sources.map((source) => (
										<ScopeChip key={source} muted>
											{source}
										</ScopeChip>
									))}
								</div>
								<div className="text-muted-foreground border-border/50 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-[10.5px] tabular-nums">
									<span>Token 预算 {formatNumber(selected.tokenBudget)}</span>
									<span>
										临时授权 {Math.round(selected.ttlSeconds / 60)} 分钟
									</span>
									<span>证据 {preview.evidenceCount} 条</span>
								</div>
							</div>
						) : (
							<div className="border-border/50 bg-card/20 rounded-xl border border-dashed p-5 text-center">
								<p className="text-muted-foreground text-xs">
									这个任务包还没有内容预览，启用前请先确认技能与凭据。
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
									预览并计算共同允许的范围
								</Button>
							) : null}
							{selected.status === "preview" ? (
								<>
									<Button
										size="sm"
										onClick={() => void runActivate(selected.id)}
										disabled={busy}
									>
										启用并发临时授权
									</Button>
									<Button
										variant="outline"
										size="sm"
										onClick={() => void runPreview(selected.id)}
										disabled={busy}
									>
										重新预览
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
									作废任务包
								</Button>
							) : null}
							{selected.status === "expired" ||
							selected.status === "revoked" ? (
								<p className="text-muted-foreground text-[10.5px]">
									这个任务包已终止，只能重新创建。
								</p>
							) : null}
						</div>
					</Panel>

					{grantView ? (
						<Panel
							kicker="Effective grant"
							title="Scope 共同允许的范围预演"
							description="按「任务包 × 助手授权 × 工具授权 × 凭据 × 动作策略」逐层取共同允许的部分；任何一层为空就拦下。"
							badge={<Sparkles className="size-3.5 text-violet-400" />}
						>
							<EffectiveGrant view={grantView} />
						</Panel>
					) : null}

					<Panel kicker="Lease" title="签发信息">
						<div className="grid grid-cols-2 gap-2 text-[11px]">
							<div className="glass-row rounded-lg px-3 py-2">
								<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
									能力引用
								</div>
								<div className="font-heading mt-0.5 text-sm tabular-nums">
									{selected.capabilityRefs.length}
								</div>
							</div>
							<div className="glass-row rounded-lg px-3 py-2">
								<div className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
									授权条目
								</div>
								<div className="font-heading mt-0.5 text-sm tabular-nums">
									{selected.grantIds.length}
								</div>
							</div>
						</div>
						<div className="text-muted-foreground mt-3 text-[10.5px]">
							策略：
							{Object.entries(selected.policy).length === 0
								? "无附加策略"
								: Object.entries(selected.policy)
										.map(([key, value]) => `${key}=${String(value)}`)
										.join(" · ")}
						</div>
					</Panel>
				</div>
			</div>

			<Panel
				kicker="Grants"
				title="当前生效授权"
				description="默认拒绝；没列出来的助手×能力组合，运行时看不见也用不了。"
				badge={
					<StatusPill tone="attention">{activeGrants.length} 条</StatusPill>
				}
				action={
					<Link to="/context/capabilities">
						<Button variant="ghost" size="xs">
							调整授权
							<ArrowRight className="size-3" />
						</Button>
					</Link>
				}
			>
				{activeGrants.length === 0 ? (
					<p className="text-muted-foreground py-4 text-center text-[12px]">
						还没有生效的允许设置，任务包的允许范围会是空的。
					</p>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full min-w-[720px] border-collapse text-left text-[11.5px]">
							<thead>
								<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
									<th className="pb-2 font-medium">Agent</th>
									<th className="pb-2 font-medium">能力</th>
									<th className="pb-2 font-medium">模式</th>
									<th className="pb-2 font-medium">Scope</th>
									<th className="pb-2 font-medium">TTL</th>
									<th className="pb-2 font-medium">风险</th>
									<th className="pb-2 text-right font-medium">操作</th>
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
												{capabilityName(snapshot, grant.capabilityId)}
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
													: `${Math.round(ttlSeconds / 60)} 分钟`}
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
															label: `${snapshot.agents.find((a) => a.id === grant.agentId)?.name ?? grant.agentId} × ${capabilityName(snapshot, grant.capabilityId)}`,
														});
													}}
												>
													撤销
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
				title="撤销授权"
				description={grantToRevoke?.label}
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setGrantToRevoke(null)}
							disabled={busy}
						>
							取消
						</Button>
						<Button
							variant="destructive"
							size="sm"
							onClick={submitGrantRevoke}
							disabled={busy}
						>
							{busy ? "撤销中…" : "确认撤销"}
						</Button>
					</>
				}
			>
				<FormError message={dialogError} />
				<p className="text-muted-foreground text-[11.5px]">
					撤销立即生效；用到这条允许的任务包会重新计算范围，已发的临时授权下次校验时失效。
				</p>
			</Modal>

			<Modal
				open={revokePackId !== null}
				onClose={() => setRevokePackId(null)}
				title="作废任务包"
				description="作废后这个任务包立即失效，已发的临时授权和凭据代号下次校验时被拒绝。不能恢复。"
				footer={
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setRevokePackId(null)}
							disabled={busy}
						>
							取消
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
							{busy ? "撤销中…" : "确认撤销"}
						</Button>
					</>
				}
			>
				<p className="text-muted-foreground text-[11.5px]">
					如果只是临时停用，可以撤销单条临时授权或等它到期；作废任务包会留下操作记录。
				</p>
			</Modal>
		</div>
	);
}
