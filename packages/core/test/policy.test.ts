import { describe, expect, test } from "bun:test";
import {
	classifyAction,
	coverScope,
	type EffectiveGrantInput,
	effectiveGrant,
	intersectScopes,
	modeAllowsAction,
	narrowScopes,
	resolveMode,
	scopeVisible,
} from "../src/policy";

const NOW = 1_700_000_000_000;

function input(
	overrides: Partial<EffectiveGrantInput> = {},
): EffectiveGrantInput {
	return {
		packScopes: ["mcp:github", "skill:brief"],
		capabilityGrant: {
			mode: "allow",
			scopes: ["mcp:github:read", "skill:brief:read"],
			status: "active",
			expiresAt: NOW + 60_000,
		},
		toolGrant: {
			mode: "readonly",
			scopes: ["mcp:github:read"],
			status: "active",
			expiresAt: NOW + 60_000,
		},
		credentialScope: ["mcp:github:read"],
		actionPolicy: { scopes: ["mcp:github", "skill:brief"] },
		now: NOW,
		...overrides,
	};
}

describe("narrowScopes", () => {
	test("accepts equal and child scopes", () => {
		expect(
			narrowScopes(["mcp:github"], ["mcp:github", "mcp:github:read"]),
		).toEqual(["mcp:github", "mcp:github:read"]);
	});

	test("deduplicates the result", () => {
		expect(narrowScopes(["mcp"], ["mcp:read", "mcp:read"])).toEqual([
			"mcp:read",
		]);
	});

	test("throws when the child widens the parent", () => {
		expect(() => narrowScopes(["mcp:github:read"], ["mcp:github"])).toThrow(
			/scope exceeds parent/,
		);
	});

	test("treats prefixes as segment boundaries, not string prefixes", () => {
		expect(() => narrowScopes(["mcp:git"], ["mcp:github"])).toThrow(
			/scope exceeds parent/,
		);
	});

	test("empty child is always allowed", () => {
		expect(narrowScopes(["mcp:github"], [])).toEqual([]);
	});
});

describe("intersectScopes", () => {
	test("keeps the narrowest scope of each pair", () => {
		expect(intersectScopes([["mcp:github"], ["mcp:github:read"]])).toEqual([
			"mcp:github:read",
		]);
	});

	test("drops unrelated scopes", () => {
		expect(intersectScopes([["mcp:github"], ["skill:brief"]])).toEqual([]);
	});

	test("returns empty when any set is empty", () => {
		expect(intersectScopes([["mcp:github"], []])).toEqual([]);
	});
});

describe("effectiveGrant", () => {
	test("allows and returns the five-way intersection", () => {
		const result = effectiveGrant(input());
		expect(result).toEqual({
			allowed: true,
			scopes: ["mcp:github:read"],
			reasons: [],
		});
	});

	test("denies grant mode deny", () => {
		const result = effectiveGrant(
			input({ capabilityGrant: { mode: "deny", scopes: ["mcp:github:read"] } }),
		);
		expect(result.allowed).toBe(false);
		expect(result.scopes).toEqual([]);
		expect(result.reasons).toContain("grant_mode_deny");
	});

	test("denies pending or revoked grants", () => {
		const result = effectiveGrant(
			input({
				capabilityGrant: {
					mode: "allow",
					scopes: ["mcp:github"],
					status: "pending",
				},
			}),
		);
		expect(result.reasons).toContain("grant_status_pending");
	});

	test("denies expired grants using the injected clock", () => {
		const result = effectiveGrant(
			input({
				capabilityGrant: {
					mode: "allow",
					scopes: ["mcp:github:read"],
					status: "active",
					expiresAt: NOW,
				},
			}),
		);
		expect(result.reasons).toContain("grant_expired");
	});

	test("denies tool grants that widen the parent grant", () => {
		const result = effectiveGrant(
			input({
				capabilityGrant: {
					mode: "allow",
					scopes: ["mcp:github:read"],
					status: "active",
				},
				toolGrant: { mode: "allow", scopes: ["mcp:github"], status: "active" },
			}),
		);
		expect(result.reasons).toContain("tool_grant_exceeds_parent");
	});

	test("denies an empty credential scope", () => {
		expect(effectiveGrant(input({ credentialScope: [] })).reasons).toContain(
			"credential_scopes_empty",
		);
	});

	test("denies when policy denies", () => {
		expect(
			effectiveGrant(input({ actionPolicy: { scopes: ["mcp"], deny: true } }))
				.reasons,
		).toContain("policy_denied");
	});

	test("denies when no scope overlaps", () => {
		const result = effectiveGrant(input({ packScopes: ["file:local"] }));
		expect(result.allowed).toBe(false);
		expect(result.reasons).toContain("no_scope_intersection");
	});

	test("works without tool or credential steps", () => {
		const result = effectiveGrant({
			packScopes: ["mcp:github"],
			capabilityGrant: {
				mode: "allow",
				scopes: ["mcp:github:read"],
				status: "active",
			},
			actionPolicy: { scopes: ["mcp:github"] },
			now: NOW,
		});
		expect(result.allowed).toBe(true);
		expect(result.scopes).toEqual(["mcp:github:read"]);
	});
});

