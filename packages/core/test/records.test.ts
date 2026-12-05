import { describe, expect, test } from "bun:test";
import type { ZodType } from "zod";
import {
	type ActionRequest,
	ActionRequestSchema,
	type ActivationEvidence,
	ActivationEvidenceSchema,
	type Agent,
	AgentSchema,
	type AuditEvent,
	AuditEventSchema,
	type ContextPack,
	ContextPackSchema,
	type CredentialBinding,
	CredentialBindingSchema,
	type McpServer,
	McpServerSchema,
	type RuntimeLease,
	RuntimeLeaseSchema,
	type Scope,
	type SkillPack,
	SkillPackSchema,
} from "../src";

const scope: Scope = {
	resourceType: "document",
	resourceIds: ["synthetic_doc"],
	actions: ["read"],
};
const hash = "0123456789abcdef".repeat(4);
const agent: Agent = {
	id: "synthetic_agent",
	kind: "qoder",
	name: "Synthetic agent",
	version: "1.0.0",
	configPath: "/synthetic/agent/config.json",
	status: "active",
	lastSeenAt: 1000,
};
const skill: SkillPack = {
	id: "synthetic_skill",
	name: "Synthetic skill",
	version: "1.0.0",
	sourcePath: "/synthetic/skills/demo",
	compatibleAgents: ["qoder", "claude_code", "codex"],
	evalStatus: "passed",
	status: "registered",
};
const mcp: McpServer = {
	id: "synthetic_mcp",
	name: "Synthetic MCP",
	version: "1.0.0",
	transport: "stdio",
	endpoint: "https://mcp.synthetic.invalid/tools",
	tools: [
		{
			name: "synthetic_read",
			scopes: [scope],
			dependencies: { toolRequired: true, credentialRequired: false },
		},
	],
	health: "healthy",
	evalStatus: "passed",
	status: "registered",
};
const credential: CredentialBinding = {
	id: "synthetic_credential",
	provider: "synthetic_provider",
	version: 1,
	handlePrefix: "synthetic_handle_",
	scopes: [scope],
	ttlSeconds: 1800,
	rotationDueAt: 2000,
	status: "active",
};
const pack: ContextPack = {
	id: "synthetic_pack",
	taskId: "synthetic_task",
	task: "Read a synthetic document",
	revision: 1,
	previewFingerprint: hash,
	persona: "Synthetic assistant",
	templateId: "synthetic_template",
	scopes: [scope],
	capabilityRefs: [
		{ type: "skill", id: skill.id, version: skill.version },
		{ type: "mcp", id: mcp.id, version: mcp.version },
		{ type: "credential", id: credential.id, version: credential.version },
	],
	grantIds: ["synthetic_grant"],
	policy: { allowedActions: ["read"] },
	ttlSeconds: 1800,
	tokenBudget: 32000,
	status: "draft",
};
const lease: RuntimeLease = {
	id: "synthetic_lease",
	agentId: agent.id,
	packId: pack.id,
	packRevision: 1,
	grantIds: ["synthetic_grant"],
	toolGrantIds: ["synthetic_tool_grant"],
	credentialRefs: [credential.id],
	dependencyVersions: {
		synthetic_grant: 1,
		synthetic_tool_grant: 2,
		synthetic_credential: 1,
	},
	scopes: [scope],
	expiresAt: 3000,
	status: "issued",
	usedAt: 2000,
};
const action: ActionRequest = {
	id: "synthetic_request",
	agentId: agent.id,
	actionType: "document.write",
	target: "synthetic_doc",
	payloadHash: hash,
	scopes: [scope],
	policyVersion: 1,
	riskLevel: "g2",
	status: "awaiting_approval",
	expiresAt: 3000,
	idempotencyKey: "synthetic_idempotency",
	decidedBy: "synthetic_owner",
	decidedAt: 2000,
};
const audit: AuditEvent = {
	id: "synthetic_audit",
	requestId: action.id,
	actor: agent.id,
	result: "synthetic_allowed",
	traceId: "synthetic_trace",
	evidenceRef: "synthetic_evidence",
	occurredAt: 2000,
};
const evidence: ActivationEvidence = {
	id: "synthetic_evidence",
	taskId: pack.taskId,
	traceId: audit.traceId,
	packId: pack.id,
	leaseId: lease.id,
	kind: "load",
	ref: "synthetic_doc",
	result: "synthetic_loaded",
	occurredAt: 2000,
};

