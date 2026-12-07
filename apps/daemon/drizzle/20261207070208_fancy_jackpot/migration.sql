ALTER TABLE `action_requests` ADD `receipt_json` text;--> statement-breakpoint
ALTER TABLE `action_requests` ADD `executed_at` integer;--> statement-breakpoint
ALTER TABLE `action_requests` ADD `execution_error` text;