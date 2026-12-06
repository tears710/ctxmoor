import { buildSnapshot, type ContextSnapshot } from "./mock-data";

export type MockState = "ready" | "loading" | "empty" | "error";

const LATENCY_MS = 420;

export function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Temporary stand-in for the daemon tRPC client. CTX-8 replaces this with real
 * `scan` / `capabilities` / `grants` / `credentials` / `packs` / `audit` calls;
 * until then the console runs standalone against `packages/core` types.
 */
export async function fetchSnapshot(
	state: "ready" | "empty",
): Promise<ContextSnapshot> {
	await delay(LATENCY_MS);
	return buildSnapshot(state);
}