const records: {
	name: string;
	schema: ZodType;
	record: Record<string, unknown>;
	optionalFields: string[];
}[] = [
	{
		name: "Agent",
		schema: AgentSchema,
		record: agent,
		optionalFields: ["version", "configPath", "lastSeenAt"],
	},
	{
		name: "SkillPack",
		schema: SkillPackSchema,
		record: skill,
		optionalFields: [],
	},
	{
		name: "McpServer",
		schema: McpServerSchema,
		record: mcp,
		optionalFields: ["endpoint"],
	},
	{
		name: "CredentialBinding",
		schema: CredentialBindingSchema,
		record: credential,
		optionalFields: ["rotationDueAt"],
	},
	{
		name: "ContextPack",
		schema: ContextPackSchema,
		record: pack,
		optionalFields: ["previewFingerprint", "templateId"],
	},
	{
		name: "RuntimeLease",
		schema: RuntimeLeaseSchema,
		record: lease,
		optionalFields: ["usedAt"],
	},
	{
		name: "ActionRequest",
		schema: ActionRequestSchema,
		record: action,
		optionalFields: ["decidedBy", "decidedAt"],
	},
	{
		name: "AuditEvent",
		schema: AuditEventSchema,
		record: audit,
		optionalFields: ["requestId", "evidenceRef"],
	},
	{
		name: "ActivationEvidence",
		schema: ActivationEvidenceSchema,
		record: evidence,
		optionalFields: ["leaseId", "ref"],
	},
];
const forbiddenFields = [
	"secret",
	"token",
	"tokenHash",
	"AgentKey",
	"agentKey",
	"apiKey",
	"apiKeyHash",
	"OPENAI_API_KEY",
	"keychainService",
	"keychainAccount",
	"keychainValue",
	"command",
	"commandJson",
	"env",
	"manifest",
	"manifestJson",
	"payloadJson",
	"policyJson",
	"authorizationSnapshotJson",
	"metadata",
	"unexpected",
];
const invalidPositiveIntegers = [
	0,
	-1,
	1.5,
	Number.NaN,
	Number.POSITIVE_INFINITY,
	Number.MAX_SAFE_INTEGER + 1,
	"1",
	null,
];

for (const { name, schema, record, optionalFields } of records) {
	describe(`${name} metadata`, () => {
		test("accepts synthetic metadata without transforming it", () => {
			expect(schema.parse(record)).toEqual(record);
		});

		test("rejects unknown fields including secrets, tokens and raw configuration", () => {
			for (const field of forbiddenFields) {
				expect(
					schema.safeParse({ ...record, [field]: "synthetic_only" }).success,
				).toBe(false);
			}
		});

		test("requires every non-optional field", () => {
			for (const field of Object.keys(record).filter(
				(key) => !optionalFields.includes(key),
			)) {
				const missing = { ...record };
				delete missing[field];
				expect(schema.safeParse(missing).success).toBe(false);
			}
		});

		test("rejects empty or whitespace-only strings", () => {
			for (const [field, value] of Object.entries(record)) {
				if (typeof value !== "string") continue;
				for (const invalid of ["", " \t "]) {
					expect(
						schema.safeParse({ ...record, [field]: invalid }).success,
					).toBe(false);
				}
			}
		});

		if (optionalFields.length > 0) {
			test("accepts omitted, undefined and null metadata", () => {
				for (const field of optionalFields) {
					const missing = { ...record };
					delete missing[field];
					expect(schema.parse(missing)).toEqual(missing);
					for (const value of [undefined, null]) {
						const nullable = { ...record, [field]: value };
						expect(schema.parse(nullable)).toEqual(nullable);
					}
				}
			});
		}

		if ("status" in record) {
			test("rejects invalid lifecycle states", () => {
				for (const status of ["invented", "approved", null, 1]) {
					expect(schema.safeParse({ ...record, status }).success).toBe(false);
				}
			});
		}

		const epochFields = Object.keys(record).filter((field) =>
			field.endsWith("At"),
		);
		if (epochFields.length > 0) {
			test("reuses integer epoch semantics", () => {
				for (const field of epochFields) {
					for (const value of [-1, 0, 2000]) {
						expect(
							schema.safeParse({ ...record, [field]: value }).success,
						).toBe(true);
					}
					for (const value of [
						0.5,
						"2000",
						Number.NaN,
						Number.POSITIVE_INFINITY,
						Number.MAX_SAFE_INTEGER + 1,
					]) {
						expect(
							schema.safeParse({ ...record, [field]: value }).success,
						).toBe(false);
					}
				}
			});
		}

		if ("scopes" in record) {
			test("retains strict nested scope validation", () => {
				for (const invalid of [
					{ ...scope, token: "synthetic_only" },
					{ ...scope, actions: ["execute"] },
				]) {
					expect(
						schema.safeParse({ ...record, scopes: [invalid] }).success,
					).toBe(false);
				}
			});
		}
	});
}

