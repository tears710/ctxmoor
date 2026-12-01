import { createFileRoute } from "@tanstack/react-router";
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

	return showSignIn ? (
		<SignInForm
			onSwitchToSignUp={() => setShowSignIn(false)}
			onSuccess={target ? () => window.location.replace(target) : undefined}
		/>
	) : (
		<SignUpForm onSwitchToSignIn={() => setShowSignIn(true)} />
	);
}
