import { Button } from "@ctxmoor/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useState } from "react";
import { toast } from "sonner";

import { captureAnalyticsEvent } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { isTauri } from "@/lib/desktop";
import { useT } from "@/lib/i18n";

import { GitHubIcon, GoogleIcon } from "./brand-icons";

type SocialProvider = "github" | "google";

const providers: Array<{
	id: SocialProvider;
	label: string;
	icon: ReactNode;
}> = [
	{
		id: "github",
		label: "GitHub",
		icon: <GitHubIcon className="size-4" />,
	},
	{
		id: "google",
		label: "Google",
		icon: <GoogleIcon className="size-4" />,
	},
];

function absoluteURL(path: string) {
	return new URL(path, window.location.origin).toString();
}

export default function SocialAuthButtons({
	callbackURL = "/dashboard",
}: {
	callbackURL?: string;
}) {
	const t = useT();
	const [pending, setPending] = useState<SocialProvider | null>(null);
	const enabled = useQuery({
		queryKey: ["oauth-providers"],
		queryFn: async () => {
			const response = await fetch(
				isTauri()
					? "http://127.0.0.1:8787/api/auth/providers"
					: "/api/auth/providers",
				{ cache: "no-store" },
			);
			if (!response.ok)
				throw new Error("Social sign-in configuration unavailable");
			const body: unknown = await response.json();
			if (
				!body ||
				typeof body !== "object" ||
				!("providers" in body) ||
				!Array.isArray(body.providers)
			)
				throw new Error("Invalid social sign-in configuration");
			return body.providers.filter(
				(value): value is SocialProvider =>
					value === "github" || value === "google",
			);
		},
		retry: false,
	});

	async function handleSignIn(provider: SocialProvider) {
		if (!enabled.data?.includes(provider)) return;
		setPending(provider);
		try {
			const { error } = await authClient.signIn.social({
				provider,
				callbackURL: absoluteURL(callbackURL),
				errorCallbackURL: absoluteURL("/login"),
			});
			if (error) {
				toast.error(
					error.message ||
						t("auth.social.unavailable", {
							provider: provider === "github" ? "GitHub" : "Google",
						}),
				);
				setPending(null);
				return;
			}
			captureAnalyticsEvent("sign_in_started", { method: provider });
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : t("auth.social.failed"),
			);
			setPending(null);
		}
	}

	return (
		<div className="space-y-4">
			<div className="grid gap-2">
				{providers
					.filter((provider) => enabled.data?.includes(provider.id))
					.map((provider) => (
						<Button
							key={provider.id}
							type="button"
							variant="outline"
							size="lg"
							className="bg-card/40 w-full justify-center gap-2.5"
							disabled={pending !== null}
							onClick={() => void handleSignIn(provider.id)}
						>
							{provider.icon}
							{pending === provider.id
								? t("auth.social.redirecting")
								: t("auth.social.continueWith", {
										provider: provider.label,
									})}
						</Button>
					))}
			</div>
			<div className="text-muted-foreground flex items-center gap-3 text-[10px] tracking-[0.18em] uppercase">
				<span className="bg-border/70 h-px flex-1" />
				{t("auth.social.orEmail")}
				<span className="bg-border/70 h-px flex-1" />
			</div>
		</div>
	);
}
