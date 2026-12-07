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
import { type TranslateFn, useT } from "@/lib/i18n";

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

function describeAgent(
	userAgent: string | null | undefined,
	t: TranslateFn,
): string {
	if (!userAgent) return t("console.security.unknownClient");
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
						: t("console.security.unknownSystem");
	const browser = /Edg\//.test(userAgent)
		? "Edge"
		: /Chrome\//.test(userAgent)
			? "Chrome"
			: /Safari\//.test(userAgent)
				? "Safari"
				: /Firefox\//.test(userAgent)
					? "Firefox"
					: t("console.security.client");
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
				{t("console.security.sessionError")}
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
			setPasswordError(t("console.security.errCurrentPassword"));
			return;
		}
		if (newPassword.length < 8) {
			setPasswordError(t("console.security.errNewMin"));
			return;
		}
		if (newPassword !== confirmPassword) {
			setPasswordError(t("console.security.errMismatch"));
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
			setPasswordError(error.message || t("console.security.errPwdFailed"));
			return;
		}
		setCurrentPassword("");
		setNewPassword("");
		setConfirmPassword("");
		toast.success(t("console.security.pwdUpdated"));
		void loadSessions();
	};

	const revoke = async (row: SessionRow) => {
		setRevokingId(row.id);
		const { error } = await authClient.revokeSession({ token: row.token });
		setRevokingId(null);
		if (error) {
			toast.error(error.message || t("console.security.errRevokeSession"));
			return;
		}
		toast.success(t("console.security.sessionRevoked"));
		void loadSessions();
	};

	const revokeOthers = async () => {
		const { error } = await authClient.revokeOtherSessions();
		if (error) {
			toast.error(error.message || t("console.security.errRevokeOthers"));
			return;
		}
		toast.success(t("console.security.othersRevoked"));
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
			toast.error(
				error.message || t("console.security.bindFailed", { provider }),
			);
			setPendingAccount(null);
		}
	};

	const disconnectAccount = async (account: LinkedAccount) => {
		if ((accounts?.length ?? 0) <= 1) {
			toast.error(t("console.security.keepOneMethod"));
			return;
		}
		setPendingAccount(`disconnect:${account.id}`);
		const { error } = await authClient.unlinkAccount({
			accountId: account.id,
		});
		setPendingAccount(null);
		if (error) {
			toast.error(error.message || t("console.security.unlinkFailed"));
			return;
		}
		toast.success(t("console.security.unlinked"));
		void loadAccounts();
	};

	const deleteAccount = async () => {
		setDeleteError(null);
		if (hasPassword && !deletePassword) {
			setDeleteError(t("console.security.errDeletePassword"));
			return;
		}
		setDeleting(true);
		const { error } = await authClient.deleteUser({
			password: deletePassword || undefined,
		});
		setDeleting(false);
		if (error) {
			setDeleteError(error.message || t("console.security.errDeleteFailed"));
			return;
		}
		toast.success(t("console.security.accountDeleted"));
		window.location.replace("/login");
	};

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow={t("console.security.eyebrow")}
				title={t("console.security.title")}
				description={t("console.security.description")}
				actions={
					hasPassword ? (
						<StatusPill tone="healthy">
							{t("console.security.passwordSet")}
						</StatusPill>
					) : (
						<StatusPill tone="attention">
							{t("console.security.passwordUnset")}
						</StatusPill>
					)
				}
			/>

			<AccountBody>
				<AccountCard
					title={t("console.security.changePwdTitle")}
					description={t("console.security.changePwdDesc")}
					action={
						<span className="text-muted-foreground flex items-center gap-1.5 text-[11.5px]">
							<Lock className="size-3.5" />
							{hasPassword
								? t("console.security.pwdSupported")
								: t("console.security.pwdThirdParty")}
						</span>
					}
				>
					<div className="acct-grid">
						<div className="acct-field-full space-y-1.5">
							<Label htmlFor="pwd-current">
								{t("console.security.fieldCurrent")}
							</Label>
							<Input
								id="pwd-current"
								type="password"
								autoComplete="current-password"
								value={currentPassword}
								onChange={(event) => setCurrentPassword(event.target.value)}
								placeholder={t("console.security.currentPlaceholder")}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="pwd-new">{t("console.security.fieldNew")}</Label>
							<Input
								id="pwd-new"
								type="password"
								autoComplete="new-password"
								value={newPassword}
								onChange={(event) => setNewPassword(event.target.value)}
								placeholder={t("console.security.newPlaceholder")}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="pwd-confirm">
								{t("console.security.fieldConfirm")}
							</Label>
							<Input
								id="pwd-confirm"
								type="password"
								autoComplete="new-password"
								value={confirmPassword}
								onChange={(event) => setConfirmPassword(event.target.value)}
								placeholder={t("console.security.confirmPlaceholder")}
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
							{changingPassword
								? t("console.security.updating")
								: t("console.security.updatePwd")}
						</Button>
					</div>
				</AccountCard>

				<AccountCard
					title={t("console.security.loginTitle")}
					description={t("console.security.loginDesc")}
				>
					{accounts === null ? (
						<div className="text-muted-foreground py-3 text-[12px]">
							{t("console.security.loading")}
						</div>
					) : (
						<>
							<AccountRow
								icon={<Lock className="size-4" />}
								title={t("console.security.providerCredential")}
								subtitle={t("console.security.credentialSubtitle", {
									email: user.email,
								})}
								badge={
									hasPassword ? (
										<StatusPill tone="healthy">
											{t("console.security.enabled")}
										</StatusPill>
									) : (
										<StatusPill tone="neutral">
											{t("console.security.notSet")}
										</StatusPill>
									)
								}
							/>
							<AccountRow
								icon={<GitHubIcon className="size-4" />}
								title="GitHub"
								subtitle={t("console.security.githubSubtitle")}
								badge={
									providerIds.has("github") ? (
										<StatusPill tone="healthy">
											{t("console.security.bound")}
										</StatusPill>
									) : (
										<StatusPill tone="neutral">
											{t("console.security.notBound")}
										</StatusPill>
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
											{t("console.security.unlink")}
										</Button>
									) : (
										<Button
											variant="outline"
											size="sm"
											disabled={pendingAccount !== null}
											onClick={() => connectProvider("github")}
										>
											{t("console.security.bind")}
										</Button>
									)
								}
							/>
							<AccountRow
								icon={<Cloud className="size-4" />}
								title="Google"
								subtitle={t("console.security.googleSubtitle")}
								badge={
									providerIds.has("google") ? (
										<StatusPill tone="healthy">
											{t("console.security.bound")}
										</StatusPill>
									) : (
										<StatusPill tone="neutral">
											{t("console.security.notBound")}
										</StatusPill>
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
											{t("console.security.unlink")}
										</Button>
									) : (
										<Button
											variant="outline"
											size="sm"
											disabled={pendingAccount !== null}
											onClick={() => connectProvider("google")}
										>
											{t("console.security.bind")}
										</Button>
									)
								}
							/>
							<AccountRow
								icon={<ShieldCheck className="size-4" />}
								title={t("console.security.passkeyTitle")}
								subtitle={t("console.security.passkeySubtitle")}
								badge={
									<StatusPill tone="neutral">
										{t("console.security.planned")}
									</StatusPill>
								}
								action={
									<Button variant="ghost" size="sm" disabled>
										{t("console.security.comingSoon")}
									</Button>
								}
							/>
						</>
					)}
				</AccountCard>

				<AccountCard
					title={t("console.security.sessionsTitle")}
					description={t("console.security.sessionsDesc")}
					action={
						<Button
							variant="outline"
							size="sm"
							disabled={otherSessions.length === 0}
							onClick={revokeOthers}
						>
							{t("console.security.signOutOthers")}
						</Button>
					}
				>
					{sessions === null ? (
						<div className="text-muted-foreground py-3 text-[12px]">
							{t("console.security.loading")}
						</div>
					) : sessionRows.length === 0 ? (
						<div className="text-muted-foreground py-3 text-[12px]">
							{t("console.security.noSessions")}
						</div>
					) : (
						sessionRows.map((row) => {
							const current = row.token === currentToken;
							return (
								<AccountRow
									key={row.id}
									icon={<SessionIcon userAgent={row.userAgent} />}
									title={describeAgent(row.userAgent, t)}
									subtitle={t("console.security.sessionMeta", {
										ip: row.ipAddress || t("console.security.local"),
										active: relativeTime(t, new Date(row.updatedAt).getTime()),
										created: formatDay(row.createdAt),
									})}
									badge={
										current ? (
											<StatusPill tone="healthy">
												{t("console.security.currentDevice")}
											</StatusPill>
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
												{t("console.security.revoke")}
											</Button>
										)
									}
								/>
							);
						})
					)}
				</AccountCard>

				<AccountCard
					title={t("console.security.dangerTitle")}
					description={t("console.security.dangerDesc")}
					danger
				>
					<div className="acct-actions acct-actions-split">
						<span className="text-muted-foreground text-[11.5px]">
							{t("console.security.dangerNote")}
						</span>
						<Button variant="destructive" onClick={() => setDeleteOpen(true)}>
							<Trash2 />
							{t("console.security.deleteAccount")}
						</Button>
					</div>
				</AccountCard>
			</AccountBody>

			<Modal
				open={deleteOpen}
				onClose={() => setDeleteOpen(false)}
				title={t("console.security.deleteTitle")}
				description={t("console.security.deleteDesc")}
				footer={
					<>
						<Button variant="ghost" onClick={() => setDeleteOpen(false)}>
							{t("console.security.cancel")}
						</Button>
						<Button
							variant="destructive"
							disabled={deleting}
							onClick={deleteAccount}
						>
							<AlertTriangle />
							{deleting
								? t("console.security.deleting")
								: t("console.security.confirmDelete")}
						</Button>
					</>
				}
			>
				{hasPassword ? (
					<div className="space-y-1.5">
						<Label htmlFor="delete-password">
							{t("console.security.fieldDeletePassword")}
						</Label>
						<Input
							id="delete-password"
							type="password"
							autoComplete="current-password"
							value={deletePassword}
							onChange={(event) => setDeletePassword(event.target.value)}
							placeholder={t("console.security.deletePlaceholder")}
						/>
					</div>
				) : (
					<p className="text-muted-foreground text-[12px]">
						{t("console.security.noPasswordDelete")}
					</p>
				)}
				{deleteError ? <FormError message={deleteError} /> : null}
			</Modal>
		</div>
	);
}
