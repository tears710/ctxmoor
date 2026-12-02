import { Button } from "@open-workbench/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@open-workbench/ui/components/card";
import { Skeleton } from "@open-workbench/ui/components/skeleton";
import { cn } from "@open-workbench/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { CheckIcon, Link2Icon, MailIcon, ShieldCheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { GitHubIcon, GoogleIcon } from "@/components/brand-icons";
import { authClient } from "@/lib/auth-client";

export const Route = createFileRoute("/_auth/settings")({
	validateSearch: (search: Record<string, unknown>): { error?: string } => ({
		error: typeof search.error === "string" ? search.error : undefined,
	}),
	component: SettingsComponent,
});

type SocialProvider = "github" | "google";

type LinkedAccount = {
	id: string;
	providerId: string;
	accountId: string;
	createdAt?: string | Date;
};

const socialProviders: Array<{
	id: SocialProvider;
	name: string;
	description: string;
	icon: ReactNode;
}> = [
	{
		id: "github",
		name: "GitHub",
		description: "Use your GitHub account to sign in and link your profile.",
		icon: <GitHubIcon className="size-5" />,
	},
	{
		id: "google",
		name: "Google",
		description: "Use your Google account to sign in and link your profile.",
		icon: <GoogleIcon className="size-5" />,
	},
];

function absoluteURL(path: string) {
	return new URL(path, window.location.origin).toString();
}

