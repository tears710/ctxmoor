import type { PolarWebhookHandlers } from "@ctxmoor/auth";
import { PostHog } from "posthog-node";
import { ENV } from "./env";

const posthog = ENV.POSTHOG_PROJECT_TOKEN
	? new PostHog(ENV.POSTHOG_PROJECT_TOKEN, {
			host: ENV.POSTHOG_HOST ?? "https://us.i.posthog.com",
			flushAt: 1,
			flushInterval: 1000,
		})
	: null;

function customerDistinctId(customer: {
	external_id?: string | null;
	id: string;
}): string {
	return customer.external_id ?? `polar:${customer.id}`;
}

export async function captureServerEvent(
	distinctId: string,
	event: string,
	properties?: Record<string, unknown>,
) {
	if (!posthog) return;
	const uuid = crypto.randomUUID();
	let failed = false;
	// PostHog 6 reports delivery failures on 'error' instead of rejecting captureImmediate.
	const unsubscribe = posthog.on("error", (error: unknown) => {
		if (
			error &&
			typeof error === "object" &&
			"retryExhausted" in error &&
			"drops" in error &&
			Array.isArray(error.retryExhausted) &&
			Array.isArray(error.drops)
		) {
			failed ||=
				error.retryExhausted.includes(uuid) ||
				error.drops.some((drop) => drop.uuid === uuid);
		} else {
			failed = true;
		}
	});
	try {
		await posthog.captureImmediate({ uuid, distinctId, event, properties });
		if (failed) throw new Error("Analytics event delivery failed");
	} finally {
		unsubscribe();
	}
}

export const polarWebhookHandlers: PolarWebhookHandlers = {
	onPayload: async (payload) => {
		console.info("polar webhook received: %s", payload.type);
	},
	onOrderPaid: async (payload) => {
		const order = payload.data;
		await captureServerEvent(customerDistinctId(order.customer), "order_paid", {
			orderId: order.id,
			productId: order.product_id,
			subscriptionId: order.subscription_id,
			totalAmount: order.total_amount,
			currency: order.currency,
			billingReason: order.billing_reason,
		});
	},
	onSubscriptionActive: async (payload) => {
		const subscription = payload.data;
		await captureServerEvent(
			customerDistinctId(subscription.customer),
			"subscription_active",
			{
				subscriptionId: subscription.id,
				productId: subscription.product_id,
				status: subscription.status,
			},
		);
	},
	onSubscriptionCanceled: async (payload) => {
		const subscription = payload.data;
		await captureServerEvent(
			customerDistinctId(subscription.customer),
			"subscription_canceled",
			{
				subscriptionId: subscription.id,
				productId: subscription.product_id,
			},
		);
	},
	onSubscriptionRevoked: async (payload) => {
		const subscription = payload.data;
		await captureServerEvent(
			customerDistinctId(subscription.customer),
			"subscription_revoked",
			{
				subscriptionId: subscription.id,
				productId: subscription.product_id,
			},
		);
	},
};
