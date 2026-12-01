import type { PolarWebhookHandlers } from "@open-workbench/auth";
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

function captureServerEvent(
	distinctId: string,
	event: string,
	properties?: Record<string, unknown>,
) {
	posthog?.capture({ distinctId, event, properties });
}

export const polarWebhookHandlers: PolarWebhookHandlers = {
	onPayload: async (payload) => {
		console.info("polar webhook received: %s", payload.type);
	},
	onOrderPaid: async (payload) => {
		const order = payload.data;
		captureServerEvent(customerDistinctId(order.customer), "order_paid", {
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
		captureServerEvent(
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
		captureServerEvent(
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
		captureServerEvent(
			customerDistinctId(subscription.customer),
			"subscription_revoked",
			{
				subscriptionId: subscription.id,
				productId: subscription.product_id,
			},
		);
	},
};
