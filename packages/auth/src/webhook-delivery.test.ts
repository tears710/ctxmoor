import {
	afterAll,
	afterEach,
	describe,
	expect,
	mock,
	spyOn,
	test,
} from "bun:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { Database } from "@ctxmoor/db";
import { createAuth, type PolarWebhookHandlers } from "./index";

// Do not load deployment env or credentials. Every HTTP request below is mocked.
const env = {
	POSTHOG_PROJECT_TOKEN: "offline-test-token",
	POSTHOG_HOST: "https://posthog.example.test",
};
mock.module("../../../apps/auth/src/env", () => ({ ENV: env }));
mock.module("../../../apps/server/src/env.server", () => ({ ENV: env }));
const authAnalytics = await import("../../../apps/auth/src/polar");
const serverAnalytics = await import("../../../apps/server/src/analytics");
const serverWebhooks = await import("../../../apps/server/src/polar-webhooks");

const customer = { id: "offline-customer", external_id: "offline-user" };
const cases = [
	{
		handler: "onOrderPaid",
		type: "order.paid",
		event: "order_paid",
		data: {
			id: "offline-order",
			customer,
			product_id: "offline-product",
			subscription_id: "offline-subscription",
			total_amount: 1200,
			currency: "usd",
			billing_reason: "purchase",
		},
		properties: {
			orderId: "offline-order",
			productId: "offline-product",
			subscriptionId: "offline-subscription",
			totalAmount: 1200,
			currency: "usd",
			billingReason: "purchase",
		},
	},
	{
		handler: "onSubscriptionActive",
		type: "subscription.active",
		event: "subscription_active",
		data: {
			id: "offline-subscription",
			customer,
			product_id: "offline-product",
			status: "active",
		},
		properties: {
			subscriptionId: "offline-subscription",
			productId: "offline-product",
			status: "active",
		},
	},
	{
		handler: "onSubscriptionCanceled",
		type: "subscription.canceled",
		event: "subscription_canceled",
		data: {
			id: "offline-subscription",
			customer,
			product_id: "offline-product",
		},
		properties: {
			subscriptionId: "offline-subscription",
			productId: "offline-product",
		},
	},
	{
		handler: "onSubscriptionRevoked",
		type: "subscription.revoked",
		event: "subscription_revoked",
		data: {
			id: "offline-subscription",
			customer,
			product_id: "offline-product",
		},
		properties: {
			subscriptionId: "offline-subscription",
			productId: "offline-product",
		},
	},
] as const;

type WireEvent = {
	uuid: string;
	event: string;
	distinct_id: string;
	properties: Record<string, unknown>;
};
function captureFetch(respond: (events: WireEvent[]) => Promise<Response>) {
	return spyOn(globalThis, "fetch").mockImplementation((async (
		input: string | URL | Request,
		init?: RequestInit,
	) => {
		const url = new URL(String(input));
		if (
			url.origin !== env.POSTHOG_HOST ||
			url.pathname !== "/i/v1/analytics/events"
		) {
			throw new Error("Unexpected network request forbidden in offline test");
		}
		const headers = new Headers(init?.headers);
		let bytes =
			typeof init?.body === "string"
				? Buffer.from(init.body)
				: Buffer.from(init?.body as Uint8Array);
		if (headers.get("content-encoding") === "gzip")
			bytes = Buffer.from(Bun.gunzipSync(bytes));
		const body = JSON.parse(bytes.toString()) as { batch: WireEvent[] };
		return respond(body.batch);
	}) as typeof fetch);
}

function accepted(events: WireEvent[]) {
	return Response.json({
		results: Object.fromEntries(
			events.map((event) => [event.uuid, { result: "ok" }]),
		),
	});
}

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

const webhookSecret = "offline-webhook-signing-key-not-real";
function signedRequest(payload: unknown) {
	const body = JSON.stringify(payload);
	const id = "offline-webhook-id";
	const timestamp = String(Math.floor(Date.now() / 1000));
	const signature = createHmac("sha256", webhookSecret)
		.update(`${id}.${timestamp}.${body}`)
		.digest("base64");
	return new Request("http://localhost:3999/api/auth/polar/webhooks", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"webhook-id": id,
			"webhook-timestamp": timestamp,
			"webhook-signature": `v1,${signature}`,
		},
		body,
	});
}

