CREATE TABLE `source_snapshots` (
	`id` text PRIMARY KEY,
	`source_id` text NOT NULL,
	`document_id` text,
	`path` text NOT NULL,
	`version` integer NOT NULL,
	`content_hash` text NOT NULL,
	`key_locator` text NOT NULL,
	`key_version` integer NOT NULL,
	`cipher_text` text NOT NULL,
	`bytes` integer NOT NULL,
	`mime` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_source_snapshots_source_id_source_connections_id_fk` FOREIGN KEY (`source_id`) REFERENCES `source_connections`(`id`),
	CONSTRAINT `fk_source_snapshots_document_id_source_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `source_documents`(`id`)
);
--> statement-breakpoint
ALTER TABLE `source_connections` ADD `deleted_at` integer;--> statement-breakpoint
ALTER TABLE `source_documents` ADD `current_version_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `source_snapshots_source_path_version_idx` ON `source_snapshots` (`source_id`,`path`,`version`);--> statement-breakpoint
CREATE INDEX `source_snapshots_source_id_idx` ON `source_snapshots` (`source_id`);--> statement-breakpoint
ALTER TABLE `source_documents` DROP COLUMN `content`;