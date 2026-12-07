CREATE TABLE `persona_versions` (
	`id` text PRIMARY KEY,
	`twin_id` text NOT NULL,
	`version` integer NOT NULL,
	`content` text NOT NULL,
	`status` text NOT NULL,
	`parent_version_id` text,
	`note` text,
	`proposed_by` text NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	`trial_started_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_persona_versions_twin_id_twins_id_fk` FOREIGN KEY (`twin_id`) REFERENCES `twins`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `persona_versions_twin_version_idx` ON `persona_versions` (`twin_id`,`version`);--> statement-breakpoint
CREATE INDEX `persona_versions_twin_idx` ON `persona_versions` (`twin_id`);--> statement-breakpoint
CREATE INDEX `persona_versions_status_idx` ON `persona_versions` (`status`);