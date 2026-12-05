import type { Scope } from "@ctxmoor/core";
import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

function recordColumns() {
	return {
		id: text("id").primaryKey().notNull(),
		createdAt: integer("created_at")
			.notNull()
			.default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
		updatedAt: integer("updated_at")
			.notNull()
			.default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`)
			.$onUpdate(Date.now),
	};
}

export const scanRuns = sqliteTable(
	"scan_runs",
	{
		...recordColumns(),
		startedAt: integer("started_at").notNull(),
		finishedAt: integer("finished_at"),
		agentsFound: integer("agents_found").notNull().default(0),
		skillsFound: integer("skills_found").notNull().default(0),
		mcpFound: integer("mcp_found").notNull().default(0),
		status: text("status", {
			enum: ["running", "completed", "partial", "failed"],
		})
			.notNull()
			.default("running"),
		error: text("error"),
		candidatesJson: text("candidates_json", { mode: "json" }).$type<Record<string, unknown>[]>().notNull().default(sql`'[]'`),
	},
	(t) => [
		check(
			"scan_runs_status",
			sql`${t.status} IN ('running', 'completed', 'partial', 'failed')`,
		),
		check(
			"scan_runs_counts",
			sql`${t.agentsFound} >= 0 AND ${t.skillsFound} >= 0 AND ${t.mcpFound} >= 0`,
		),
		check(
			"scan_runs_time",
			sql`${t.startedAt} >= 0 AND (${t.finishedAt} IS NULL OR ${t.finishedAt} >= ${t.startedAt})`,
		),
	],
);

export const agentClients = sqliteTable(
	"agent_clients",
	{
		...recordColumns(),
		kind: text("kind", { enum: ["qoder", "claude_code", "codex"] }).notNull(),
		name: text("name").notNull(),
		version: text("version"),
		configPath: text("config_path"),
		apiKeyHash: text("api_key_hash"),
		status: text("status", { enum: ["active", "paused"] })
			.notNull()
			.default("active"),
		lastSeenAt: integer("last_seen_at"),
	},
	(t) => [
		check(
			"agent_clients_kind",
			sql`${t.kind} IN ('qoder', 'claude_code', 'codex')`,
		),
		check("agent_clients_status", sql`${t.status} IN ('active', 'paused')`),
		check(
			"agent_clients_key_hash",
			sql`${t.apiKeyHash} IS NULL OR (length(${t.apiKeyHash}) = 64 AND ${t.apiKeyHash} NOT GLOB '*[^0-9a-f]*')`,
		),
		uniqueIndex("agent_clients_key_hash_unique").on(t.apiKeyHash),
	],
);

export const skillPacks = sqliteTable(
	"skill_packs",
	{
		...recordColumns(),
		name: text("name").notNull(),
		version: text("version").notNull(),
		sourcePath: text("source_path").notNull(),
		manifestJson: text("manifest_json", { mode: "json" })
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'`),
		evalReportJson: text("eval_report_json", { mode: "json" }).$type<Record<string, unknown>>(),
		compatibleAgentsJson: text("compatible_agents_json", { mode: "json" })
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'`),
		evalStatus: text("eval_status", { enum: ["untested", "passed", "failed"] })
			.notNull()
			.default("untested"),
		status: text("status", { enum: ["registered", "deprecated"] })
			.notNull()
			.default("registered"),
	},
	(t) => [
		uniqueIndex("skill_packs_name_version_unique").on(t.name, t.version),
		check(
			"skill_packs_eval",
			sql`${t.evalStatus} IN ('untested', 'passed', 'failed')`,
		),
		check(
			"skill_packs_status",
			sql`${t.status} IN ('registered', 'deprecated')`,
		),
		check(
			"skill_packs_manifest_json",
			sql`json_valid(${t.manifestJson}) AND json_type(${t.manifestJson}) = 'object'`,
		),
		check(
			"skill_packs_compatible_json",
			sql`json_valid(${t.compatibleAgentsJson}) AND json_type(${t.compatibleAgentsJson}) = 'array'`,
		),
	],
);

