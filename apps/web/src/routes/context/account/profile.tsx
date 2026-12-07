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
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/account/profile")({
	component: ProfileScreen,
});

const LOCAL_ZH = {
	eyebrow: "个人中心 · 账号",
	title: "个人资料",
	description:
		"身份来自统一账号；姓名与邮箱会出现在审计、审批与协作记录中。个人令牌在左侧「MCP 令牌」分栏。",
	exportData: "导出数据",
	saving: "保存中…",
	saveChanges: "保存修改",
	providerCredential: "邮箱密码",
	sessionError: "无法读取当前会话，请刷新页面重新登录。",
	roleAdmin: "管理员",
	roleMember: "成员",
	errNameEmpty: "姓名不能为空",
	errSave: "保存失败",
	savedProfile: "个人资料已保存",
	exported: "已导出个人资料与登录方式（JSON）",
	bindFailed: "绑定 {provider} 失败",
	keepOneMethod: "至少保留一种登录方式",
	unlinkConfirm: "解绑 {label}？解绑后需要重新授权才能登录。",
	unlinkFailed: "解绑 {label} 失败",
	unlinked: "{label} 已解绑",
	errImageUrl: "请输入图片地址",
	avatarFailed: "头像更新失败",
	avatarUpdated: "头像已更新",
	basicTitle: "基本信息",
	basicDesc: "邮箱用于登录与审批通知；修改邮箱需要重新验证。",
	verified: "已验证",
	unverified: "未验证",
	joinedAt: "{email} · 加入于 {date}",
	removeAvatar: "移除头像",
	changeAvatar: "更换头像",
	avatarRemoved: "已移除头像",
	fieldName: "姓名",
	namePlaceholder: "用于审计与协作署名",
	fieldEmail: "邮箱",
	fieldJoined: "加入时间",
	fieldUpdated: "最近更新",
	discard: "放弃修改",
	loginTitle: "登录方式",
	loginDesc:
		"统一账号、GitHub 与 Google 绑定后，Agent 调用会携带可追溯的主体信息。",
	loading: "正在读取…",
	credentialSubtitle: "{email} · 可在「账号安全」中修改",
	enabled: "已启用",
	notSet: "未设置",
	githubSubtitle: "用于开发者工具与社区身份登录",
	googleSubtitle: "绑定后可使用 Google 账号快速登录",
	bound: "已绑定",
	notBound: "未绑定",
	unlink: "解绑",
	bind: "绑定",
	enterpriseTitle: "企业身份与 IM 工号",
	enterpriseSubtitle: "由组织统一管理；M1 尚未接入组织目录，暂不可绑定",
	planned: "规划",
	comingSoon: "即将支持",
	passkeyTitle: "通行密钥",
	passkeySubtitle: "Touch ID / Windows Hello 无密码登录",
	avatarTitle: "更换头像",
	avatarDesc:
		"填写一张公开可访问的图片地址；控制台不代理上传，也不会存储图片内容。",
	cancel: "取消",
	saveAvatar: "保存头像",
	imageUrl: "图片地址",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Account · profile",
	title: "Profile",
	description:
		"Identity comes from the unified account; your name and email appear in audit, approval and collaboration records. Personal tokens live under “MCP tokens” on the left.",
	exportData: "Export data",
	saving: "Saving…",
	saveChanges: "Save changes",
	providerCredential: "Email & password",
	sessionError:
		"Cannot read the current session; refresh the page to sign in again.",
	roleAdmin: "Admin",
	roleMember: "Member",
	errNameEmpty: "Name cannot be empty",
	errSave: "Save failed",
	savedProfile: "Profile saved",
	exported: "Exported profile and sign-in methods (JSON)",
	bindFailed: "Failed to link {provider}",
	keepOneMethod: "Keep at least one sign-in method",
	unlinkConfirm: "Unlink {label}? You must authorize again to sign in.",
	unlinkFailed: "Failed to unlink {label}",
	unlinked: "{label} unlinked",
	errImageUrl: "Please enter an image URL",
	avatarFailed: "Failed to update avatar",
	avatarUpdated: "Avatar updated",
	basicTitle: "Basic info",
	basicDesc:
		"Email is used for sign-in and approval notifications; changing it requires re-verification.",
	verified: "Verified",
	unverified: "Unverified",
	joinedAt: "{email} · joined {date}",
	removeAvatar: "Remove avatar",
	changeAvatar: "Change avatar",
	avatarRemoved: "Avatar removed",
	fieldName: "Name",
	namePlaceholder: "Used for audit and collaboration attribution",
	fieldEmail: "Email",
	fieldJoined: "Joined",
	fieldUpdated: "Last updated",
	discard: "Discard changes",
	loginTitle: "Sign-in methods",
	loginDesc:
		"Once the unified account, GitHub and Google are linked, Agent calls carry a traceable subject.",
	loading: "Loading…",
	credentialSubtitle: "{email} · change it under Account security",
	enabled: "Enabled",
	notSet: "Not set",
	githubSubtitle: "For developer tools and community identity sign-in",
	googleSubtitle: "Sign in quickly with a linked Google account",
	bound: "Linked",
	notBound: "Not linked",
	unlink: "Unlink",
	bind: "Link",
	enterpriseTitle: "Enterprise identity & IM employee ID",
	enterpriseSubtitle:
		"Managed by the organization; M1 does not connect an org directory yet, so linking is unavailable",
	planned: "Planned",
	comingSoon: "Coming soon",
	passkeyTitle: "Passkeys",
	passkeySubtitle: "Passwordless sign-in with Touch ID / Windows Hello",
	avatarTitle: "Change avatar",
	avatarDesc:
		"Enter a publicly accessible image URL; the console does not proxy uploads or store image content.",
	cancel: "Cancel",
	saveAvatar: "Save avatar",
	imageUrl: "Image URL",
};

