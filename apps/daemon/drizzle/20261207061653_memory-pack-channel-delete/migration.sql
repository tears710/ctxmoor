ALTER TABLE `memory_packs` ADD `channel_source_id` text REFERENCES source_connections(id);--> statement-breakpoint
ALTER TABLE `memory_packs` ADD `deleted_at` integer;