export const credentialBindings = sqliteTable(
	"credential_bindings",
	{
		...recordColumns(),
		provider: text("provider").notNull(),
		version: integer("version").notNull().default(1),
		keychainService: text("keychain_service").notNull(),
		keychainAccount: text("keychain_account").notNull(),
		handlePrefix: text("handle_prefix").notNull(),
		scopesJson: text("scopes_json", { mode: "json" })
			.$type<Scope[]>()
			.notNull()
			.default(sql`'[]'`),
		ttlSeconds: integer("ttl_seconds").notNull().default(1800),
		rotationDueAt: integer("rotation_due_at"),
		status: text("status", { enum: ["active", "expired", "revoked"] })
			.notNull()
			.default("active"),
	},
	(t) => [
		check("credential_bindings_version", sql`${t.version} > 0`),
		check(
			"credential_bindings_ttl",
			sql`${t.ttlSeconds} > 0 AND ${t.ttlSeconds} <= 86400`,
		),
		check(
			"credential_bindings_status",
			sql`${t.status} IN ('active', 'expired', 'revoked')`,
		),
		check(
			"credential_bindings_scopes_json",
			sql`json_valid(${t.scopesJson}) AND json_type(${t.scopesJson}) = 'array'`,
		),
	],
);

export const mcpServers = sqliteTable(
	"mcp_servers",
	{
		...recordColumns(),
		name: text("name").notNull(),
		version: text("version").notNull(),
		evalStatus: text("eval_status", { enum: ["untested", "passed", "failed"] })
			.notNull()
			.default("untested"),
		transport: text("transport", { enum: ["stdio", "http"] }).notNull(),
		endpoint: text("endpoint"),
		commandJson: text("command_json", { mode: "json" }).$type<
			Record<string, unknown>
		>(),
		evalReportJson: text("eval_report_json", { mode: "json" }).$type<Record<string, unknown>>(),
		toolsJson: text("tools_json", { mode: "json" })
			.$type<unknown[]>()
			.notNull()
			.default(sql`'[]'`),
		health: text("health", { enum: ["unknown", "healthy", "unavailable"] })
			.notNull()
			.default("unknown"),
		credentialId: text("credential_id").references(
			() => credentialBindings.id,
			{ onDelete: "restrict" },
		),
		ownerAgentId: text("owner_agent_id").references(() => agentClients.id, {
			onDelete: "restrict",
		}),
		status: text("status", { enum: ["registered", "deprecated"] })
			.notNull()
			.default("registered"),
	},
	(t) => [
		uniqueIndex("mcp_servers_name_version_unique").on(t.name, t.version),
		check(
			"mcp_servers_eval",
			sql`${t.evalStatus} IN ('untested', 'passed', 'failed')`,
		),
		check("mcp_servers_transport", sql`${t.transport} IN ('stdio', 'http')`),
		check(
			"mcp_servers_health",
			sql`${t.health} IN ('unknown', 'healthy', 'unavailable')`,
		),
		check(
			"mcp_servers_status",
			sql`${t.status} IN ('registered', 'deprecated')`,
		),
		check(
			"mcp_servers_tools_json",
			sql`json_valid(${t.toolsJson}) AND json_type(${t.toolsJson}) = 'array'`,
		),
		check(
			"mcp_servers_command_json",
			sql`${t.commandJson} IS NULL OR (json_valid(${t.commandJson}) AND json_type(${t.commandJson}) = 'object')`,
		),
		check(
			"mcp_servers_connection",
			sql`(${t.transport} = 'stdio' AND ${t.commandJson} IS NOT NULL) OR (${t.transport} = 'http' AND ${t.endpoint} IS NOT NULL)`,
		),
	],
);

export const agentGrants = sqliteTable(
	"agent_grants",
	{
		...recordColumns(),
		agentId: text("agent_id")
			.notNull()
			.references(() => agentClients.id, { onDelete: "restrict" }),
		capabilityType: text("capability_type", {
			enum: ["skill", "mcp", "credential"],
		}).notNull(),
		capabilityId: text("capability_id").notNull(),
		mode: text("mode", { enum: ["allow", "readonly", "draft", "deny"] })
			.notNull()
			.default("deny"),
		scopesJson: text("scopes_json", { mode: "json" })
			.$type<Scope[]>()
			.notNull()
			.default(sql`'[]'`),
		expiresAt: integer("expires_at").notNull(),
		status: text("status", { enum: ["active", "revoked"] })
			.notNull()
			.default("active"),
		version: integer("version").notNull().default(1),
	},
	(t) => [
		index("agent_grants_agent_idx").on(t.agentId),
		check(
			"agent_grants_type",
			sql`${t.capabilityType} IN ('skill', 'mcp', 'credential')`,
		),
		check(
			"agent_grants_mode",
			sql`${t.mode} IN ('allow', 'readonly', 'draft', 'deny')`,
		),
		check("agent_grants_status", sql`${t.status} IN ('active', 'revoked')`),
		check("agent_grants_version", sql`${t.version} > 0`),
		check("agent_grants_expires", sql`${t.expiresAt} >= 0`),
		check(
			"agent_grants_scopes_json",
			sql`json_valid(${t.scopesJson}) AND json_type(${t.scopesJson}) = 'array'`,
		),
	],
);

