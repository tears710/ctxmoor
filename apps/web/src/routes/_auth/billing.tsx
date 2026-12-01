import { Button } from "@open-workbench/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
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
		<div className="container mx-auto max-w-3xl px-4 py-6">
			<h1 className="mb-4 text-2xl font-semibold">Billing</h1>
			<div className="grid gap-6">
				<section className="rounded-lg border p-4">
					<h2 className="mb-2 font-medium">Subscription</h2>
					{customerState.isLoading ? (
						<p className="text-muted-foreground text-sm">Loading…</p>
					) : customerState.isError ? (
						<p className="text-muted-foreground text-sm">
							Polar is not configured yet. Set POLAR_ACCESS_TOKEN on the server
							to enable billing.
						</p>
					) : activeSubscriptions.length > 0 ? (
						<ul className="grid gap-2">
							{activeSubscriptions.map((subscription) => (
								<li
									key={subscription.id}
									className="flex items-center justify-between text-sm"
								>
									<span>{subscription.product_id}</span>
									<span className="text-muted-foreground">
										{subscription.status}
									</span>
								</li>
							))}
						</ul>
					) : (
						<p className="text-muted-foreground text-sm">
							No active subscription.
						</p>
					)}
				</section>
				<section className="rounded-lg border p-4">
					<h2 className="mb-2 font-medium">Pro plan</h2>
					<p className="text-muted-foreground mb-4 text-sm">
						Upgrade via Polar checkout (sandbox). Requires POLAR_PRODUCT_PRO_ID.
					</p>
					<div className="flex gap-2">
						<Button onClick={handleCheckout} disabled={checkoutPending}>
							{checkoutPending ? "Redirecting…" : "Upgrade to Pro"}
						</Button>
						<Button
							variant="outline"
							onClick={handlePortal}
							disabled={portalPending}
						>
							{portalPending ? "Opening…" : "Manage billing"}
						</Button>
					</div>
				</section>
			</div>
		</div>
	);
}
