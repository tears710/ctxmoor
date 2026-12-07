CREATE TABLE `citation_feedback` (
	`id` text PRIMARY KEY,
	`agent_id` text NOT NULL,
	`pack_id` text NOT NULL,
	`lease_id` text,
	`source_id` text,
	`snapshot_id` text,
	`claim_id` text,
	`path` text,
	`query` text,
	`outcome` text NOT NULL,
	`note` text,
	`status` text NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_citation_feedback_agent_id_agent_clients_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agent_clients`(`id`),
	CONSTRAINT `fk_citation_feedback_pack_id_context_packs_id_fk` FOREIGN KEY (`pack_id`) REFERENCES `context_packs`(`id`),
	CONSTRAINT `fk_citation_feedback_lease_id_runtime_leases_id_fk` FOREIGN KEY (`lease_id`) REFERENCES `runtime_leases`(`id`),
	CONSTRAINT `fk_citation_feedback_source_id_source_connections_id_fk` FOREIGN KEY (`source_id`) REFERENCES `source_connections`(`id`),
	CONSTRAINT `fk_citation_feedback_snapshot_id_source_snapshots_id_fk` FOREIGN KEY (`snapshot_id`) REFERENCES `source_snapshots`(`id`),
	CONSTRAINT `fk_citation_feedback_claim_id_memory_claims_id_fk` FOREIGN KEY (`claim_id`) REFERENCES `memory_claims`(`id`)
);
--> statement-breakpoint
CREATE INDEX `citation_feedback_pack_idx` ON `citation_feedback` (`pack_id`);--> statement-breakpoint
CREATE INDEX `citation_feedback_claim_idx` ON `citation_feedback` (`claim_id`);--> statement-breakpoint
CREATE INDEX `citation_feedback_status_idx` ON `citation_feedback` (`status`);