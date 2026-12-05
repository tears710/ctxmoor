import { describe, expect, test } from "bun:test";

import {
	jitteredDelay,
	nextCheckDelay,
	shouldCheckOnFocus,
	UPDATER_TIMING,
} from "./schedule";

describe("jitteredDelay", () => {
	test("stays within the jitter band", () => {
		expect(jitteredDelay(60_000, () => 0)).toBe(48_000);
		expect(jitteredDelay(60_000, () => 0.5)).toBe(60_000);
		expect(jitteredDelay(60_000, () => 1)).toBe(72_000);
	});

	test("never returns a non-positive delay", () => {
		expect(jitteredDelay(1, () => 0)).toBe(1);
	});
});

describe("nextCheckDelay", () => {
	test("retries sooner after a failed check", () => {
		expect(nextCheckDelay("failed")).toBe(UPDATER_TIMING.retryIntervalMs);
		expect(nextCheckDelay("no-update")).toBe(UPDATER_TIMING.intervalMs);
	});
});

describe("shouldCheckOnFocus", () => {
	test("checks when no check has run yet", () => {
		expect(shouldCheckOnFocus(null, 0)).toBe(true);
	});

	test("respects the minimum gap", () => {
		const last = 1_000_000;
		expect(shouldCheckOnFocus(last, last + 29 * 60_000)).toBe(false);
		expect(shouldCheckOnFocus(last, last + 30 * 60_000)).toBe(true);
	});

	test("accepts a custom gap", () => {
		expect(shouldCheckOnFocus(1_000, 2_000, 500)).toBe(true);
	});
});
