import type {
	ActionStatus,
	AgentKind,
	AgentStatus,
	CapabilityStatus,
	CredentialHandlePrefix,
	CredentialStatus,
	EvalStatus,
	EvidenceKind,
	EvidenceResult,
	GrantMode,
	GrantStatus,
	LeaseStatus,
	McpHealth,
	McpTransport,
	PackStatus,
	RiskLevel,
	ScanStatus,
} from "@ctxmoor/core";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * SQLite schema for the 12 M1 tables (spec §5). State columns are TEXT and are
 * validated by the zod schemas in @ctxmoor/core. No table has a plaintext
 * credential column: credential_bindings only stores Keychain locators.
 */

const timestamps = {
	createdAt: integer("created_at").notNull(),
	updatedAt: integer("updated_at").notNull(),
};

export const scanRuns = sqliteTable(
	"scan_runs",
	{
		id: text("id").primaryKey(),
		startedAt: integer("started_at").notNull(),
		finishedAt: integer("finished_at"),
		agentsFound: integer("agents_found").notNull().default(0),
		skillsFound: integer("skills_found").notNull().default(0),
		mcpFound: integer("mcp_found").notNull().default(0),
		status: text("status").$type<ScanStatus>().notNull(),
		error: text("error"),
		...timestamps,
	},
	(table) => [index("scan_runs_started_at_idx").on(table.startedAt)],
);

export const agentClients = sqliteTable(
	"agent_clients",
	{
		id: text("id").primaryKey(),
		kind: text("kind").$type<AgentKind>().notNull(),
		name: text("name").notNull(),
		version: text("version"),
		configPath: text("config_path"),
		apiKeyHash: text("api_key_hash"),
		status: text("status").$type<AgentStatus>().notNull(),
		lastSeenAt: integer("last_seen_at"),
		...timestamps,
	},
	(table) => [index("agent_clients_kind_idx").on(table.kind)],
);

export const credentialBindings = sqliteTable(
	"credential_bindings",
	{
		id: text("id").primaryKey(),
		provider: text("provider").notNull(),
		keychainService: text("keychain_service").notNull(),
		keychainAccount: text("keychain_account").notNull(),
		handlePrefix: text("handle_prefix")
			.$type<CredentialHandlePrefix>()
			.notNull(),
		scopesJson: text("scopes_json").notNull(),
		ttlSeconds: integer("ttl_seconds").notNull(),
		rotationDueAt: integer("rotation_due_at"),
		status: text("status").$type<CredentialStatus>().notNull(),
		...timestamps,
	},
	(table) => [
		uniqueIndex("credential_bindings_provider_account_idx").on(
			table.provider,
			table.keychainAccount,
		),
	],
);

export const mcpServers = sqliteTable(
	"mcp_servers",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		/** Added beyond the spec key-column list so (name, version) can be unique. */
		version: text("version").notNull(),
		transport: text("transport").$type<McpTransport>().notNull(),
		endpoint: text("endpoint"),
		commandJson: text("command_json"),
		toolsJson: text("tools_json").notNull().default("[]"),
		originsJson: text("origins_json").notNull().default("[]"),
		health: text("health").$type<McpHealth>().notNull(),
		credentialId: text("credential_id").references(() => credentialBindings.id),
		ownerAgentId: text("owner_agent_id").references(() => agentClients.id),
		status: text("status").$type<CapabilityStatus>().notNull(),
		...timestamps,
	},
	(table) => [
		uniqueIndex("mcp_servers_name_version_idx").on(table.name, table.version),
	],
);

export const skillPacks = sqliteTable(
	"skill_packs",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		version: text("version").notNull(),
		sourcePath: text("source_path").notNull(),
		manifestJson: text("manifest_json").notNull(),
		originsJson: text("origins_json").notNull().default("[]"),
		compatibleAgentsJson: text("compatible_agents_json").notNull(),
		evalStatus: text("eval_status").$type<EvalStatus>().notNull(),
		status: text("status").$type<CapabilityStatus>().notNull(),
		...timestamps,
	},
	(table) => [
		uniqueIndex("skill_packs_name_version_idx").on(table.name, table.version),
	],
);

