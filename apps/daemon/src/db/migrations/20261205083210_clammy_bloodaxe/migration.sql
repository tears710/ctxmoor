CREATE TABLE `action_requests` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`agent_id` text NOT NULL,
	`action_type` text NOT NULL,
	`target` text NOT NULL,
	`payload_json` text NOT NULL,
	`payload_hash` text NOT NULL,
	`scopes_json` text NOT NULL,
	`policy_version` integer NOT NULL,
	`risk_level` text NOT NULL,
	`status` text DEFAULT 'requested' NOT NULL,
	`expires_at` integer NOT NULL,
	`idempotency_key` text NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	CONSTRAINT `fk_action_requests_agent_id_agent_clients_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agent_clients`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "action_requests_risk" CHECK("risk_level" IN ('g1', 'g2', 'g3')),
	CONSTRAINT "action_requests_status" CHECK("status" IN ('requested', 'awaiting_approval', 'editing', 'ready', 'executing', 'succeeded', 'failed', 'unknown', 'rejected', 'expired', 'revoked')),
	CONSTRAINT "action_requests_policy_version" CHECK("policy_version" > 0),
	CONSTRAINT "action_requests_expires" CHECK("expires_at" >= 0),
	CONSTRAINT "action_requests_hash" CHECK(length("payload_hash") = 64 AND "payload_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "action_requests_payload_json" CHECK(json_valid("payload_json") AND json_type("payload_json") = 'object'),
	CONSTRAINT "action_requests_scopes_json" CHECK(json_valid("scopes_json") AND json_type("scopes_json") = 'array')
);
--> statement-breakpoint
CREATE TABLE `activation_evidence` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`task_id` text NOT NULL,
	`trace_id` text NOT NULL,
	`pack_id` text NOT NULL,
	`lease_id` text,
	`kind` text NOT NULL,
	`ref` text,
	`result` text NOT NULL,
	`occurred_at` integer NOT NULL,
	CONSTRAINT "activation_evidence_kind" CHECK("kind" IN ('load', 'cite', 'call', 'deny', 'writeback'))
);
--> statement-breakpoint
CREATE TABLE `agent_clients` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`version` text,
	`config_path` text,
	`api_key_hash` text,
	`status` text DEFAULT 'active' NOT NULL,
	`last_seen_at` integer,
	CONSTRAINT "agent_clients_kind" CHECK("kind" IN ('qoder', 'claude_code', 'codex')),
	CONSTRAINT "agent_clients_status" CHECK("status" IN ('active', 'paused')),
	CONSTRAINT "agent_clients_key_hash" CHECK("api_key_hash" IS NULL OR (length("api_key_hash") = 64 AND "api_key_hash" NOT GLOB '*[^0-9a-f]*'))
);
--> statement-breakpoint
CREATE TABLE `agent_grants` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`agent_id` text NOT NULL,
	`capability_type` text NOT NULL,
	`capability_id` text NOT NULL,
	`mode` text DEFAULT 'deny' NOT NULL,
	`scopes_json` text DEFAULT '[]' NOT NULL,
	`expires_at` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	CONSTRAINT `fk_agent_grants_agent_id_agent_clients_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agent_clients`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "agent_grants_type" CHECK("capability_type" IN ('skill', 'mcp', 'credential')),
	CONSTRAINT "agent_grants_mode" CHECK("mode" IN ('allow', 'readonly', 'draft', 'deny')),
	CONSTRAINT "agent_grants_status" CHECK("status" IN ('active', 'revoked')),
	CONSTRAINT "agent_grants_version" CHECK("version" > 0),
	CONSTRAINT "agent_grants_expires" CHECK("expires_at" >= 0),
	CONSTRAINT "agent_grants_scopes_json" CHECK(json_valid("scopes_json") AND json_type("scopes_json") = 'array')
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`request_id` text,
	`actor` text NOT NULL,
	`policy_json` text DEFAULT '{}' NOT NULL,
	`authorization_snapshot_json` text DEFAULT '{}' NOT NULL,
	`evidence_ref` text,
	`result` text NOT NULL,
	`trace_id` text NOT NULL,
	`occurred_at` integer NOT NULL,
	CONSTRAINT "audit_events_policy_json" CHECK(json_valid("policy_json") AND json_type("policy_json") = 'object'),
	CONSTRAINT "audit_events_authorization_json" CHECK(json_valid("authorization_snapshot_json") AND json_type("authorization_snapshot_json") = 'object')
);
--> statement-breakpoint
CREATE TABLE `context_packs` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`task_id` text NOT NULL,
	`task` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`preview_fingerprint` text,
	`persona` text NOT NULL,
	`template_id` text,
	`scopes_json` text DEFAULT '[]' NOT NULL,
	`capability_refs_json` text DEFAULT '[]' NOT NULL,
	`grant_ids_json` text DEFAULT '[]' NOT NULL,
	`policy_json` text DEFAULT '{}' NOT NULL,
	`ttl_seconds` integer DEFAULT 1800 NOT NULL,
	`token_budget` integer DEFAULT 32000 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	CONSTRAINT "context_packs_status" CHECK("status" IN ('draft', 'preview', 'active', 'expired', 'revoked')),
	CONSTRAINT "context_packs_revision" CHECK("revision" > 0),
	CONSTRAINT "context_packs_task" CHECK(length(trim("task")) > 0),
	CONSTRAINT "context_packs_ttl" CHECK("ttl_seconds" > 0 AND "ttl_seconds" <= 86400),
	CONSTRAINT "context_packs_budget" CHECK("token_budget" > 0),
	CONSTRAINT "context_packs_fingerprint" CHECK("preview_fingerprint" IS NULL OR (length("preview_fingerprint") = 64 AND "preview_fingerprint" NOT GLOB '*[^0-9a-f]*')),
	CONSTRAINT "context_packs_scopes_json" CHECK(json_valid("scopes_json") AND json_type("scopes_json") = 'array'),
	CONSTRAINT "context_packs_refs_json" CHECK(json_valid("capability_refs_json") AND json_type("capability_refs_json") = 'array'),
	CONSTRAINT "context_packs_grants_json" CHECK(json_valid("grant_ids_json") AND json_type("grant_ids_json") = 'array'),
	CONSTRAINT "context_packs_policy_json" CHECK(json_valid("policy_json") AND json_type("policy_json") = 'object'),
	CONSTRAINT "context_packs_active" CHECK("status" != 'active' OR ("preview_fingerprint" IS NOT NULL AND json_array_length("scopes_json") > 0 AND json_array_length("capability_refs_json") > 0 AND json_array_length("grant_ids_json") > 0))
);
--> statement-breakpoint
CREATE TABLE `credential_bindings` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`provider` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`keychain_service` text NOT NULL,
	`keychain_account` text NOT NULL,
	`handle_prefix` text NOT NULL,
	`scopes_json` text DEFAULT '[]' NOT NULL,
	`ttl_seconds` integer DEFAULT 1800 NOT NULL,
	`rotation_due_at` integer,
	`status` text DEFAULT 'active' NOT NULL,
	CONSTRAINT "credential_bindings_version" CHECK("version" > 0),
	CONSTRAINT "credential_bindings_ttl" CHECK("ttl_seconds" > 0 AND "ttl_seconds" <= 86400),
	CONSTRAINT "credential_bindings_status" CHECK("status" IN ('active', 'expired', 'revoked')),
	CONSTRAINT "credential_bindings_scopes_json" CHECK(json_valid("scopes_json") AND json_type("scopes_json") = 'array')
);
--> statement-breakpoint
CREATE TABLE `mcp_servers` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`name` text NOT NULL,
	`version` text NOT NULL,
	`eval_status` text DEFAULT 'untested' NOT NULL,
	`transport` text NOT NULL,
	`endpoint` text,
	`command_json` text,
	`tools_json` text DEFAULT '[]' NOT NULL,
	`health` text DEFAULT 'unknown' NOT NULL,
	`credential_id` text,
	`owner_agent_id` text,
	`status` text DEFAULT 'registered' NOT NULL,
	CONSTRAINT `fk_mcp_servers_credential_id_credential_bindings_id_fk` FOREIGN KEY (`credential_id`) REFERENCES `credential_bindings`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_mcp_servers_owner_agent_id_agent_clients_id_fk` FOREIGN KEY (`owner_agent_id`) REFERENCES `agent_clients`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "mcp_servers_eval" CHECK("eval_status" IN ('untested', 'passed', 'failed')),
	CONSTRAINT "mcp_servers_transport" CHECK("transport" IN ('stdio', 'http')),
	CONSTRAINT "mcp_servers_health" CHECK("health" IN ('unknown', 'healthy', 'unavailable')),
	CONSTRAINT "mcp_servers_status" CHECK("status" IN ('registered', 'deprecated')),
	CONSTRAINT "mcp_servers_tools_json" CHECK(json_valid("tools_json") AND json_type("tools_json") = 'array'),
	CONSTRAINT "mcp_servers_command_json" CHECK("command_json" IS NULL OR (json_valid("command_json") AND json_type("command_json") = 'object')),
	CONSTRAINT "mcp_servers_connection" CHECK(("transport" = 'stdio' AND "command_json" IS NOT NULL) OR ("transport" = 'http' AND "endpoint" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `runtime_leases` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`agent_id` text NOT NULL,
	`pack_id` text NOT NULL,
	`pack_revision` integer NOT NULL,
	`grant_ids_json` text NOT NULL,
	`tool_grant_ids_json` text DEFAULT '[]' NOT NULL,
	`credential_refs_json` text DEFAULT '[]' NOT NULL,
	`dependency_versions_json` text NOT NULL,
	`scopes_json` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`status` text DEFAULT 'issued' NOT NULL,
	`used_at` integer,
	CONSTRAINT `fk_runtime_leases_agent_id_agent_clients_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agent_clients`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_runtime_leases_pack_id_context_packs_id_fk` FOREIGN KEY (`pack_id`) REFERENCES `context_packs`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "runtime_leases_status" CHECK("status" IN ('issued', 'active', 'expired', 'revoked')),
	CONSTRAINT "runtime_leases_revision" CHECK("pack_revision" > 0),
	CONSTRAINT "runtime_leases_expires" CHECK("expires_at" >= 0),
	CONSTRAINT "runtime_leases_token_hash" CHECK(length("token_hash") = 64 AND "token_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "runtime_leases_grants_json" CHECK(json_valid("grant_ids_json") AND json_type("grant_ids_json") = 'array' AND json_array_length("grant_ids_json") > 0),
	CONSTRAINT "runtime_leases_tools_json" CHECK(json_valid("tool_grant_ids_json") AND json_type("tool_grant_ids_json") = 'array'),
	CONSTRAINT "runtime_leases_credentials_json" CHECK(json_valid("credential_refs_json") AND json_type("credential_refs_json") = 'array'),
	CONSTRAINT "runtime_leases_versions_json" CHECK(json_valid("dependency_versions_json") AND json_type("dependency_versions_json") = 'object'),
	CONSTRAINT "runtime_leases_scopes_json" CHECK(json_valid("scopes_json") AND json_type("scopes_json") = 'array' AND json_array_length("scopes_json") > 0)
);
--> statement-breakpoint
CREATE TABLE `scan_runs` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`agents_found` integer DEFAULT 0 NOT NULL,
	`skills_found` integer DEFAULT 0 NOT NULL,
	`mcp_found` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`error` text,
	CONSTRAINT "scan_runs_status" CHECK("status" IN ('running', 'completed', 'partial', 'failed')),
	CONSTRAINT "scan_runs_counts" CHECK("agents_found" >= 0 AND "skills_found" >= 0 AND "mcp_found" >= 0),
	CONSTRAINT "scan_runs_time" CHECK("started_at" >= 0 AND ("finished_at" IS NULL OR "finished_at" >= "started_at"))
);
--> statement-breakpoint
CREATE TABLE `skill_packs` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`name` text NOT NULL,
	`version` text NOT NULL,
	`source_path` text NOT NULL,
	`manifest_json` text DEFAULT '{}' NOT NULL,
	`compatible_agents_json` text DEFAULT '[]' NOT NULL,
	`eval_status` text DEFAULT 'untested' NOT NULL,
	`status` text DEFAULT 'registered' NOT NULL,
	CONSTRAINT "skill_packs_eval" CHECK("eval_status" IN ('untested', 'passed', 'failed')),
	CONSTRAINT "skill_packs_status" CHECK("status" IN ('registered', 'deprecated')),
	CONSTRAINT "skill_packs_manifest_json" CHECK(json_valid("manifest_json") AND json_type("manifest_json") = 'object'),
	CONSTRAINT "skill_packs_compatible_json" CHECK(json_valid("compatible_agents_json") AND json_type("compatible_agents_json") = 'array')
);
--> statement-breakpoint
CREATE TABLE `tool_grants` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`grant_id` text NOT NULL,
	`server_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`mode` text DEFAULT 'deny' NOT NULL,
	`scopes_json` text DEFAULT '[]' NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_tool_grants_grant_id_agent_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `agent_grants`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_tool_grants_server_id_mcp_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `mcp_servers`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "tool_grants_version" CHECK("version" > 0),
	CONSTRAINT "tool_grants_status" CHECK("status" IN ('active', 'revoked')),
	CONSTRAINT "tool_grants_mode" CHECK("mode" IN ('allow', 'readonly', 'draft', 'deny')),
	CONSTRAINT "tool_grants_expires" CHECK("expires_at" >= 0),
	CONSTRAINT "tool_grants_scopes_json" CHECK(json_valid("scopes_json") AND json_type("scopes_json") = 'array')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `action_requests_idempotency_unique` ON `action_requests` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `action_requests_agent_idx` ON `action_requests` (`agent_id`);--> statement-breakpoint
CREATE INDEX `activation_evidence_task_idx` ON `activation_evidence` (`task_id`);--> statement-breakpoint
CREATE INDEX `activation_evidence_trace_idx` ON `activation_evidence` (`trace_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_clients_key_hash_unique` ON `agent_clients` (`api_key_hash`);--> statement-breakpoint
CREATE INDEX `agent_grants_agent_idx` ON `agent_grants` (`agent_id`);--> statement-breakpoint
CREATE INDEX `audit_events_trace_idx` ON `audit_events` (`trace_id`);--> statement-breakpoint
CREATE INDEX `context_packs_task_idx` ON `context_packs` (`task_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_servers_name_version_unique` ON `mcp_servers` (`name`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `runtime_leases_token_hash_unique` ON `runtime_leases` (`token_hash`);--> statement-breakpoint
CREATE INDEX `runtime_leases_agent_idx` ON `runtime_leases` (`agent_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `skill_packs_name_version_unique` ON `skill_packs` (`name`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `tool_grants_grant_tool_unique` ON `tool_grants` (`grant_id`,`server_id`,`tool_name`);