function SettingsComponent() {
	const { session } = Route.useRouteContext();
	const { error: oauthError } = Route.useSearch();
	const errorShown = useRef(false);
	const [accounts, setAccounts] = useState<LinkedAccount[] | null>(null);
	const [pending, setPending] = useState<string | null>(null);

	const loadAccounts = useCallback(async () => {
		const { data, error } = await authClient.listAccounts();
		if (error) {
			toast.error(error.message || "Failed to load connected accounts");
			setAccounts([]);
			return;
		}
		setAccounts(data ?? []);
	}, []);

	useEffect(() => {
		void loadAccounts();
	}, [loadAccounts]);

	useEffect(() => {
		if (!oauthError || errorShown.current) return;
		errorShown.current = true;
		let message = oauthError;
		try {
			message = decodeURIComponent(oauthError);
		} catch {
			// Keep the raw provider error when it is not URI-encoded.
		}
		toast.error(message);
	}, [oauthError]);

	async function handleConnect(provider: SocialProvider) {
		setPending(`connect:${provider}`);
		try {
			const { error } = await authClient.linkSocial({
				provider,
				callbackURL: absoluteURL("/settings"),
				errorCallbackURL: absoluteURL("/settings"),
			});
			if (error) {
				toast.error(error.message || `Failed to connect ${provider}`);
				setPending(null);
			}
		} catch (error) {
			toast.error(
				error instanceof Error
					? error.message
					: `Failed to connect ${provider}`,
			);
			setPending(null);
		}
	}

	async function handleDisconnect(account: LinkedAccount, name: string) {
		if (accounts && accounts.length <= 1) {
			toast.error("Keep at least one sign-in method connected");
			return;
		}
		if (!window.confirm(`Disconnect ${name} from your account?`)) return;
		setPending(`disconnect:${account.id}`);
		try {
			const { error } = await authClient.unlinkAccount({
				accountId: account.id,
			});
			if (error) {
				toast.error(error.message || `Failed to disconnect ${name}`);
				return;
			}
			toast.success(`${name} disconnected`);
			await loadAccounts();
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : `Failed to disconnect ${name}`,
			);
		} finally {
			setPending(null);
		}
	}

	const credentialAccount = accounts?.find(
		(account) => account.providerId === "credential",
	);
	const canDisconnect = (accounts?.length ?? 0) > 1;
	const connectedMethods = accounts?.length ?? 0;

	return (
		<div className="mx-auto w-full max-w-3xl px-4 py-10">
			<div className="mb-8 space-y-2">
				<p className="text-muted-foreground text-[10px] tracking-[0.2em] uppercase">
					Account settings
				</p>
				<h1 className="font-heading text-3xl font-semibold tracking-tight">
					Connected accounts
				</h1>
				<p className="text-muted-foreground max-w-2xl text-sm/relaxed">
					Manage the sign-in methods linked to your account. Keep at least one
					method connected so you don&apos;t lose access.
				</p>
			</div>

			<div className="glass-panel mb-4 flex items-center gap-4 rounded-2xl p-4">
				<div className="accent-gradient grid size-11 shrink-0 place-items-center rounded-2xl text-sm font-semibold text-white shadow-lg">
					{session.data?.user.name?.trim().charAt(0).toUpperCase() || "U"}
				</div>
				<div className="min-w-0 flex-1">
					<p className="truncate text-sm font-medium">
						{session.data?.user.name ?? "Workbench user"}
					</p>
					<p className="text-muted-foreground truncate text-[11px]">
						{session.data?.user.email ?? "No email on session"}
					</p>
				</div>
				<span className="border-border/60 bg-card/40 text-muted-foreground rounded-full border px-2.5 py-1 text-[10px]">
					{accounts === null
						? "Loading"
						: `${connectedMethods} method${connectedMethods === 1 ? "" : "s"}`}
				</span>
			</div>

			<Card>
				<CardHeader>
					<CardTitle>Sign-in methods</CardTitle>
					<CardDescription>
						Connect GitHub or Google to sign in without a password.
					</CardDescription>
				</CardHeader>
				<CardContent className="grid gap-3">
					{accounts === null
						? socialProviders.map((provider) => (
								<Skeleton
									key={provider.id}
									className="h-[84px] w-full rounded-2xl"
								/>
							))
						: socialProviders.map((provider) => {
								const account = accounts.find(
									(candidate) => candidate.providerId === provider.id,
								);
								const isPending =
									pending === `connect:${provider.id}` ||
									(account ? pending === `disconnect:${account.id}` : false);
								return (
									<div
										key={provider.id}
										className="glass-row flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
									>
										<div className="flex items-start gap-3">
											<div className="border-border/60 bg-card/40 grid size-10 shrink-0 place-items-center rounded-xl border shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]">
												{provider.icon}
											</div>
											<div className="space-y-1">
												<div className="flex flex-wrap items-center gap-2">
													<p className="text-sm font-medium">{provider.name}</p>
													<StatusBadge connected={Boolean(account)} />
												</div>
												<p className="text-muted-foreground text-xs">
													{provider.description}
												</p>
											</div>
										</div>
										{account ? (
											<Button
												variant="outline"
												size="sm"
												disabled={isPending || !canDisconnect}
												title={
													canDisconnect
														? undefined
														: "Keep at least one sign-in method connected"
												}
												onClick={() =>
													void handleDisconnect(account, provider.name)
												}
											>
												{isPending ? "Disconnecting…" : "Disconnect"}
											</Button>
										) : (
											<Button
												size="sm"
												disabled={isPending}
												onClick={() => void handleConnect(provider.id)}
											>
												<Link2Icon />
												{isPending ? "Redirecting…" : "Connect"}
											</Button>
										)}
									</div>
								);
							})}

					<div className="glass-row rounded-2xl p-4">
						<div className="flex items-start gap-3">
							<div className="border-border/60 bg-card/40 grid size-10 shrink-0 place-items-center rounded-xl border shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]">
								<MailIcon className="size-5" />
							</div>
							<div className="space-y-1">
								<div className="flex flex-wrap items-center gap-2">
									<p className="text-sm font-medium">Email &amp; password</p>
									<StatusBadge connected={Boolean(credentialAccount)} />
								</div>
								<p className="text-muted-foreground text-xs">
									{credentialAccount
										? `Signing in as ${session.data?.user.email ?? "your email"}`
										: "This account uses social sign-in only."}
								</p>
							</div>
						</div>
					</div>
				</CardContent>
			</Card>

			<p className="glass-row text-muted-foreground mt-4 flex items-start gap-2 rounded-xl p-3 text-[11px]">
				<ShieldCheckIcon className="mt-0.5 size-4 shrink-0" />
				OAuth tokens are stored server-side. Disconnecting a provider revokes
				its link from this app but does not delete your account with that
				provider.
			</p>
		</div>
	);
}

function StatusBadge({ connected }: { connected: boolean }) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-medium tracking-[0.1em] uppercase",
				connected
					? "border-emerald-400/25 bg-emerald-400/10 text-emerald-600 dark:text-emerald-300"
					: "border-border/70 bg-card/30 text-muted-foreground",
			)}
		>
			{connected ? <CheckIcon className="size-2.5" /> : null}
			{connected ? "Connected" : "Not connected"}
		</span>
	);
}