describe("metadata versions and bounds", () => {
	test("uses nonempty string versions for agents, skills and MCP servers", () => {
		for (const { schema, record } of records.slice(0, 3)) {
			for (const version of ["", " \t ", 0, 1, {}]) {
				expect(schema.safeParse({ ...record, version }).success).toBe(false);
			}
		}
	});

	test("requires positive integer numeric versions, revisions and budgets", () => {
		for (const { schema, record, field } of [
			{ schema: CredentialBindingSchema, record: credential, field: "version" },
			{ schema: ContextPackSchema, record: pack, field: "revision" },
			{ schema: ContextPackSchema, record: pack, field: "tokenBudget" },
			{ schema: RuntimeLeaseSchema, record: lease, field: "packRevision" },
			{ schema: ActionRequestSchema, record: action, field: "policyVersion" },
		]) {
			for (const value of invalidPositiveIntegers) {
				expect(schema.safeParse({ ...record, [field]: value }).success).toBe(
					false,
				);
			}
			expect(schema.safeParse({ ...record, [field]: 1 }).success).toBe(true);
		}
	});

	test("bounds TTL to integer seconds from 1 through 86400", () => {
		for (const { schema, record } of [
			{ schema: CredentialBindingSchema, record: credential },
			{ schema: ContextPackSchema, record: pack },
		]) {
			for (const ttlSeconds of [...invalidPositiveIntegers, 86401]) {
				expect(schema.safeParse({ ...record, ttlSeconds }).success).toBe(false);
			}
			for (const ttlSeconds of [1, 86400]) {
				expect(schema.safeParse({ ...record, ttlSeconds }).success).toBe(true);
			}
		}
	});

	test("requires exactly 64 lowercase hexadecimal characters for hashes", () => {
		for (const { schema, record, field } of [
			{ schema: ContextPackSchema, record: pack, field: "previewFingerprint" },
			{ schema: ActionRequestSchema, record: action, field: "payloadHash" },
		]) {
			for (const value of [
				"",
				hash.slice(1),
				`${hash}0`,
				hash.toUpperCase(),
				"g".repeat(64),
				`${hash}\n`,
				1,
			]) {
				expect(schema.safeParse({ ...record, [field]: value }).success).toBe(
					false,
				);
			}
			expect(
				schema.safeParse({ ...record, [field]: "0".repeat(64) }).success,
			).toBe(true);
		}
	});
});