export const agentGrants = sqliteTable(
	"agent_grants",
	{
		id: text("id").primaryKey(),
		agentId: text("agent_id")
			.notNull()
			.references(() => agentClients.id),
		capabilityType: text("capability_type")
			.$type<"skill" | "mcp" | "credential" | "source">()
			.notNull(),
		capabilityId: text("capability_id").notNull(),
		mode: text("mode").$type<GrantMode>().notNull(),
		scopesJson: text("scopes_json").notNull(),
		expiresAt: integer("expires_at"),
		status: text("status").$type<GrantStatus>().notNull(),
		version: integer("version").notNull().default(1),
		...timestamps,
	},
	(table) => [index("agent_grants_agent_id_idx").on(table.agentId)],
);

export const toolGrants = sqliteTable(
	"tool_grants",
	{
		id: text("id").primaryKey(),
		grantId: text("grant_id")
			.notNull()
			.references(() => agentGrants.id),
		serverId: text("server_id")
			.notNull()
			.references(() => mcpServers.id),
		toolName: text("tool_name").notNull(),
		mode: text("mode").$type<GrantMode>().notNull(),
		scopesJson: text("scopes_json").notNull(),
		expiresAt: integer("expires_at"),
		...timestamps,
	},
	(table) => [index("tool_grants_grant_id_idx").on(table.grantId)],
);

export const contextPacks = sqliteTable(
	"context_packs",
	{
		id: text("id").primaryKey(),
		task: text("task").notNull(),
		persona: text("persona"),
		templateId: text("template_id"),
		scopesJson: text("scopes_json").notNull(),
		capabilityRefsJson: text("capability_refs_json").notNull(),
		grantIdsJson: text("grant_ids_json").notNull(),
		sourceRefsJson: text("source_refs_json").notNull().default("[]"),
		policyJson: text("policy_json").notNull(),
		ttlSeconds: integer("ttl_seconds").notNull(),
		tokenBudget: integer("token_budget").notNull(),
		status: text("status").$type<PackStatus>().notNull(),
		...timestamps,
	},
	(table) => [index("context_packs_status_idx").on(table.status)],
);

export const runtimeLeases = sqliteTable(
	"runtime_leases",
	{
		id: text("id").primaryKey(),
		agentId: text("agent_id")
			.notNull()
			.references(() => agentClients.id),
		packId: text("pack_id")
			.notNull()
			.references(() => contextPacks.id),
		grantIdsJson: text("grant_ids_json").notNull(),
		toolGrantIdsJson: text("tool_grant_ids_json").notNull(),
		credentialRefsJson: text("credential_refs_json").notNull(),
		scopesJson: text("scopes_json").notNull(),
		tokenHash: text("token_hash").notNull(),
		expiresAt: integer("expires_at").notNull(),
		status: text("status").$type<LeaseStatus>().notNull(),
		usedAt: integer("used_at"),
		...timestamps,
	},
	(table) => [
		index("runtime_leases_agent_id_idx").on(table.agentId),
		index("runtime_leases_pack_id_idx").on(table.packId),
	],
);

/** Append-only: the service layer must never UPDATE or DELETE rows here. */
export const activationEvidence = sqliteTable(
	"activation_evidence",
	{
		id: text("id").primaryKey(),
		traceId: text("trace_id").notNull(),
		packId: text("pack_id").references(() => contextPacks.id),
		leaseId: text("lease_id").references(() => runtimeLeases.id),
		kind: text("kind").$type<EvidenceKind>().notNull(),
		ref: text("ref"),
		result: text("result").$type<EvidenceResult>().notNull(),
		occurredAt: integer("occurred_at").notNull(),
		...timestamps,
	},
	(table) => [
		index("activation_evidence_trace_id_idx").on(table.traceId),
		index("activation_evidence_kind_idx").on(table.kind),
	],
);

