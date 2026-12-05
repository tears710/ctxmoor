import { expect, test } from "bun:test";
import { runM1Smoke } from "./m1-smoke";

// Fixed fixture ports refuse existing listeners; run this test independently.
test("isolated M1 real Better Auth + daemon HTTP + MCP SDK smoke", async () => {
	const summary = await runM1Smoke();
	expect(summary.failed).toBe(0);
	expect(summary.steps).toHaveLength(12);
	expect(summary.steps.every((step) => step.passed)).toBe(true);
}, 120_000);