describe("grant modes", () => {
	test("resolveMode picks the most permissive mode", () => {
		expect(resolveMode(["readonly", "allow", "draft"])).toBe("allow");
		expect(resolveMode(["deny", "readonly"])).toBe("readonly");
		expect(resolveMode([])).toBe("deny");
	});

	test("readonly never allows actions, draft allows only G1", () => {
		expect(modeAllowsAction("readonly", "g1")).toBe(false);
		expect(modeAllowsAction("draft", "g1")).toBe(true);
		expect(modeAllowsAction("draft", "g2")).toBe(false);
		expect(modeAllowsAction("draft", "g3")).toBe(false);
		expect(modeAllowsAction("allow", "g3")).toBe(true);
		expect(modeAllowsAction("deny", "g1")).toBe(false);
	});
});

describe("scope visibility for row-level ACL", () => {
	test("untagged objects are visible to everyone", () => {
		expect(scopeVisible([], [])).toBe(true);
		expect(scopeVisible(["a:b"], [])).toBe(true);
	});

	test("tagged objects need a covering grant", () => {
		expect(scopeVisible(["source:local"], ["source:local:crm"])).toBe(true);
		expect(scopeVisible(["source:local:crm"], ["source:local"])).toBe(false);
		expect(scopeVisible(["source:other"], ["source:local:crm"])).toBe(false);
	});

	test("coverScope respects segment boundaries", () => {
		expect(coverScope("mcp:github", "mcp:github:read")).toBe(true);
		expect(coverScope("mcp:git", "mcp:github")).toBe(false);
	});
});

describe("classifyAction", () => {
	test("G1 for internal reversible actions", () => {
		expect(
			classifyAction({ actionType: "draft.summary", targetScope: "internal" }),
		).toBe("g1");
	});

	test("G2 for rollbackable system writes", () => {
		expect(
			classifyAction({ actionType: "db.update", targetScope: "system" }),
		).toBe("g2");
		expect(
			classifyAction({ actionType: "db.update", writesSystem: true }),
		).toBe("g2");
	});

	test("G3 for external, irreversible or sensitive actions", () => {
		expect(
			classifyAction({ actionType: "email.send", targetScope: "external" }),
		).toBe("g3");
		expect(
			classifyAction({ actionType: "file.delete", reversible: false }),
		).toBe("g3");
		expect(classifyAction({ actionType: "crm.share", sensitive: true })).toBe(
			"g3",
		);
		expect(
			classifyAction({ actionType: "post.publish", externallyVisible: true }),
		).toBe("g3");
	});
});
