import { describe, expect, spyOn, test } from "bun:test";
import {
	type ActionInput,
	classifyAction,
	type EffectiveGrantInput,
	effectiveGrant,
	type Grant,
	type GrantMode,
	narrowScopes,
	type Scope,
	type ScopeAction,
	type ToolGrant,
} from "../src";

const actions: ScopeAction[] = [
	"read",
	"draft",
	"request",
	"write",
	"delete",
	"send",
];
const now = 1000;

function scope(overrides: Partial<Scope> = {}): Scope {
	return {
		resourceType: "document",
		resourceIds: ["doc_1"],
		actions: ["read"],
		...overrides,
	};
}

function grant(overrides: Partial<Grant> = {}): Grant {
	return {
		id: "grant_1",
		agentId: "agent_1",
		capabilityType: "mcp",
		capabilityId: "capability_1",
		mode: "allow",
		scopes: [scope({ resourceType: "*", resourceIds: ["*"], actions })],
		expiresAt: 2000,
		status: "active",
		version: 1,
		...overrides,
	};
}

function tool(overrides: Partial<ToolGrant> = {}): ToolGrant {
	return {
		mode: "allow",
		scopes: [scope({ resourceType: "*", resourceIds: ["*"], actions })],
		expiresAt: 2000,
		status: "active",
		version: 1,
		...overrides,
	};
}

function input(
	overrides: Partial<EffectiveGrantInput> = {},
): EffectiveGrantInput {
	return {
		packScopes: [scope()],
		capabilityGrant: grant(),
		toolRequired: false,
		credentialRequired: false,
		actionPolicy: { allowedActions: actions },
		now,
		...overrides,
	};
}

function permits(
	scopes: Scope[],
	resourceType: string,
	id: string,
	action: ScopeAction,
	time: number,
) {
	return scopes.some(
		(entry) =>
			(entry.resourceType === "*" || entry.resourceType === resourceType) &&
			(entry.resourceIds.includes("*") || entry.resourceIds.includes(id)) &&
			entry.actions.includes(action) &&
			(entry.from === undefined || time >= entry.from) &&
			(entry.to === undefined || time < entry.to),
	);
}

