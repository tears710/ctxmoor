import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import {
	Copy,
	KeyRound,
	Plus,
	RefreshCw,
	Server,
	ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
	AccountBody,
	AccountCard,
	formatDay,
} from "@/features/context/account-ui";
import {
	createPersonalToken,
	fetchPersonalTokens,
	mcpEndpoint,
	type PersonalTokenDto,
	type PersonalTokenScope,
	revokePersonalToken,
} from "@/features/context/daemon-client";
import { FormError, FormField, Modal } from "@/features/context/dialog";
import { useSnapshot } from "@/features/context/mock-state";
import {
	formatNumber,
	PageHeader,
	ScreenError,
	ScreenSkeleton,
	StatCard,
} from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/account/tokens")({
	component: TokensScreen,
});

const LOCAL_ZH = {
	eyebrow: "个人中心 · 开发者",
	title: "令牌管理",
	description:
		"系统下发的个人令牌：MCP 个人工具与 ctxmoor CLI 共用同一套令牌。读取=只读查询，写入=注册/导入，治理=授权/打包/分发/撤销。令牌明文只展示一次，daemon 仅保存哈希与前缀；与 Agent 级 Key 相互独立。",
	refresh: "刷新",
	createToken: "创建令牌",
	statActive: "有效令牌",
	statTools: "开放工具",
	statCalls: "近 7 天调用",
	hintExpiring: "{count} 个令牌将在 30 天内到期",
	hintNoExpiring: "暂无即将到期的令牌",
	hintTools: "个人令牌当前只暴露只读工具",
	hintCalls: "按审计回放中 personal 主体的调用统计",
	mcpTitle: "MCP 服务",
	mcpDesc: "本机 daemon 暴露的 MCP 端点；私有域部署时替换为你的域名。",
	running: "运行中",
	pendingActivation: "待激活",
	authNote: "令牌按个人身份鉴权，暂停 Agent 不影响个人令牌",
	tabsAria: "MCP 令牌视图",
	tabOverview: "概览",
	tabTools: "工具",
	tabInstall: "安装",
	emptyTokens: "还没有个人令牌。创建后即可在本机 Agent 中通过 MCP 访问。",
	colName: "名称",
	colPrefix: "前缀",
	colScope: "作用域",
	colCreated: "创建时间",
	colLastUsed: "最后使用",
	colStatus: "状态",
	colActions: "操作",
	expiresIn: "{date} 到期",
	neverUsed: "从未使用",
	revoke: "撤销",
	overviewNote:
		"个人令牌继承你的全部可读范围，但不携带设备凭据。写入与治理 scope 已登记，将在 M2 随治理写路径生效；M1 只开放只读工具。撤销立即生效。",
	toolsNote: "当前个人令牌暴露 {count} 个只读工具；写入与治理工具随 M2 开放。",
	installQoder: "Qoder · MCP 配置",
	installClaude: "Claude Code · CLI",
	installCodex: "Codex CLI",
	copiedEndpoint: "已复制 MCP 端点",
	copy: "复制",
	copiedConfig: "已复制 MCP 配置",
	copiedClaude: "已复制 Claude Code 命令",
	copiedCodex: "已复制 Codex 命令",
	installNoteBefore: "把 ",
	installNoteAfter:
		" 换成刚创建的个人令牌，写入 shell 环境变量或客户端密钥串，不要提交到仓库。",
	cliTitle: "CLI 使用令牌",
	cliDesc:
		"ctxmoor CLI 与 MCP 个人工具共用这套令牌。治理作用域才能执行授权、打包与分发。",
	cliLead: "创建令牌后写入本机（0600），或导出环境变量；明文只展示一次。",
	cliSnippet: `# 方式一：环境变量
export CTXMOOR_TOKEN=ctxmcp_live_…
# 方式二：写入数据目录（默认 ~/.ctxmoor/cli-token）
umask 077 && printf '%s\\n' "$CTXMOOR_TOKEN" > ~/.ctxmoor/cli-token
# 把任务包共享给多个助手
ctxmoor pack share --pack <packId> --agent <agentId>,<agentId>`,
	cliNote:
		"作用域不足时 daemon 返回 403 并指明缺少的 scope；撤销或过期立即失效。",
	createTitle: "创建个人令牌",
	createDesc: "令牌明文只会在创建成功后展示一次；daemon 只保存哈希与前缀。",
	cancel: "取消",
	creating: "创建中…",
	create: "创建令牌",
	fieldName: "令牌名称",
	namePlaceholder: "例如：个人 MacBook · Qoder",
	fieldScope: "作用域",
	scopeHint: "M1 只开放只读工具，写入与治理在 M2 生效。",
	scopeReadOption: "读取（推荐）",
	scopeWriteOption: "写入（M2 生效）",
	scopeGovernOption: "治理（M2 生效）",
	fieldExpiry: "有效期",
	days30: "30 天",
	days90: "90 天（推荐）",
	days365: "365 天",
	secretTitle: "令牌已创建",
	secretDesc: "这是明文令牌第一次也是唯一一次展示。关闭后无法再次查看。",
	copyToken: "复制令牌",
	copiedToken: "已复制个人令牌",
	saved: "我已保存",
	secretNoteBefore: "请立即写入客户端密钥串或 shell 环境变量（如 ",
	secretNoteAfter: "）。关闭弹窗后将无法找回。",
	revokeTitle: "撤销个人令牌",
	revokeDesc:
		"撤销后「{name}」将立即失效，已建立的 MCP 会话最长 5 分钟内断开。",
	revoking: "撤销中…",
	confirmRevoke: "确认撤销",
	revokeNote:
		"撤销不会删除最近的调用审计；需要使用该令牌的 Agent 重新创建并配置。",
	errLoad: "读取个人令牌失败",
	errName: "请输入令牌名称",
	errCreate: "创建令牌失败",
	revokedToast: "令牌「{name}」已撤销",
	errRevoke: "撤销失败",
	copyFailed: "复制失败，请手动选择文本",
	valid: "有效",
	expired: "已过期",
	revoked: "已撤销",
	scopeReadLabel: "读取",
	scopeWriteLabel: "写入",
	scopeGovernLabel: "治理",
	toolCapabilitySearch: "在已加入的能力里搜索技能、工具与凭据的说明信息。",
	toolOntologySearch: "以本人身份检索全部本体实体。",
	toolOntologyGet: "读取单个实体及其出入关系。",
	toolOntologyNeighbors: "沿关系边游走，最多 3 层。",
	toolOntologyStats: "按类型统计本人可见的实体与关系。",
	gradeReadonly: "只读",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Account · developer",
	title: "Token management",
	description:
		"System-issued personal tokens: MCP personal tools and the ctxmoor CLI share the same token set. Read = read-only queries, write = register/import, govern = authorize/package/distribute/revoke. Plaintext is shown once; the daemon stores only a hash and prefix, independent of Agent-level keys.",
	refresh: "Refresh",
	createToken: "Create token",
	statActive: "Active tokens",
	statTools: "Exposed tools",
	statCalls: "Calls in last 7 days",
	hintExpiring: "{count} tokens expire within 30 days",
	hintNoExpiring: "No tokens expiring soon",
	hintTools: "Personal tokens currently expose only read-only tools",
	hintCalls: "Call count for the personal subject in the audit replay",
	mcpTitle: "MCP service",
	mcpDesc:
		"MCP endpoint exposed by the local daemon; replace with your domain for private deployment.",
	running: "Running",
	pendingActivation: "Pending activation",
	authNote:
		"Tokens authenticate by personal identity; pausing an Agent does not affect personal tokens",
	tabsAria: "MCP token view",
	tabOverview: "Overview",
	tabTools: "Tools",
	tabInstall: "Install",
	emptyTokens:
		"No personal tokens yet. After creating one, access MCP from a local Agent.",
	colName: "Name",
	colPrefix: "Prefix",
	colScope: "Scopes",
	colCreated: "Created",
	colLastUsed: "Last used",
	colStatus: "Status",
	colActions: "Actions",
	expiresIn: "expires {date}",
	neverUsed: "Never used",
	revoke: "Revoke",
	overviewNote:
		"Personal tokens inherit all your readable scope but carry no device credentials. Write and govern scopes are registered and take effect with the governance write path in M2; M1 exposes only read-only tools. Revocation takes effect immediately.",
	toolsNote:
		"Personal tokens currently expose {count} read-only tools; write and govern tools open in M2.",
	installQoder: "Qoder · MCP config",
	installClaude: "Claude Code · CLI",
	installCodex: "Codex CLI",
	copiedEndpoint: "MCP endpoint copied",
	copy: "Copy",
	copiedConfig: "MCP config copied",
	copiedClaude: "Claude Code command copied",
	copiedCodex: "Codex command copied",
	installNoteBefore: "Replace ",
	installNoteAfter:
		" with the personal token you just created, write it to a shell environment variable or the client keychain, and never commit it to a repository.",
	cliTitle: "Using tokens with the CLI",
	cliDesc:
		"The ctxmoor CLI and MCP personal tools share this token set. Only the govern scope can authorize, package and distribute.",
	cliLead:
		"After creating a token, write it locally (0600) or export it as an environment variable; plaintext is shown once.",
	cliSnippet: `# Option 1: environment variable
export CTXMOOR_TOKEN=ctxmcp_live_…
# Option 2: write to the data directory (default ~/.ctxmoor/cli-token)
umask 077 && printf '%s\\n' "$CTXMOOR_TOKEN" > ~/.ctxmoor/cli-token
# Share a task pack with multiple assistants
ctxmoor pack share --pack <packId> --agent <agentId>,<agentId>`,
	cliNote:
		"When the scope is insufficient, the daemon returns 403 and names the missing scope; revocation or expiry takes effect immediately.",
	createTitle: "Create a personal token",
	createDesc:
		"Plaintext is shown once after creation; the daemon stores only a hash and prefix.",
	cancel: "Cancel",
	creating: "Creating…",
	create: "Create token",
	fieldName: "Token name",
	namePlaceholder: "e.g. Personal MacBook · Qoder",
	fieldScope: "Scope",
	scopeHint:
		"M1 exposes only read-only tools; write and govern take effect in M2.",
	scopeReadOption: "Read (recommended)",
	scopeWriteOption: "Write (M2)",
	scopeGovernOption: "Govern (M2)",
	fieldExpiry: "Expiry",
	days30: "30 days",
	days90: "90 days (recommended)",
	days365: "365 days",
	secretTitle: "Token created",
	secretDesc:
		"This is the first and only time the plaintext token is shown. It cannot be viewed again after closing.",
	copyToken: "Copy token",
	copiedToken: "Personal token copied",
	saved: "I saved it",
	secretNoteBefore:
		"Write it now to the client keychain or a shell environment variable (e.g. ",
	secretNoteAfter: "). It cannot be recovered after closing this dialog.",
	revokeTitle: "Revoke personal token",
	revokeDesc:
		"After revocation “{name}” becomes invalid immediately, and established MCP sessions disconnect within 5 minutes.",
	revoking: "Revoking…",
	confirmRevoke: "Confirm revoke",
	revokeNote:
		"Revocation does not delete recent call audits; Agents using this token must be recreated and configured.",
	errLoad: "Failed to read personal tokens",
	errName: "Please enter a token name",
	errCreate: "Failed to create token",
	revokedToast: "Token “{name}” revoked",
	errRevoke: "Revocation failed",
	copyFailed: "Copy failed; please select the text manually",
	valid: "Valid",
	expired: "Expired",
	revoked: "Revoked",
	scopeReadLabel: "Read",
	scopeWriteLabel: "Write",
	scopeGovernLabel: "Govern",
	toolCapabilitySearch:
		"Search descriptions of joined skills, tools and credentials.",
	toolOntologySearch: "Search all ontology entities as yourself.",
	toolOntologyGet: "Read a single entity and its incoming/outgoing relations.",
	toolOntologyNeighbors: "Walk relation edges up to 3 hops.",
	toolOntologyStats: "Count entities and relations visible to you by type.",
	gradeReadonly: "Read-only",
};

