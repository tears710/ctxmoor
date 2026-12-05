import { PROTOCOL_VERSION } from "@ctxmoor/core/protocol";
import { PRODUCT_VERSION } from "@ctxmoor/core/version.generated";
import { Button } from "@ctxmoor/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@ctxmoor/ui/components/card";
import { Input } from "@ctxmoor/ui/components/input";
import { Skeleton } from "@ctxmoor/ui/components/skeleton";
import { cn } from "@ctxmoor/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
	CheckIcon,
	InfoIcon,
	Link2Icon,
	MailIcon,
	MessageSquareIcon,
	PaletteIcon,
	RefreshCwIcon,
	SearchIcon,
	ShieldCheckIcon,
	UserRoundIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { GitHubIcon, GoogleIcon } from "@/components/brand-icons";
import { FeedbackDialog } from "@/components/feedback-dialog";
import { useTheme } from "@/components/theme-provider";
import { ENV } from "@/env";
import { authClient } from "@/lib/auth-client";
import { isTauri } from "@/lib/desktop";
import {
	flushFeedbackOutbox,
	pendingFeedbackCount,
} from "@/lib/feedback/outbox";
import {
	currentUserId,
	sendFeedbackSubmission,
} from "@/lib/feedback/transport";
import {
	filterSettingsSections,
	SETTINGS_SECTIONS,
	type SettingsSectionId,
} from "@/lib/settings-sections";
import { assertAuthSuccess } from "@/utils/auth-result";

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

const SECTION_ICONS: Record<SettingsSectionId, typeof UserRoundIcon> = {
	account: UserRoundIcon,
	appearance: PaletteIcon,
	about: InfoIcon,
	feedback: MessageSquareIcon,
};

const THEMES = [
	{ value: "light", label: "Light" },
	{ value: "dark", label: "Dark" },
	{ value: "system", label: "System" },
] as const;

function absoluteURL(path: string) {
	return new URL(path, window.location.origin).toString();
}