describe("effectiveGrant", () => {
	test("intersects resource type, IDs, actions, time and applicable dependencies", () => {
		const result = effectiveGrant(
			input({
				packScopes: [
					scope({
						resourceIds: ["doc_1", "doc_2"],
						actions: ["read", "draft"],
						from: 0,
						to: 100,
					}),
				],
				capabilityGrant: grant({
					scopes: [
						scope({
							resourceIds: ["doc_2", "doc_3"],
							actions: ["read", "send"],
							from: 10,
							to: 90,
						}),
					],
				}),
				toolRequired: true,
				toolGrant: tool({
					scopes: [
						scope({
							resourceIds: ["doc_2"],
							actions: ["read", "write"],
							from: 20,
						}),
					],
				}),
				credentialRequired: true,
				credentialScope: [scope({ resourceIds: ["doc_2"], to: 80 })],
				actionPolicy: { allowedActions: ["read"] },
			}),
		);
		expect(result).toEqual({
			allowed: true,
			scopes: [scope({ resourceIds: ["doc_2"], from: 20, to: 80 })],
			reasons: [],
		});
	});

	test("allows literal wildcard type/IDs and preserves missing interval bounds", () => {
		expect(effectiveGrant(input()).scopes).toEqual([scope()]);
		expect(
			effectiveGrant(
				input({
					packScopes: [
						scope({
							resourceType: "*",
							resourceIds: ["*", "redundant"],
							actions,
						}),
					],
					capabilityGrant: grant({
						scopes: [
							scope({
								resourceType: "message",
								resourceIds: ["message_1"],
								from: 0,
							}),
						],
					}),
				}),
			).scopes,
		).toEqual([
			scope({ resourceType: "message", resourceIds: ["message_1"], from: 0 }),
		]);
		expect(
			effectiveGrant(
				input({
					packScopes: [scope({ resourceType: "*", resourceIds: ["*"] })],
				}),
			).scopes,
		).toEqual([scope({ resourceType: "*", resourceIds: ["*"] })]);
	});

	test.each([
		scope({ resourceType: "message" }),
		scope({ resourceIds: ["doc_2"] }),
		scope({ resourceType: "document*" }),
		scope({ resourceIds: ["doc_*"] }),
		scope({ resourceIds: ["doc_?"] }),
		scope({ actions: ["draft"] }),
		scope({ from: 10, to: 20 }),
	])(
		"denies disjoint scopes, including non-wildcard glob-like literals: %j",
		(other) => {
			expect(
				effectiveGrant(
					input({
						packScopes: [scope({ from: 0, to: 10 })],
						capabilityGrant: grant({ scopes: [other] }),
					}),
				),
			).toEqual({
				allowed: false,
				scopes: [],
				reasons: ["empty_intersection"],
			});
		},
	);

	test("does not merge independent scope axes into Cartesian permissions", () => {
		const result = effectiveGrant(
			input({
				packScopes: [
					scope({
						resourceIds: ["doc_1", "doc_2"],
						actions: ["read", "draft"],
					}),
				],
				capabilityGrant: grant({
					scopes: [
						scope({ resourceIds: ["doc_1"], actions: ["read"] }),
						scope({ resourceIds: ["doc_2"], actions: ["draft"] }),
					],
				}),
			}),
		);
		expect(result.scopes).toEqual([
			scope({ resourceIds: ["doc_1"], actions: ["read"] }),
			scope({ resourceIds: ["doc_2"], actions: ["draft"] }),
		]);
		expect(permits(result.scopes, "document", "doc_1", "draft", 0)).toBe(false);
		expect(permits(result.scopes, "document", "doc_2", "read", 0)).toBe(false);
	});

	test.each([
		["readonly", ["read"]],
		["draft", ["read", "draft", "request"]],
		["allow", actions],
	] satisfies [GrantMode, ScopeAction[]][])(
		"enforces %s for both capability and tool modes",
		(mode, permitted) => {
			const broad = [scope({ actions })];
			const capability = effectiveGrant(
				input({ packScopes: broad, capabilityGrant: grant({ mode }) }),
			);
			const requiredTool = effectiveGrant(
				input({
					packScopes: broad,
					toolRequired: true,
					toolGrant: tool({ mode }),
				}),
			);
			expect(capability.scopes[0]?.actions).toEqual(permitted);
			expect(requiredTool.scopes[0]?.actions).toEqual(permitted);
		},
	);

	test.each(["write", "delete", "send"] satisfies ScopeAction[])(
		"draft never directly permits %s",
		(action) => {
			expect(
				effectiveGrant(
					input({
						packScopes: [scope({ actions: [action] })],
						capabilityGrant: grant({ mode: "draft" }),
					}),
				).allowed,
			).toBe(false);
		},
	);

	test("allow is still constrained by scope and action policy, not ID intersection", () => {
		const result = effectiveGrant(
			input({
				packScopes: [
					scope({
						resourceIds: ["draft"],
						actions: ["read", "draft", "write"],
					}),
				],
				actionPolicy: { allowedActions: ["read"] },
			}),
		);
		expect(result.scopes).toEqual([scope({ resourceIds: ["draft"] })]);
		expect(
			effectiveGrant(input({ actionPolicy: { allowedActions: ["send"] } }))
				.allowed,
		).toBe(false);
		expect(
			effectiveGrant(input({ actionPolicy: { allowedActions: [] } })).reasons,
		).toEqual(["policy_empty_actions"]);
	});

	test.each([
		[{ status: "revoked" }, "capability_revoked"],
		[{ expiresAt: now }, "capability_expired"],
		[{ expiresAt: now - 1 }, "capability_expired"],
		[{ mode: "deny" }, "capability_denied"],
		[{ scopes: [] }, "capability_empty_scopes"],
	] satisfies [Partial<Grant>, string][])(
		"rejects invalid capability state: %j",
		(override, reason) => {
			expect(
				effectiveGrant(input({ capabilityGrant: grant(override) })),
			).toEqual({
				allowed: false,
				scopes: [],
				reasons: [reason],
			});
		},
	);

	test.each([
		[{ status: "revoked" }, "tool_revoked"],
		[{ expiresAt: now }, "tool_expired"],
		[{ mode: "deny" }, "tool_denied"],
		[{ scopes: [] }, "tool_empty_scopes"],
	] satisfies [Partial<ToolGrant>, string][])(
		"rejects required tool state: %j",
		(override, reason) => {
			expect(
				effectiveGrant(
					input({ toolRequired: true, toolGrant: tool(override) }),
				),
			).toEqual({
				allowed: false,
				scopes: [],
				reasons: [reason],
			});
		},
	);

	test("denies missing required dependencies, empty ranges and collects reasons", () => {
		expect(
			effectiveGrant(input({ toolRequired: true, credentialRequired: true }))
				.reasons,
		).toEqual(["missing_tool_grant", "missing_credential_scope"]);
		expect(effectiveGrant(input({ packScopes: [] })).reasons).toEqual([
			"pack_empty_scopes",
		]);
		expect(
			effectiveGrant(input({ credentialRequired: true, credentialScope: [] }))
				.reasons,
		).toEqual(["credential_empty_scopes"]);
		expect(
			effectiveGrant(
				input({
					capabilityGrant: grant({
						status: "revoked",
						mode: "deny",
						expiresAt: 0,
						scopes: [],
					}),
				}),
			).reasons,
		).toEqual([
			"capability_revoked",
			"capability_expired",
			"capability_denied",
			"capability_empty_scopes",
		]);
	});

	test("ignores dependencies not applicable, even revoked, empty or malformed ones", () => {
		const expected = effectiveGrant(input());
		expect(
			effectiveGrant(
				input({
					toolGrant: tool({
						status: "revoked",
						mode: "deny",
						expiresAt: 0,
						scopes: [],
					}),
					credentialScope: [],
				}),
			),
		).toEqual(expected);
		expect(
			effectiveGrant(
				input({
					toolGrant: { version: 0 } as ToolGrant,
					credentialScope: [scope({ from: 1, to: 0 })],
				}),
			),
		).toEqual(expected);
	});

	test("rejects disjoint required tool and credential scopes", () => {
		expect(
			effectiveGrant(
				input({
					toolRequired: true,
					toolGrant: tool({ scopes: [scope({ resourceType: "message" })] }),
				}),
			).reasons,
		).toEqual(["empty_intersection"]);
		expect(
			effectiveGrant(
				input({
					credentialRequired: true,
					credentialScope: [scope({ resourceIds: ["doc_2"] })],
				}),
			).reasons,
		).toEqual(["empty_intersection"]);
	});

	test("fails closed on malformed applicable inputs instead of returning scopes", () => {
		for (const malformed of [
			input({ now: Number.NaN }),
			input({ now: Number.POSITIVE_INFINITY }),
			input({ capabilityGrant: grant({ version: 0 }) }),
			input({ packScopes: [scope({ from: 20, to: 10 })] }),
			{ ...input(), now: undefined },
			{ ...input(), toolRequired: undefined },
		]) {
			expect(effectiveGrant(malformed as EffectiveGrantInput)).toEqual({
				allowed: false,
				scopes: [],
				reasons: ["invalid_input"],
			});
		}
		expect(
			effectiveGrant(
				input({ toolRequired: true, toolGrant: tool({ version: 0 }) }),
			).reasons,
		).toEqual(["invalid_tool_grant"]);
		expect(
			effectiveGrant(
				input({
					credentialRequired: true,
					credentialScope: [scope({ actions: [] })],
				}),
			).reasons,
		).toEqual(["invalid_credential_scope"]);
	});

	test("uses only explicit now, keeps scope time separate from expiry, and does not mutate", () => {
		const value = input({ capabilityGrant: grant({ expiresAt: now + 1 }) });
		const before = JSON.stringify(value);
		const clock = spyOn(Date, "now").mockImplementation(() => {
			throw new Error("Implicit clock forbidden");
		});
		try {
			const first = effectiveGrant(value);
			expect(first.allowed).toBe(true);
			expect(first).toEqual(effectiveGrant(value));
			expect(effectiveGrant({ ...value, now: now + 1 }).reasons).toEqual([
				"capability_expired",
			]);
			expect(
				effectiveGrant(input({ packScopes: [scope({ from: 3000, to: 4000 })] }))
					.scopes,
			).toEqual([scope({ from: 3000, to: 4000 })]);
			first.scopes[0]?.resourceIds.push("mutation");
			expect(JSON.stringify(value)).toBe(before);
		} finally {
			clock.mockRestore();
		}
	});

	test("pairwise scope unions equal permission conjunction over a synthetic grid", () => {
		const sets: Scope[][] = [
			[scope({ resourceType: "*", resourceIds: ["*"], actions })],
			[
				scope({ from: 0, to: 10 }),
				scope({ resourceIds: ["doc_2"], actions: ["draft"], from: 10, to: 20 }),
			],
			[
				scope({
					resourceType: "message",
					resourceIds: ["doc_1"],
					actions: ["request"],
					to: 0,
				}),
			],
			[
				scope({
					resourceIds: ["doc_1", "doc_2"],
					actions: ["read", "draft"],
					from: 10,
				}),
			],
			[scope({ resourceIds: ["*"], actions: ["draft"], from: 0, to: 20 })],
			[scope({ resourceType: "document*", resourceIds: ["doc_*"], to: 10 })],
		];
		for (const packScopes of sets) {
			for (const capabilityScopes of sets) {
				const effective = effectiveGrant(
					input({
						packScopes,
						capabilityGrant: grant({ scopes: capabilityScopes }),
					}),
				);
				for (const resourceType of ["document", "message", "document*"]) {
					for (const id of ["doc_1", "doc_2", "doc_3", "doc_*"]) {
						for (const action of actions) {
							for (const time of [-1, 0, 9, 10, 19, 20]) {
								expect(
									permits(effective.scopes, resourceType, id, action, time),
								).toBe(
									permits(packScopes, resourceType, id, action, time) &&
										permits(capabilityScopes, resourceType, id, action, time),
								);
							}
						}
					}
				}
			}
		}
	});
});