function webhookAuth(handlers: PolarWebhookHandlers) {
	return createAuth(
		{
			BETTER_AUTH_SECRET: "offline-test-secret-not-a-real-key-123456789",
			BETTER_AUTH_URL: "http://localhost:3999",
			CORS_ORIGIN: "http://localhost:3999",
			POLAR_ACCESS_TOKEN: "offline-test-token",
			POLAR_WEBHOOK_SECRET: webhookSecret,
		},
		{} as Database,
		[],
		handlers,
	);
}

afterEach(() => mock.restore());
afterAll(async () => {
	await serverAnalytics.posthog?.shutdown();
});

for (const runtime of [
	{
		name: "auth server",
		handlers: authAnalytics.polarWebhookHandlers,
		capture: authAnalytics.captureServerEvent,
	},
	{
		name: "main server",
		handlers: serverWebhooks.polarWebhookHandlers,
		capture: serverAnalytics.captureServerEvent,
	},
]) {
	describe(`${runtime.name} awaited analytics delivery`, () => {
		for (const item of cases) {
			test(`${item.event} awaits SDK HTTP send and preserves event fields`, async () => {
				const started = deferred();
				const release = deferred();
				let wire: WireEvent[] = [];
				captureFetch(async (events) => {
					wire = events;
					started.resolve();
					await release.promise;
					return accepted(events);
				});
				let complete = false;
				const handler = runtime.handlers[item.handler];
				assert(handler);
				const sending = handler({
					type: item.type,
					data: item.data,
				} as never).then(() => {
					complete = true;
				});
				await started.promise;
				expect(complete).toBe(false);
				expect(wire[0]).toMatchObject({
					event: item.event,
					distinct_id: customer.external_id,
					properties: item.properties,
				});
				release.resolve();
				await sending;
				expect(complete).toBe(true);
			});
		}

		test("SDK-reported HTTP delivery failure rejects rather than falsely succeeding", async () => {
			captureFetch(async () =>
				Response.json({ error: "offline rejection" }, { status: 400 }),
			);
			await expect(
				runtime.capture("offline-user", "order_paid"),
			).rejects.toThrow("Analytics event delivery failed");
		});

		test("a 2xx per-event drop is also a delivery failure", async () => {
			captureFetch(async (events) =>
				Response.json({
					results: Object.fromEntries(
						events.map((event) => [event.uuid, { result: "drop" }]),
					),
				}),
			);
			await expect(
				runtime.capture("offline-user", "order_paid"),
			).rejects.toThrow("Analytics event delivery failed");
		});

		test("signed webhook cannot return 200 until analytics sending completes", async () => {
			const started = deferred();
			const release = deferred();
			captureFetch(async (events) => {
				started.resolve();
				await release.promise;
				return accepted(events);
			});
			const auth = webhookAuth(runtime.handlers);
			let complete = false;
			const response = auth
				.handler(signedRequest({ type: cases[0].type, data: cases[0].data }))
				.then((result) => {
					complete = true;
					return result;
				});
			await started.promise;
			expect(complete).toBe(false);
			release.resolve();
			expect((await response).status).toBe(200);
		});

		test("signed webhook returns 500 when SDK reports delivery failure, allowing retries", async () => {
			captureFetch(async () =>
				Response.json({ error: "offline rejection" }, { status: 400 }),
			);
			const auth = webhookAuth(runtime.handlers);
			const response = await auth.handler(
				signedRequest({ type: cases[0].type, data: cases[0].data }),
			);
			expect(response.status).toBe(500);
		});

		test("concurrent capture errors are correlated to their own event UUID", async () => {
			const started = deferred();
			const release = deferred();
			captureFetch(async (events) => {
				const event = events[0];
				assert(event);
				if (event.event === "offline_success") {
					started.resolve();
					await release.promise;
					return accepted(events);
				}
				return Response.json({
					results: { [event.uuid]: { result: "drop" } },
				});
			});
			const success = runtime.capture("offline-user", "offline_success");
			await started.promise;
			await expect(
				runtime.capture("offline-user", "offline_failure"),
			).rejects.toThrow();
			release.resolve();
			await success;
		});
	});
}