describe("capability metadata", () => {
	test("rejects unknown agent kinds, evaluation states, transports and health states", () => {
		expect(AgentSchema.safeParse({ ...agent, kind: "other" }).success).toBe(
			false,
		);
		expect(
			SkillPackSchema.safeParse({ ...skill, compatibleAgents: ["other"] })
				.success,
		).toBe(false);
		expect(
			SkillPackSchema.safeParse({ ...skill, evalStatus: "approved" }).success,
		).toBe(false);
		expect(
			McpServerSchema.safeParse({ ...mcp, evalStatus: "approved" }).success,
		).toBe(false);
		expect(
			McpServerSchema.safeParse({ ...mcp, transport: "sse" }).success,
		).toBe(false);
		expect(
			McpServerSchema.safeParse({ ...mcp, health: "online" }).success,
		).toBe(false);
	});

	test("requires an HTTP(S) endpoint for HTTP transport but not stdio", () => {
		for (const endpoint of [
			undefined,
			null,
			"",
			" \t ",
			"/synthetic/tools",
			"not-a-url",
			"https://",
			"ftp://synthetic.invalid",
			"file:///synthetic",
			"ws://synthetic.invalid",
		]) {
			expect(
				McpServerSchema.safeParse({ ...mcp, transport: "http", endpoint })
					.success,
			).toBe(false);
		}
		const { endpoint, ...withoutEndpoint } = mcp;
		expect(
			McpServerSchema.safeParse({ ...withoutEndpoint, transport: "http" })
				.success,
		).toBe(false);
		expect(McpServerSchema.parse(withoutEndpoint)).toEqual(withoutEndpoint);
		for (const url of [
			"http://mcp.synthetic.invalid/tools",
			"https://mcp.synthetic.invalid/tools",
		]) {
			expect(
				McpServerSchema.parse({ ...mcp, transport: "http", endpoint: url })
					.endpoint,
			).toBe(url);
		}
	});

	test("rejects credentials embedded in MCP endpoint URLs", () => {
		for (const endpoint of [
			"https://synthetic:credential@mcp.synthetic.invalid/tools",
			"https://mcp.synthetic.invalid/tools?api_key=synthetic",
			"https://mcp.synthetic.invalid/tools?accessToken=synthetic",
			"https://mcp.synthetic.invalid/tools#token=synthetic",
		]) {
			expect(
				McpServerSchema.safeParse({ ...mcp, transport: "http", endpoint })
					.success,
			).toBe(false);
		}
	});

	test("requires strict MCP tool definitions and dependency flags", () => {
		const tool = mcp.tools[0];
		for (const invalid of [
			{ ...tool, name: " " },
			{ ...tool, token: "synthetic_only" },
			{ ...tool, scopes: [{ ...scope, secret: "synthetic_only" }] },
			{ name: "synthetic_read", scopes: [] },
			{ ...tool, dependencies: { toolRequired: true } },
			{
				...tool,
				dependencies: { toolRequired: "true", credentialRequired: false },
			},
			{
				...tool,
				dependencies: {
					toolRequired: true,
					credentialRequired: false,
					secret: "synthetic_only",
				},
			},
		]) {
			expect(
				McpServerSchema.safeParse({ ...mcp, tools: [invalid] }).success,
			).toBe(false);
		}
		expect(
			McpServerSchema.safeParse({ ...mcp, tools: [{ ...tool, scopes: [] }] })
				.success,
		).toBe(true);
		expect(McpServerSchema.safeParse({ ...mcp, tools: [] }).success).toBe(true);
		expect(
			SkillPackSchema.safeParse({ ...skill, compatibleAgents: [] }).success,
		).toBe(true);
		expect(
			CredentialBindingSchema.safeParse({ ...credential, scopes: [] }).success,
		).toBe(true);
	});
});

