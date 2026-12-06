import { describe, expect, test } from "bun:test";
import {
	actionRequestSchema,
	activationEvidenceSchema,
	agentClientSchema,
	agentGrantSchema,
	auditEventSchema,
	contextPackSchema,
	credentialBindingSchema,
	mcpServerSchema,
	runtimeLeaseSchema,
	scanRunSchema,
	skillPackSchema,
	toolGrantSchema,
} from "../src/schema";

const ULID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const id = (prefix: string) => `${prefix}_${ULID}`;
const NOW = 1_700_000_000_000;

const samples = {
	scanRun: {
		value: {
			id: id("scan"),
			startedAt: NOW,
			finishedAt: NOW + 1000,
			agentsFound: 3,
			skillsFound: 2,
			mcpFound: 1,
			status: "succeeded",
			error: null,
		},
		schema: scanRunSchema,
	},
	agentClient: {
		value: {
			id: id("agent"),
			kind: "qoder",
			name: "Qoder",
			version: "1.0.0",
			configPath: "~/.qoder/settings.json",
			apiKeyHash: "sha256:abc",
			status: "active",
			lastSeenAt: NOW,
		},
		schema: agentClientSchema,
	},
	skillPack: {
		value: {
			id: id("skill"),
			name: "customer-brief",
			version: "1.2.0",
			sourcePath: "~/.qoder/skills/customer-brief",
			manifest: { entry: "SKILL.md" },
			compatibleAgents: ["qoder", "claude_code"],
			evalStatus: "passed",
			status: "active",
		},
		schema: skillPackSchema,
	},
	mcpServer: {
		value: {
			id: id("mcp"),
			name: "github",
			version: "1.0.0",
			transport: "http",
			endpoint: "http://127.0.0.1:9000/mcp",
			command: null,
			tools: [{ name: "list_issues", scopes: ["mcp:github:read"] }],
			health: "healthy",
			credentialId: id("cred"),
			ownerAgentId: id("agent"),
			status: "active",
		},
		schema: mcpServerSchema,
	},
	credentialBinding: {
		value: {
			id: id("cred"),
			provider: "github",
			keychainService: "com.ctxmoor.github",
			keychainAccount: id("cred"),
			handlePrefix: "ctx_live_",
			scopes: ["mcp:github:read"],
			ttlSeconds: 1800,
			rotationDueAt: null,
			status: "active",
		},
		schema: credentialBindingSchema,
	},
	agentGrant: {
		value: {
			id: id("grant"),
			agentId: id("agent"),
			capabilityType: "mcp",
			capabilityId: id("mcp"),
			mode: "readonly",
			scopes: ["mcp:github:read"],
			expiresAt: NOW + 60_000,
			status: "active",
			version: 1,
		},
		schema: agentGrantSchema,
	},
	toolGrant: {
		value: {
			id: id("toolgrant"),
			grantId: id("grant"),
			serverId: id("mcp"),
			toolName: "list_issues",
			mode: "readonly",
			scopes: ["mcp:github:read"],
			expiresAt: NOW + 60_000,
		},
		schema: toolGrantSchema,
	},
	contextPack: {
		value: {
			id: id("pack"),
			task: "准备周三客户会",
			persona: "sa",
			templateId: null,
			scopes: ["mcp:github:read"],
			capabilityRefs: [id("skill"), id("mcp")],
			grantIds: [id("grant")],
			policy: { maxRisk: "g2" },
			ttlSeconds: 1800,
			tokenBudget: 8000,
			status: "active",
		},
		schema: contextPackSchema,
	},
	runtimeLease: {
		value: {
			id: id("lease"),
			agentId: id("agent"),
			packId: id("pack"),
			grantIds: [id("grant")],
			toolGrantIds: [id("toolgrant")],
			credentialRefs: [id("cred")],
			scopes: ["mcp:github:read"],
			tokenHash: "sha256:def",
			expiresAt: NOW + 1_800_000,
			status: "active",
			usedAt: null,
		},
		schema: runtimeLeaseSchema,
	},
	activationEvidence: {
		value: {
			id: id("ev"),
			traceId: "trace-1",
			packId: id("pack"),
			leaseId: id("lease"),
			kind: "deny",
			ref: "mcp:github:write",
			result: "denied",
			occurredAt: NOW,
		},
		schema: activationEvidenceSchema,
	},
	actionRequest: {
		value: {
			id: id("action"),
			agentId: id("agent"),
			actionType: "email.send",
			target: "owner@example.com",
			payload: { subject: "hi" },
			riskLevel: "g3",
			status: "pending",
			decidedBy: null,
			decidedAt: null,
		},
		schema: actionRequestSchema,
	},
	auditEvent: {
		value: {
			id: id("audit"),
			requestId: id("action"),
			actor: "agent",
			policy: { decision: "denied" },
			evidenceRef: id("ev"),
			result: "denied",
			traceId: "trace-1",
			occurredAt: NOW,
		},
		schema: auditEventSchema,
	},
} as const;

describe("schema", () => {
	for (const [name, sample] of Object.entries(samples)) {
		test(`accepts a valid ${name} row`, () => {
			const parsed = sample.schema.safeParse(sample.value);
			expect(parsed.success).toBe(true);
		});
	}

	test("rejects active packs without scopes", () => {
		const parsed = contextPackSchema.safeParse({
			...samples.contextPack.value,
			scopes: [],
		});
		expect(parsed.success).toBe(false);
	});

	test("rejects uppercase scopes", () => {
		const parsed = credentialBindingSchema.safeParse({
			...samples.credentialBinding.value,
			scopes: ["MCP:GitHub"],
		});
		expect(parsed.success).toBe(false);
	});

	test("rejects unknown credential handle prefixes", () => {
		const parsed = credentialBindingSchema.safeParse({
			...samples.credentialBinding.value,
			handlePrefix: "ctx_prod_",
		});
		expect(parsed.success).toBe(false);
	});

	test("rejects unknown grant modes", () => {
		const parsed = agentGrantSchema.safeParse({
			...samples.agentGrant.value,
			mode: "write",
		});
		expect(parsed.success).toBe(false);
	});
});