export const actionRequests = sqliteTable(
	"action_requests",
	{
		id: text("id").primaryKey(),
		agentId: text("agent_id")
			.notNull()
			.references(() => agentClients.id),
		actionType: text("action_type").notNull(),
		target: text("target"),
		payloadJson: text("payload_json").notNull(),
		riskLevel: text("risk_level").$type<RiskLevel>().notNull(),
		status: text("status").$type<ActionStatus>().notNull(),
		decidedBy: text("decided_by"),
		decidedAt: integer("decided_at"),
		receiptJson: text("receipt_json"),
		executedAt: integer("executed_at"),
		executionError: text("execution_error"),
		...timestamps,
	},
	(table) => [index("action_requests_status_idx").on(table.status)],
);

export type ExportKind = "source" | "pack";

/** Share receipts for redacted exports; the export body itself is never stored. */
export const exportShares = sqliteTable(
	"export_shares",
	{
		id: text("id").primaryKey(),
		kind: text("kind").$type<ExportKind>().notNull(),
		targetId: text("target_id").notNull(),
		exportHash: text("export_hash").notNull(),
		actor: text("actor").notNull(),
		channel: text("channel"),
		recipient: text("recipient"),
		note: text("note"),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		index("export_shares_target_idx").on(table.kind, table.targetId),
		index("export_shares_created_idx").on(table.createdAt),
	],
);

export type EvaluationVerdict = "pass" | "warn" | "blocked" | "insufficient";
export type CitationOutcome = "adopted" | "conflict" | "insufficient";
export type CitationFeedbackStatus = "reported" | "confirmed" | "disputed";

/** Agent-reported citation outcomes; owner confirmation is tracked separately. */
export const citationFeedback = sqliteTable(
	"citation_feedback",
	{
		id: text("id").primaryKey(),
		agentId: text("agent_id")
			.notNull()
			.references(() => agentClients.id),
		packId: text("pack_id")
			.notNull()
			.references(() => contextPacks.id),
		leaseId: text("lease_id").references(() => runtimeLeases.id),
		sourceId: text("source_id").references(() => sourceConnections.id),
		snapshotId: text("snapshot_id").references(() => sourceSnapshots.id),
		claimId: text("claim_id").references(() => memoryClaims.id),
		path: text("path"),
		query: text("query"),
		outcome: text("outcome").$type<CitationOutcome>().notNull(),
		note: text("note"),
		status: text("status").$type<CitationFeedbackStatus>().notNull(),
		decidedBy: text("decided_by"),
		decidedAt: integer("decided_at"),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		index("citation_feedback_pack_idx").on(table.packId),
		index("citation_feedback_claim_idx").on(table.claimId),
		index("citation_feedback_status_idx").on(table.status),
	],
);

/** Immutable evaluation runs for a frozen memory-pack version. */
export const packEvaluations = sqliteTable(
	"pack_evaluations",
	{
		id: text("id").primaryKey(),
		packId: text("pack_id")
			.notNull()
			.references(() => memoryPacks.id),
		versionId: text("version_id")
			.notNull()
			.references(() => memoryPackVersions.id),
		baselineVersionId: text("baseline_version_id"),
		verdict: text("verdict").$type<EvaluationVerdict>().notNull(),
		metricsJson: text("metrics_json").notNull(),
		comparisonJson: text("comparison_json"),
		createdBy: text("created_by").notNull(),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		index("pack_evaluations_version_idx").on(table.versionId),
		index("pack_evaluations_pack_idx").on(table.packId),
	],
);

