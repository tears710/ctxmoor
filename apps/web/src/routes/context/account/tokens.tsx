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

export const Route = createFileRoute("/context/account/tokens")({
	component: TokensScreen,
});

const PERSONAL_TOOLS = [
	{
		name: "capability.search",
		description: "在已加入的能力里搜索技能、工具与凭据的说明信息。",
		grade: "只读",
	},
	{
		name: "ontology.search",
		description: "以本人身份检索全部本体实体。",
		grade: "只读",
	},
	{
		name: "ontology.get",
		description: "读取单个实体及其出入关系。",
		grade: "只读",
	},
	{
		name: "ontology.neighbors",
		description: "沿关系边游走，最多 3 层。",
		grade: "只读",
	},
	{
		name: "ontology.stats",
		description: "按类型统计本人可见的实体与关系。",
		grade: "只读",
	},
];

const SCOPE_LABEL: Record<PersonalTokenScope, string> = {
	read: "读取",
	write: "写入",
	govern: "治理",
};

type TokenStatus = "active" | "expired" | "revoked";

function statusOf(token: PersonalTokenDto): TokenStatus {
	if (token.status === "revoked") return "revoked";
	if (token.expiresAt <= Date.now()) return "expired";
	return "active";
}

function StatusBadge({ status }: { status: TokenStatus }) {
	if (status === "active") return <StatusPill tone="healthy">有效</StatusPill>;
	if (status === "expired")
		return <StatusPill tone="attention">已过期</StatusPill>;
	return <StatusPill tone="risk">已撤销</StatusPill>;
}

async function copyText(value: string, message: string) {
	try {
		await navigator.clipboard.writeText(value);
		toast.success(message);
	} catch {
		toast.error("复制失败，请手动选择文本");
	}
}

