import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { Label } from "@ctxmoor/ui/components/label";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Download, KeyRound, Mail, Save, UserRound } from "lucide-react";
import type * as React from "react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { GitHubIcon, GoogleIcon } from "@/components/brand-icons";
import {
	AccountBody,
	AccountCard,
	AccountRow,
	formatDay,
} from "@/features/context/account-ui";
import { Modal } from "@/features/context/dialog";
import { PageHeader, ScreenSkeleton } from "@/features/context/ui";
import { initialsOf } from "@/features/context/user-menu";
import { authClient } from "@/lib/auth-client";

export const Route = createFileRoute("/context/account/profile")({
	component: ProfileScreen,
});

type LinkedAccount = {
	id: string;
	providerId: string;
	accountId: string;
	createdAt?: string | Date;
};

const PROVIDER_META: Record<string, { label: string; icon: React.ReactNode }> =
	{
		credential: { label: "邮箱密码", icon: <Mail className="size-4" /> },
		github: { label: "GitHub", icon: <GitHubIcon className="size-4" /> },
		google: { label: "Google", icon: <GoogleIcon className="size-4" /> },
	};

function ProfileScreen() {
	const { data, isPending } = authClient.useSession();
	const user = data?.user;
	const [name, setName] = useState("");
	const [savedName, setSavedName] = useState("");
	const [saving, setSaving] = useState(false);
	const [accounts, setAccounts] = useState<LinkedAccount[] | null>(null);
	const [pendingAccount, setPendingAccount] = useState<string | null>(null);
	const [avatarOpen, setAvatarOpen] = useState(false);
	const [avatarUrl, setAvatarUrl] = useState("");
	const [avatarSaving, setAvatarSaving] = useState(false);
	const [avatarImage, setAvatarImage] = useState<string | null>(null);

	useEffect(() => {
		if (user?.name) {
			setName(user.name);
			setSavedName(user.name);
		}
		setAvatarImage(user?.image ?? null);
	}, [user?.name, user?.image]);

	const loadAccounts = useCallback(async () => {
		const { data: rows, error } = await authClient.listAccounts();
		if (error) {
			setAccounts([]);
			return;
		}
		setAccounts(rows ?? []);
	}, []);

	useEffect(() => {
		void loadAccounts();
	}, [loadAccounts]);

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

	const role = (user as { role?: string }).role === "admin" ? "管理员" : "成员";
	const linkedAccounts = accounts ?? [];
	const providerIds = new Set(
		linkedAccounts.map((account) => account.providerId),
	);
	const accountCount = linkedAccounts.length;

	const saveName = async () => {
		const next = name.trim();
		if (!next) {
			toast.error("姓名不能为空");
			return;
		}
		if (next === savedName) return;
		setSaving(true);
		const { error } = await authClient.updateUser({ name: next });
		setSaving(false);
		if (error) {
			toast.error(error.message || "保存失败");
			return;
		}
		setSavedName(next);
		toast.success("个人资料已保存");
	};

	const exportProfile = () => {
		const payload = {
			exportedAt: new Date().toISOString(),
			user: {
				id: user.id,
				name: savedName,
				email: user.email,
				emailVerified: user.emailVerified,
				createdAt: user.createdAt,
			},
			linkedAccounts: linkedAccounts.map((account) => ({
				providerId: account.providerId,
				createdAt: account.createdAt,
			})),
		};
		const blob = new Blob([JSON.stringify(payload, null, 2)], {
			type: "application/json",
		});
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = "ctxmoor-profile.json";
		anchor.click();
		URL.revokeObjectURL(url);
		toast.success("已导出个人资料与登录方式（JSON）");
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
		const meta = PROVIDER_META[account.providerId];
		if (!meta) return;
		if (accountCount <= 1) {
			toast.error("至少保留一种登录方式");
			return;
		}
		if (!window.confirm(`解绑 ${meta.label}？解绑后需要重新授权才能登录。`)) {
			return;
		}
		setPendingAccount(`disconnect:${account.id}`);
		const { error } = await authClient.unlinkAccount({
			accountId: account.id,
		});
		setPendingAccount(null);
		if (error) {
			toast.error(error.message || `解绑 ${meta.label} 失败`);
			return;
		}
		toast.success(`${meta.label} 已解绑`);
		await loadAccounts();
	};

	const saveAvatar = async () => {
		const next = avatarUrl.trim();
		if (!next) {
			toast.error("请输入图片地址");
			return;
		}
		setAvatarSaving(true);
		const { error } = await authClient.updateUser({ image: next });
		setAvatarSaving(false);
		if (error) {
			toast.error(error.message || "头像更新失败");
			return;
		}
		toast.success("头像已更新");
		setAvatarImage(next);
		setAvatarOpen(false);
	};

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow="个人中心 · 账号"
				title="个人资料"
				description="身份来自统一账号；姓名与邮箱会出现在审计、审批与协作记录中。个人令牌在左侧「MCP 令牌」分栏。"
				actions={
					<>
						<Button variant="outline" onClick={exportProfile}>
							<Download />
							导出数据
						</Button>
						<Button
							onClick={saveName}
							disabled={saving || name.trim() === savedName}
						>
							<Save />
							{saving ? "保存中…" : "保存修改"}
						</Button>
					</>
				}
			/>

			<AccountBody>
				<AccountCard
					title="基本信息"
					description="邮箱用于登录与审批通知；修改邮箱需要重新验证。"
					action={
						user.emailVerified ? (
							<StatusPill tone="healthy">已验证</StatusPill>
						) : (
							<StatusPill tone="attention">未验证</StatusPill>
						)
					}
				>
					<div className="acct-row">
						{avatarImage ? (
							<img
								src={avatarImage}
								alt={user.name}
								className="border-border size-11 flex-none rounded-full border object-cover"
							/>
						) : (
							<span
								className="umenu-avatar"
								style={{ width: 44, height: 44, fontSize: 14 }}
							>
								{initialsOf(user.name, user.email)}
							</span>
						)}
						<div className="acct-row-main">
							<div className="acct-row-title">
								{user.name}
								<StatusPill tone="neutral" dot={false}>
									{role}
								</StatusPill>
							</div>
							<div className="acct-row-sub">
								{user.email} · 加入于 {formatDay(user.createdAt)}
							</div>
						</div>
						<div className="flex items-center gap-1.5">
							{avatarImage ? (
								<Button
									variant="ghost"
									size="sm"
									onClick={async () => {
										const { error } = await authClient.updateUser({
											image: null,
										});
										if (error) toast.error(error.message);
										else {
											setAvatarImage(null);
											toast.success("已移除头像");
										}
									}}
								>
									移除头像
								</Button>
							) : null}
							<Button
								variant="outline"
								size="sm"
								onClick={() => {
									setAvatarUrl(avatarImage ?? "");
									setAvatarOpen(true);
								}}
							>
								更换头像
							</Button>
						</div>
					</div>

					<div className="acct-grid mt-3.5">
						<div className="space-y-1.5">
							<Label htmlFor="profile-name">姓名</Label>
							<Input
								id="profile-name"
								value={name}
								onChange={(event) => setName(event.target.value)}
								placeholder="用于审计与协作署名"
								maxLength={60}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="profile-email">邮箱</Label>
							<Input id="profile-email" value={user.email} readOnly disabled />
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="profile-created">加入时间</Label>
							<Input
								id="profile-created"
								value={formatDay(user.createdAt)}
								readOnly
								disabled
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="profile-updated">最近更新</Label>
							<Input
								id="profile-updated"
								value={formatDay(user.updatedAt)}
								readOnly
								disabled
							/>
						</div>
					</div>

					<div className="acct-actions">
						<Button
							variant="ghost"
							onClick={() => setName(savedName)}
							disabled={name === savedName}
						>
							放弃修改
						</Button>
						<Button
							onClick={saveName}
							disabled={saving || name.trim() === savedName}
						>
							<Save />
							{saving ? "保存中…" : "保存修改"}
						</Button>
					</div>
				</AccountCard>

				<AccountCard
					title="登录方式"
					description="统一账号、GitHub 与 Google 绑定后，Agent 调用会携带可追溯的主体信息。"
				>
					{accounts === null ? (
						<div className="text-muted-foreground py-3 text-[12px]">
							正在读取…
						</div>
					) : (
						<>
							<AccountRow
								icon={<Mail className="size-4" />}
								title="邮箱密码"
								subtitle={`${user.email} · 可在「账号安全」中修改`}
								badge={
									providerIds.has("credential") ? (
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
												const account = linkedAccounts.find(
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
								icon={<GoogleIcon className="size-4" />}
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
												const account = linkedAccounts.find(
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
								icon={<UserRound className="size-4" />}
								title="企业身份与 IM 工号"
								subtitle="由组织统一管理；M1 尚未接入组织目录，暂不可绑定"
								badge={<StatusPill tone="neutral">规划</StatusPill>}
								action={
									<Button variant="ghost" size="sm" disabled>
										即将支持
									</Button>
								}
							/>
							<AccountRow
								icon={<KeyRound className="size-4" />}
								title="通行密钥"
								subtitle="Touch ID / Windows Hello 无密码登录"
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
			</AccountBody>

			<Modal
				open={avatarOpen}
				onClose={() => setAvatarOpen(false)}
				title="更换头像"
				description="填写一张公开可访问的图片地址；控制台不代理上传，也不会存储图片内容。"
				footer={
					<>
						<Button variant="ghost" onClick={() => setAvatarOpen(false)}>
							取消
						</Button>
						<Button onClick={saveAvatar} disabled={avatarSaving}>
							{avatarSaving ? "保存中…" : "保存头像"}
						</Button>
					</>
				}
			>
				<div className="space-y-1.5">
					<Label htmlFor="avatar-url">图片地址</Label>
					<Input
						id="avatar-url"
						value={avatarUrl}
						onChange={(event) => setAvatarUrl(event.target.value)}
						placeholder="https://example.com/avatar.png"
					/>
				</div>
			</Modal>
		</div>
	);
}
