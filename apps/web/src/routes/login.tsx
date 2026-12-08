import { createFileRoute, redirect } from "@tanstack/react-router";
import { Network } from "lucide-react";
import { useEffect, useState } from "react";

import SignInForm from "@/components/sign-in-form";
import SignUpForm from "@/components/sign-up-form";
import { ENV } from "@/env";
import { authClient } from "@/lib/auth-client";
import { isLocalAuthMode } from "@/lib/auth-mode";
import { useT } from "@/lib/i18n";
import { safeNext } from "@/utils/safe-next";

export const Route = createFileRoute("/login")({
	validateSearch: (search: Record<string, unknown>): { next?: string } => ({
		next: typeof search.next === "string" ? search.next : undefined,
	}),
	beforeLoad: () => {
		if (isLocalAuthMode) throw redirect({ to: "/context" });
	},
	component: RouteComponent,
});

function authHostLabel() {
	if (!ENV.VITE_AUTH_URL) return window.location.host;
	try {
		return new URL(ENV.VITE_AUTH_URL).host;
	} catch {
		return window.location.host;
	}
}

function RouteComponent() {
	const t = useT();
	const [showSignIn, setShowSignIn] = useState(true);
	const { next } = Route.useSearch();
	const {
		data: session,
		error: sessionError,
		isPending,
	} = authClient.useSession();
	const target = safeNext(next, window.location.origin) ?? "/context";

	useEffect(() => {
		if (session) window.location.replace(target);
	}, [session, target]);

	return (
		<div className="flex min-h-full items-center justify-center px-4 py-10 sm:py-14">
			<div className="w-full max-w-md">
				<div className="mb-6 flex flex-col items-center gap-3">
					<div className="accent-gradient grid size-11 place-items-center rounded-2xl text-white shadow-xl">
						<Network className="size-5" />
					</div>
					<p className="font-heading text-sm font-medium tracking-tight">
						ctx<span className="text-muted-foreground">moor</span>{" "}
						{t("login.consoleSuffix")}
					</p>
				</div>

				{!isPending && sessionError ? (
					<p className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300">
						{t("login.authUnreachable", { host: authHostLabel() })}
					</p>
				) : null}

				{showSignIn ? (
					<SignInForm
						onSwitchToSignUp={() => setShowSignIn(false)}
						onSuccess={() => window.location.replace(target)}
					/>
				) : (
					<SignUpForm onSwitchToSignIn={() => setShowSignIn(true)} />
				)}

				<p className="text-muted-foreground/80 mt-6 text-center text-[11px]">
					{t("login.footerNote")}
				</p>
			</div>
		</div>
	);
}
