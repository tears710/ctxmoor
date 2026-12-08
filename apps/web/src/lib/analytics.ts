import posthog from "posthog-js";

import { ENV } from "../env";
import {
	readAnalyticsConsent,
	writeAnalyticsConsent,
} from "./analytics-consent";

let initialized = false;
let identifiedUserId: string | null = null;

export function analyticsConfigured(): boolean {
	return Boolean(ENV.VITE_POSTHOG_PROJECT_TOKEN);
}

export function analyticsConsentPending(): boolean {
	return analyticsConfigured() && readAnalyticsConsent() === null;
}

export function initAnalytics() {
	if (initialized || !ENV.VITE_POSTHOG_PROJECT_TOKEN) return;
	if (readAnalyticsConsent() !== "granted") return;
	posthog.init(ENV.VITE_POSTHOG_PROJECT_TOKEN, {
		api_host: ENV.VITE_POSTHOG_HOST ?? "https://us.i.posthog.com",
		defaults: "2025-05-24",
		capture_pageview: "history_change",
		person_profiles: "identified_only",
	});
	initialized = true;
}

export function grantAnalyticsConsent() {
	writeAnalyticsConsent("granted");
	initAnalytics();
}

export function denyAnalyticsConsent() {
	writeAnalyticsConsent("denied");
}

type SessionUser = {
	id: string;
	email: string;
	name?: string | null;
};

type CaptureOptions = {
	/** Send immediately instead of waiting for the normal batch window. */
	sendInstantly?: boolean;
};

export function identifyAnalyticsUser(user: SessionUser | null | undefined) {
	if (!initialized) return;
	if (user) {
		if (identifiedUserId === user.id) return;
		identifiedUserId = user.id;
		posthog.identify(user.id, { email: user.email, name: user.name });
	} else if (identifiedUserId) {
		identifiedUserId = null;
		posthog.reset();
	}
}

export function captureAnalyticsEvent(
	event: string,
	properties?: Record<string, unknown>,
	options?: CaptureOptions,
) {
	if (!initialized) return;
	posthog.capture(
		event,
		properties,
		options?.sendInstantly ? { send_instantly: true } : undefined,
	);
}
