CREATE TABLE `memory_claim_evidence` (
	`id` text PRIMARY KEY,
	`claim_id` text NOT NULL,
	`source_id` text NOT NULL,
	`document_id` text,
	`snapshot_id` text NOT NULL,
	`evidence_ref` text NOT NULL,
	`content_hash` text NOT NULL,
	`quote_preview` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_memory_claim_evidence_claim_id_memory_claims_id_fk` FOREIGN KEY (`claim_id`) REFERENCES `memory_claims`(`id`),
	CONSTRAINT `fk_memory_claim_evidence_source_id_source_connections_id_fk` FOREIGN KEY (`source_id`) REFERENCES `source_connections`(`id`),
	CONSTRAINT `fk_memory_claim_evidence_document_id_source_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `source_documents`(`id`),
	CONSTRAINT `fk_memory_claim_evidence_snapshot_id_source_snapshots_id_fk` FOREIGN KEY (`snapshot_id`) REFERENCES `source_snapshots`(`id`)
);
--> statement-breakpoint
CREATE TABLE `memory_claims` (
	`id` text PRIMARY KEY,
	`subject` text NOT NULL,
	`predicate` text NOT NULL,
	`scope_key` text NOT NULL,
	`scopes_json` text NOT NULL,
	`statement_cipher` text NOT NULL,
	`statement_preview` text NOT NULL,
	`normalized_hash` text NOT NULL,
	`confidence` integer NOT NULL,
	`origin` text NOT NULL,
	`status` text NOT NULL,
	`supersedes_id` text,
	`superseded_by_id` text,
	`decided_at` integer,
	`decided_by` text,
	`decision_note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `memory_pack_versions` (
	`id` text PRIMARY KEY,
	`pack_id` text NOT NULL,
	`version` integer NOT NULL,
	`parent_version_id` text,
	`status` text NOT NULL,
	`content_hash` text NOT NULL,
	`claim_ids_json` text NOT NULL,
	`claim_digests_json` text NOT NULL,
	`evidence_snapshot_ids_json` text NOT NULL,
	`stats_json` text NOT NULL,
	`derived_source_id` text,
	`note` text,
	`published_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_memory_pack_versions_pack_id_memory_packs_id_fk` FOREIGN KEY (`pack_id`) REFERENCES `memory_packs`(`id`),
	CONSTRAINT `fk_memory_pack_versions_derived_source_id_source_connections_id_fk` FOREIGN KEY (`derived_source_id`) REFERENCES `source_connections`(`id`)
);
--> statement-breakpoint
CREATE TABLE `memory_packs` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`description` text,
	`scope_key` text NOT NULL,
	`scopes_json` text NOT NULL,
	`status` text NOT NULL,
	`current_version_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memory_claim_evidence_claim_snapshot_idx` ON `memory_claim_evidence` (`claim_id`,`snapshot_id`);--> statement-breakpoint
CREATE INDEX `memory_claim_evidence_claim_idx` ON `memory_claim_evidence` (`claim_id`);--> statement-breakpoint
CREATE INDEX `memory_claim_evidence_source_idx` ON `memory_claim_evidence` (`source_id`);--> statement-breakpoint
CREATE INDEX `memory_claims_key_idx` ON `memory_claims` (`subject`,`predicate`,`scope_key`);--> statement-breakpoint
CREATE INDEX `memory_claims_hash_idx` ON `memory_claims` (`normalized_hash`,`scope_key`);--> statement-breakpoint
CREATE INDEX `memory_claims_status_idx` ON `memory_claims` (`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `memory_pack_versions_pack_version_idx` ON `memory_pack_versions` (`pack_id`,`version`);--> statement-breakpoint
CREATE INDEX `memory_pack_versions_pack_idx` ON `memory_pack_versions` (`pack_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `memory_packs_name_idx` ON `memory_packs` (`name`);--> statement-breakpoint
CREATE INDEX `memory_packs_scope_key_idx` ON `memory_packs` (`scope_key`);