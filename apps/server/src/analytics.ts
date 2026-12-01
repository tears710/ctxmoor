import { PostHog } from "posthog-node";

import { ENV } from "./env.server";

export const posthog = ENV.POSTHOG_PROJECT_TOKEN
	? new PostHog(ENV.POSTHOG_PROJECT_TOKEN, {
			host: ENV.POSTHOG_HOST ?? "https://us.i.posthog.com",
			flushAt: 1,
			flushInterval: 1000,
		})
	: null;

export function captureServerEvent(
	distinctId: string,
	event: string,
	properties?: Record<string, unknown>,
) {
	posthog?.capture({ distinctId, event, properties });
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
