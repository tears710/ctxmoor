import { Button } from "@open-workbench/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight, CheckIcon, CreditCard, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { captureAnalyticsEvent } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";

export const Route = createFileRoute("/_auth/billing")({
	validateSearch: (
		search: Record<string, unknown>,
	): { checkout_id?: string } => ({
		checkout_id:
			typeof search.checkout_id === "string" ? search.checkout_id : undefined,
	}),
	component: BillingComponent,
});

function BillingComponent() {
	const [checkoutPending, setCheckoutPending] = useState(false);
	const [portalPending, setPortalPending] = useState(false);
	const { checkout_id: checkoutId } = Route.useSearch();
	const checkoutReturnTracked = useRef(false);

	useEffect(() => {
		if (!checkoutId || checkoutReturnTracked.current) return;
		checkoutReturnTracked.current = true;
		captureAnalyticsEvent("checkout_returned", { checkoutId });
	}, [checkoutId]);

	const customerState = useQuery({
		queryKey: ["polar", "customer-state"],
		queryFn: async () => {
			const { data, error } = await authClient.customer.state();
			if (error)
				throw new Error(error.message ?? "Failed to load customer state");
			return data;
		},
	});

	async function handleCheckout() {
		setCheckoutPending(true);
		try {
			captureAnalyticsEvent(
				"checkout_started",
				{ slug: "pro" },
				{ sendInstantly: true },
			);
			await authClient.checkout({ slug: "pro" });
		} catch (error) {
			captureAnalyticsEvent("checkout_failed", {
				slug: "pro",
				reason: error instanceof Error ? error.message : String(error),
			});
			toast.error(
				error instanceof Error ? error.message : "Checkout failed to start",
			);
		} finally {
			setCheckoutPending(false);
		}
	}

	async function handlePortal() {
		setPortalPending(true);
		try {
			await authClient.customer.portal();
			captureAnalyticsEvent("billing_portal_opened");
		} catch (error) {
			captureAnalyticsEvent("billing_portal_failed", {
				reason: error instanceof Error ? error.message : String(error),
			});
			toast.error(
				error instanceof Error
					? error.message
					: "Customer portal failed to open",
			);
		} finally {
			setPortalPending(false);
		}
	}

	const activeSubscriptions = customerState.data?.active_subscriptions ?? [];

	return (
		<div className="mx-auto w-full max-w-5xl px-4 py-10">
			<div className="mb-8">
				<p className="text-muted-foreground text-[10px] font-medium tracking-[0.2em] uppercase">
					Billing
				</p>
				<h1 className="font-heading mt-2 text-3xl font-semibold tracking-tight">
					Plans &amp; subscriptions
				</h1>
				<p className="text-muted-foreground mt-2 max-w-xl text-sm/relaxed">
					Checkout and the customer portal are handled by Polar and tied to the
					same account you use to sign in.
				</p>
			</div>

			<div className="grid gap-4 lg:grid-cols-2">
				<section className="glass-panel flex flex-col rounded-3xl p-6">
					<div className="flex items-center gap-3">
						<div className="border-border/60 bg-card/40 text-primary grid size-10 place-items-center rounded-xl border">
							<CreditCard className="size-4" />
						</div>
						<div>
							<h2 className="font-heading text-base font-medium">
								Subscription
							</h2>
							<p className="text-muted-foreground text-[11px]">
								Current customer state
							</p>
						</div>
						<span className="border-border/60 bg-card/40 text-muted-foreground ml-auto rounded-full border px-2.5 py-1 text-[10px]">
							{activeSubscriptions.length} active
						</span>
					</div>

					<div className="mt-6 flex-1">
						{customerState.isLoading ? (
							<div className="space-y-2">
								<div className="bg-muted/60 h-12 animate-pulse rounded-xl" />
								<div className="bg-muted/40 h-12 animate-pulse rounded-xl" />
							</div>
						) : customerState.isError ? (
							<div className="text-muted-foreground rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-4 text-xs/relaxed">
								Polar is not configured yet. Set{" "}
								<code className="rounded bg-black/20 px-1 py-0.5 font-mono text-[10px]">
									POLAR_ACCESS_TOKEN
								</code>{" "}
								on the server to enable billing.
							</div>
						) : activeSubscriptions.length > 0 ? (
							<ul className="grid gap-2">
								{activeSubscriptions.map((subscription) => (
									<li
										key={subscription.id}
										className="glass-row flex items-center justify-between rounded-xl px-4 py-3"
									>
										<span className="font-mono text-[11px]">
											{subscription.product_id}
										</span>
										<span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-300">
											{subscription.status}
										</span>
									</li>
								))}
							</ul>
						) : (
							<div className="border-border/70 rounded-xl border border-dashed p-8 text-center">
								<p className="text-sm font-medium">No active subscription</p>
								<p className="text-muted-foreground mt-1 text-[11px]">
									Upgrade to Pro to unlock the paid workspace tier.
								</p>
							</div>
						)}
					</div>

					<Button
						variant="outline"
						onClick={handlePortal}
						disabled={portalPending}
						className="mt-6 w-full justify-between"
					>
						{portalPending ? "Opening…" : "Manage billing"}
						<ArrowUpRight className="size-3.5" />
					</Button>
				</section>

				<section className="glass-panel hero-ring relative flex flex-col overflow-hidden rounded-3xl p-6">
					<div className="pointer-events-none absolute -top-20 -right-16 size-56 rounded-full bg-violet-500/20 blur-3xl" />
					<div className="relative flex items-center gap-3">
						<div className="accent-gradient grid size-10 place-items-center rounded-xl text-white shadow-lg">
							<Sparkles className="size-4" />
						</div>
						<div>
							<h2 className="font-heading text-base font-medium">Pro plan</h2>
							<p className="text-muted-foreground text-[11px]">
								Polar checkout · sandbox ready
							</p>
						</div>
					</div>

					<div className="relative mt-6">
						<p className="font-heading text-4xl font-semibold tracking-tight">
							Pro
						</p>
						<p className="text-muted-foreground mt-2 text-xs/relaxed">
							The full workbench tier: unlimited AI chat, billing portal, and
							every connected account in one place.
						</p>
					</div>

					<ul className="relative mt-6 space-y-2.5 text-xs">
						{[
							"Unlimited AI conversations",
							"Polar customer portal",
							"GitHub & Google account linking",
							"Priority workspace support",
						].map((feature) => (
							<li key={feature} className="flex items-center gap-2.5">
								<span className="grid size-5 place-items-center rounded-full border border-emerald-400/20 bg-emerald-400/10 text-emerald-500 dark:text-emerald-300">
									<CheckIcon className="size-3" />
								</span>
								<span className="text-muted-foreground">{feature}</span>
							</li>
						))}
					</ul>

					<Button
						onClick={handleCheckout}
						disabled={checkoutPending}
						className="relative mt-8 w-full"
					>
						{checkoutPending ? "Redirecting…" : "Upgrade to Pro"}
					</Button>
					<p className="text-muted-foreground relative mt-3 text-center text-[10px]">
						Requires POLAR_PRODUCT_PRO_ID on the auth server.
					</p>
				</section>
			</div>
		</div>
	);
}
