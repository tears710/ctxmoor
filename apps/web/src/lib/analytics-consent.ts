export const ANALYTICS_CONSENT_KEY = "ctxmoor.analytics-consent.v1";

export type AnalyticsConsent = "granted" | "denied";

type ConsentStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): ConsentStorage | null {
	try {
		return typeof window === "undefined" ? null : window.localStorage;
	} catch {
		return null;
	}
}

/** Undecided returns `null`; analytics stays off until the user grants. */
export function readAnalyticsConsent(
	storage: ConsentStorage | null = defaultStorage(),
): AnalyticsConsent | null {
	if (!storage) return null;
	try {
		const value = storage.getItem(ANALYTICS_CONSENT_KEY);
		return value === "granted" || value === "denied" ? value : null;
	} catch {
		return null;
	}
}

export function writeAnalyticsConsent(
	consent: AnalyticsConsent,
	storage: ConsentStorage | null = defaultStorage(),
): void {
	try {
		storage?.setItem(ANALYTICS_CONSENT_KEY, consent);
	} catch {
		// Private mode or a blocked storage API: treat as undecided next load.
	}
}

export function resetAnalyticsConsent(
	storage: ConsentStorage | null = defaultStorage(),
): void {
	try {
		storage?.removeItem(ANALYTICS_CONSENT_KEY);
	} catch {
		// See writeAnalyticsConsent.
	}
}
