import { PostHog } from "posthog-node";

import { ENV } from "./env.server";

export const posthog = ENV.POSTHOG_PROJECT_TOKEN
	? new PostHog(ENV.POSTHOG_PROJECT_TOKEN, {
			host: ENV.POSTHOG_HOST ?? "https://us.i.posthog.com",
			flushAt: 1,
			flushInterval: 1000,
		})
	: null;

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

async function shutdownAnalytics() {
	await posthog?.shutdown();
}

process.once("beforeExit", shutdownAnalytics);
process.once("SIGINT", () => {
	void shutdownAnalytics().finally(() => process.exit(0));
});
process.once("SIGTERM", () => {
	void shutdownAnalytics().finally(() => process.exit(0));
});