describe("pack activation metadata", () => {
	test("accepts an empty draft but still requires a nonempty task", () => {
		const draft = {
			...pack,
			previewFingerprint: null,
			scopes: [],
			capabilityRefs: [],
			grantIds: [],
			policy: { allowedActions: [] },
		};
		expect(ContextPackSchema.parse(draft)).toEqual(draft);
		for (const task of [undefined, "", " \t "]) {
			expect(ContextPackSchema.safeParse({ ...draft, task }).success).toBe(
				false,
			);
		}
	});

	test("requires a preview fingerprint and all activation collections", () => {
		const active: ContextPack = { ...pack, status: "active" };
		expect(ContextPackSchema.parse(active)).toEqual(active);
		for (const override of [
			{ previewFingerprint: undefined },
			{ previewFingerprint: null },
			{ scopes: [] },
			{ capabilityRefs: [] },
			{ grantIds: [] },
		]) {
			expect(
				ContextPackSchema.safeParse({ ...active, ...override }).success,
			).toBe(false);
		}
		const { previewFingerprint, ...withoutPreview } = active;
		expect(ContextPackSchema.safeParse(withoutPreview).success).toBe(false);
	});

	test("strictly validates capability references, grant IDs and policy", () => {
		for (const version of [
			...invalidPositiveIntegers.filter((value) => typeof value !== "string"),
			"",
			" \t ",
		]) {
			expect(
				ContextPackSchema.safeParse({
					...pack,
					capabilityRefs: [{ type: "skill", id: skill.id, version }],
				}).success,
			).toBe(false);
		}
		for (const version of ["1", "1.0.0", 1]) {
			expect(
				ContextPackSchema.safeParse({
					...pack,
					capabilityRefs: [{ type: "skill", id: skill.id, version }],
				}).success,
			).toBe(true);
		}
		for (const ref of [
			{ type: "tool", id: skill.id, version: 1 },
			{ type: "skill", id: " ", version: 1 },
			{ type: "skill", id: skill.id },
			{ type: "skill", id: skill.id, version: 1, token: "synthetic_only" },
		]) {
			expect(
				ContextPackSchema.safeParse({ ...pack, capabilityRefs: [ref] }).success,
			).toBe(false);
		}
		for (const grantId of ["", " \t ", 1]) {
			expect(
				ContextPackSchema.safeParse({ ...pack, grantIds: [grantId] }).success,
			).toBe(false);
		}
		expect(
			ContextPackSchema.safeParse({
				...pack,
				policy: { allowedActions: ["execute"] },
			}).success,
		).toBe(false);
		expect(
			ContextPackSchema.safeParse({
				...pack,
				policy: { allowedActions: ["read"], secret: "synthetic_only" },
			}).success,
		).toBe(false);
	});
});

describe("lease and audit metadata", () => {
	test("requires nonempty dependencies, grants and scopes", () => {
		for (const override of [
			{ dependencyVersions: undefined },
			{ dependencyVersions: null },
			{ dependencyVersions: {} },
			{ grantIds: undefined },
			{ grantIds: [] },
			{ scopes: undefined },
			{ scopes: [] },
		]) {
			expect(
				RuntimeLeaseSchema.safeParse({ ...lease, ...override }).success,
			).toBe(false);
		}
		expect(
			RuntimeLeaseSchema.safeParse({
				...lease,
				toolGrantIds: [],
				credentialRefs: [],
			}).success,
		).toBe(true);
	});

	test("validates dependency identifiers, versions and all authorization reference strings", () => {
		for (const version of invalidPositiveIntegers) {
			expect(
				RuntimeLeaseSchema.safeParse({
					...lease,
					dependencyVersions: { synthetic_grant: version },
				}).success,
			).toBe(false);
		}
		for (const id of ["", " \t "]) {
			expect(
				RuntimeLeaseSchema.safeParse({
					...lease,
					dependencyVersions: { [id]: 1 },
				}).success,
			).toBe(false);
		}
		for (const field of ["grantIds", "toolGrantIds", "credentialRefs"]) {
			for (const value of ["", " \t ", null, 1]) {
				expect(
					RuntimeLeaseSchema.safeParse({ ...lease, [field]: [value] }).success,
				).toBe(false);
			}
		}
	});

	test("validates action risk and activation kind without inventing audit payloads", () => {
		expect(
			ActionRequestSchema.safeParse({ ...action, riskLevel: "g4" }).success,
		).toBe(false);
		expect(
			ActionRequestSchema.safeParse({ ...action, scopes: [] }).success,
		).toBe(true);
		expect(
			ActivationEvidenceSchema.safeParse({ ...evidence, kind: "activate" })
				.success,
		).toBe(false);
	});
});
