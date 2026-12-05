import { PROTOCOL_VERSION } from "@ctxmoor/core/protocol";
import { PRODUCT_VERSION } from "@ctxmoor/core/version.generated";

import { isTauri } from "@/lib/desktop";

import type { FeedbackDiagnostics } from "./types";

export function collectFeedbackDiagnostics(
	overrides: Partial<FeedbackDiagnostics> = {},
): FeedbackDiagnostics {
	const nav = typeof navigator === "undefined" ? undefined : navigator;
	return {
		surface: isTauri() ? "desktop" : "web",
		productVersion: PRODUCT_VERSION,
		protocolVersion: PROTOCOL_VERSION,
		platform: nav?.platform,
		locale: nav?.language,
		timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		viewport:
			typeof window === "undefined"
				? undefined
				: `${window.innerWidth}x${window.innerHeight}`,
		route: typeof window === "undefined" ? undefined : window.location.pathname,
		userAgent: nav?.userAgent,
		...overrides,
	};
}
