CREATE TABLE `action_requests` (
	`id` text PRIMARY KEY,
	`agent_id` text NOT NULL,
	`action_type` text NOT NULL,
	`target` text,
	`payload_json` text NOT NULL,
	`risk_level` text NOT NULL,
	`status` text NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_action_requests_agent_id_agent_clients_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agent_clients`(`id`)
);
--> statement-breakpoint
CREATE TABLE `activation_evidence` (
	`id` text PRIMARY KEY,
	`trace_id` text NOT NULL,
	`pack_id` text,
	`lease_id` text,
	`kind` text NOT NULL,
	`ref` text,
	`result` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_activation_evidence_pack_id_context_packs_id_fk` FOREIGN KEY (`pack_id`) REFERENCES `context_packs`(`id`),
	CONSTRAINT `fk_activation_evidence_lease_id_runtime_leases_id_fk` FOREIGN KEY (`lease_id`) REFERENCES `runtime_leases`(`id`)
);
--> statement-breakpoint
CREATE TABLE `agent_clients` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`version` text,
	`config_path` text,
	`api_key_hash` text,
	`status` text NOT NULL,
	`last_seen_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `agent_grants` (
	`id` text PRIMARY KEY,
	`agent_id` text NOT NULL,
	`capability_type` text NOT NULL,
	`capability_id` text NOT NULL,
	`mode` text NOT NULL,
	`scopes_json` text NOT NULL,
	`expires_at` integer,
	`status` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_agent_grants_agent_id_agent_clients_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agent_clients`(`id`)
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY,
	`request_id` text,
	`actor` text NOT NULL,
	`policy_json` text NOT NULL,
	`authorization_snapshot_json` text DEFAULT '{}' NOT NULL,
	`evidence_ref` text,
	`result` text NOT NULL,
	`trace_id` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_audit_events_request_id_action_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `action_requests`(`id`)
);
--> statement-breakpoint
CREATE TABLE `context_packs` (
	`id` text PRIMARY KEY,
	`task` text NOT NULL,
	`persona` text,
	`template_id` text,
	`scopes_json` text NOT NULL,
	`capability_refs_json` text NOT NULL,
	`grant_ids_json` text NOT NULL,
	`policy_json` text NOT NULL,
	`ttl_seconds` integer NOT NULL,
	`token_budget` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `credential_bindings` (
	`id` text PRIMARY KEY,
	`provider` text NOT NULL,
	`keychain_service` text NOT NULL,
	`keychain_account` text NOT NULL,
	`handle_prefix` text NOT NULL,
	`scopes_json` text NOT NULL,
	`ttl_seconds` integer NOT NULL,
	`rotation_due_at` integer,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `im_channels` (
	`id` text PRIMARY KEY,
	`provider` text NOT NULL,
	`name` text NOT NULL,
	`config_json` text NOT NULL,
	`credential_id` text,
	`status` text NOT NULL,
	`last_tested_at` integer,
	`last_test_ok` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_im_channels_credential_id_credential_bindings_id_fk` FOREIGN KEY (`credential_id`) REFERENCES `credential_bindings`(`id`)
);
--> statement-breakpoint
CREATE TABLE `mcp_servers` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`version` text NOT NULL,
	`transport` text NOT NULL,
	`endpoint` text,
	`command_json` text,
	`tools_json` text DEFAULT '[]' NOT NULL,
	`health` text NOT NULL,
	`credential_id` text,
	`owner_agent_id` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_mcp_servers_credential_id_credential_bindings_id_fk` FOREIGN KEY (`credential_id`) REFERENCES `credential_bindings`(`id`),
	CONSTRAINT `fk_mcp_servers_owner_agent_id_agent_clients_id_fk` FOREIGN KEY (`owner_agent_id`) REFERENCES `agent_clients`(`id`)
);
--> statement-breakpoint
CREATE TABLE `ontology_entities` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`aliases_json` text NOT NULL,
	`attributes_json` text NOT NULL,
	`scopes_json` text NOT NULL,
	`source_id` text,
	`document_id` text,
	`evidence_ref` text,
	`origin` text DEFAULT 'auto' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_ontology_entities_source_id_source_connections_id_fk` FOREIGN KEY (`source_id`) REFERENCES `source_connections`(`id`),
	CONSTRAINT `fk_ontology_entities_document_id_source_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `source_documents`(`id`)
);
--> statement-breakpoint
CREATE TABLE `ontology_relations` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`from_entity_id` text NOT NULL,
	`to_entity_id` text NOT NULL,
	`attributes_json` text NOT NULL,
	`source_id` text,
	`document_id` text,
	`evidence_ref` text,
	`origin` text DEFAULT 'auto' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_ontology_relations_from_entity_id_ontology_entities_id_fk` FOREIGN KEY (`from_entity_id`) REFERENCES `ontology_entities`(`id`),
	CONSTRAINT `fk_ontology_relations_to_entity_id_ontology_entities_id_fk` FOREIGN KEY (`to_entity_id`) REFERENCES `ontology_entities`(`id`),
	CONSTRAINT `fk_ontology_relations_source_id_source_connections_id_fk` FOREIGN KEY (`source_id`) REFERENCES `source_connections`(`id`),
	CONSTRAINT `fk_ontology_relations_document_id_source_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `source_documents`(`id`)
);
--> statement-breakpoint
CREATE TABLE `ontology_terms` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`label` text,
	`description` text,
	`scopes_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `owner_bindings` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `personal_mcp_tokens` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`token_hash` text NOT NULL,
	`scopes_json` text NOT NULL,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	`last_used_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `runtime_leases` (
	`id` text PRIMARY KEY,
	`agent_id` text NOT NULL,
	`pack_id` text NOT NULL,
	`grant_ids_json` text NOT NULL,
	`tool_grant_ids_json` text NOT NULL,
	`credential_refs_json` text NOT NULL,
	`scopes_json` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`status` text NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_runtime_leases_agent_id_agent_clients_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agent_clients`(`id`),
	CONSTRAINT `fk_runtime_leases_pack_id_context_packs_id_fk` FOREIGN KEY (`pack_id`) REFERENCES `context_packs`(`id`)
);
--> statement-breakpoint
CREATE TABLE `scan_runs` (
	`id` text PRIMARY KEY,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`agents_found` integer DEFAULT 0 NOT NULL,
	`skills_found` integer DEFAULT 0 NOT NULL,
	`mcp_found` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `skill_packs` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`version` text NOT NULL,
	`source_path` text NOT NULL,
	`manifest_json` text NOT NULL,
	`compatible_agents_json` text NOT NULL,
	`eval_status` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `source_connections` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`config_json` text NOT NULL,
	`credential_id` text,
	`scopes_json` text NOT NULL,
	`status` text NOT NULL,
	`last_synced_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_source_connections_credential_id_credential_bindings_id_fk` FOREIGN KEY (`credential_id`) REFERENCES `credential_bindings`(`id`)
);
--> statement-breakpoint
CREATE TABLE `source_documents` (
	`id` text PRIMARY KEY,
	`source_id` text NOT NULL,
	`path` text NOT NULL,
	`mime` text,
	`bytes` integer NOT NULL,
	`hash` text NOT NULL,
	`content` text NOT NULL,
	`fetched_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_source_documents_source_id_source_connections_id_fk` FOREIGN KEY (`source_id`) REFERENCES `source_connections`(`id`)
);
--> statement-breakpoint
CREATE TABLE `tool_grants` (
	`id` text PRIMARY KEY,
	`grant_id` text NOT NULL,
	`server_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`mode` text NOT NULL,
	`scopes_json` text NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_tool_grants_grant_id_agent_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `agent_grants`(`id`),
	CONSTRAINT `fk_tool_grants_server_id_mcp_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `mcp_servers`(`id`)
);
--> statement-breakpoint
CREATE TABLE `twins` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`persona` text,
	`pack_id` text,
	`scopes_json` text NOT NULL,
	`grant_ids_json` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_twins_pack_id_context_packs_id_fk` FOREIGN KEY (`pack_id`) REFERENCES `context_packs`(`id`)
);
--> statement-breakpoint
CREATE INDEX `action_requests_status_idx` ON `action_requests` (`status`);--> statement-breakpoint
CREATE INDEX `activation_evidence_trace_id_idx` ON `activation_evidence` (`trace_id`);--> statement-breakpoint
CREATE INDEX `activation_evidence_kind_idx` ON `activation_evidence` (`kind`);--> statement-breakpoint
CREATE INDEX `agent_clients_kind_idx` ON `agent_clients` (`kind`);--> statement-breakpoint
CREATE INDEX `agent_grants_agent_id_idx` ON `agent_grants` (`agent_id`);--> statement-breakpoint
CREATE INDEX `audit_events_trace_id_idx` ON `audit_events` (`trace_id`);--> statement-breakpoint
CREATE INDEX `audit_events_occurred_at_idx` ON `audit_events` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `context_packs_status_idx` ON `context_packs` (`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `credential_bindings_provider_account_idx` ON `credential_bindings` (`provider`,`keychain_account`);--> statement-breakpoint
CREATE UNIQUE INDEX `im_channels_name_idx` ON `im_channels` (`name`);--> statement-breakpoint
CREATE INDEX `im_channels_provider_idx` ON `im_channels` (`provider`);--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_servers_name_version_idx` ON `mcp_servers` (`name`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `ontology_entities_type_name_idx` ON `ontology_entities` (`type`,`name`);--> statement-breakpoint
CREATE INDEX `ontology_entities_type_idx` ON `ontology_entities` (`type`);--> statement-breakpoint
CREATE INDEX `ontology_entities_source_id_idx` ON `ontology_entities` (`source_id`);--> statement-breakpoint
CREATE INDEX `ontology_entities_origin_idx` ON `ontology_entities` (`origin`);--> statement-breakpoint
CREATE UNIQUE INDEX `ontology_relations_edge_idx` ON `ontology_relations` (`type`,`from_entity_id`,`to_entity_id`);--> statement-breakpoint
CREATE INDEX `ontology_relations_from_idx` ON `ontology_relations` (`from_entity_id`);--> statement-breakpoint
CREATE INDEX `ontology_relations_to_idx` ON `ontology_relations` (`to_entity_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ontology_terms_kind_name_idx` ON `ontology_terms` (`kind`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `personal_mcp_tokens_token_hash_idx` ON `personal_mcp_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `personal_mcp_tokens_status_idx` ON `personal_mcp_tokens` (`status`);--> statement-breakpoint
CREATE INDEX `runtime_leases_agent_id_idx` ON `runtime_leases` (`agent_id`);--> statement-breakpoint
CREATE INDEX `runtime_leases_pack_id_idx` ON `runtime_leases` (`pack_id`);--> statement-breakpoint
CREATE INDEX `scan_runs_started_at_idx` ON `scan_runs` (`started_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `skill_packs_name_version_idx` ON `skill_packs` (`name`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `source_connections_name_idx` ON `source_connections` (`name`);--> statement-breakpoint
CREATE INDEX `source_connections_kind_idx` ON `source_connections` (`kind`);--> statement-breakpoint
CREATE UNIQUE INDEX `source_documents_source_path_idx` ON `source_documents` (`source_id`,`path`);--> statement-breakpoint
CREATE INDEX `source_documents_source_id_idx` ON `source_documents` (`source_id`);--> statement-breakpoint
CREATE INDEX `tool_grants_grant_id_idx` ON `tool_grants` (`grant_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `twins_name_idx` ON `twins` (`name`);