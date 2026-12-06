import { describe, expect, test } from "bun:test";
import { diffScopes, toMatrixState } from "../src/authorization";
import { credentialHandleSchema } from "../src/schema/capability";

describe("toMatrixState", () => {
	test("keeps the three grantable modes", () => {
		expect(toMatrixState("allow")).toBe("allow");
		expect(toMatrixState("readonly")).toBe("readonly");
		expect(toMatrixState("draft")).toBe("draft");
	});

	test("collapses deny, missing and expired grants to none", () => {
		expect(toMatrixState("deny")).toBe("none");
		expect(toMatrixState(null)).toBe("none");
		expect(toMatrixState(undefined)).toBe("none");
		expect(toMatrixState("allow", true)).toBe("none");
	});
});

describe("diffScopes", () => {
	test("reports equal sets as unchanged", () => {
		expect(diffScopes(["mcp:github"], ["mcp:github"])).toEqual({
			added: [],
			removed: [],
			widened: [],
			unchanged: ["mcp:github"],
		});
	});

	test("treats narrower scopes as additions, not widening", () => {
		const diff = diffScopes(["mcp:github"], ["mcp:github:read"]);
		expect(diff.added).toEqual(["mcp:github:read"]);
		expect(diff.widened).toEqual([]);
	});

	test("flags a broader scope as widening", () => {
		const diff = diffScopes(["mcp:github:read"], ["mcp:github"]);
		expect(diff.widened).toEqual(["mcp:github"]);
	});

	test("reports removed scopes", () => {
		expect(
			diffScopes(["mcp:github", "skill:brief"], ["mcp:github"]).removed,
		).toEqual(["skill:brief"]);
	});
});

describe("credentialHandleSchema", () => {
	test("accepts live and test handles", () => {
		expect(credentialHandleSchema.safeParse("ctx_live_ab12cd34").success).toBe(
			true,
		);
		expect(credentialHandleSchema.safeParse("ctx_test_ab12cd34").success).toBe(
			true,
		);
	});

	test("rejects wrong prefix, length or charset", () => {
		expect(credentialHandleSchema.safeParse("ctx_prod_ab12cd34").success).toBe(
			false,
		);
		expect(credentialHandleSchema.safeParse("ctx_live_ab12cd3").success).toBe(
			false,
		);
		expect(credentialHandleSchema.safeParse("ctx_live_AB12CD34").success).toBe(
			false,
		);
	});
});