function SettingsComponent() {
	const { data: session, isPending: sessionPending } = authClient.useSession();
	const [verificationPending, setVerificationPending] = useState(false);
	const { error: oauthError } = Route.useSearch();
	const errorShown = useRef(false);
	const [accounts, setAccounts] = useState<LinkedAccount[] | null>(null);
	const [pending, setPending] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [activeSection, setActiveSection] =
		useState<SettingsSectionId>("account");
	const [feedbackOpen, setFeedbackOpen] = useState(false);
	const [queuedFeedback, setQueuedFeedback] = useState(0);
	const [retryingFeedback, setRetryingFeedback] = useState(false);
	const { theme, setTheme } = useTheme();
	const userId = session?.user.id ?? null;

	const serverVersion = useQuery({
		queryKey: ["cloud-version"],
		queryFn: async () => {
			const base = ENV.VITE_SERVER_URL.replace(/\/$/, "");
			const response = await fetch(`${base}/version`);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			return (await response.json()) as {
				productVersion: string;
				protocolVersion: number;
				schemaVersion: number;
			};
		},
		retry: false,
		staleTime: 5 * 60_000,
	});

	const visibleSections = filterSettingsSections(query);
	const visibleIds = new Set(visibleSections.map((section) => section.id));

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

	useEffect(() => {
		setQueuedFeedback(userId ? pendingFeedbackCount(userId) : 0);
	}, [userId]);

	useEffect(() => {
		const hash = window.location.hash.replace(/^#/, "");
		if (!SETTINGS_SECTIONS.some((section) => section.id === hash)) return;
		setActiveSection(hash as SettingsSectionId);
		const timer = window.setTimeout(() => {
			document
				.getElementById(`settings-${hash}`)
				?.scrollIntoView({ block: "start" });
		}, 80);
		return () => window.clearTimeout(timer);
	}, []);

	const jumpTo = useCallback((id: SettingsSectionId) => {
		setActiveSection(id);
		window.history.replaceState(null, "", `#${id}`);
		document
			.getElementById(`settings-${id}`)
			?.scrollIntoView({ behavior: "smooth", block: "start" });
	}, []);

	async function handleResendVerification() {
		if (
			!session?.user.email ||
			session.user.emailVerified ||
			verificationPending
		)
			return;
		setVerificationPending(true);
		try {
			const result = await authClient.sendVerificationEmail({
				email: session.user.email,
				callbackURL: absoluteURL("/settings"),
			});
			assertAuthSuccess(result, "Failed to send verification email");
			toast.success("Verification email sent. Check your inbox.");
		} catch (error) {
			toast.error(
				error instanceof Error
					? error.message
					: "Failed to send verification email",
			);
		} finally {
			setVerificationPending(false);
		}
	}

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

	async function retryQueuedFeedback() {
		if (!userId || retryingFeedback) return;
		setRetryingFeedback(true);
		try {
			const result = await flushFeedbackOutbox({
				userId,
				send: sendFeedbackSubmission,
				getUserId: currentUserId,
			});
			setQueuedFeedback(result.remaining);
			if (result.sent > 0) {
				toast.success(
					`Sent ${result.sent} queued feedback item${result.sent === 1 ? "" : "s"}.`,
				);
			} else {
				toast.message("No queued feedback could be sent yet.");
			}
		} catch {
			toast.error("Could not retry feedback right now.");
		} finally {
			setRetryingFeedback(false);
		}
	}

	const credentialAccount = accounts?.find(
		(account) => account.providerId === "credential",
	);
	const canDisconnect = (accounts?.length ?? 0) > 1;
	const connectedMethods = accounts?.length ?? 0;
	const activeTheme = theme ?? "system";

	return (
		<div className="mx-auto w-full max-w-5xl px-4 py-10">
			<div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
				<div className="space-y-2">
					<p className="text-muted-foreground text-[10px] tracking-[0.2em] uppercase">
						Workspace settings
					</p>
					<h1 className="font-heading text-3xl font-semibold tracking-tight">
						Settings
					</h1>
					<p className="text-muted-foreground max-w-2xl text-sm/relaxed">
						Search across account, appearance, version and feedback options.
					</p>
				</div>
				<div className="relative w-full max-w-sm">
					<SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
					<Input
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder="Search settings…"
						aria-label="Search settings"
						className="pl-9"
					/>
				</div>
			</div>

			<div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
				<nav
					aria-label="Settings sections"
					className="lg:sticky lg:top-4 lg:self-start"
				>
					<div className="border-border/50 bg-card/25 flex gap-1 overflow-x-auto rounded-2xl border p-1 backdrop-blur-md lg:flex-col">
						{visibleSections.map((section) => {
							const Icon = SECTION_ICONS[section.id];
							return (
								<button
									key={section.id}
									type="button"
									onClick={() => jumpTo(section.id)}
									className={cn(
										"flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors",
										activeSection === section.id
											? "bg-card/80 text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]"
											: "text-muted-foreground hover:bg-card/50 hover:text-foreground",
									)}
								>
									<Icon className="size-4" />
									{section.title}
								</button>
							);
						})}
					</div>
				</nav>

				{visibleSections.length === 0 ? (
					<Card>
						<CardContent className="space-y-3 py-12 text-center">
							<p className="text-sm">No settings match “{query.trim()}”.</p>
							<Button variant="outline" size="sm" onClick={() => setQuery("")}>
								Clear search
							</Button>
						</CardContent>
					</Card>
				) : (
					<div className="space-y-8">
						{visibleIds.has("account") ? (
							<SettingsSection metaId="account">
								<div className="glass-panel flex items-center gap-4 rounded-2xl p-4">
									<div className="accent-gradient grid size-11 shrink-0 place-items-center rounded-2xl text-sm font-semibold text-white shadow-lg">
										{session?.user.name?.trim().charAt(0).toUpperCase() || "U"}
									</div>
									<div className="min-w-0 flex-1">
										<p className="truncate text-sm font-medium">
											{session?.user.name ?? "Workbench user"}
										</p>
										<p className="text-muted-foreground truncate text-[11px]">
											{session?.user.email ?? "No email on session"}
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
										<CardTitle>Email verification</CardTitle>
										<CardDescription>
											{sessionPending
												? "Checking verification status…"
												: session?.user.emailVerified
													? "Your email is verified. Billing is available for this account."
													: "Your email is not verified. Verify it to access checkout and billing."}
										</CardDescription>
									</CardHeader>
									{!sessionPending && !session?.user.emailVerified ? (
										<CardContent>
											<Button
												variant="outline"
												disabled={verificationPending || !session?.user.email}
												onClick={() => void handleResendVerification()}
											>
												<MailIcon />
												{verificationPending
													? "Sending…"
													: "Resend verification email"}
											</Button>
										</CardContent>
									) : null}
								</Card>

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
														(account
															? pending === `disconnect:${account.id}`
															: false);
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
																		<p className="text-sm font-medium">
																			{provider.name}
																		</p>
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
																		void handleDisconnect(
																			account,
																			provider.name,
																		)
																	}
																>
																	{isPending ? "Disconnecting…" : "Disconnect"}
																</Button>
															) : (
																<Button
																	size="sm"
																	disabled={isPending}
																	onClick={() =>
																		void handleConnect(provider.id)
																	}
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
														<p className="text-sm font-medium">
															Email &amp; password
														</p>
														<StatusBadge
															connected={Boolean(credentialAccount)}
														/>
													</div>
													<p className="text-muted-foreground text-xs">
														{credentialAccount
															? `Signing in as ${session?.user.email ?? "your email"}`
															: "This account uses social sign-in only."}
													</p>
												</div>
											</div>
										</div>
									</CardContent>
								</Card>

								<p className="glass-row text-muted-foreground flex items-start gap-2 rounded-xl p-3 text-[11px]">
									<ShieldCheckIcon className="mt-0.5 size-4 shrink-0" />
									OAuth tokens are stored server-side. Disconnecting a provider
									revokes its link from this app but does not delete your
									account with that provider.
								</p>
							</SettingsSection>
						) : null}

						{visibleIds.has("appearance") ? (
							<SettingsSection metaId="appearance">
								<Card>
									<CardHeader>
										<CardTitle>Theme</CardTitle>
										<CardDescription>
											Applied immediately on this device.
										</CardDescription>
									</CardHeader>
									<CardContent className="space-y-3">
										<div className="flex flex-wrap gap-2">
											{THEMES.map((option) => (
												<Button
													key={option.value}
													size="sm"
													variant={
														activeTheme === option.value ? "default" : "outline"
													}
													onClick={() => setTheme(option.value)}
												>
													{option.label}
												</Button>
											))}
										</div>
										<p className="text-muted-foreground text-xs">
											Current: {activeTheme}
										</p>
									</CardContent>
								</Card>
							</SettingsSection>
						) : null}

						{visibleIds.has("about") ? (
							<SettingsSection metaId="about">
								<Card>
									<CardHeader>
										<CardTitle>Versions</CardTitle>
										<CardDescription>
											Used by the compatibility handshake between desktop,
											daemon and cloud.
										</CardDescription>
									</CardHeader>
									<CardContent className="divide-border/60 divide-y">
										<InfoRow label="Product" value={PRODUCT_VERSION} />
										<InfoRow label="Protocol" value={PROTOCOL_VERSION} />
										<InfoRow
											label="Surface"
											value={isTauri() ? "Desktop (Tauri)" : "Web"}
										/>
										<InfoRow
											label="Cloud"
											value={
												serverVersion.isPending
													? "Checking…"
													: serverVersion.data
														? `${serverVersion.data.productVersion} · schema ${serverVersion.data.schemaVersion}`
														: "Unreachable"
											}
										/>
									</CardContent>
								</Card>
							</SettingsSection>
						) : null}

						{visibleIds.has("feedback") ? (
							<SettingsSection metaId="feedback">
								<Card>
									<CardHeader>
										<CardTitle>Send feedback</CardTitle>
										<CardDescription>
											Reports and ideas go straight to the ctxmoor team.
											Version, platform and route are attached automatically.
										</CardDescription>
									</CardHeader>
									<CardContent className="flex flex-wrap items-center gap-2">
										<Button onClick={() => setFeedbackOpen(true)}>
											<MessageSquareIcon />
											Send feedback
										</Button>
										{queuedFeedback > 0 ? (
											<>
												<span className="text-muted-foreground text-xs">
													{queuedFeedback} queued from an offline session
												</span>
												<Button
													variant="outline"
													size="sm"
													disabled={retryingFeedback}
													onClick={() => void retryQueuedFeedback()}
												>
													<RefreshCwIcon
														className={cn(
															"size-3.5",
															retryingFeedback && "animate-spin",
														)}
													/>
													{retryingFeedback ? "Retrying…" : "Retry now"}
												</Button>
											</>
										) : null}
									</CardContent>
								</Card>
							</SettingsSection>
						) : null}
					</div>
				)}
			</div>

			<FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
		</div>
	);
}

function SettingsSection({
	metaId,
	children,
}: {
	metaId: SettingsSectionId;
	children: ReactNode;
}) {
	const meta = SETTINGS_SECTIONS.find((section) => section.id === metaId);
	if (!meta) return null;
	return (
		<section
			id={`settings-${meta.id}`}
			aria-labelledby={`settings-${meta.id}-title`}
			className="scroll-mt-4 space-y-3"
		>
			<div>
				<h2
					id={`settings-${meta.id}-title`}
					className="font-heading text-lg font-semibold tracking-tight"
				>
					{meta.title}
				</h2>
				<p className="text-muted-foreground text-sm">{meta.description}</p>
			</div>
			{children}
		</section>
	);
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
	return (
		<div className="flex items-start justify-between gap-4 py-2 text-sm">
			<span className="text-muted-foreground">{label}</span>
			<span className="text-right font-medium">{value}</span>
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
