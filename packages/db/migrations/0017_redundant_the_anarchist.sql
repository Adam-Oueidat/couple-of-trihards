CREATE TABLE `mobile_auth_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`code_challenge` text NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mobile_auth_codes_code_hash_unique` ON `mobile_auth_codes` (`code_hash`);--> statement-breakpoint
CREATE INDEX `mobile_auth_codes_expires_idx` ON `mobile_auth_codes` (`expires_at`);--> statement-breakpoint
ALTER TABLE `conversations` ADD `summary_claimed_at` integer;--> statement-breakpoint
ALTER TABLE `conversations` ADD `learned_at` integer;