export const toolGrants = sqliteTable(
	"tool_grants",
	{
		...recordColumns(),
		grantId: text("grant_id")
			.notNull()
			.references(() => agentGrants.id, { onDelete: "restrict" }),
		serverId: text("server_id")
			.notNull()
			.references(() => mcpServers.id, { onDelete: "restrict" }),
		toolName: text("tool_name").notNull(),
		version: integer("version").notNull().default(1),
		status: text("status", { enum: ["active", "revoked"] })
			.notNull()
			.default("active"),
		mode: text("mode", { enum: ["allow", "readonly", "draft", "deny"] })
			.notNull()
			.default("deny"),
		scopesJson: text("scopes_json", { mode: "json" })
			.$type<Scope[]>()
			.notNull()
			.default(sql`'[]'`),
		expiresAt: integer("expires_at").notNull(),
	},
	(t) => [
		uniqueIndex("tool_grants_grant_tool_unique").on(
			t.grantId,
			t.serverId,
			t.toolName,
		),
		check("tool_grants_version", sql`${t.version} > 0`),
		check("tool_grants_status", sql`${t.status} IN ('active', 'revoked')`),
		check(
			"tool_grants_mode",
			sql`${t.mode} IN ('allow', 'readonly', 'draft', 'deny')`,
		),
		check("tool_grants_expires", sql`${t.expiresAt} >= 0`),
		check(
			"tool_grants_scopes_json",
			sql`json_valid(${t.scopesJson}) AND json_type(${t.scopesJson}) = 'array'`,
		),
	],
);

export const contextPacks = sqliteTable(
	"context_packs",
	{
		...recordColumns(),
		taskId: text("task_id").notNull(),
		task: text("task").notNull(),
		revision: integer("revision").notNull().default(1),
		previewFingerprint: text("preview_fingerprint"),
		persona: text("persona").notNull(),
		templateId: text("template_id"),
		scopesJson: text("scopes_json", { mode: "json" })
			.$type<Scope[]>()
			.notNull()
			.default(sql`'[]'`),
		capabilityRefsJson: text("capability_refs_json", { mode: "json" })
			.$type<unknown[]>()
			.notNull()
			.default(sql`'[]'`),
		grantIdsJson: text("grant_ids_json", { mode: "json" })
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'`),
		policyJson: text("policy_json", { mode: "json" })
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'`),
		ttlSeconds: integer("ttl_seconds").notNull().default(1800),
		tokenBudget: integer("token_budget").notNull().default(32000),
		status: text("status", {
			enum: ["draft", "preview", "active", "expired", "revoked"],
		})
			.notNull()
			.default("draft"),
	},
	(t) => [
		index("context_packs_task_idx").on(t.taskId),
		check(
			"context_packs_status",
			sql`${t.status} IN ('draft', 'preview', 'active', 'expired', 'revoked')`,
		),
		check("context_packs_revision", sql`${t.revision} > 0`),
		check("context_packs_task", sql`length(trim(${t.task})) > 0`),
		check(
			"context_packs_ttl",
			sql`${t.ttlSeconds} > 0 AND ${t.ttlSeconds} <= 86400`,
		),
		check("context_packs_budget", sql`${t.tokenBudget} > 0`),
		check(
			"context_packs_fingerprint",
			sql`${t.previewFingerprint} IS NULL OR (length(${t.previewFingerprint}) = 64 AND ${t.previewFingerprint} NOT GLOB '*[^0-9a-f]*')`,
		),
		check(
			"context_packs_scopes_json",
			sql`json_valid(${t.scopesJson}) AND json_type(${t.scopesJson}) = 'array'`,
		),
		check(
			"context_packs_refs_json",
			sql`json_valid(${t.capabilityRefsJson}) AND json_type(${t.capabilityRefsJson}) = 'array'`,
		),
		check(
			"context_packs_grants_json",
			sql`json_valid(${t.grantIdsJson}) AND json_type(${t.grantIdsJson}) = 'array'`,
		),
		check(
			"context_packs_policy_json",
			sql`json_valid(${t.policyJson}) AND json_type(${t.policyJson}) = 'object'`,
		),
		check(
			"context_packs_active",
			sql`${t.status} != 'active' OR (${t.previewFingerprint} IS NOT NULL AND json_array_length(${t.scopesJson}) > 0 AND json_array_length(${t.capabilityRefsJson}) > 0 AND json_array_length(${t.grantIdsJson}) > 0)`,
		),
	],
);

