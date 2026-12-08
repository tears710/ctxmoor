import { Toaster } from "@ctxmoor/ui/components/sonner";
import type { QueryClient } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import {
	createRootRouteWithContext,
	HeadContent,
	Outlet,
	useRouterState,
} from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";
import { useEffect, useRef } from "react";

import { AnalyticsConsentBanner } from "@/components/analytics-consent-banner";
import { AppUpdater } from "@/components/app-updater";
import { FeedbackOutboxFlusher } from "@/components/feedback-outbox-flusher";
import Header from "@/components/header";
import { ThemeProvider } from "@/components/theme-provider";
import { identifyAnalyticsUser } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { translateCurrent, useI18n } from "@/lib/i18n";
import type { trpc } from "@/utils/trpc";

import "../index.css";

export interface RouterAppContext {
	trpc: typeof trpc;
	queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterAppContext>()({
	component: RootComponent,
	head: () => ({
		meta: [
			{
				title: translateCurrent("app.title"),
			},
			{
				name: "description",
				content: translateCurrent("app.description"),
			},
		],
		links: [
			{
				rel: "icon",
				type: "image/png",
				sizes: "32x32",
				href: "/favicon.png",
			},
		],
	}),
});

function RootComponent() {
	const session = authClient.useSession();
	const user = session.data?.user;
	const { t } = useI18n();
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});
	const isConsole = pathname.startsWith("/context");
	const mainRef = useRef<HTMLElement>(null);

	useEffect(() => {
		if (session.isPending) return;
		identifyAnalyticsUser(user);
	}, [session.isPending, user]);

	useEffect(() => {
		document.title = t("app.title");
		document
			.querySelector('meta[name="description"]')
			?.setAttribute("content", t("app.description"));
	}, [t]);

	useEffect(() => {
		if (typeof history !== "undefined") {
			history.scrollRestoration = "manual";
		}
	}, []);

	useEffect(() => {
		mainRef.current?.scrollTo({ top: 0 });
		const timeout = window.setTimeout(() => {
			mainRef.current?.scrollTo({ top: 0 });
		}, 60);
		return () => window.clearTimeout(timeout);
	}, [pathname]);

	return (
		<>
			<HeadContent />
			<ThemeProvider
				attribute="class"
				defaultTheme="light"
				disableTransitionOnChange
				storageKey="vite-ui-theme"
			>
				<div className="relative flex h-svh flex-col overflow-hidden">
					<div className="app-ambient" aria-hidden="true">
						<div className="ambient-orb ambient-orb-indigo" />
						<div className="ambient-orb ambient-orb-cyan" />
						<div className="ambient-orb ambient-orb-violet" />
					</div>
					{!isConsole ? (
						<div className="relative z-20 shrink-0">
							<Header />
						</div>
					) : null}
					<main
						ref={mainRef}
						className={
							isConsole
								? "relative z-10 min-h-0 flex-1 overflow-hidden"
								: "relative z-10 min-h-0 flex-1 overflow-y-auto"
						}
					>
						<Outlet />
					</main>
				</div>
				<Toaster richColors />
				<AnalyticsConsentBanner />
				<AppUpdater />
				<FeedbackOutboxFlusher />
			</ThemeProvider>
			{import.meta.env.DEV ? (
				<>
					<TanStackRouterDevtools position="bottom-right" />
					<ReactQueryDevtools position="bottom" buttonPosition="bottom-right" />
				</>
			) : null}
		</>
	);
}
