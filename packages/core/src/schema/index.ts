import { z } from "zod";

const NonEmptyStringSchema = z
	.string()
	.refine((value) => value.trim().length > 0);
export const EpochMsSchema = z.number().int();

export const AgentKindSchema = z.enum(["qoder", "claude_code", "codex"]);
export type AgentKind = z.infer<typeof AgentKindSchema>;

export const EvalStatusSchema = z.enum(["untested", "passed", "failed"]);
export type EvalStatus = z.infer<typeof EvalStatusSchema>;

export const PackStatusSchema = z.enum([
	"draft",
	"preview",
	"active",
	"expired",
	"revoked",
]);
export type PackStatus = z.infer<typeof PackStatusSchema>;

export const LeaseStatusSchema = z.enum([
	"issued",
	"active",
	"expired",
	"revoked",
]);
export type LeaseStatus = z.infer<typeof LeaseStatusSchema>;

export const ActionStatusSchema = z.enum([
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
export type ActionStatus = z.infer<typeof ActionStatusSchema>;

export const ActivationKindSchema = z.enum([
	"load",
	"cite",
	"call",
	"deny",
	"writeback",
]);
export type ActivationKind = z.infer<typeof ActivationKindSchema>;

export const CapabilityTypeSchema = z.enum(["skill", "mcp", "credential"]);
export type CapabilityType = z.infer<typeof CapabilityTypeSchema>;

export const GrantModeSchema = z.enum(["allow", "readonly", "draft", "deny"]);
export type GrantMode = z.infer<typeof GrantModeSchema>;

export const GrantStatusSchema = z.enum(["active", "revoked"]);
export type GrantStatus = z.infer<typeof GrantStatusSchema>;

export const ScopeActionSchema = z.enum([
	"read",
	"draft",
	"request",
	"write",
	"delete",
	"send",
]);
export type ScopeAction = z.infer<typeof ScopeActionSchema>;

export const ScopeSchema = z
	.object({
		resourceType: NonEmptyStringSchema,
		resourceIds: z.array(NonEmptyStringSchema).nonempty(),
		actions: z.array(ScopeActionSchema).nonempty(),
		from: EpochMsSchema.optional(),
		to: EpochMsSchema.optional(),
	})
	.strict()
	.refine(
		(scope) =>
			scope.from === undefined ||
			scope.to === undefined ||
			scope.from < scope.to,
		{
			message: "Scope requires from < to",
			path: ["to"],
		},
	);
export type Scope = z.infer<typeof ScopeSchema>;

export const ScopesSchema = z.array(ScopeSchema);

const GrantConstraints = {
	mode: GrantModeSchema,
	scopes: ScopesSchema,
	expiresAt: EpochMsSchema,
	status: GrantStatusSchema,
	version: z.number().int().positive(),
};

export const GrantSchema = z
	.object({
		id: NonEmptyStringSchema,
		agentId: NonEmptyStringSchema,
		capabilityType: CapabilityTypeSchema,
		capabilityId: NonEmptyStringSchema,
		...GrantConstraints,
	})
	.strict();
export type Grant = z.infer<typeof GrantSchema>;

export const ToolGrantSchema = z.object(GrantConstraints).strict();
export type ToolGrant = z.infer<typeof ToolGrantSchema>;

export const PolicySchema = z
	.object({ allowedActions: z.array(ScopeActionSchema) })
	.strict();
export type Policy = z.infer<typeof PolicySchema>;

export const CapabilityDependenciesSchema = z
	.object({ toolRequired: z.boolean(), credentialRequired: z.boolean() })
	.strict();
export type CapabilityDependencies = z.infer<
	typeof CapabilityDependenciesSchema
>;

export const RiskLevelSchema = z.enum(["g1", "g2", "g3"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const ActionInputSchema = z
	.object({
		external: z.boolean(),
		reversible: z.boolean(),
		sensitive: z.boolean(),
		systemWrite: z.boolean(),
	})
	.strict();
export type ActionInput = z.infer<typeof ActionInputSchema>;

const PositiveIntegerSchema = z.number().int().positive();
const TtlSecondsSchema = PositiveIntegerSchema.max(86400);
const HashSchema = z
	.string()
	.length(64)
	.regex(/^[0-9a-f]{64}$/);
const credentialParameters = new Set([
	"key",
	"apikey",
	"token",
	"accesstoken",
	"refreshtoken",
	"idtoken",
	"password",
	"secret",
	"clientsecret",
	"authorization",
]);
const EndpointSchema = NonEmptyStringSchema.pipe(
	z.url({ protocol: /^https?$/ }),
).refine(
	(endpoint) => {
		if (!URL.canParse(endpoint)) return false;
		const url = new URL(endpoint);
		return (
			url.username === "" &&
			url.password === "" &&
			url.hash === "" &&
			[...url.searchParams.keys()].every(
				(key) =>
					!credentialParameters.has(key.toLowerCase().replace(/[-_]/g, "")),
			)
		);
	},
	{
		message:
			"MCP credentials must use a credential binding, not the endpoint URL",
	},
);

export const AgentSchema = z
	.object({
		id: NonEmptyStringSchema,
		kind: AgentKindSchema,
		name: NonEmptyStringSchema,
		version: NonEmptyStringSchema.nullable().optional(),
		configPath: NonEmptyStringSchema.nullable().optional(),
		status: z.enum(["active", "paused"]),
		lastSeenAt: EpochMsSchema.nullable().optional(),
	})
	.strict();
export type Agent = z.infer<typeof AgentSchema>;

export const SkillPackSchema = z
	.object({
		id: NonEmptyStringSchema,
		name: NonEmptyStringSchema,
		version: NonEmptyStringSchema,
		sourcePath: NonEmptyStringSchema,
		compatibleAgents: z.array(AgentKindSchema),
		evalStatus: EvalStatusSchema,
		status: z.enum(["registered", "deprecated"]),
	})
	.strict();
export type SkillPack = z.infer<typeof SkillPackSchema>;

export const McpServerSchema = z
	.object({
		id: NonEmptyStringSchema,
		name: NonEmptyStringSchema,
		version: NonEmptyStringSchema,
		transport: z.enum(["stdio", "http"]),
		endpoint: EndpointSchema.nullable().optional(),
		tools: z.array(
			z
				.object({
					name: NonEmptyStringSchema,
					scopes: ScopesSchema,
					dependencies: CapabilityDependenciesSchema,
				})
				.strict(),
		),
		health: z.enum(["unknown", "healthy", "unavailable"]),
		evalStatus: EvalStatusSchema,
		status: z.enum(["registered", "deprecated"]),
	})
	.strict()
	.refine((server) => server.transport !== "http" || server.endpoint != null, {
		message: "HTTP transport requires an HTTP(S) endpoint",
		path: ["endpoint"],
	});
export type McpServer = z.infer<typeof McpServerSchema>;

export const CredentialBindingSchema = z
	.object({
		id: NonEmptyStringSchema,
		provider: NonEmptyStringSchema,
		version: PositiveIntegerSchema,
		handlePrefix: NonEmptyStringSchema,
		scopes: ScopesSchema,
		ttlSeconds: TtlSecondsSchema,
		rotationDueAt: EpochMsSchema.nullable().optional(),
		status: z.enum(["active", "expired", "revoked"]),
	})
	.strict();
export type CredentialBinding = z.infer<typeof CredentialBindingSchema>;

export const ContextPackSchema = z
	.object({
		id: NonEmptyStringSchema,
		taskId: NonEmptyStringSchema,
		task: NonEmptyStringSchema,
		revision: PositiveIntegerSchema,
		previewFingerprint: HashSchema.nullable().optional(),
		persona: NonEmptyStringSchema,
		templateId: NonEmptyStringSchema.nullable().optional(),
		scopes: ScopesSchema,
		capabilityRefs: z.array(
			z
				.object({
					type: CapabilityTypeSchema,
					id: NonEmptyStringSchema,
					version: z.union([NonEmptyStringSchema, PositiveIntegerSchema]),
				})
				.strict(),
		),
		grantIds: z.array(NonEmptyStringSchema),
		policy: PolicySchema,
		ttlSeconds: TtlSecondsSchema,
		tokenBudget: PositiveIntegerSchema,
		status: PackStatusSchema,
	})
	.strict()
	.refine(
		(pack) =>
			pack.status !== "active" ||
			(pack.previewFingerprint != null &&
				pack.scopes.length > 0 &&
				pack.capabilityRefs.length > 0 &&
				pack.grantIds.length > 0),
		{
			message:
				"Active packs require a preview fingerprint, scopes, capabilities and grants",
		},
	);
export type ContextPack = z.infer<typeof ContextPackSchema>;

export const RuntimeLeaseSchema = z
	.object({
		id: NonEmptyStringSchema,
		agentId: NonEmptyStringSchema,
		packId: NonEmptyStringSchema,
		packRevision: PositiveIntegerSchema,
		grantIds: z.array(NonEmptyStringSchema).nonempty(),
		toolGrantIds: z.array(NonEmptyStringSchema),
		credentialRefs: z.array(NonEmptyStringSchema),
		dependencyVersions: z
			.record(NonEmptyStringSchema, PositiveIntegerSchema)
			.refine((versions) => Object.keys(versions).length > 0, {
				message: "Runtime leases require dependency versions",
			}),
		scopes: ScopesSchema.nonempty(),
		expiresAt: EpochMsSchema,
		status: LeaseStatusSchema,
		usedAt: EpochMsSchema.nullable().optional(),
	})
	.strict();
export type RuntimeLease = z.infer<typeof RuntimeLeaseSchema>;

export const ActionRequestSchema = z
	.object({
		id: NonEmptyStringSchema,
		agentId: NonEmptyStringSchema,
		actionType: NonEmptyStringSchema,
		target: NonEmptyStringSchema,
		payloadHash: HashSchema,
		scopes: ScopesSchema,
		policyVersion: PositiveIntegerSchema,
		riskLevel: RiskLevelSchema,
		status: ActionStatusSchema,
		expiresAt: EpochMsSchema,
		idempotencyKey: NonEmptyStringSchema,
		decidedBy: NonEmptyStringSchema.nullable().optional(),
		decidedAt: EpochMsSchema.nullable().optional(),
	})
	.strict();
export type ActionRequest = z.infer<typeof ActionRequestSchema>;

export const AuditEventSchema = z
	.object({
		id: NonEmptyStringSchema,
		requestId: NonEmptyStringSchema.nullable().optional(),
		actor: NonEmptyStringSchema,
		result: NonEmptyStringSchema,
		traceId: NonEmptyStringSchema,
		evidenceRef: NonEmptyStringSchema.nullable().optional(),
		occurredAt: EpochMsSchema,
	})
	.strict();
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const ActivationEvidenceSchema = z
	.object({
		id: NonEmptyStringSchema,
		taskId: NonEmptyStringSchema,
		traceId: NonEmptyStringSchema,
		packId: NonEmptyStringSchema,
		leaseId: NonEmptyStringSchema.nullable().optional(),
		kind: ActivationKindSchema,
		ref: NonEmptyStringSchema.nullable().optional(),
		result: NonEmptyStringSchema,
		occurredAt: EpochMsSchema,
	})
	.strict();
export type ActivationEvidence = z.infer<typeof ActivationEvidenceSchema>;