export const runtimeLeases = sqliteTable(
	"runtime_leases",
	{
		...recordColumns(),
		agentId: text("agent_id")
			.notNull()
			.references(() => agentClients.id, { onDelete: "restrict" }),
		packId: text("pack_id")
			.notNull()
			.references(() => contextPacks.id, { onDelete: "restrict" }),
		packRevision: integer("pack_revision").notNull(),
		grantIdsJson: text("grant_ids_json", { mode: "json" })
			.$type<string[]>()
			.notNull(),
		toolGrantIdsJson: text("tool_grant_ids_json", { mode: "json" })
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'`),
		credentialRefsJson: text("credential_refs_json", { mode: "json" })
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'`),
		dependencyVersionsJson: text("dependency_versions_json", { mode: "json" })
			.$type<Record<string, number>>()
			.notNull(),
		scopesJson: text("scopes_json", { mode: "json" })
			.$type<Scope[]>()
			.notNull(),
		tokenHash: text("token_hash").notNull(),
		expiresAt: integer("expires_at").notNull(),
		status: text("status", { enum: ["issued", "active", "expired", "revoked"] })
			.notNull()
			.default("issued"),
		usedAt: integer("used_at"),
	},
	(t) => [
		uniqueIndex("runtime_leases_token_hash_unique").on(t.tokenHash),
		index("runtime_leases_agent_idx").on(t.agentId),
		check(
			"runtime_leases_status",
			sql`${t.status} IN ('issued', 'active', 'expired', 'revoked')`,
		),
		check("runtime_leases_revision", sql`${t.packRevision} > 0`),
		check("runtime_leases_expires", sql`${t.expiresAt} >= 0`),
		check(
			"runtime_leases_token_hash",
			sql`length(${t.tokenHash}) = 64 AND ${t.tokenHash} NOT GLOB '*[^0-9a-f]*'`,
		),
		check(
			"runtime_leases_grants_json",
			sql`json_valid(${t.grantIdsJson}) AND json_type(${t.grantIdsJson}) = 'array' AND json_array_length(${t.grantIdsJson}) > 0`,
		),
		check(
			"runtime_leases_tools_json",
			sql`json_valid(${t.toolGrantIdsJson}) AND json_type(${t.toolGrantIdsJson}) = 'array'`,
		),
		check(
			"runtime_leases_credentials_json",
			sql`json_valid(${t.credentialRefsJson}) AND json_type(${t.credentialRefsJson}) = 'array'`,
		),
		check(
			"runtime_leases_versions_json",
			sql`json_valid(${t.dependencyVersionsJson}) AND json_type(${t.dependencyVersionsJson}) = 'object'`,
		),
		check(
			"runtime_leases_scopes_json",
			sql`json_valid(${t.scopesJson}) AND json_type(${t.scopesJson}) = 'array' AND json_array_length(${t.scopesJson}) > 0`,
		),
	],
);

export const activationEvidence = sqliteTable(
	"activation_evidence",
	{
		...recordColumns(),
		taskId: text("task_id").notNull(),
		traceId: text("trace_id").notNull(),
		packId: text("pack_id").notNull(),
		leaseId: text("lease_id"),
		kind: text("kind", {
			enum: ["load", "cite", "call", "deny", "writeback"],
		}).notNull(),
		ref: text("ref"),
		result: text("result").notNull(),
		occurredAt: integer("occurred_at").notNull(),
	},
	(t) => [
		index("activation_evidence_task_idx").on(t.taskId),
		index("activation_evidence_trace_idx").on(t.traceId),
		check(
			"activation_evidence_kind",
			sql`${t.kind} IN ('load', 'cite', 'call', 'deny', 'writeback')`,
		),
	],
);