/** Append-only: the service layer must never UPDATE or DELETE rows here. */
export const auditEvents = sqliteTable(
	"audit_events",
	{
		id: text("id").primaryKey(),
		requestId: text("request_id").references(() => actionRequests.id),
		actor: text("actor").notNull(),
		policyJson: text("policy_json").notNull(),
		authorizationSnapshotJson: text("authorization_snapshot_json")
			.notNull()
			.default("{}"),
		evidenceRef: text("evidence_ref"),
		result: text("result").notNull(),
		traceId: text("trace_id").notNull(),
		occurredAt: integer("occurred_at").notNull(),
		...timestamps,
	},
	(table) => [
		index("audit_events_trace_id_idx").on(table.traceId),
		index("audit_events_occurred_at_idx").on(table.occurredAt),
	],
);

/* ---------------------------------------------------------------------------
 * v2: source ingestion, ontology and digital twins.
 *
 * Document bodies are AEAD ciphertext in `source_snapshots`; `source_documents`
 * only points at the current version. Cookie values live in the credential
 * broker (Keychain) and never touch these tables.
 * ------------------------------------------------------------------------- */

export type SourceKind =
	| "local_file"
	| "cookie_http"
	| "agent_memory"
	| "agent_knowledge"
	/** Obsidian, DingTalk/Feishu docs, QMind, Bailian, ima; see knowledge-adapters. */
	| "knowledge_base"
	/** Materialized memory-pack versions; immutable and never synced from disk. */
	| "derived";
export type SourceStatus = "active" | "paused" | "error" | "deleted";
export type SnapshotStatus = "active" | "pending_delete";
export type TwinStatus = "active" | "paused";
export type OntologyTermKind = "entity" | "relation";

/** Auto rows are rebuilt from capabilities/documents; manual rows survive rebuild. */
export type OntologyOrigin = "auto" | "manual";

export const sourceConnections = sqliteTable(
	"source_connections",
	{
		id: text("id").primaryKey(),
		kind: text("kind").$type<SourceKind>().notNull(),
		name: text("name").notNull(),
		configJson: text("config_json").notNull(),
		credentialId: text("credential_id").references(() => credentialBindings.id),
		scopesJson: text("scopes_json").notNull(),
		status: text("status").$type<SourceStatus>().notNull(),
		lastSyncedAt: integer("last_synced_at"),
		lastError: text("last_error"),
		deletedAt: integer("deleted_at"),
		...timestamps,
	},
	(table) => [
		uniqueIndex("source_connections_name_idx").on(table.name),
		index("source_connections_kind_idx").on(table.kind),
	],
);

export const sourceDocuments = sqliteTable(
	"source_documents",
	{
		id: text("id").primaryKey(),
		sourceId: text("source_id")
			.notNull()
			.references(() => sourceConnections.id),
		path: text("path").notNull(),
		mime: text("mime"),
		bytes: integer("bytes").notNull(),
		hash: text("hash").notNull(),
		/** Current version pointer; ciphertext lives in `source_snapshots`. */
		currentVersionId: text("current_version_id"),
		fetchedAt: integer("fetched_at").notNull(),
		...timestamps,
	},
	(table) => [
		uniqueIndex("source_documents_source_path_idx").on(
			table.sourceId,
			table.path,
		),
		index("source_documents_source_id_idx").on(table.sourceId),
	],
);

/**
 * Append-only encrypted content versions. Rows are never UPDATEd in place for
 * bodies/hashes; deletion moves status to `pending_delete`, and only purge
 * removes rows. `document_id` is nulled when the live document disappears but
 * the version is still retained.
 */
