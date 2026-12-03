ALTER TABLE `plan_overrides` ADD `plan_id` text;--> statement-breakpoint
CREATE INDEX `goals_user_idx` ON `goals` (`user_id`);