const PERSONAL_TOOLS = [
	{
		name: "capability.search",
		descriptionKey: "toolCapabilitySearch",
		gradeKey: "gradeReadonly",
	},
	{
		name: "ontology.search",
		descriptionKey: "toolOntologySearch",
		gradeKey: "gradeReadonly",
	},
	{
		name: "ontology.get",
		descriptionKey: "toolOntologyGet",
		gradeKey: "gradeReadonly",
	},
	{
		name: "ontology.neighbors",
		descriptionKey: "toolOntologyNeighbors",
		gradeKey: "gradeReadonly",
	},
	{
		name: "ontology.stats",
		descriptionKey: "toolOntologyStats",
		gradeKey: "gradeReadonly",
	},
] as const;

const SCOPE_LABEL: Record<string, keyof typeof LOCAL_ZH> = {
	read: "scopeReadLabel",
	write: "scopeWriteLabel",
	govern: "scopeGovernLabel",
};

type TokenStatus = "active" | "expired" | "revoked";

function statusOf(token: PersonalTokenDto): TokenStatus {
	if (token.status === "revoked") return "revoked";
	if (token.expiresAt <= Date.now()) return "expired";
	return "active";
}

function StatusBadge({ status }: { status: TokenStatus }) {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	if (status === "active")
		return <StatusPill tone="healthy">{t("valid")}</StatusPill>;
	if (status === "expired")
		return <StatusPill tone="attention">{t("expired")}</StatusPill>;
	return <StatusPill tone="risk">{t("revoked")}</StatusPill>;
}

