import { Button } from "@open-workbench/ui/components/button";
import type { ReactNode } from "react";
import { useState } from "react";
import { toast } from "sonner";

import { captureAnalyticsEvent } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";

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
	const [pending, setPending] = useState<SocialProvider | null>(null);

	async function handleSignIn(provider: SocialProvider) {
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
						`${provider === "github" ? "GitHub" : "Google"} sign in is not available`,
				);
				setPending(null);
				return;
			}
			captureAnalyticsEvent("sign_in_started", { method: provider });
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Social sign in failed",
			);
			setPending(null);
		}
	}

	return (
		<div className="space-y-4">
			<div className="grid gap-2">
				{providers.map((provider) => (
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
							? "Redirecting…"
							: `Continue with ${provider.label}`}
					</Button>
				))}
			</div>
			<div className="text-muted-foreground flex items-center gap-3 text-[10px] tracking-[0.18em] uppercase">
				<span className="bg-border/70 h-px flex-1" />
				or continue with email
				<span className="bg-border/70 h-px flex-1" />
			</div>
		</div>
	);
}
