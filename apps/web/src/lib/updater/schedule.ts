export const UPDATER_TIMING = {
	startupDelayMs: 30_000,
	intervalMs: 60 * 60_000,
	retryIntervalMs: 15 * 60_000,
	focusMinGapMs: 30 * 60_000,
	jitterRatio: 0.2,
} as const;

export type CheckOutcome = "no-update" | "failed";

export function jitteredDelay(
	milliseconds: number,
	random: () => number = Math.random,
): number {
	const factor = 1 + (random() * 2 - 1) * UPDATER_TIMING.jitterRatio;
	return Math.max(1, Math.round(milliseconds * factor));
}

export function nextCheckDelay(outcome: CheckOutcome): number {
	return outcome === "failed"
		? UPDATER_TIMING.retryIntervalMs
		: UPDATER_TIMING.intervalMs;
}

export function shouldCheckOnFocus(
	lastCheckStartedAt: number | null,
	now: number,
	minGapMs: number = UPDATER_TIMING.focusMinGapMs,
): boolean {
	if (lastCheckStartedAt === null) return true;
	return now - lastCheckStartedAt >= minGapMs;
}