async function copyText(
	value: string,
	message: string,
	failed: string,
): Promise<void> {
	try {
		await navigator.clipboard.writeText(value);
		toast.success(message);
	} catch {
		toast.error(failed);
	}
}

function TokensScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const { snapshot } = useSnapshot();
	const [tokens, setTokens] = useState<PersonalTokenDto[] | null>(null);
	const [loadError, setLoadError] = useState<Error | null>(null);
	const [tab, setTab] = useState<"overview" | "tools" | "install">("overview");
	const [createOpen, setCreateOpen] = useState(false);
	const [name, setName] = useState("");
	const [scope, setScope] = useState<PersonalTokenScope>("read");
	const [expiryDays, setExpiryDays] = useState<30 | 90 | 365>(90);
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);
	const [secret, setSecret] = useState<string | null>(null);
	const [revokeTarget, setRevokeTarget] = useState<PersonalTokenDto | null>(
		null,
	);
	const [revoking, setRevoking] = useState(false);

	const reload = useCallback(async () => {
		setLoadError(null);
		try {
			setTokens(await fetchPersonalTokens());
		} catch (error) {
			setLoadError(error instanceof Error ? error : new Error(t("errLoad")));
		}
	}, []);

	useEffect(() => {
		void reload();
	}, [reload]);

	if (loadError) {
		return <ScreenError error={loadError} onRetry={() => void reload()} />;
	}
	if (tokens === null) {
		return <ScreenSkeleton stats={3} rows={1} />;
	}

	const endpoint = mcpEndpoint();
	const activeTokens = tokens.filter((token) => statusOf(token) === "active");
	const expiringSoon = activeTokens.filter(
		(token) => token.expiresAt - Date.now() < 30 * 86_400_000,
	).length;
	const weekAgo = Date.now() - 7 * 86_400_000;
	const weeklyCalls = (snapshot?.audit ?? []).filter(
		(event) =>
			event.actor.startsWith("personal:") && event.occurredAt >= weekAgo,
	).length;

	const submitCreate = async () => {
		setCreateError(null);
		if (!name.trim()) {
			setCreateError(t("errName"));
			return;
		}
		setCreating(true);
		try {
			const issued = await createPersonalToken({
				name: name.trim(),
				scope,
				expiryDays,
			});
			setCreateOpen(false);
			setName("");
			setScope("read");
			setExpiryDays(90);
			setSecret(issued.secret);
			await reload();
		} catch (error) {
			setCreateError(error instanceof Error ? error.message : t("errCreate"));
		} finally {
			setCreating(false);
		}
	};

	const submitRevoke = async () => {
		if (!revokeTarget) return;
		setRevoking(true);
		try {
			await revokePersonalToken(revokeTarget.id);
			toast.success(t("revokedToast", { name: revokeTarget.name }));
			setRevokeTarget(null);
			await reload();
		} catch (error) {
			toast.error(error instanceof Error ? error.message : t("errRevoke"));
		} finally {
			setRevoking(false);
		}
	};

	const installJson = `{
  "mcpServers": {
    "ctxmoor": {
      "url": "${endpoint}",
      "headers": {
        "Authorization": "Bearer $CTXMOOR_MCP_TOKEN"
      }
    }
  }
}`;
	const claudeCommand = `claude mcp add --transport http ctxmoor ${endpoint} \\\n  --header "Authorization: Bearer $CTXMOOR_MCP_TOKEN"`;
	const codexCommand = `codex mcp add ctxmoor --url ${endpoint}`;

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<>
						<Button variant="outline" onClick={() => void reload()}>
							<RefreshCw />
							{t("refresh")}
						</Button>
						<Button onClick={() => setCreateOpen(true)}>
							<Plus />
							{t("createToken")}
						</Button>
					</>
				}
			/>

			<AccountBody>
				<div className="grid gap-3 sm:grid-cols-3">
					<StatCard
						label={t("statActive")}
						value={activeTokens.length}
						hint={
							expiringSoon > 0
								? t("hintExpiring", { count: expiringSoon })
								: t("hintNoExpiring")
						}
					/>
					<StatCard
						label={t("statTools")}
						value={PERSONAL_TOOLS.length}
						hint={t("hintTools")}
					/>
					<StatCard
						label={t("statCalls")}
						value={formatNumber(weeklyCalls)}
						hint={t("hintCalls")}
					/>
				</div>

				<AccountCard
					title={t("mcpTitle")}
					description={t("mcpDesc")}
					action={
						<StatusPill
							tone={
								snapshot?.scan.status === "succeeded" ? "healthy" : "neutral"
							}
						>
							{snapshot?.scan.status === "succeeded"
								? t("running")
								: t("pendingActivation")}
						</StatusPill>
					}
				>
					<div className="acct-service">
						<Server />
						<code className="acct-service-code">{endpoint}</code>
						<Button
							variant="outline"
							size="sm"
							onClick={() =>
								copyText(endpoint, t("copiedEndpoint"), t("copyFailed"))
							}
						>
							<Copy />
							{t("copy")}
						</Button>
					</div>
					<div className="mt-2.5 flex flex-wrap items-center gap-2">
						<span className="border-border bg-muted text-muted-foreground inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px]">
							streamable-http
						</span>
						<span className="border-border bg-muted text-muted-foreground inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px]">
							Authorization: Bearer ctxmcp_…
						</span>
						<span className="text-muted-foreground text-[11.5px]">
							{t("authNote")}
						</span>
					</div>

					<div className="acct-tabs" role="tablist" aria-label={t("tabsAria")}>
						{(
							[
								["overview", t("tabOverview")],
								["tools", t("tabTools")],
								["install", t("tabInstall")],
							] as const
						).map(([id, label]) => (
							<button
								key={id}
								type="button"
								role="tab"
								aria-selected={tab === id}
								data-active={tab === id}
								onClick={() => setTab(id)}
							>
								{label}
							</button>
						))}
					</div>

					{tab === "overview" ? (
						<div className="mt-3">
							{tokens.length === 0 ? (
								<div className="text-muted-foreground border-border flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-center text-[12px]">
									<KeyRound className="size-5" />
									{t("emptyTokens")}
								</div>
							) : (
								<div className="overflow-x-auto">
									<table className="w-full min-w-[560px] border-collapse text-left">
										<thead>
											<tr className="text-muted-foreground text-[11px]">
												<th className="border-border border-b py-2 font-medium">
													{t("colName")}
												</th>
												<th className="border-border border-b py-2 font-medium">
													{t("colPrefix")}
												</th>
												<th className="border-border hidden border-b py-2 font-medium sm:table-cell">
													{t("colScope")}
												</th>
												<th className="border-border hidden border-b py-2 font-medium md:table-cell">
													{t("colCreated")}
												</th>
												<th className="border-border hidden border-b py-2 font-medium md:table-cell">
													{t("colLastUsed")}
												</th>
												<th className="border-border border-b py-2 font-medium">
													{t("colStatus")}
												</th>
												<th className="border-border border-b py-2 text-right font-medium">
													{t("colActions")}
												</th>
											</tr>
										</thead>
										<tbody>
											{tokens.map((token) => {
												const status = statusOf(token);
												return (
													<tr key={token.id} className="text-[12px]">
														<td className="border-border border-b py-2.5 pr-3">
															<span className="token-name">{token.name}</span>
															{token.expiresAt <=
																Date.now() + 30 * 86_400_000 &&
															status === "active" ? (
																<div className="text-[11px] text-amber-600 dark:text-amber-400">
																	{t("expiresIn", {
																		date: formatDay(token.expiresAt),
																	})}
																</div>
															) : null}
														</td>
														<td className="border-border border-b py-2.5 pr-3">
															<code className="text-muted-foreground font-mono text-[11.5px]">
																{token.prefix}…
															</code>
														</td>
														<td className="border-border hidden border-b py-2.5 pr-3 sm:table-cell">
															{token.scopes.map((item) => (
																<span
																	key={item}
																	className="border-border bg-muted mr-1 inline-flex rounded border px-1.5 py-0.5 text-[10.5px]"
																>
																	{SCOPE_LABEL[item]
																		? t(SCOPE_LABEL[item])
																		: item}
																</span>
															))}
														</td>
														<td className="border-border text-muted-foreground hidden border-b py-2.5 pr-3 md:table-cell">
															{formatDay(token.createdAt)}
														</td>
														<td className="border-border text-muted-foreground hidden border-b py-2.5 pr-3 md:table-cell">
															{token.lastUsedAt
																? formatDay(token.lastUsedAt)
																: t("neverUsed")}
														</td>
														<td className="border-border border-b py-2.5 pr-3">
															<StatusBadge status={status} />
														</td>
														<td className="border-border border-b py-2.5 text-right">
															{status === "revoked" ? (
																<span className="text-muted-foreground text-[11px]">
																	—
																</span>
															) : (
																<Button
																	variant="ghost"
																	size="xs"
																	onClick={() => setRevokeTarget(token)}
																>
																	{t("revoke")}
																</Button>
															)}
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
							)}
							<div className="mt-3 flex items-start gap-2 rounded-lg border border-violet-400/20 bg-violet-400/5 px-3 py-2 text-[11.5px] leading-relaxed text-violet-700 dark:text-violet-300">
								<ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
								<span>{t("overviewNote")}</span>
							</div>
						</div>
					) : null}

					{tab === "tools" ? (
						<div className="mt-3">
							<div className="grid gap-2.5 sm:grid-cols-2">
								{PERSONAL_TOOLS.map((tool) => (
									<div
										key={tool.name}
										className="border-border bg-card rounded-lg border p-3"
									>
										<div className="flex items-center gap-1.5">
											<span className="size-1.5 rounded-full bg-cyan-400" />
											<code className="text-[11.5px]">{tool.name}</code>
										</div>
										<p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
											{t(tool.descriptionKey)}
										</p>
										<div className="text-muted-foreground mt-1.5 flex items-center justify-between text-[10px]">
											<span>{t(tool.gradeKey)}</span>
											<span>M1</span>
										</div>
									</div>
								))}
							</div>
							<div className="text-muted-foreground mt-3 text-[11.5px]">
								{t("toolsNote", { count: PERSONAL_TOOLS.length })}
							</div>
						</div>
					) : null}

					{tab === "install" ? (
						<div className="mt-3 space-y-4">
							<div>
								<div className="mb-1.5 flex items-center justify-between">
									<span className="text-muted-foreground text-[11px]">
										{t("installQoder")}
									</span>
									<Button
										variant="ghost"
										size="xs"
										onClick={() =>
											copyText(installJson, t("copiedConfig"), t("copyFailed"))
										}
									>
										{t("copy")}
									</Button>
								</div>
								<pre className="border-border bg-muted overflow-x-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed">
									{installJson}
								</pre>
							</div>
							<div>
								<div className="mb-1.5 flex items-center justify-between">
									<span className="text-muted-foreground text-[11px]">
										{t("installClaude")}
									</span>
									<Button
										variant="ghost"
										size="xs"
										onClick={() =>
											copyText(
												claudeCommand,
												t("copiedClaude"),
												t("copyFailed"),
											)
										}
									>
										{t("copy")}
									</Button>
								</div>
								<pre className="border-border bg-muted overflow-x-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed">
									{claudeCommand}
								</pre>
							</div>
							<div>
								<div className="mb-1.5 flex items-center justify-between">
									<span className="text-muted-foreground text-[11px]">
										{t("installCodex")}
									</span>
									<Button
										variant="ghost"
										size="xs"
										onClick={() =>
											copyText(codexCommand, t("copiedCodex"), t("copyFailed"))
										}
									>
										{t("copy")}
									</Button>
								</div>
								<pre className="border-border bg-muted overflow-x-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed">
									{codexCommand}
								</pre>
							</div>
							<div className="border-border bg-muted/50 text-muted-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] leading-relaxed">
								<KeyRound className="mt-0.5 size-3.5 shrink-0" />
								<span>
									{t("installNoteBefore")}
									<code className="font-mono">$CTXMOOR_MCP_TOKEN</code>
									{t("installNoteAfter")}
								</span>
							</div>
						</div>
					) : null}
				</AccountCard>
			</AccountBody>

			<AccountCard title={t("cliTitle")} description={t("cliDesc")}>
				<div className="space-y-2 text-[12px] leading-relaxed">
					<p className="text-muted-foreground">{t("cliLead")}</p>
					<pre className="border-border bg-muted/40 overflow-x-auto rounded-lg border px-3 py-2 font-mono text-[11px]">
						{t("cliSnippet")}
					</pre>
					<p className="text-muted-foreground">{t("cliNote")}</p>
				</div>
			</AccountCard>

			<Modal
				open={createOpen}
				onClose={() => setCreateOpen(false)}
				title={t("createTitle")}
				description={t("createDesc")}
				footer={
					<>
						<Button variant="ghost" onClick={() => setCreateOpen(false)}>
							{t("cancel")}
						</Button>
						<Button onClick={submitCreate} disabled={creating}>
							{creating ? t("creating") : t("create")}
						</Button>
					</>
				}
			>
				<FormField label={t("fieldName")}>
					<Input
						value={name}
						onChange={(event) => setName(event.target.value)}
						placeholder={t("namePlaceholder")}
						maxLength={40}
					/>
				</FormField>
				<div className="grid gap-3 sm:grid-cols-2">
					<FormField label={t("fieldScope")} hint={t("scopeHint")}>
						<select
							value={scope}
							onChange={(event) =>
								setScope(event.target.value as PersonalTokenScope)
							}
							className="border-input bg-background h-8 w-full rounded-lg border px-2 text-[12px]"
						>
							<option value="read">{t("scopeReadOption")}</option>
							<option value="write">{t("scopeWriteOption")}</option>
							<option value="govern">{t("scopeGovernOption")}</option>
						</select>
					</FormField>
					<FormField label={t("fieldExpiry")}>
						<select
							value={expiryDays}
							onChange={(event) =>
								setExpiryDays(Number(event.target.value) as 30 | 90 | 365)
							}
							className="border-input bg-background h-8 w-full rounded-lg border px-2 text-[12px]"
						>
							<option value={30}>{t("days30")}</option>
							<option value={90}>{t("days90")}</option>
							<option value={365}>{t("days365")}</option>
						</select>
					</FormField>
				</div>
				{createError ? <FormError message={createError} /> : null}
			</Modal>

			<Modal
				open={secret !== null}
				onClose={() => setSecret(null)}
				title={t("secretTitle")}
				description={t("secretDesc")}
				footer={
					<>
						<Button
							variant="outline"
							onClick={() =>
								secret && copyText(secret, t("copiedToken"), t("copyFailed"))
							}
						>
							<Copy />
							{t("copyToken")}
						</Button>
						<Button onClick={() => setSecret(null)}>{t("saved")}</Button>
					</>
				}
			>
				<div className="token-reveal">
					<code>{secret}</code>
				</div>
				<p className="text-muted-foreground text-[11.5px] leading-relaxed">
					{t("secretNoteBefore")}
					<code className="font-mono">CTXMOOR_MCP_TOKEN</code>
					{t("secretNoteAfter")}
				</p>
			</Modal>

			<Modal
				open={revokeTarget !== null}
				onClose={() => setRevokeTarget(null)}
				title={t("revokeTitle")}
				description={t("revokeDesc", { name: revokeTarget?.name ?? "" })}
				footer={
					<>
						<Button variant="ghost" onClick={() => setRevokeTarget(null)}>
							{t("cancel")}
						</Button>
						<Button
							variant="destructive"
							onClick={submitRevoke}
							disabled={revoking}
						>
							{revoking ? t("revoking") : t("confirmRevoke")}
						</Button>
					</>
				}
			>
				<p className="text-muted-foreground text-[12px] leading-relaxed">
					{t("revokeNote")}
				</p>
			</Modal>
		</div>
	);
}
