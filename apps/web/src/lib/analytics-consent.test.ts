/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	ANALYTICS_CONSENT_KEY,
	type AnalyticsConsent,
	readAnalyticsConsent,
	resetAnalyticsConsent,
	writeAnalyticsConsent,
} from "./analytics-consent";

function memoryStorage(initial: Record<string, string> = {}) {
	const items = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key),
	};
}

describe("analytics consent", () => {
	test("an untouched browser is undecided, which keeps analytics off", () => {
		expect(readAnalyticsConsent(memoryStorage())).toBeNull();
	});

	test("both explicit choices survive a round trip", () => {
		const storage = memoryStorage();
		for (const consent of ["granted", "denied"] satisfies AnalyticsConsent[]) {
			writeAnalyticsConsent(consent, storage);
			expect(readAnalyticsConsent(storage)).toBe(consent);
		}
	});

	test("unknown or legacy values are treated as undecided", () => {
		for (const value of ["", "yes", "true", "1", "GRANTED"]) {
			expect(
				readAnalyticsConsent(memoryStorage({ [ANALYTICS_CONSENT_KEY]: value })),
			).toBeNull();
		}
	});

	test("reset clears a previous decision", () => {
		const storage = memoryStorage();
		writeAnalyticsConsent("granted", storage);
		resetAnalyticsConsent(storage);
		expect(readAnalyticsConsent(storage)).toBeNull();
	});

	test("a blocked storage API degrades to undecided instead of throwing", () => {
		const throwing = {
			getItem: () => {
				throw new Error("SecurityError");
			},
			setItem: () => {
				throw new Error("QuotaExceededError");
			},
			removeItem: () => {
				throw new Error("SecurityError");
			},
		};
		expect(readAnalyticsConsent(throwing)).toBeNull();
		expect(() => writeAnalyticsConsent("denied", throwing)).not.toThrow();
		expect(() => resetAnalyticsConsent(throwing)).not.toThrow();
	});

	test("no storage at all is undecided, not an error", () => {
		expect(readAnalyticsConsent(null)).toBeNull();
		expect(() => writeAnalyticsConsent("denied", null)).not.toThrow();
	});
});
