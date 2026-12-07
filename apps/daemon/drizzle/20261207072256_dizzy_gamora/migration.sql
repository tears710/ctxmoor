CREATE TABLE `export_shares` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`target_id` text NOT NULL,
	`export_hash` text NOT NULL,
	`actor` text NOT NULL,
	`channel` text,
	`recipient` text,
	`note` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `export_shares_target_idx` ON `export_shares` (`kind`,`target_id`);--> statement-breakpoint
CREATE INDEX `export_shares_created_idx` ON `export_shares` (`created_at`);