export const actionRequests = sqliteTable(
	"action_requests",
	{
		...recordColumns(),
		agentId: text("agent_id")
			.notNull()
			.references(() => agentClients.id, { onDelete: "restrict" }),
		actionType: text("action_type").notNull(),
		target: text("target").notNull(),
		payloadJson: text("payload_json", { mode: "json" })
			.$type<Record<string, unknown>>()
			.notNull(),
		resultJson: text("result_json", { mode: "json" }).$type<Record<string, unknown>>(),
		payloadHash: text("payload_hash").notNull(),
		scopesJson: text("scopes_json", { mode: "json" })
			.$type<Scope[]>()
			.notNull(),
		policyVersion: integer("policy_version").notNull(),
		riskLevel: text("risk_level", { enum: ["g1", "g2", "g3"] }).notNull(),
		status: text("status", {
			enum: [
				"requested",
				"awaiting_approval",
				"editing",
				"ready",
				"executing",
				"succeeded",
				"failed",
				"unknown",
				"rejected",
				"expired",
				"revoked",
			],
		})
			.notNull()
			.default("requested"),
		expiresAt: integer("expires_at").notNull(),
		idempotencyKey: text("idempotency_key").notNull(),
		decidedBy: text("decided_by"),
		decidedAt: integer("decided_at"),
	},
	(t) => [
		uniqueIndex("action_requests_idempotency_unique").on(t.idempotencyKey),
		index("action_requests_agent_idx").on(t.agentId),
		check("action_requests_risk", sql`${t.riskLevel} IN ('g1', 'g2', 'g3')`),
		check(
			"action_requests_status",
			sql`${t.status} IN ('requested', 'awaiting_approval', 'editing', 'ready', 'executing', 'succeeded', 'failed', 'unknown', 'rejected', 'expired', 'revoked')`,
		),
		check("action_requests_policy_version", sql`${t.policyVersion} > 0`),
		check("action_requests_expires", sql`${t.expiresAt} >= 0`),
		check(
			"action_requests_hash",
			sql`length(${t.payloadHash}) = 64 AND ${t.payloadHash} NOT GLOB '*[^0-9a-f]*'`,
		),
		check(
			"action_requests_payload_json",
			sql`json_valid(${t.payloadJson}) AND json_type(${t.payloadJson}) = 'object'`,
		),
		check(
			"action_requests_scopes_json",
			sql`json_valid(${t.scopesJson}) AND json_type(${t.scopesJson}) = 'array'`,
		),
	],
);

export const auditEvents = sqliteTable(
	"audit_events",
	{
		...recordColumns(),
		requestId: text("request_id"),
		actor: text("actor").notNull(),
		policyJson: text("policy_json", { mode: "json" })
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'`),
		authorizationSnapshotJson: text("authorization_snapshot_json", {
			mode: "json",
		})
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'`),
		evidenceRef: text("evidence_ref"),
		result: text("result").notNull(),
		traceId: text("trace_id").notNull(),
		occurredAt: integer("occurred_at").notNull(),
	},
	(t) => [
		index("audit_events_trace_idx").on(t.traceId),
		check(
			"audit_events_policy_json",
			sql`json_valid(${t.policyJson}) AND json_type(${t.policyJson}) = 'object'`,
		),
		check(
			"audit_events_authorization_json",
			sql`json_valid(${t.authorizationSnapshotJson}) AND json_type(${t.authorizationSnapshotJson}) = 'object'`,
		),
	],
);

export const ownerBindings = sqliteTable("owner_bindings", {
	...recordColumns(),
	userId: text("user_id").notNull(),
}, (t) => [
	check("owner_bindings_singleton", sql`${t.id} IS NOT NULL AND ${t.id} = 'owner' AND length(trim(${t.userId})) > 0`),
]);

export const personalMcpTokens = sqliteTable("personal_mcp_tokens", {
	...recordColumns(),
	userId: text("user_id").notNull(),
	name: text("name").notNull(),
	tokenHash: text("token_hash").notNull(),
	prefix: text("prefix").notNull(),
	scopesJson: text("scopes_json", { mode: "json" }).$type<Scope[]>().notNull(),
	expiresAt: integer("expires_at").notNull(),
	status: text("status", { enum: ["active", "revoked"] }).notNull().default("active"),
	lastUsedAt: integer("last_used_at"),
}, (t) => [
	uniqueIndex("personal_mcp_tokens_hash_unique").on(t.tokenHash),
	index("personal_mcp_tokens_owner_idx").on(t.userId),
	check("personal_mcp_tokens_identifier", sql`${t.id} IS NOT NULL AND length(trim(${t.id})) > 0`),
	check("personal_mcp_tokens_owner", sql`length(trim(${t.userId})) > 0`),
	check("personal_mcp_tokens_hash", sql`length(${t.tokenHash}) = 64 AND ${t.tokenHash} NOT GLOB '*[^0-9a-f]*'`),
	check("personal_mcp_tokens_status", sql`${t.status} IN ('active', 'revoked')`),
	check("personal_mcp_tokens_scopes", sql`json_valid(${t.scopesJson}) AND json_type(${t.scopesJson}) = 'array' AND json_array_length(${t.scopesJson}) > 0`),
]);

export const schema = {
	ownerBindings,
	personalMcpTokens,
	scanRuns,
	agentClients,
	skillPacks,
	mcpServers,
	credentialBindings,
	agentGrants,
	toolGrants,
	contextPacks,
	runtimeLeases,
	activationEvidence,
	actionRequests,
	auditEvents,
};
