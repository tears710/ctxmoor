import { describe, expect, test } from "bun:test";
import {
	ActionInputSchema,
	ActionStatusSchema,
	ActivationKindSchema,
	AgentKindSchema,
	CapabilityDependenciesSchema,
	EvalStatusSchema,
	type Grant,
	GrantSchema,
	LeaseStatusSchema,
	PackStatusSchema,
	PolicySchema,
	type Scope,
	ScopeSchema,
	type ToolGrant,
	ToolGrantSchema,
} from "../src";

const scope: Scope = {
	resourceType: "document",
	resourceIds: ["doc_1"],
	actions: ["read"],
};
const constraints: ToolGrant = {
	mode: "allow",
	scopes: [scope],
	expiresAt: 2000,
	status: "active",
	version: 1,
};
const grant: Grant = {
	id: "grant_1",
	agentId: "agent_1",
	capabilityType: "mcp",
	capabilityId: "capability_1",
	...constraints,
};

describe("external schemas", () => {
	test("validates fixed scope, grant and independent tool constraints", () => {
		expect(ScopeSchema.parse(scope)).toEqual(scope);
		expect(GrantSchema.parse(grant)).toEqual(grant);
		expect(ToolGrantSchema.parse(constraints)).toEqual(constraints);
		expect(PolicySchema.parse({ allowedActions: [] })).toEqual({
			allowedActions: [],
		});
		expect(
			GrantSchema.parse({ ...grant, mode: "deny", scopes: [] }).scopes,
		).toEqual([]);
	});

	test.each([
		{ resourceType: "" },
		{ resourceType: "  " },
		{ resourceIds: [] },
		{ resourceIds: [""] },
		{ resourceIds: ["\t"] },
		{ actions: [] },
		{ actions: ["execute"] },
		{ from: 10, to: 10 },
		{ from: 11, to: 10 },
		{ from: 0.5 },
		{ to: Number.POSITIVE_INFINITY },
		{ from: Number.NaN },
		{ from: Number.MAX_SAFE_INTEGER + 1 },
		{ unexpected: "ignored" },
	])("rejects invalid scope: %j", (override) => {
		expect(ScopeSchema.safeParse({ ...scope, ...override }).success).toBe(
			false,
		);
	});

	test("accepts unbounded, one-sided and pre-epoch intervals without transforming literals", () => {
		for (const interval of [{}, { from: 0 }, { to: 0 }, { from: -10, to: 0 }]) {
			expect(ScopeSchema.parse({ ...scope, ...interval })).toEqual({
				...scope,
				...interval,
			});
		}
		const literals = {
			...scope,
			resourceType: "document*",
			resourceIds: ["doc_?", "*", "**"],
		};
		expect(ScopeSchema.parse(literals)).toEqual(literals);
	});

	test.each([
		{ id: "" },
		{ agentId: " " },
		{ capabilityId: "" },
		{ capabilityType: "tool" },
		{ mode: "write" },
		{ status: "expired" },
		{ version: 0 },
		{ version: -1 },
		{ version: 1.5 },
		{ expiresAt: Number.POSITIVE_INFINITY },
		{ expiresAt: "2000" },
		{ version: Number.MAX_SAFE_INTEGER + 1 },
		{ token: "synthetic-only" },
	])("rejects invalid grant: %j", (override) => {
		expect(GrantSchema.safeParse({ ...grant, ...override }).success).toBe(
			false,
		);
	});

	test("requires explicit grant, dependency and action fields; rejects unknown policy fields", () => {
		expect(GrantSchema.safeParse({ id: "grant_1" }).success).toBe(false);
		expect(
			ToolGrantSchema.safeParse({ ...constraints, version: 0 }).success,
		).toBe(false);
		expect(
			ToolGrantSchema.safeParse({ ...constraints, serverId: "server_1" })
				.success,
		).toBe(false);
		expect(
			PolicySchema.safeParse({ allowedActions: ["execute"] }).success,
		).toBe(false);
		expect(
			PolicySchema.safeParse({
				allowedActions: ["read"],
				resourceIds: ["doc_1"],
			}).success,
		).toBe(false);
		expect(
			CapabilityDependenciesSchema.parse({
				toolRequired: false,
				credentialRequired: true,
			}),
		).toEqual({
			toolRequired: false,
			credentialRequired: true,
		});
		expect(
			CapabilityDependenciesSchema.safeParse({ toolRequired: false }).success,
		).toBe(false);
		expect(
			CapabilityDependenciesSchema.safeParse({
				toolRequired: "false",
				credentialRequired: true,
			}).success,
		).toBe(false);
		expect(ActionInputSchema.safeParse({ external: false }).success).toBe(
			false,
		);
	});
});

test("exports M1 lifecycle enums without invented states", () => {
	expect(AgentKindSchema.options).toEqual(["qoder", "claude_code", "codex"]);
	expect(EvalStatusSchema.options).toEqual(["untested", "passed", "failed"]);
	expect(PackStatusSchema.options).toEqual([
		"draft",
		"preview",
		"active",
		"expired",
		"revoked",
	]);
	expect(LeaseStatusSchema.options).toEqual([
		"issued",
		"active",
		"expired",
		"revoked",
	]);
	expect(ActionStatusSchema.options).toEqual([
		"requested",
		"awaiting_approval",
		"ready",
		"executing",
		"succeeded",
		"failed",
		"unknown",
		"editing",
		"rejected",
		"expired",
		"revoked",
	]);
	expect(ActivationKindSchema.options).toEqual([
		"load",
		"cite",
		"call",
		"deny",
		"writeback",
	]);
	expect(ActionStatusSchema.safeParse("approved").success).toBe(false);
});
