import { createFileRoute } from "@tanstack/react-router";
import { Network } from "lucide-react";
import { useEffect, useState } from "react";

import SignInForm from "@/components/sign-in-form";
import SignUpForm from "@/components/sign-up-form";
import { authClient } from "@/lib/auth-client";
import { safeNext } from "@/utils/safe-next";

export const Route = createFileRoute("/login")({
	validateSearch: (search: Record<string, unknown>): { next?: string } => ({
		next: typeof search.next === "string" ? search.next : undefined,
	}),
	component: RouteComponent,
});

function RouteComponent() {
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
						ctx<span className="text-muted-foreground">moor</span> 控制台
					</p>
				</div>

				{!isPending && sessionError ? (
					<p className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300">
						身份服务不可达：请确认本机可以访问
						auth.example.com（办公网络可能拦截该域名）。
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
					身份认证由 Better Auth 提供 · 登录后才能访问本机 daemon 控制台
				</p>
			</div>
		</div>
	);
}
