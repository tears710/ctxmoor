import { describe, expect, test } from "bun:test";
import {
	type Capability,
	checkCompat,
	type PeerDescriptor,
	PROTOCOL_VERSION,
} from "../src/protocol";

function descriptor(overrides: Partial<PeerDescriptor> = {}): PeerDescriptor {
	return {
		surface: "cloud",
		productVersion: "0.1.0",
		protocolVersion: PROTOCOL_VERSION,
		schemaVersion: 2,
		capabilities: ["auth.session", "context.sync.push", "context.sync.pull"],
		...overrides,
	};
}

describe("checkCompat", () => {
	test("accepts peers with the same protocol and non-ahead schema", () => {
		const result = checkCompat(descriptor(), descriptor());
		expect(result).toEqual({
			ok: true,
			issues: [],
			granted: ["auth.session", "context.sync.push", "context.sync.pull"],
		});
	});

	test("rejects protocol versions outside the supported window", () => {
		for (const protocolVersion of [0, PROTOCOL_VERSION + 1]) {
			const result = checkCompat(descriptor(), descriptor({ protocolVersion }));
			expect(result.ok).toBe(false);
			expect(result.issues.map((issue) => issue.code)).toEqual([
				"protocol_out_of_range",
			]);
		}
	});

	test("rejects a remote schema that is ahead of the local schema", () => {
		const result = checkCompat(
			descriptor({ schemaVersion: 2 }),
			descriptor({ schemaVersion: 3 }),
		);
		expect(result.ok).toBe(false);
		expect(result.issues.map((issue) => issue.code)).toEqual(["schema_ahead"]);
	});

	test("accepts a local schema that is ahead of the remote schema", () => {
		const result = checkCompat(
			descriptor({ schemaVersion: 3 }),
			descriptor({ schemaVersion: 2 }),
		);
		expect(result.ok).toBe(true);
	});

	test("reports capabilities required by the local peer but missing remotely", () => {
		const required: Capability[] = ["context.sync.push"];
		const result = checkCompat(
			descriptor(),
			descriptor({ capabilities: ["auth.session"] }),
			{ requires: required },
		);
		expect(result.ok).toBe(false);
		expect(result.issues.map((issue) => issue.code)).toEqual([
			"missing_capability",
		]);
		expect(result.granted).toEqual(["auth.session"]);
	});

	test("only grants capabilities supported by both peers", () => {
		const result = checkCompat(
			descriptor({ capabilities: ["auth.session", "system.status"] }),
			descriptor({ capabilities: ["auth.session", "context.sync.pull"] }),
		);
		expect(result.granted).toEqual(["auth.session"]);
	});
});
