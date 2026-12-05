import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { narrowScopes, type Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import { createDatabase, type DaemonDatabase } from "../db/index";
import { migrateDatabase } from "../db/migrate";
import {
	agentGrants,
	auditEvents,
	credentialBindings,
	mcpServers,
	skillPacks,
} from "../db/schema";
import {
	getCapability,
	listCapabilities,
	type McpInput,
	RegistryService,
	type SkillInput,
} from "./registry";

let database: DaemonDatabase;
let registry: RegistryService;
let clock: number;
const actor = "owner-fixture";
const scopes: Scope[] = [
	{
		resourceType: "repository",
		resourceIds: ["a"],
		actions: ["read"],
		from: 10,
		to: 20,
	},
	{
		resourceType: "repository",
		resourceIds: ["b"],
		actions: ["write"],
		from: 10,
		to: 20,
	},
];
const dependencies = { toolRequired: false, credentialRequired: false };
function skill(overrides: Partial<SkillInput> = {}): SkillInput {
	return {
		name: "Notes",
		version: "1.0",
		sourcePath: "/synthetic/skills/notes",
		compatibleAgents: ["qoder", "claude_code", "codex"],
		manifest: { description: "Synthetic metadata only", scopes, dependencies },
		...overrides,
	};
}
function mcp(overrides: Partial<McpInput> = {}): McpInput {
	return {
		name: "Documents",
		version: "1.0",
		transport: "stdio",
		command: { command: "node", args: ["server.js"], envNames: ["API_KEY"] },
		tools: [
			{ name: "read", scopes: [scopes[0]!], dependencies },
			{ name: "write", scopes: [scopes[1]!], dependencies },
		],
		...overrides,
	};
}
function credential(
	status: "active" | "expired" | "revoked" = "active",
	credentialScopes = scopes,
	id = `credential-${status}`,
): string {
	database
		.insert(credentialBindings)
		.values({
			id,
			provider: "fixture",
			version: 3,
			keychainService: "never-opened-fixture",
			keychainAccount: "never-opened-fixture",
			handlePrefix: "handle",
			scopesJson: credentialScopes,
			status,
		})
		.run();
	return id;
}
function rejectAudits(): void {
	database.$client.exec(
		"CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END",
	);
}
function checks(
	report: Record<string, unknown> | null,
): { name: string; passed: boolean }[] {
	return report?.checks as { name: string; passed: boolean }[];
}
beforeEach(async () => {
	database = createDatabase(":memory:");
	await migrateDatabase(database);
	clock = 1000;
	registry = new RegistryService(database, { now: () => clock });
});
afterEach(() => database.$client.close());

describe("immutable version registry and transaction audit", () => {
	test("registers strict structured skill and MCP metadata as untested with real actor audit", () => {
		const registeredSkill = registry.registerSkill(skill(), actor);
		const registeredMcp = registry.registerMcp(mcp(), actor);
		expect(registeredSkill.evalStatus).toBe("untested");
		expect(registeredMcp.evalStatus).toBe("untested");
		expect(registeredSkill.evalReport).toBeNull();
		expect(registeredSkill.scopes).toEqual(scopes);
		expect(database.select().from(skillPacks).get()?.manifestJson).toEqual(
			skill().manifest,
		);
		expect(database.select().from(mcpServers).get()?.commandJson).toEqual(
			mcp().command!,
		);
		const audits = database.select().from(auditEvents).all();
		expect(audits).toHaveLength(2);
		expect(
			audits.every(
				(event) =>
					event.actor === actor && event.policyJson.operation === "register",
			),
		).toBe(true);
		expect(JSON.stringify(audits)).not.toContain("server.js");
		expect(listCapabilities(database)).toHaveLength(2);
		expect(listCapabilities(database, "skill")).toEqual([registeredSkill]);
		expect(database.select().from(agentGrants).all()).toEqual([]);
	});

	test("duplicate versions reject without changing history; new versions remain untested", () => {
		const first = registry.registerSkill(skill(), actor);
		registry.evaluate("skill", first.id, actor);
		expect(() =>
			registry.registerSkill(skill({ sourcePath: "/different" }), actor),
		).toThrow();
		const next = registry.registerSkill(
			skill({ version: "2.0", sourcePath: "/different" }),
			actor,
		);
		expect(next.id).not.toBe(first.id);
		expect(next.evalStatus).toBe("untested");
		expect(next.evalReport).toBeNull();
		expect(getCapability(database, "skill", first.id).evalStatus).toBe(
			"passed",
		);
		const server = registry.registerMcp(mcp(), actor);
		registry.evaluate("mcp", server.id, actor);
		expect(() => registry.registerMcp(mcp(), actor)).toThrow();
		expect(
			registry.registerMcp(mcp({ version: "2.0" }), actor).evalStatus,
		).toBe("untested");
		expect(database.select().from(auditEvents).all()).toHaveLength(6);
	});

	test("never updates manifest/connection fields; deprecation only changes soft state", () => {
		const record = registry.registerSkill(skill(), actor);
		const server = registry.registerMcp(mcp(), actor);
		expect(() =>
			database
				.update(skillPacks)
				.set({ sourcePath: "/mutated" })
				.where(eq(skillPacks.id, record.id))
				.run(),
		).toThrow();
		expect(() =>
			database
				.update(mcpServers)
				.set({ commandJson: { command: "other", args: [] } })
				.where(eq(mcpServers.id, server.id))
				.run(),
		).toThrow();
		expect(
			registry.deprecate("skill", record.id, "owner-deprecating").status,
		).toBe("deprecated");
		expect(registry.deprecate("mcp", server.id, actor).status).toBe(
			"deprecated",
		);
		expect(database.select().from(skillPacks).get()?.manifestJson).toEqual(
			skill().manifest,
		);
		expect(registry.evaluate("skill", record.id, actor).evalStatus).toBe(
			"failed",
		);
		expect(registry.evaluate("mcp", server.id, actor).evalStatus).toBe(
			"failed",
		);
		expect(
			database
				.select()
				.from(auditEvents)
				.all()
				.some((event) => event.actor === "owner-deprecating"),
		).toBe(true);
	});

	test("credential capability has the actual version/scopes/status and no invented evaluation", () => {
		const id = credential();
		const record = getCapability(database, "credential", id);
		expect(record.version).toBe(3);
		expect(record.scopes).toEqual(scopes);
		expect(record.status).toBe("active");
		expect(record.evalStatus).toBeNull();
		expect(record.evalReport).toBeNull();
		expect(JSON.stringify(record)).not.toContain("never-opened");
		expect(() => registry.deprecate("credential", id, actor)).toThrow();
		expect(() => getCapability(database, "skill", "missing")).toThrow(
			"not found",
		);
	});

	test("MCP scope aggregation preserves independent objects without cross-product permissions", () => {
		const record = registry.registerMcp(mcp(), actor);
		expect(record.scopes).toEqual(scopes);
		expect(() =>
			narrowScopes(record.scopes, [{ ...scopes[0]!, actions: ["write"] }]),
		).toThrow();
		expect(record.dependencies.toolRequired).toBe(true);
	});

	test("audit rejection rolls back both registration types", () => {
		rejectAudits();
		expect(() => registry.registerSkill(skill(), actor)).toThrow();
		expect(() => registry.registerMcp(mcp(), actor)).toThrow();
		expect(listCapabilities(database)).toEqual([]);
		expect(database.select().from(auditEvents).all()).toEqual([]);
	});

	test("audit rejection rolls back evaluation and deprecation, including an already passed report", () => {
		const record = registry.registerSkill(skill(), actor);
		const server = registry.registerMcp(mcp(), actor);
		const passed = registry.evaluate("skill", record.id, actor);
		rejectAudits();
		clock = 2000;
		expect(() => registry.evaluate("skill", record.id, actor)).toThrow();
		expect(() => registry.evaluate("mcp", server.id, actor)).toThrow();
		expect(() => registry.deprecate("skill", record.id, actor)).toThrow();
		expect(() => registry.deprecate("mcp", server.id, actor)).toThrow();
		expect(getCapability(database, "skill", record.id)).toEqual(passed);
		expect(getCapability(database, "mcp", server.id).evalStatus).toBe(
			"untested",
		);
		expect(getCapability(database, "mcp", server.id).status).toBe("registered");
	});

	test("empty actors cannot commit a mutation", () => {
		expect(() => registry.registerSkill(skill(), "")).toThrow();
		expect(listCapabilities(database)).toEqual([]);
	});
});

describe("strict external validation and secret refusal", () => {
	test("rejects string scopes, malformed scope objects and non-boolean dependencies", () => {
		for (const invalid of [
			"read:*",
			{ ...scopes[0], extra: "value" },
			{ ...scopes[0], actions: ["execute"] },
			{ ...scopes[0], resourceIds: [] },
			{ ...scopes[0], from: 20, to: 10 },
		]) {
			expect(() =>
				registry.registerSkill(
					skill({ manifest: { scopes: [invalid] as Scope[], dependencies } }),
					actor,
				),
			).toThrow();
			expect(() =>
				registry.registerMcp(
					mcp({
						tools: [
							{ name: "bad", scopes: [invalid] as Scope[], dependencies },
						],
					}),
					actor,
				),
			).toThrow();
		}
		for (const invalid of [
			{ toolRequired: "false", credentialRequired: false },
			{ toolRequired: false },
			{ ...dependencies, extra: true },
		]) {
			expect(() =>
				registry.registerSkill(
					skill({
						manifest: { scopes, dependencies: invalid as typeof dependencies },
					}),
					actor,
				),
			).toThrow();
		}
		expect(listCapabilities(database)).toEqual([]);
	});

	test("rejects caller evalStatus/report, invalid compatibility and extra manifest/tool fields", () => {
		expect(() =>
			registry.registerSkill(
				{ ...skill(), evalStatus: "passed" } as SkillInput,
				actor,
			),
		).toThrow();
		expect(() =>
			registry.registerMcp(
				{ ...mcp(), evalReport: { score: 92 } } as McpInput,
				actor,
			),
		).toThrow();
		expect(() =>
			registry.registerSkill(
				skill({ compatibleAgents: ["unknown" as "qoder"] }),
				actor,
			),
		).toThrow();
		expect(() =>
			registry.registerSkill(
				skill({
					manifest: {
						...skill().manifest,
						env: { TOKEN: "fixture" },
					} as SkillInput["manifest"],
				}),
				actor,
			),
		).toThrow();
		expect(() =>
			registry.registerMcp(
				mcp({
					tools: [
						{ ...mcp().tools[0]!, extra: true } as McpInput["tools"][number],
					],
				}),
				actor,
			),
		).toThrow();
	});

	test("enforces matching transports and unique valid tool definitions", () => {
		for (const input of [
			mcp({ transport: "http" }),
			mcp({ command: undefined }),
			mcp({
				transport: "http",
				command: undefined,
				endpoint: "file:///tmp/socket",
			}),
			mcp({ tools: [mcp().tools[0]!, mcp().tools[0]!] }),
			mcp({ tools: [{ ...mcp().tools[0]!, name: " " }] }),
			mcp({ tools: [{ ...mcp().tools[0]!, name: "bad tool" }] }),
		])
			expect(() => registry.registerMcp(input, actor)).toThrow();
		const http = registry.registerMcp(
			mcp({
				transport: "http",
				command: undefined,
				endpoint: "https://example.test/mcp",
			}),
			actor,
		);
		expect(http.evalStatus).toBe("untested");
	});

	test("refuses endpoint credentials, auth query values and obvious secret arguments without storing them", () => {
		for (const endpoint of [
			"https://user:fixture-secret@example.test/mcp",
			"https://example.test/mcp?api_key=fixture-secret",
			"https://example.test/mcp#fixture-secret",
		]) {
			expect(() =>
				registry.registerMcp(
					mcp({ transport: "http", command: undefined, endpoint }),
					actor,
				),
			).toThrow();
		}
		for (const args of [
			["--api-key", "fixture-secret"],
			["--token=fixture-secret"],
			["API_KEY=fixture-secret"],
			["ghp_fixturesecret123"],
			["Authorization: Bearer fixture-secret"],
			["https://user:fixture-secret@example.test/mcp"],
			["--key", "fixture-secret"],
			["MODE=production"],
			["--env=MODE=production"],
		]) {
			expect(() =>
				registry.registerMcp(
					mcp({ command: { command: "node", args } }),
					actor,
				),
			).toThrow();
		}
		expect(() =>
			registry.registerMcp(
				mcp({
					command: {
						command: "node",
						args: [],
						env: { API_KEY: "fixture-secret" },
					} as McpInput["command"],
				}),
				actor,
			),
		).toThrow();
		expect(() =>
			registry.registerMcp(
				mcp({ command: { command: "TOKEN=fixture-secret node", args: [] } }),
				actor,
			),
		).toThrow();
		expect(() =>
			registry.registerSkill(
				skill({
					manifest: {
						...skill().manifest,
						description: "password=fixture-secret",
					},
				}),
				actor,
			),
		).toThrow();
		expect(listCapabilities(database)).toEqual([]);
		expect(database.select().from(auditEvents).all()).toEqual([]);
	});
});

describe("deterministic evaluation, never caller-supplied scores", () => {
	test("produces versioned hashed timestamped per-check reports for real structure/Core permission cases", () => {
		for (const [type, record] of [
			["skill", registry.registerSkill(skill(), actor)],
			["mcp", registry.registerMcp(mcp(), actor)],
		] as const) {
			const evaluated = registry.evaluate(type, record.id, "owner-evaluator");
			expect(evaluated.evalStatus).toBe("passed");
			expect(evaluated.evalReport?.version).toBe("1.0");
			expect(evaluated.evalReport?.contentHash).toMatch(/^[a-f0-9]{64}$/);
			expect(evaluated.evalReport?.checkedAt).toBe(1000);
			expect(evaluated.evalReport?.evaluatorVersion).toBe(
				"m1-structure-permissions-v1",
			);
			expect(String(evaluated.evalReport?.limitations)).toContain(
				"not LLM behavior scoring",
			);
			expect(checks(evaluated.evalReport).length).toBeGreaterThan(20);
			expect(checks(evaluated.evalReport).every((check) => check.passed)).toBe(
				true,
			);
			for (const suffix of [
				".allow",
				".deny",
				".expiry",
				".revoked",
				".narrow",
				".widen",
				".tool_dependency",
				".credential_dependency",
			]) {
				expect(
					checks(evaluated.evalReport).some((check) =>
						check.name.endsWith(suffix),
					),
				).toBe(true);
			}
			expect(JSON.stringify(evaluated.evalReport)).not.toContain('"score"');
			clock = 2000;
			const repeated = registry.evaluate(type, record.id, actor);
			expect(repeated.evalReport?.contentHash).toBe(
				evaluated.evalReport?.contentHash,
			);
			expect(repeated.evalReport?.checkedAt).toBe(2000);
			clock = 1000;
		}
		expect(
			database
				.select()
				.from(auditEvents)
				.all()
				.filter((event) => event.actor === "owner-evaluator"),
		).toHaveLength(2);
		expect(database.select().from(agentGrants).all()).toEqual([]);
	});

	test("empty compatibility/scopes/tools are untested on register but fail evaluation", () => {
		for (const [index, input] of [
			skill({ compatibleAgents: [] }),
			skill({ manifest: { scopes: [], dependencies } }),
		].entries()) {
			const record = registry.registerSkill(
				{ ...input, version: `empty-${index}` },
				actor,
			);
			expect(record.evalStatus).toBe("untested");
			expect(registry.evaluate("skill", record.id, actor).evalStatus).toBe(
				"failed",
			);
		}
		const server = registry.registerMcp(mcp({ tools: [] }), actor);
		expect(registry.evaluate("mcp", server.id, actor).evalStatus).toBe(
			"failed",
		);
	});

	test("missing/revoked/incompatible credential dependencies fail; active matching binding passes", () => {
		const requiredTools = mcp().tools.map((tool) => ({
			...tool,
			dependencies: { toolRequired: true, credentialRequired: true },
		}));
		const missing = registry.registerMcp(mcp({ tools: requiredTools }), actor);
		expect(registry.evaluate("mcp", missing.id, actor).evalStatus).toBe(
			"failed",
		);
		const revoked = registry.registerMcp(
			mcp({
				version: "revoked",
				tools: requiredTools,
				credentialId: credential("revoked"),
			}),
			actor,
		);
		expect(registry.evaluate("mcp", revoked.id, actor).evalStatus).toBe(
			"failed",
		);
		const incompatible = registry.registerMcp(
			mcp({
				version: "incompatible",
				tools: requiredTools,
				credentialId: credential("expired", []),
			}),
			actor,
		);
		expect(registry.evaluate("mcp", incompatible.id, actor).evalStatus).toBe(
			"failed",
		);
		const tooNarrow = registry.registerMcp(
			mcp({
				version: "too-narrow",
				tools: requiredTools,
				credentialId: credential(
					"active",
					[scopes[0]!],
					"credential-too-narrow",
				),
			}),
			actor,
		);
		expect(registry.evaluate("mcp", tooNarrow.id, actor).evalStatus).toBe(
			"failed",
		);
		const id = credential();
		const valid = registry.registerMcp(
			mcp({ version: "valid", tools: requiredTools, credentialId: id }),
			actor,
		);
		const evaluated = registry.evaluate("mcp", valid.id, actor);
		expect(evaluated.evalStatus).toBe("passed");
		expect(evaluated.evalReport?.dependencyVersions).toEqual([
			{ type: "credential", id, version: 3 },
		]);
		expect(() =>
			registry.registerMcp(
				mcp({ version: "unknown", credentialId: "unknown" }),
				actor,
			),
		).toThrow();
	});

	test("skill tool dependency requires a passed active MCP version and matching scopes", () => {
		const record = registry.registerSkill(
			skill({
				manifest: {
					scopes,
					dependencies: { toolRequired: true, credentialRequired: false },
				},
			}),
			actor,
		);
		expect(registry.evaluate("skill", record.id, actor).evalStatus).toBe(
			"failed",
		);
		const server = registry.registerMcp(mcp(), actor);
		expect(registry.evaluate("skill", record.id, actor).evalStatus).toBe(
			"failed",
		);
		registry.evaluate("mcp", server.id, actor);
		expect(registry.evaluate("skill", record.id, actor).evalStatus).toBe(
			"passed",
		);
		registry.deprecate("mcp", server.id, actor);
		expect(registry.evaluate("skill", record.id, actor).evalStatus).toBe(
			"failed",
		);
	});

	test("malformed historical metadata fails closed and stores a sanitized failure report", () => {
		database
			.insert(skillPacks)
			.values({
				id: "legacy-invalid",
				name: "Legacy",
				version: "1",
				sourcePath: "/fixture",
				manifestJson: { scopes: ["read:*"], dependencies },
				compatibleAgentsJson: ["qoder"],
			})
			.run();
		expect(() => getCapability(database, "skill", "legacy-invalid")).toThrow();
		const evaluated = registry.evaluate("skill", "legacy-invalid", actor);
		expect(evaluated.evalStatus).toBe("failed");
		expect(evaluated.scopes).toEqual([]);
		expect(
			database
				.select()
				.from(skillPacks)
				.where(eq(skillPacks.id, evaluated.id))
				.get()?.evalStatus,
		).toBe("failed");
		database
			.insert(mcpServers)
			.values({
				id: "legacy-secret",
				name: "Legacy",
				version: "1",
				transport: "stdio",
				commandJson: { command: "node", args: ["--token", "fixture-secret"] },
				toolsJson: mcp().tools,
			})
			.run();
		const secret = registry.evaluate("mcp", "legacy-secret", actor);
		expect(secret.evalStatus).toBe("failed");
		expect(
			checks(secret.evalReport).find(
				(check) => check.name === "sensitive_information",
			)?.passed,
		).toBe(false);
		expect(JSON.stringify(secret)).not.toContain("fixture-secret");
		expect(
			JSON.stringify(database.select().from(auditEvents).all()),
		).not.toContain("fixture-secret");
	});
});