describe("narrowScopes", () => {
	test("allows exact scopes, proper subsets, empty children and unbounded parents", () => {
		const parent = [
			scope({
				resourceIds: ["doc_1", "doc_2"],
				actions: ["read", "draft"],
				from: 0,
				to: 20,
			}),
		];
		const child = [scope({ from: 5, to: 10 })];
		expect(narrowScopes(parent, parent)).toEqual(parent);
		expect(narrowScopes(parent, child)).toEqual(child);
		expect(narrowScopes(parent, [])).toEqual([]);
		expect(narrowScopes([], [])).toEqual([]);
		expect(narrowScopes(grant().scopes, child)).toEqual(child);
		const clone = narrowScopes(parent, child);
		clone[0]?.actions.push("write");
		expect(child[0]?.actions).toEqual(["read"]);
	});

	test("uses union coverage across independent IDs and actions without multiplying permissions", () => {
		const parent = [
			scope({ resourceIds: ["doc_1"], actions: ["read"] }),
			scope({ resourceIds: ["doc_2"], actions: ["draft"] }),
		];
		expect(narrowScopes(parent, parent)).toEqual(parent);
		expect(() =>
			narrowScopes(parent, [
				scope({ resourceIds: ["doc_1", "doc_2"], actions: ["read", "draft"] }),
			]),
		).toThrow("exceed");
		expect(
			narrowScopes(
				[scope({ actions: ["read"] }), scope({ actions: ["draft"] })],
				[scope({ actions: ["read", "draft"] })],
			),
		).toEqual([scope({ actions: ["read", "draft"] })]);
		expect(
			narrowScopes(
				[scope({ resourceIds: ["doc_1"] }), scope({ resourceIds: ["doc_2"] })],
				[scope({ resourceIds: ["doc_1", "doc_2"] })],
			),
		).toEqual([scope({ resourceIds: ["doc_1", "doc_2"] })]);
	});

	test("accepts adjacent/overlapping half-open time union in any parent order", () => {
		const child = [scope({ from: 0, to: 30 })];
		expect(
			narrowScopes(
				[
					scope({ from: 20, to: 30 }),
					scope({ from: 0, to: 10 }),
					scope({ from: 10, to: 25 }),
				],
				child,
			),
		).toEqual(child);
		expect(
			narrowScopes([scope({ to: 0 }), scope({ from: 0 })], [scope()]),
		).toEqual([scope()]);
		expect(
			narrowScopes(
				[scope({ to: 5 }), scope({ from: 0, to: 10 })],
				[scope({ to: 10 })],
			),
		).toEqual([scope({ to: 10 })]);
		expect(
			narrowScopes(
				[scope({ from: 0, to: 10 }), scope({ from: 5 })],
				[scope({ from: 0 })],
			),
		).toEqual([scope({ from: 0 })]);
	});

	test.each([
		scope({ resourceType: "message" }),
		scope({ resourceType: "*" }),
		scope({ resourceIds: ["doc_2"] }),
		scope({ resourceIds: ["*"] }),
		scope({ actions: ["write"] }),
		scope({ from: -1, to: 10 }),
		scope({ from: 0, to: 21 }),
		scope({ from: 0 }),
		scope({ to: 20 }),
	])("rejects resource, ID, action or interval expansion: %j", (child) => {
		expect(() => narrowScopes([scope({ from: 0, to: 20 })], [child])).toThrow(
			"exceed",
		);
	});

	test("rejects uncovered time gaps and does not borrow another resource/action interval", () => {
		const child = [scope({ from: 0, to: 20 })];
		for (const later of [
			scope({ from: 11, to: 20 }),
			scope({ from: 10, to: 20, resourceIds: ["doc_2"] }),
			scope({ from: 10, to: 20, resourceType: "message" }),
			scope({ from: 10, to: 20, actions: ["draft"] }),
		]) {
			expect(() =>
				narrowScopes([scope({ from: 0, to: 10 }), later], child),
			).toThrow("exceed");
		}
		expect(() => narrowScopes([], [scope()])).toThrow("exceed");
		expect(() =>
			narrowScopes([scope({ from: 0, to: 10 })], [scope({ from: 10, to: 20 })]),
		).toThrow("exceed");
	});

	test("only literal star grants all; finite parent types and IDs cannot cover wildcard children", () => {
		expect(() =>
			narrowScopes(
				[scope({ resourceType: "document*", resourceIds: ["doc_*"] })],
				[scope()],
			),
		).toThrow("exceed");
		expect(
			narrowScopes(
				[scope({ resourceType: "document*", resourceIds: ["doc_*"] })],
				[scope({ resourceType: "document*", resourceIds: ["doc_*"] })],
			),
		).toEqual([scope({ resourceType: "document*", resourceIds: ["doc_*"] })]);
		expect(() =>
			narrowScopes(
				[scope(), scope({ resourceType: "message" })],
				[scope({ resourceType: "*" })],
			),
		).toThrow("exceed");
		expect(() =>
			narrowScopes(
				[scope(), scope({ resourceIds: ["doc_2"] })],
				[scope({ resourceIds: ["*"] })],
			),
		).toThrow("exceed");
	});

	test("validates external scopes before narrowing", () => {
		expect(() => narrowScopes([scope()], [scope({ actions: [] })])).toThrow();
		expect(() => narrowScopes([scope({ from: 2, to: 1 })], [])).toThrow();
	});
});

describe("classifyAction", () => {
	test("checks all flag combinations with G3 taking precedence", () => {
		for (const external of [false, true]) {
			for (const reversible of [false, true]) {
				for (const sensitive of [false, true]) {
					for (const systemWrite of [false, true]) {
						const result = classifyAction({
							external,
							reversible,
							sensitive,
							systemWrite,
						});
						expect(result).toBe(
							external || sensitive || !reversible
								? "g3"
								: systemWrite
									? "g2"
									: "g1",
						);
					}
				}
			}
		}
	});

	test("rejects malformed flags instead of misclassifying truthy strings", () => {
		expect(() =>
			classifyAction({
				external: "false",
				reversible: true,
				sensitive: false,
				systemWrite: false,
			} as unknown as ActionInput),
		).toThrow();
	});
});
