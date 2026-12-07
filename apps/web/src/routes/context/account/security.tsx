import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { Label } from "@ctxmoor/ui/components/label";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import {
	AlertTriangle,
	Cloud,
	Laptop,
	Lock,
	Monitor,
	Server,
	ShieldCheck,
	Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { GitHubIcon } from "@/components/brand-icons";
import {
	AccountBody,
	AccountCard,
	AccountRow,
	formatDay,
	relativeTime,
} from "@/features/context/account-ui";
import { FormError, Modal } from "@/features/context/dialog";
import { PageHeader, ScreenSkeleton } from "@/features/context/ui";
import { authClient } from "@/lib/auth-client";
import { useT } from "@/lib/i18n";

export const Route = createFileRoute("/context/account/security")({
	component: SecurityScreen,
});

type LinkedAccount = { id: string; providerId: string; accountId: string };

type SessionRow = {
	id: string;
	token: string;
	ipAddress?: string | null;
	userAgent?: string | null;
	createdAt: string | Date;
	updatedAt: string | Date;
	expiresAt: string | Date;
};

function describeAgent(userAgent?: string | null): string {
	if (!userAgent) return "未知客户端";
	const os = /Macintosh|Mac OS X/.test(userAgent)
		? "macOS"
		: /Windows/.test(userAgent)
			? "Windows"
			: /iPhone|iPad/.test(userAgent)
				? "iOS"
				: /Android/.test(userAgent)
					? "Android"
					: /Linux/.test(userAgent)
						? "Linux"
						: "未知系统";
	const browser = /Edg\//.test(userAgent)
		? "Edge"
		: /Chrome\//.test(userAgent)
			? "Chrome"
			: /Safari\//.test(userAgent)
				? "Safari"
				: /Firefox\//.test(userAgent)
					? "Firefox"
					: "客户端";
	return `${os} · ${browser}`;
}

function SessionIcon({ userAgent }: { userAgent?: string | null }) {
	if (/iPhone|iPad|Android/.test(userAgent ?? "")) {
		return <Cloud className="size-4" />;
	}
	if (/Linux/.test(userAgent ?? "")) return <Server className="size-4" />;
	if (/Macintosh|Windows/.test(userAgent ?? "")) {
		return <Monitor className="size-4" />;
	}
	return <Laptop className="size-4" />;
}

function SecurityScreen() {
	const t = useT();
	const { data, isPending } = authClient.useSession();
	const user = data?.user;
	const currentToken = data?.session.token;
	const [accounts, setAccounts] = useState<LinkedAccount[] | null>(null);
	const [sessions, setSessions] = useState<SessionRow[] | null>(null);
	const [pendingAccount, setPendingAccount] = useState<string | null>(null);
	const [currentPassword, setCurrentPassword] = useState("");
	const [newPassword, setNewPassword] = useState("");
	const [confirmPassword, setConfirmPassword] = useState("");
	const [passwordError, setPasswordError] = useState<string | null>(null);
	const [changingPassword, setChangingPassword] = useState(false);
	const [revokingId, setRevokingId] = useState<string | null>(null);
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [deletePassword, setDeletePassword] = useState("");
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const [deleting, setDeleting] = useState(false);

	const loadAccounts = useCallback(async () => {
		const { data: rows } = await authClient.listAccounts();
		setAccounts(rows ?? []);
	}, []);

	const loadSessions = useCallback(async () => {
		const { data: rows } = await authClient.listSessions();
		setSessions((rows as SessionRow[] | null) ?? []);
	}, []);

	useEffect(() => {
		void loadAccounts();
		void loadSessions();
	}, [loadAccounts, loadSessions]);

	if (isPending && !user) {
		return <ScreenSkeleton stats={0} rows={2} />;
	}
	if (!user) {
		return (
			<div className="text-muted-foreground py-16 text-center text-[13px]">
				无法读取当前会话，请刷新页面重新登录。
			</div>
		);
	}

	const providerIds = new Set((accounts ?? []).map((row) => row.providerId));
	const hasPassword = providerIds.has("credential");
	const sessionRows = sessions ?? [];
	const otherSessions = sessionRows.filter((row) => row.token !== currentToken);

	const updatePassword = async () => {
		setPasswordError(null);
		if (!currentPassword) {
			setPasswordError("请输入当前密码");
			return;
		}
		if (newPassword.length < 8) {
			setPasswordError("新密码至少 8 位");
			return;
		}
		if (newPassword !== confirmPassword) {
			setPasswordError("两次输入的新密码不一致");
			return;
		}
		setChangingPassword(true);
		const { error } = await authClient.changePassword({
			currentPassword,
			newPassword,
			revokeOtherSessions: true,
		});
		setChangingPassword(false);
		if (error) {
			setPasswordError(error.message || "密码修改失败");
			return;
		}
		setCurrentPassword("");
		setNewPassword("");
		setConfirmPassword("");
		toast.success("密码已更新，其他会话已要求重新登录");
		void loadSessions();
	};

	const revoke = async (row: SessionRow) => {
		setRevokingId(row.id);
		const { error } = await authClient.revokeSession({ token: row.token });
		setRevokingId(null);
		if (error) {
			toast.error(error.message || "撤销会话失败");
			return;
		}
		toast.success("该会话已撤销");
		void loadSessions();
	};

	const revokeOthers = async () => {
		const { error } = await authClient.revokeOtherSessions();
		if (error) {
			toast.error(error.message || "退出其他会话失败");
			return;
		}
		toast.success("已退出其他会话，当前设备保持不变");
		void loadSessions();
	};

	const connectProvider = async (provider: "github" | "google") => {
		setPendingAccount(`connect:${provider}`);
		const { error } = await authClient.linkSocial({
			provider,
			callbackURL: window.location.href,
			errorCallbackURL: window.location.href,
		});
		if (error) {
			toast.error(error.message || `绑定 ${provider} 失败`);
			setPendingAccount(null);
		}
	};

	const disconnectAccount = async (account: LinkedAccount) => {
		if ((accounts?.length ?? 0) <= 1) {
			toast.error("至少保留一种登录方式");
			return;
		}
		setPendingAccount(`disconnect:${account.id}`);
		const { error } = await authClient.unlinkAccount({
			accountId: account.id,
		});
		setPendingAccount(null);
		if (error) {
			toast.error(error.message || "解绑失败");
			return;
		}
		toast.success("已解绑");
		void loadAccounts();
	};

	const deleteAccount = async () => {
		setDeleteError(null);
		if (hasPassword && !deletePassword) {
			setDeleteError("请输入当前密码以确认注销");
			return;
		}
		setDeleting(true);
		const { error } = await authClient.deleteUser({
			password: deletePassword || undefined,
		});
		setDeleting(false);
		if (error) {
			setDeleteError(error.message || "注销失败");
			return;
		}
		toast.success("账号已注销");
		window.location.replace("/login");
	};

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow="个人中心 · 账号"
				title="账号安全"
				description="密码、登录方式与设备会话集中管理。敏感操作会写入审计，并通知已绑定的邮箱。"
				actions={
					hasPassword ? (
						<StatusPill tone="healthy">密码已设置</StatusPill>
					) : (
						<StatusPill tone="attention">未设置密码</StatusPill>
					)
				}
			/>

			<AccountBody>
				<AccountCard
					title="修改密码"
					description="至少 8 位，建议使用密码管理器生成；修改后其他会话需要重新登录。"
					action={
						<span className="text-muted-foreground flex items-center gap-1.5 text-[11.5px]">
							<Lock className="size-3.5" />
							{hasPassword ? "当前账号支持密码登录" : "当前账号使用第三方登录"}
						</span>
					}
				>
					<div className="acct-grid">
						<div className="acct-field-full space-y-1.5">
							<Label htmlFor="pwd-current">当前密码</Label>
							<Input
								id="pwd-current"
								type="password"
								autoComplete="current-password"
								value={currentPassword}
								onChange={(event) => setCurrentPassword(event.target.value)}
								placeholder="输入当前密码"
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="pwd-new">新密码</Label>
							<Input
								id="pwd-new"
								type="password"
								autoComplete="new-password"
								value={newPassword}
								onChange={(event) => setNewPassword(event.target.value)}
								placeholder="至少 8 位"
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="pwd-confirm">确认新密码</Label>
							<Input
								id="pwd-confirm"
								type="password"
								autoComplete="new-password"
								value={confirmPassword}
								onChange={(event) => setConfirmPassword(event.target.value)}
								placeholder="再次输入"
							/>
						</div>
					</div>
					{passwordError ? (
						<div className="mt-3">
							<FormError message={passwordError} />
						</div>
					) : null}
					<div className="acct-actions">
						<Button onClick={updatePassword} disabled={changingPassword}>
							<ShieldCheck />
							{changingPassword ? "更新中…" : "更新密码"}
						</Button>
					</div>
				</AccountCard>

				<AccountCard
					title="登录方式"
					description="建议至少保留两种可用方式，避免单一凭据失效后无法恢复。"
				>
					{accounts === null ? (
						<div className="text-muted-foreground py-3 text-[12px]">
							正在读取…
						</div>
					) : (
						<>
							<AccountRow
								icon={<Lock className="size-4" />}
								title="邮箱密码"
								subtitle={`${user.email} · 可在上方「修改密码」中更新`}
								badge={
									hasPassword ? (
										<StatusPill tone="healthy">已启用</StatusPill>
									) : (
										<StatusPill tone="neutral">未设置</StatusPill>
									)
								}
							/>
							<AccountRow
								icon={<GitHubIcon className="size-4" />}
								title="GitHub"
								subtitle="用于开发者工具与社区身份登录"
								badge={
									providerIds.has("github") ? (
										<StatusPill tone="healthy">已绑定</StatusPill>
									) : (
										<StatusPill tone="neutral">未绑定</StatusPill>
									)
								}
								action={
									providerIds.has("github") ? (
										<Button
											variant="ghost"
											size="sm"
											disabled={pendingAccount !== null}
											onClick={() => {
												const account = (accounts ?? []).find(
													(row) => row.providerId === "github",
												);
												if (account) void disconnectAccount(account);
											}}
										>
											解绑
										</Button>
									) : (
										<Button
											variant="outline"
											size="sm"
											disabled={pendingAccount !== null}
											onClick={() => connectProvider("github")}
										>
											绑定
										</Button>
									)
								}
							/>
							<AccountRow
								icon={<Cloud className="size-4" />}
								title="Google"
								subtitle="绑定后可使用 Google 账号快速登录"
								badge={
									providerIds.has("google") ? (
										<StatusPill tone="healthy">已绑定</StatusPill>
									) : (
										<StatusPill tone="neutral">未绑定</StatusPill>
									)
								}
								action={
									providerIds.has("google") ? (
										<Button
											variant="ghost"
											size="sm"
											disabled={pendingAccount !== null}
											onClick={() => {
												const account = (accounts ?? []).find(
													(row) => row.providerId === "google",
												);
												if (account) void disconnectAccount(account);
											}}
										>
											解绑
										</Button>
									) : (
										<Button
											variant="outline"
											size="sm"
											disabled={pendingAccount !== null}
											onClick={() => connectProvider("google")}
										>
											绑定
										</Button>
									)
								}
							/>
							<AccountRow
								icon={<ShieldCheck className="size-4" />}
								title="通行密钥"
								subtitle="支持 Touch ID / Windows Hello 无密码登录"
								badge={<StatusPill tone="neutral">规划</StatusPill>}
								action={
									<Button variant="ghost" size="sm" disabled>
										即将支持
									</Button>
								}
							/>
						</>
					)}
				</AccountCard>

				<AccountCard
					title="登录会话"
					description="Web 控制台与客户端共用会话；撤销后最长 5 分钟内全部失效。"
					action={
						<Button
							variant="outline"
							size="sm"
							disabled={otherSessions.length === 0}
							onClick={revokeOthers}
						>
							退出其他会话
						</Button>
					}
				>
					{sessions === null ? (
						<div className="text-muted-foreground py-3 text-[12px]">
							正在读取…
						</div>
					) : sessionRows.length === 0 ? (
						<div className="text-muted-foreground py-3 text-[12px]">
							没有活动会话。
						</div>
					) : (
						sessionRows.map((row) => {
							const current = row.token === currentToken;
							return (
								<AccountRow
									key={row.id}
									icon={<SessionIcon userAgent={row.userAgent} />}
									title={describeAgent(row.userAgent)}
									subtitle={`${row.ipAddress || "本机"} · 活跃于 ${relativeTime(
										t,
										new Date(row.updatedAt).getTime(),
									)} · 创建于 ${formatDay(row.createdAt)}`}
									badge={
										current ? (
											<StatusPill tone="healthy">当前设备</StatusPill>
										) : undefined
									}
									action={
										current ? undefined : (
											<Button
												variant="ghost"
												size="sm"
												disabled={revokingId !== null}
												onClick={() => revoke(row)}
											>
												撤销
											</Button>
										)
									}
								/>
							);
						})
					)}
				</AccountCard>

				<AccountCard
					title="危险区域"
					description="注销会停用个人令牌、撤销全部会话，并删除账号数据。"
					danger
				>
					<div className="acct-actions acct-actions-split">
						<span className="text-muted-foreground text-[11.5px]">
							此操作不可从界面直接恢复。
						</span>
						<Button variant="destructive" onClick={() => setDeleteOpen(true)}>
							<Trash2 />
							注销账号
						</Button>
					</div>
				</AccountCard>
			</AccountBody>

			<Modal
				open={deleteOpen}
				onClose={() => setDeleteOpen(false)}
				title="注销账号"
				description="账号将立即删除，个人 MCP 令牌与全部会话同时失效。此操作不可撤销。"
				footer={
					<>
						<Button variant="ghost" onClick={() => setDeleteOpen(false)}>
							取消
						</Button>
						<Button
							variant="destructive"
							disabled={deleting}
							onClick={deleteAccount}
						>
							<AlertTriangle />
							{deleting ? "注销中…" : "确认注销"}
						</Button>
					</>
				}
			>
				{hasPassword ? (
					<div className="space-y-1.5">
						<Label htmlFor="delete-password">当前密码</Label>
						<Input
							id="delete-password"
							type="password"
							autoComplete="current-password"
							value={deletePassword}
							onChange={(event) => setDeletePassword(event.target.value)}
							placeholder="输入当前密码以确认"
						/>
					</div>
				) : (
					<p className="text-muted-foreground text-[12px]">
						当前账号未设置密码，确认后直接注销。
					</p>
				)}
				{deleteError ? <FormError message={deleteError} /> : null}
			</Modal>
		</div>
	);
}
