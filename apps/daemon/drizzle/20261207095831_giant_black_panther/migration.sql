CREATE TABLE `pack_evaluations` (
	`id` text PRIMARY KEY,
	`pack_id` text NOT NULL,
	`version_id` text NOT NULL,
	`baseline_version_id` text,
	`verdict` text NOT NULL,
	`metrics_json` text NOT NULL,
	`comparison_json` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_pack_evaluations_pack_id_memory_packs_id_fk` FOREIGN KEY (`pack_id`) REFERENCES `memory_packs`(`id`),
	CONSTRAINT `fk_pack_evaluations_version_id_memory_pack_versions_id_fk` FOREIGN KEY (`version_id`) REFERENCES `memory_pack_versions`(`id`)
);
--> statement-breakpoint
CREATE INDEX `pack_evaluations_version_idx` ON `pack_evaluations` (`version_id`);--> statement-breakpoint
CREATE INDEX `pack_evaluations_pack_idx` ON `pack_evaluations` (`pack_id`);