export const sourceSnapshots = sqliteTable(
	"source_snapshots",
	{
		id: text("id").primaryKey(),
		sourceId: text("source_id")
			.notNull()
			.references(() => sourceConnections.id),
		documentId: text("document_id").references(() => sourceDocuments.id),
		path: text("path").notNull(),
		version: integer("version").notNull(),
		contentHash: text("content_hash").notNull(),
		keyLocator: text("key_locator").notNull(),
		keyVersion: integer("key_version").notNull(),
		cipherText: text("cipher_text").notNull(),
		bytes: integer("bytes").notNull(),
		mime: text("mime"),
		status: text("status").$type<SnapshotStatus>().notNull(),
		createdAt: integer("created_at").notNull(),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [
		uniqueIndex("source_snapshots_source_path_version_idx").on(
			table.sourceId,
			table.path,
			table.version,
		),
		index("source_snapshots_source_id_idx").on(table.sourceId),
	],
);

/* ---------------------------------------------------------------------------
 * Memory packs: claims are merged/deduped facts with evidence; publishing a
 * pack freezes them into an immutable version backed by a `derived` source.
 * ------------------------------------------------------------------------- */

export type ClaimStatus =
	| "candidate"
	| "approved"
	| "rejected"
	| "superseded"
	| "stale";
export type ClaimOrigin = "document" | "manual";
export type MemoryPackStatus = "active" | "archived" | "deleted";
export type MemoryPackVersionStatus = "published" | "superseded" | "archived";

/**
 * One atomic statement. `scope_key` is the canonical scope group; statements
 * only merge inside one group, so a claim never spans two authorization
 * categories. Bodies are AEAD ciphertext; `statement_preview` is redacted.
 */
export const memoryClaims = sqliteTable(
	"memory_claims",
	{
		id: text("id").primaryKey(),
		subject: text("subject").notNull(),
		predicate: text("predicate").notNull(),
		scopeKey: text("scope_key").notNull(),
		scopesJson: text("scopes_json").notNull(),
		statementCipher: text("statement_cipher").notNull(),
		statementPreview: text("statement_preview").notNull(),
		normalizedHash: text("normalized_hash").notNull(),
		confidence: integer("confidence").notNull(),
		origin: text("origin").$type<ClaimOrigin>().notNull(),
		status: text("status").$type<ClaimStatus>().notNull(),
		supersedesId: text("supersedes_id"),
		supersededById: text("superseded_by_id"),
		decidedAt: integer("decided_at"),
		decidedBy: text("decided_by"),
		decisionNote: text("decision_note"),
		...timestamps,
	},
	(table) => [
		index("memory_claims_key_idx").on(
			table.subject,
			table.predicate,
			table.scopeKey,
		),
		index("memory_claims_hash_idx").on(table.normalizedHash, table.scopeKey),
		index("memory_claims_status_idx").on(table.status),
	],
);

export const memoryClaimEvidence = sqliteTable(
	"memory_claim_evidence",
	{
		id: text("id").primaryKey(),
		claimId: text("claim_id")
			.notNull()
			.references(() => memoryClaims.id),
		sourceId: text("source_id")
			.notNull()
			.references(() => sourceConnections.id),
		documentId: text("document_id").references(() => sourceDocuments.id),
		snapshotId: text("snapshot_id")
			.notNull()
			.references(() => sourceSnapshots.id),
		evidenceRef: text("evidence_ref").notNull(),
		contentHash: text("content_hash").notNull(),
		quotePreview: text("quote_preview"),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		uniqueIndex("memory_claim_evidence_claim_snapshot_idx").on(
			table.claimId,
			table.snapshotId,
		),
		index("memory_claim_evidence_claim_idx").on(table.claimId),
		index("memory_claim_evidence_source_idx").on(table.sourceId),
	],
);

/** Logical pack: one scope group, many immutable published versions. */
export const memoryPacks = sqliteTable(
	"memory_packs",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		description: text("description"),
		scopeKey: text("scope_key").notNull(),
		scopesJson: text("scopes_json").notNull(),
		status: text("status").$type<MemoryPackStatus>().notNull(),
		currentVersionId: text("current_version_id"),
		/** Stable distribution alias that follows the current version when enabled. */
		channelSourceId: text("channel_source_id").references(
			() => sourceConnections.id,
		),
		deletedAt: integer("deleted_at"),
		...timestamps,
	},
	(table) => [
		uniqueIndex("memory_packs_name_idx").on(table.name),
		index("memory_packs_scope_key_idx").on(table.scopeKey),
	],
);

