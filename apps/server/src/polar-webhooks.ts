import type { PolarWebhookHandlers } from "@ctxmoor/auth";
import { log } from "evlog";

import { captureServerEvent } from "./analytics";

function customerDistinctId(customer: {
	external_id?: string | null;
	id: string;
}): string {
	return customer.external_id ?? `polar:${customer.id}`;
}

export const polarWebhookHandlers: PolarWebhookHandlers = {
	onPayload: async (payload) => {
		log.info("polar webhook received: %s", payload.type);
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