function TokensScreen() {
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
			setLoadError(
				error instanceof Error ? error : new Error("读取个人令牌失败"),
			);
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
			setCreateError("请输入令牌名称");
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
			setCreateError(error instanceof Error ? error.message : "创建令牌失败");
		} finally {
			setCreating(false);
		}
	};

	const submitRevoke = async () => {
		if (!revokeTarget) return;
		setRevoking(true);
		try {
			await revokePersonalToken(revokeTarget.id);
			toast.success(`令牌「${revokeTarget.name}」已撤销`);
			setRevokeTarget(null);
			await reload();
		} catch (error) {
			toast.error(error instanceof Error ? error.message : "撤销失败");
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
				eyebrow="个人中心 · 开发者"
				title="令牌管理"
				description="系统下发的个人令牌：MCP 个人工具与 ctxmoor CLI 共用同一套令牌。读取=只读查询，写入=注册/导入，治理=授权/打包/分发/撤销。令牌明文只展示一次，daemon 仅保存哈希与前缀；与 Agent 级 Key 相互独立。"
				actions={
					<>
						<Button variant="outline" onClick={() => void reload()}>
							<RefreshCw />
							刷新
						</Button>
						<Button onClick={() => setCreateOpen(true)}>
							<Plus />
							创建令牌
						</Button>
					</>
				}
			/>

			<AccountBody>
				<div className="grid gap-3 sm:grid-cols-3">
					<StatCard
						label="有效令牌"
						value={activeTokens.length}
						hint={
							expiringSoon > 0
								? `${expiringSoon} 个令牌将在 30 天内到期`
								: "暂无即将到期的令牌"
						}
					/>
					<StatCard
						label="开放工具"
						value={PERSONAL_TOOLS.length}
						hint="个人令牌当前只暴露只读工具"
					/>
					<StatCard
						label="近 7 天调用"
						value={formatNumber(weeklyCalls)}
						hint="按审计回放中 personal 主体的调用统计"
					/>
				</div>

				<AccountCard
					title="MCP 服务"
					description="本机 daemon 暴露的 MCP 端点；私有域部署时替换为你的域名。"
					action={
						<StatusPill
							tone={
								snapshot?.scan.status === "succeeded" ? "healthy" : "neutral"
							}
						>
							{snapshot?.scan.status === "succeeded" ? "运行中" : "待激活"}
						</StatusPill>
					}
				>
					<div className="acct-service">
						<Server />
						<code className="acct-service-code">{endpoint}</code>
						<Button
							variant="outline"
							size="sm"
							onClick={() => copyText(endpoint, "已复制 MCP 端点")}
						>
							<Copy />
							复制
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
							令牌按个人身份鉴权，暂停 Agent 不影响个人令牌
						</span>
					</div>

					<div className="acct-tabs" role="tablist" aria-label="MCP 令牌视图">
						{(
							[
								["overview", "概览"],
								["tools", "工具"],
								["install", "安装"],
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
									还没有个人令牌。创建后即可在本机 Agent 中通过 MCP 访问。
								</div>
							) : (
								<div className="overflow-x-auto">
									<table className="w-full min-w-[560px] border-collapse text-left">
										<thead>
											<tr className="text-muted-foreground text-[11px]">
												<th className="border-border border-b py-2 font-medium">
													名称
												</th>
												<th className="border-border border-b py-2 font-medium">
													前缀
												</th>
												<th className="border-border hidden border-b py-2 font-medium sm:table-cell">
													作用域
												</th>
												<th className="border-border hidden border-b py-2 font-medium md:table-cell">
													创建时间
												</th>
												<th className="border-border hidden border-b py-2 font-medium md:table-cell">
													最后使用
												</th>
												<th className="border-border border-b py-2 font-medium">
													状态
												</th>
												<th className="border-border border-b py-2 text-right font-medium">
													操作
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
																	{formatDay(token.expiresAt)} 到期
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
																	{SCOPE_LABEL[item] ?? item}
																</span>
															))}
														</td>
														<td className="border-border text-muted-foreground hidden border-b py-2.5 pr-3 md:table-cell">
															{formatDay(token.createdAt)}
														</td>
														<td className="border-border text-muted-foreground hidden border-b py-2.5 pr-3 md:table-cell">
															{token.lastUsedAt
																? formatDay(token.lastUsedAt)
																: "从未使用"}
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
																	撤销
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
								<span>
									个人令牌继承你的全部可读范围，但不携带设备凭据。写入与治理
									scope 已登记，将在 M2 随治理写路径生效；M1
									只开放只读工具。撤销立即生效。
								</span>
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
											{tool.description}
										</p>
										<div className="text-muted-foreground mt-1.5 flex items-center justify-between text-[10px]">
											<span>{tool.grade}</span>
											<span>M1</span>
										</div>
									</div>
								))}
							</div>
							<div className="text-muted-foreground mt-3 text-[11.5px]">
								当前个人令牌暴露 {PERSONAL_TOOLS.length}{" "}
								个只读工具；写入与治理工具随 M2 开放。
							</div>
						</div>
					) : null}

					{tab === "install" ? (
						<div className="mt-3 space-y-4">
							<div>
								<div className="mb-1.5 flex items-center justify-between">
									<span className="text-muted-foreground text-[11px]">
										Qoder · MCP 配置
									</span>
									<Button
										variant="ghost"
										size="xs"
										onClick={() => copyText(installJson, "已复制 MCP 配置")}
									>
										复制
									</Button>
								</div>
								<pre className="border-border bg-muted overflow-x-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed">
									{installJson}
								</pre>
							</div>
							<div>
								<div className="mb-1.5 flex items-center justify-between">
									<span className="text-muted-foreground text-[11px]">
										Claude Code · CLI
									</span>
									<Button
										variant="ghost"
										size="xs"
										onClick={() =>
											copyText(claudeCommand, "已复制 Claude Code 命令")
										}
									>
										复制
									</Button>
								</div>
								<pre className="border-border bg-muted overflow-x-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed">
									{claudeCommand}
								</pre>
							</div>
							<div>
								<div className="mb-1.5 flex items-center justify-between">
									<span className="text-muted-foreground text-[11px]">
										Codex CLI
									</span>
									<Button
										variant="ghost"
										size="xs"
										onClick={() => copyText(codexCommand, "已复制 Codex 命令")}
									>
										复制
									</Button>
								</div>
								<pre className="border-border bg-muted overflow-x-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed">
									{codexCommand}
								</pre>
							</div>
							<div className="border-border bg-muted/50 text-muted-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] leading-relaxed">
								<KeyRound className="mt-0.5 size-3.5 shrink-0" />
								<span>
									把 <code className="font-mono">$CTXMOOR_MCP_TOKEN</code>{" "}
									换成刚创建的个人令牌，写入 shell
									环境变量或客户端密钥串，不要提交到仓库。
								</span>
							</div>
						</div>
					) : null}
				</AccountCard>
			</AccountBody>

			<AccountCard
				title="CLI 使用令牌"
				description="ctxmoor CLI 与 MCP 个人工具共用这套令牌。治理作用域才能执行授权、打包与分发。"
			>
				<div className="space-y-2 text-[12px] leading-relaxed">
					<p className="text-muted-foreground">
						创建令牌后写入本机（0600），或导出环境变量；明文只展示一次。
					</p>
					<pre className="border-border bg-muted/40 overflow-x-auto rounded-lg border px-3 py-2 font-mono text-[11px]">
						{`# 方式一：环境变量
export CTXMOOR_TOKEN=ctxmcp_live_…
# 方式二：写入数据目录（默认 ~/.ctxmoor/cli-token）
umask 077 && printf '%s\\n' "$CTXMOOR_TOKEN" > ~/.ctxmoor/cli-token
# 把任务包共享给多个助手
ctxmoor pack share --pack <packId> --agent <agentId>,<agentId>`}
					</pre>
					<p className="text-muted-foreground">
						作用域不足时 daemon 返回 403 并指明缺少的
						scope；撤销或过期立即失效。
					</p>
				</div>
			</AccountCard>

			<Modal
				open={createOpen}
				onClose={() => setCreateOpen(false)}
				title="创建个人令牌"
				description="令牌明文只会在创建成功后展示一次；daemon 只保存哈希与前缀。"
				footer={
					<>
						<Button variant="ghost" onClick={() => setCreateOpen(false)}>
							取消
						</Button>
						<Button onClick={submitCreate} disabled={creating}>
							{creating ? "创建中…" : "创建令牌"}
						</Button>
					</>
				}
			>
				<FormField label="令牌名称">
					<Input
						value={name}
						onChange={(event) => setName(event.target.value)}
						placeholder="例如：个人 MacBook · Qoder"
						maxLength={40}
					/>
				</FormField>
				<div className="grid gap-3 sm:grid-cols-2">
					<FormField
						label="作用域"
						hint="M1 只开放只读工具，写入与治理在 M2 生效。"
					>
						<select
							value={scope}
							onChange={(event) =>
								setScope(event.target.value as PersonalTokenScope)
							}
							className="border-input bg-background h-8 w-full rounded-lg border px-2 text-[12px]"
						>
							<option value="read">读取（推荐）</option>
							<option value="write">写入（M2 生效）</option>
							<option value="govern">治理（M2 生效）</option>
						</select>
					</FormField>
					<FormField label="有效期">
						<select
							value={expiryDays}
							onChange={(event) =>
								setExpiryDays(Number(event.target.value) as 30 | 90 | 365)
							}
							className="border-input bg-background h-8 w-full rounded-lg border px-2 text-[12px]"
						>
							<option value={30}>30 天</option>
							<option value={90}>90 天（推荐）</option>
							<option value={365}>365 天</option>
						</select>
					</FormField>
				</div>
				{createError ? <FormError message={createError} /> : null}
			</Modal>

			<Modal
				open={secret !== null}
				onClose={() => setSecret(null)}
				title="令牌已创建"
				description="这是明文令牌第一次也是唯一一次展示。关闭后无法再次查看。"
				footer={
					<>
						<Button
							variant="outline"
							onClick={() => secret && copyText(secret, "已复制个人令牌")}
						>
							<Copy />
							复制令牌
						</Button>
						<Button onClick={() => setSecret(null)}>我已保存</Button>
					</>
				}
			>
				<div className="token-reveal">
					<code>{secret}</code>
				</div>
				<p className="text-muted-foreground text-[11.5px] leading-relaxed">
					请立即写入客户端密钥串或 shell 环境变量（如{" "}
					<code className="font-mono">CTXMOOR_MCP_TOKEN</code>
					）。关闭弹窗后将无法找回。
				</p>
			</Modal>

			<Modal
				open={revokeTarget !== null}
				onClose={() => setRevokeTarget(null)}
				title="撤销个人令牌"
				description={`撤销后「${revokeTarget?.name ?? ""}」将立即失效，已建立的 MCP 会话最长 5 分钟内断开。`}
				footer={
					<>
						<Button variant="ghost" onClick={() => setRevokeTarget(null)}>
							取消
						</Button>
						<Button
							variant="destructive"
							onClick={submitRevoke}
							disabled={revoking}
						>
							{revoking ? "撤销中…" : "确认撤销"}
						</Button>
					</>
				}
			>
				<p className="text-muted-foreground text-[12px] leading-relaxed">
					撤销不会删除最近的调用审计；需要使用该令牌的 Agent 重新创建并配置。
				</p>
			</Modal>
		</div>
	);
}