type LinkedAccount = {
	id: string;
	providerId: string;
	accountId: string;
	createdAt?: string | Date;
};

const PROVIDER_META: Record<string, { label: string; icon: React.ReactNode }> =
	{
		credential: { label: "", icon: <Mail className="size-4" /> },
		github: { label: "GitHub", icon: <GitHubIcon className="size-4" /> },
		google: { label: "Google", icon: <GoogleIcon className="size-4" /> },
	};

function ProfileScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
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
				{t("sessionError")}
			</div>
		);
	}

	const role =
		(user as { role?: string }).role === "admin"
			? t("roleAdmin")
			: t("roleMember");
	const linkedAccounts = accounts ?? [];
	const providerIds = new Set(
		linkedAccounts.map((account) => account.providerId),
	);
	const accountCount = linkedAccounts.length;

	const saveName = async () => {
		const next = name.trim();
		if (!next) {
			toast.error(t("errNameEmpty"));
			return;
		}
		if (next === savedName) return;
		setSaving(true);
		const { error } = await authClient.updateUser({ name: next });
		setSaving(false);
		if (error) {
			toast.error(error.message || t("errSave"));
			return;
		}
		setSavedName(next);
		toast.success(t("savedProfile"));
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
		toast.success(t("exported"));
	};

	const connectProvider = async (provider: "github" | "google") => {
		setPendingAccount(`connect:${provider}`);
		const { error } = await authClient.linkSocial({
			provider,
			callbackURL: window.location.href,
			errorCallbackURL: window.location.href,
		});
		if (error) {
			toast.error(error.message || t("bindFailed", { provider }));
			setPendingAccount(null);
		}
	};

	const disconnectAccount = async (account: LinkedAccount) => {
		const meta = PROVIDER_META[account.providerId];
		if (!meta) return;
		const label = meta.label || t("providerCredential");
		if (accountCount <= 1) {
			toast.error(t("keepOneMethod"));
			return;
		}
		if (!window.confirm(t("unlinkConfirm", { label }))) {
			return;
		}
		setPendingAccount(`disconnect:${account.id}`);
		const { error } = await authClient.unlinkAccount({
			accountId: account.id,
		});
		setPendingAccount(null);
		if (error) {
			toast.error(error.message || t("unlinkFailed", { label }));
			return;
		}
		toast.success(t("unlinked", { label }));
		await loadAccounts();
	};

	const saveAvatar = async () => {
		const next = avatarUrl.trim();
		if (!next) {
			toast.error(t("errImageUrl"));
			return;
		}
		setAvatarSaving(true);
		const { error } = await authClient.updateUser({ image: next });
		setAvatarSaving(false);
		if (error) {
			toast.error(error.message || t("avatarFailed"));
			return;
		}
		toast.success(t("avatarUpdated"));
		setAvatarImage(next);
		setAvatarOpen(false);
	};

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<>
						<Button variant="outline" onClick={exportProfile}>
							<Download />
							{t("exportData")}
						</Button>
						<Button
							onClick={saveName}
							disabled={saving || name.trim() === savedName}
						>
							<Save />
							{saving ? t("saving") : t("saveChanges")}
						</Button>
					</>
				}
			/>

			<AccountBody>
				<AccountCard
					title={t("basicTitle")}
					description={t("basicDesc")}
					action={
						user.emailVerified ? (
							<StatusPill tone="healthy">{t("verified")}</StatusPill>
						) : (
							<StatusPill tone="attention">{t("unverified")}</StatusPill>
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
								{t("joinedAt", {
									email: user.email,
									date: formatDay(user.createdAt),
								})}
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
											toast.success(t("avatarRemoved"));
										}
									}}
								>
									{t("removeAvatar")}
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
								{t("changeAvatar")}
							</Button>
						</div>
					</div>

					<div className="acct-grid mt-3.5">
						<div className="space-y-1.5">
							<Label htmlFor="profile-name">{t("fieldName")}</Label>
							<Input
								id="profile-name"
								value={name}
								onChange={(event) => setName(event.target.value)}
								placeholder={t("namePlaceholder")}
								maxLength={60}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="profile-email">{t("fieldEmail")}</Label>
							<Input id="profile-email" value={user.email} readOnly disabled />
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="profile-created">{t("fieldJoined")}</Label>
							<Input
								id="profile-created"
								value={formatDay(user.createdAt)}
								readOnly
								disabled
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="profile-updated">{t("fieldUpdated")}</Label>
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
							{t("discard")}
						</Button>
						<Button
							onClick={saveName}
							disabled={saving || name.trim() === savedName}
						>
							<Save />
							{saving ? t("saving") : t("saveChanges")}
						</Button>
					</div>
				</AccountCard>

				<AccountCard title={t("loginTitle")} description={t("loginDesc")}>
					{accounts === null ? (
						<div className="text-muted-foreground py-3 text-[12px]">
							{t("loading")}
						</div>
					) : (
						<>
							<AccountRow
								icon={<Mail className="size-4" />}
								title={t("providerCredential")}
								subtitle={t("credentialSubtitle", { email: user.email })}
								badge={
									providerIds.has("credential") ? (
										<StatusPill tone="healthy">{t("enabled")}</StatusPill>
									) : (
										<StatusPill tone="neutral">{t("notSet")}</StatusPill>
									)
								}
							/>
							<AccountRow
								icon={<GitHubIcon className="size-4" />}
								title="GitHub"
								subtitle={t("githubSubtitle")}
								badge={
									providerIds.has("github") ? (
										<StatusPill tone="healthy">{t("bound")}</StatusPill>
									) : (
										<StatusPill tone="neutral">{t("notBound")}</StatusPill>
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
											{t("unlink")}
										</Button>
									) : (
										<Button
											variant="outline"
											size="sm"
											disabled={pendingAccount !== null}
											onClick={() => connectProvider("github")}
										>
											{t("bind")}
										</Button>
									)
								}
							/>
							<AccountRow
								icon={<GoogleIcon className="size-4" />}
								title="Google"
								subtitle={t("googleSubtitle")}
								badge={
									providerIds.has("google") ? (
										<StatusPill tone="healthy">{t("bound")}</StatusPill>
									) : (
										<StatusPill tone="neutral">{t("notBound")}</StatusPill>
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
											{t("unlink")}
										</Button>
									) : (
										<Button
											variant="outline"
											size="sm"
											disabled={pendingAccount !== null}
											onClick={() => connectProvider("google")}
										>
											{t("bind")}
										</Button>
									)
								}
							/>
							<AccountRow
								icon={<UserRound className="size-4" />}
								title={t("enterpriseTitle")}
								subtitle={t("enterpriseSubtitle")}
								badge={<StatusPill tone="neutral">{t("planned")}</StatusPill>}
								action={
									<Button variant="ghost" size="sm" disabled>
										{t("comingSoon")}
									</Button>
								}
							/>
							<AccountRow
								icon={<KeyRound className="size-4" />}
								title={t("passkeyTitle")}
								subtitle={t("passkeySubtitle")}
								badge={<StatusPill tone="neutral">{t("planned")}</StatusPill>}
								action={
									<Button variant="ghost" size="sm" disabled>
										{t("comingSoon")}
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
				title={t("avatarTitle")}
				description={t("avatarDesc")}
				footer={
					<>
						<Button variant="ghost" onClick={() => setAvatarOpen(false)}>
							{t("cancel")}
						</Button>
						<Button onClick={saveAvatar} disabled={avatarSaving}>
							{avatarSaving ? t("saving") : t("saveAvatar")}
						</Button>
					</>
				}
			>
				<div className="space-y-1.5">
					<Label htmlFor="avatar-url">{t("imageUrl")}</Label>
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
