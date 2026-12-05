import type {
	ActionRequest,
	ActivationKind,
	Agent,
	CapabilityType,
	ContextPack,
	CredentialBinding,
	Grant,
	GrantMode,
	RuntimeLease,
	Scope,
	ScopeAction,
} from "@ctxmoor/core";

export type OwnerStatus = {
	bound: boolean;
	isOwner: boolean;
	requiresConfirmation: boolean;
};
export type AgentDTO = Agent & { hasKey: boolean; maskedKey: string | null };
export type ToolDefinition = {
	name: string;
	scopes: Scope[];
	dependencies: { toolRequired: boolean; credentialRequired: boolean };
};
export type CapabilityRecord = {
	id: string;
	type: CapabilityType;
	name: string;
	version: string | number;
	scopes: Scope[];
	dependencies: ToolDefinition["dependencies"];
	status: string;
	evalStatus: "untested" | "passed" | "failed" | null;
	tools: ToolDefinition[];
	evalReport: Record<string, unknown> | null;
};
export type ToolGrantInput = {
	serverId: string;
	toolName: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt: number;
};
export type GrantDTO = Grant & {
	toolGrants: (ToolGrantInput & {
		id: string;
		grantId: string;
		status: "active" | "revoked";
		version: number;
	})[];
};
export type GrantInput = {
	agentId: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt: number;
	toolGrants?: ToolGrantInput[];
	confirmExpansion?: boolean;
};
export type GrantDiff = {
	old: GrantDTO | null;
	new: Omit<GrantInput, "confirmExpansion">;
	expansion: {
		mode: boolean;
		scopes: boolean;
		expiresAt: boolean;
		tools: boolean;
		reactivation: boolean;
	};
	requiresConfirmation: boolean;
};
export type Matrix = {
	agents: Pick<AgentDTO, "id" | "kind" | "name" | "status">[];
	capabilities: {
		id: string;
		type: CapabilityType;
		name: string;
		version: string | number | null;
		status: string;
		evalStatus: string | null;
	}[];
	cells: {
		agentId: string;
		capabilityType: CapabilityType;
		capabilityId: string;
		grantId: string | null;
		mode: GrantMode;
		status: "active" | "revoked" | null;
		scopes: Scope[];
		expiresAt: number | null;
		version: number | null;
		toolGrants: GrantDTO["toolGrants"];
	}[];
};
export type ScanCandidate = {
	id: string;
	kind: "agent" | "skill" | "mcp" | "credential_risk";
	name: string;
	agentKind?: AgentDTO["kind"];
	sourcePath?: string;
	version?: string;
	metadata: Record<string, unknown>;
	risks: string[];
};
export type ScanResult = {
	run: {
		id: string;
		status: "running" | "completed" | "partial" | "failed";
		startedAt: number;
		finishedAt: number | null;
		error: string | null;
		agentsFound: number;
		skillsFound: number;
		mcpFound: number;
	};
	candidates: ScanCandidate[];
};
export type ActionDTO = ActionRequest & {
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	reason: string | null;
	result: Record<string, unknown> | null;
};
export type AuditDTO = {
	id: string;
	actor: string;
	traceId: string;
	requestId: string | null;
	result: string;
	occurredAt: number;
	evidenceRef: string | null;
	kind: ActivationKind | null;
	policy: Record<string, unknown>;
	authorization: Record<string, unknown>;
};
export type EvidenceDTO = {
	id: string;
	traceId: string;
	source: "evidence";
	kind: ActivationKind;
	result: string;
	occurredAt: number;
	taskId: string;
	packId: string;
	leaseId: string | null;
	ref: string | null;
};
export type ReplayEntry = (AuditDTO & { source: "audit" }) | EvidenceDTO;
export type Stats = {
	taskCount: number;
	byKind: Record<ActivationKind, number>;
	tasksByKind: Record<ActivationKind, number>;
};
export type RootContextSnapshot = {
	owner: OwnerStatus;
	scan: ScanResult | null;
	agents: AgentDTO[];
	capabilities: CapabilityRecord[];
	credentials: CredentialBinding[];
	matrix: Matrix;
	grants: GrantDTO[];
	packs: ContextPack[];
	leases: RuntimeLease[];
	actions: ActionDTO[];
	audit: AuditDTO[];
	stats: Stats;
};
export type PackInput = {
	task: string;
	persona: string;
	scopes: Scope[];
	capabilityRefs: ContextPack["capabilityRefs"];
	grantIds: string[];
	allowedActions: ScopeAction[];
	ttlSeconds?: number;
	tokenBudget?: number;
	taskId?: string;
};
export type PackPreview = {
	pack: ContextPack;
	capabilities: {
		type: CapabilityType;
		id: string;
		version: string | number;
		grantId: string | null;
		agentId?: string;
		allowed: boolean;
		scopes: Scope[];
		reasons: string[];
		tools: {
			name: string;
			toolGrantId: string | null;
			allowed: boolean;
			scopes: Scope[];
			reasons: string[];
		}[];
	}[];
	effectiveScopes: Scope[];
	deniedReasons: string[];
	previewFingerprint: string;
	estimatedTokens: number;
	tokenBudget: number;
	allowed: boolean;
};
export type PersonalTokenDTO = {
	id: string;
	name: string;
	prefix: string;
	scopes: Scope[];
	expiresAt: number;
	status: "active" | "revoked";
	lastUsedAt: number | null;
};
export type SkillInput = {
	name: string;
	version: string;
	sourcePath: string;
	compatibleAgents: AgentDTO["kind"][];
	manifest: {
		description?: string;
		scopes: Scope[];
		dependencies: ToolDefinition["dependencies"];
	};
};
export type McpInput = {
	name: string;
	version: string;
	transport: "stdio" | "http";
	endpoint?: string;
	command?: { command: string; args: string[] };
	tools: ToolDefinition[];
	credentialId?: string;
};
export type ActionInput = {
	agentId: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt: number;
	reason?: string;
};
export type AuditFilter = {
	traceId?: string;
	taskId?: string;
	packId?: string;
	actor?: string;
	kind?: ActivationKind;
	result?: "allowed" | "denied" | "succeeded" | "failed" | "unknown";
	from?: number;
	to?: number;
	limit?: number;
};
export type QueryMap = {
	"owner.status": [undefined, OwnerStatus];
	"console.snapshot": [undefined, RootContextSnapshot];
	"scan.latest": [undefined, ScanResult | null];
	"scan.result": [{ id: string }, ScanResult | null];
	"capabilities.list": [{ type?: CapabilityType }, CapabilityRecord[]];
	"grants.matrix": [undefined, Matrix];
	"grants.list": [{ agentId?: string }, GrantDTO[]];
	"grants.diff": [GrantInput, GrantDiff];
	"credentials.list": [undefined, CredentialBinding[]];
	"agents.list": [undefined, AgentDTO[]];
	"packs.list": [undefined, ContextPack[]];
	"packs.get": [{ id: string }, ContextPack];
	"leases.list": [{ agentId?: string; packId?: string }, RuntimeLease[]];
	"actions.list": [undefined, ActionDTO[]];
	"actions.get": [{ id: string }, ActionDTO];
	"audit.query": [AuditFilter, AuditDTO[]];
	"audit.replay": [{ traceId: string }, ReplayEntry[]];
	"audit.stats": [undefined, Stats];
	"personalTokens.list": [undefined, PersonalTokenDTO[]];
};
export type MutationMap = {
	"owner.bind": [{ code: string }, OwnerStatus];
	"scan.start": [undefined, ScanResult];
	"capabilities.registerSkill": [SkillInput, CapabilityRecord];
	"capabilities.registerMcp": [McpInput, CapabilityRecord];
	"capabilities.evaluate": [
		{ type: "skill" | "mcp"; id: string },
		CapabilityRecord,
	];
	"capabilities.deprecate": [
		{ type: CapabilityType; id: string },
		CapabilityRecord,
	];
	"grants.upsert": [GrantInput, GrantDTO];
	"grants.revoke": [{ id: string }, GrantDTO];
	"credentials.create": [
		{ provider: string; scopes: Scope[]; ttlSeconds: number; secret: string },
		CredentialBinding,
	];
	"credentials.rotate": [{ id: string; secret: string }, CredentialBinding];
	"credentials.revoke": [{ id: string }, CredentialBinding];
	"agents.register": [
		{
			kind: AgentDTO["kind"];
			name: string;
			version?: string;
			configPath?: string;
		},
		AgentDTO,
	];
	"agents.issueKey": [{ id: string }, { agent: AgentDTO; key: string }];
	"agents.pause": [{ id: string }, AgentDTO];
	"agents.resume": [{ id: string }, AgentDTO];
	"agents.revokeKey": [{ id: string }, AgentDTO];
	"packs.create": [PackInput, ContextPack];
	"packs.preview": [{ id: string; agentId?: string }, PackPreview];
	"packs.activate": [{ id: string; expectedFingerprint: string }, ContextPack];
	"packs.revoke": [{ id: string }, ContextPack];
	"leases.issue": [
		{ packId: string; agentId: string; ttlSeconds?: number },
		{ lease: RuntimeLease; token: string },
	];
	"leases.revoke": [{ id: string }, RuntimeLease];
	"actions.create": [ActionInput, ActionDTO];
	"actions.decide": [
		{ id: string; decision: "approved" | "rejected"; expectedHash: string },
		ActionDTO,
	];
	"actions.revoke": [{ id: string }, ActionDTO];
	"personalTokens.create": [
		{ name: string; scopes: Scope[]; ttlSeconds?: number },
		{ token: PersonalTokenDTO; secret: string },
	];
	"personalTokens.revoke": [{ id: string }, PersonalTokenDTO];
	"personalTokens.revokeAll": [undefined, { revokedCount: number }];
};
