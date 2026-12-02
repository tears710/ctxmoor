import { createFileRoute } from "@tanstack/react-router";
import { Command } from "lucide-react";
import { useEffect, useState } from "react";

import SignInForm from "@/components/sign-in-form";
import SignUpForm from "@/components/sign-up-form";
import { authClient } from "@/lib/auth-client";

export const Route = createFileRoute("/login")({
	validateSearch: (search: Record<string, unknown>): { next?: string } => ({
		next: typeof search.next === "string" ? search.next : undefined,
	}),
	component: RouteComponent,
});

function safeNext(value?: string) {
	if (!value?.startsWith("/") || value.startsWith("//")) return null;
	return value;
}

function RouteComponent() {
	const [showSignIn, setShowSignIn] = useState(false);
	const { next } = Route.useSearch();
	const { data: session } = authClient.useSession();
	const target = safeNext(next);

	useEffect(() => {
		if (session && target) window.location.replace(target);
	}, [session, target]);

	return (
		<div className="flex min-h-full items-center justify-center px-4 py-10 sm:py-14">
			<div className="w-full max-w-md">
				<div className="mb-6 flex flex-col items-center gap-3">
					<div className="accent-gradient grid size-11 place-items-center rounded-2xl text-white shadow-xl">
						<Command className="size-5" />
					</div>
					<p className="font-heading text-sm font-medium tracking-tight">
						open<span className="text-muted-foreground">/</span>workbench
					</p>
				</div>

				{showSignIn ? (
					<SignInForm
						onSwitchToSignUp={() => setShowSignIn(false)}
						onSuccess={
							target ? () => window.location.replace(target) : undefined
						}
						callbackURL={target ?? "/dashboard"}
					/>
				) : (
					<SignUpForm
						onSwitchToSignIn={() => setShowSignIn(true)}
						callbackURL={target ?? "/dashboard"}
					/>
				)}

				<p className="text-muted-foreground/80 mt-6 text-center text-[11px]">
					Protected by Better Auth · GitHub &amp; Google OAuth ready
				</p>
			</div>
		</div>
	);
}