/**
 * Frozen pack content. `claim_digests_json` drives version diffs; bodies live
 * in the derived source's snapshots, which stay immutable after publish.
 */
export const memoryPackVersions = sqliteTable(
	"memory_pack_versions",
	{
		id: text("id").primaryKey(),
		packId: text("pack_id")
			.notNull()
			.references(() => memoryPacks.id),
		version: integer("version").notNull(),
		parentVersionId: text("parent_version_id"),
		status: text("status").$type<MemoryPackVersionStatus>().notNull(),
		contentHash: text("content_hash").notNull(),
		claimIdsJson: text("claim_ids_json").notNull(),
		claimDigestsJson: text("claim_digests_json").notNull(),
		evidenceSnapshotIdsJson: text("evidence_snapshot_ids_json").notNull(),
		statsJson: text("stats_json").notNull(),
		derivedSourceId: text("derived_source_id").references(
			() => sourceConnections.id,
		),
		note: text("note"),
		publishedAt: integer("published_at").notNull(),
		...timestamps,
	},
	(table) => [
		uniqueIndex("memory_pack_versions_pack_version_idx").on(
			table.packId,
			table.version,
		),
		index("memory_pack_versions_pack_idx").on(table.packId),
	],
);

export const ontologyTerms = sqliteTable(
	"ontology_terms",
	{
		id: text("id").primaryKey(),
		kind: text("kind").$type<OntologyTermKind>().notNull(),
		name: text("name").notNull(),
		label: text("label"),
		description: text("description"),
		scopesJson: text("scopes_json").notNull(),
		...timestamps,
	},
	(table) => [
		uniqueIndex("ontology_terms_kind_name_idx").on(table.kind, table.name),
	],
);

export const ontologyEntities = sqliteTable(
	"ontology_entities",
	{
		id: text("id").primaryKey(),
		type: text("type").notNull(),
		name: text("name").notNull(),
		aliasesJson: text("aliases_json").notNull(),
		attributesJson: text("attributes_json").notNull(),
		scopesJson: text("scopes_json").notNull(),
		sourceId: text("source_id").references(() => sourceConnections.id),
		documentId: text("document_id").references(() => sourceDocuments.id),
		evidenceRef: text("evidence_ref"),
		origin: text("origin").$type<OntologyOrigin>().notNull().default("auto"),
		...timestamps,
	},
	(table) => [
		uniqueIndex("ontology_entities_type_name_idx").on(table.type, table.name),
		index("ontology_entities_type_idx").on(table.type),
		index("ontology_entities_source_id_idx").on(table.sourceId),
		index("ontology_entities_origin_idx").on(table.origin),
	],
);

export const ontologyRelations = sqliteTable(
	"ontology_relations",
	{
		id: text("id").primaryKey(),
		type: text("type").notNull(),
		fromEntityId: text("from_entity_id")
			.notNull()
			.references(() => ontologyEntities.id),
		toEntityId: text("to_entity_id")
			.notNull()
			.references(() => ontologyEntities.id),
		attributesJson: text("attributes_json").notNull(),
		sourceId: text("source_id").references(() => sourceConnections.id),
		documentId: text("document_id").references(() => sourceDocuments.id),
		evidenceRef: text("evidence_ref"),
		origin: text("origin").$type<OntologyOrigin>().notNull().default("auto"),
		...timestamps,
	},
	(table) => [
		uniqueIndex("ontology_relations_edge_idx").on(
			table.type,
			table.fromEntityId,
			table.toEntityId,
		),
		index("ontology_relations_from_idx").on(table.fromEntityId),
		index("ontology_relations_to_idx").on(table.toEntityId),
	],
);

