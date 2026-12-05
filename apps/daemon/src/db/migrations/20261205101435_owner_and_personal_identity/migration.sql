CREATE TABLE `owner_bindings` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`user_id` text NOT NULL,
	CONSTRAINT "owner_bindings_singleton" CHECK("id" IS NOT NULL AND "id" = 'owner' AND length(trim("user_id")) > 0)
);
--> statement-breakpoint
CREATE TABLE `personal_mcp_tokens` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`updated_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`prefix` text NOT NULL,
	`scopes_json` text NOT NULL,
	`expires_at` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`last_used_at` integer,
	CONSTRAINT "personal_mcp_tokens_identifier" CHECK("id" IS NOT NULL AND length(trim("id")) > 0),
	CONSTRAINT "personal_mcp_tokens_owner" CHECK(length(trim("user_id")) > 0),
	CONSTRAINT "personal_mcp_tokens_hash" CHECK(length("token_hash") = 64 AND "token_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "personal_mcp_tokens_status" CHECK("status" IN ('active', 'revoked')),
	CONSTRAINT "personal_mcp_tokens_scopes" CHECK(json_valid("scopes_json") AND json_type("scopes_json") = 'array' AND json_array_length("scopes_json") > 0)
);
--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `eval_report_json` text;--> statement-breakpoint
ALTER TABLE `skill_packs` ADD `eval_report_json` text;--> statement-breakpoint
CREATE UNIQUE INDEX `personal_mcp_tokens_hash_unique` ON `personal_mcp_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `personal_mcp_tokens_owner_idx` ON `personal_mcp_tokens` (`user_id`);