export const twins = sqliteTable(
	"twins",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		persona: text("persona"),
		packId: text("pack_id").references(() => contextPacks.id),
		scopesJson: text("scopes_json").notNull(),
		grantIdsJson: text("grant_ids_json").notNull(),
		status: text("status").$type<TwinStatus>().notNull(),
		...timestamps,
	},
	(table) => [uniqueIndex("twins_name_idx").on(table.name)],
);

export type PersonaVersionStatus =
	| "proposed"
	| "trial"
	| "active"
	| "archived"
	| "rejected";

/** Versioned persona text for one twin; grants and packs are never touched. */
export const personaVersions = sqliteTable(
	"persona_versions",
	{
		id: text("id").primaryKey(),
		twinId: text("twin_id")
			.notNull()
			.references(() => twins.id),
		version: integer("version").notNull(),
		content: text("content").notNull(),
		status: text("status").$type<PersonaVersionStatus>().notNull(),
		parentVersionId: text("parent_version_id"),
		note: text("note"),
		proposedBy: text("proposed_by").notNull(),
		decidedBy: text("decided_by"),
		decidedAt: integer("decided_at"),
		trialStartedAt: integer("trial_started_at"),
		createdAt: integer("created_at").notNull(),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [
		uniqueIndex("persona_versions_twin_version_idx").on(
			table.twinId,
			table.version,
		),
		index("persona_versions_twin_idx").on(table.twinId),
		index("persona_versions_status_idx").on(table.status),
	],
);

/**
 * Personal MCP tokens represent the local owner on `/mcp`, independent of
 * Agent Keys. Only the SHA-256 hash and a display prefix are persisted; the
 * plaintext leaves the daemon exactly once, in the create response.
 */
export type PersonalTokenStatus = "active" | "revoked";

/** Single-row binding of the daemon to one Better Auth human account. */
export const ownerBindings = sqliteTable("owner_bindings", {
	id: text("id").primaryKey(),
	userId: text("user_id").notNull(),
	...timestamps,
});

export const personalMcpTokens = sqliteTable(
	"personal_mcp_tokens",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		prefix: text("prefix").notNull(),
		tokenHash: text("token_hash").notNull(),
		scopesJson: text("scopes_json").notNull(),
		status: text("status").$type<PersonalTokenStatus>().notNull(),
		expiresAt: integer("expires_at").notNull(),
		lastUsedAt: integer("last_used_at"),
		...timestamps,
	},
	(table) => [
		uniqueIndex("personal_mcp_tokens_token_hash_idx").on(table.tokenHash),
		index("personal_mcp_tokens_status_idx").on(table.status),
	],
);

/**
 * IM 渠道：本地桥接（DWS CLI / 飞书 CLI / 微信 Linux 容器）零凭据，
 * 官方开放平台渠道的 AppSecret 等只存 Keychain 句柄。
 */
export type ImChannelProvider =
	| "dingtalk_dws"
	| "feishu_cli"
	| "wechat_linux"
	| "wechat_official"
	| "wechat_work"
	| "dingtalk"
	| "feishu";

export const imChannels = sqliteTable(
	"im_channels",
	{
		id: text("id").primaryKey(),
		provider: text("provider").$type<ImChannelProvider>().notNull(),
		name: text("name").notNull(),
		configJson: text("config_json").notNull(),
		credentialId: text("credential_id").references(() => credentialBindings.id),
		status: text("status").$type<"active" | "paused" | "error">().notNull(),
		lastTestedAt: integer("last_tested_at"),
		lastTestOk: integer("last_test_ok", { mode: "boolean" }),
		lastError: text("last_error"),
		...timestamps,
	},
	(table) => [
		uniqueIndex("im_channels_name_idx").on(table.name),
		index("im_channels_provider_idx").on(table.provider),
	],
);
