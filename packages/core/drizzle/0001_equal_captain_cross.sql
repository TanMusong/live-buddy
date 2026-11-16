ALTER TABLE `instances` ADD `refresh_interval_sec` integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `instances` ADD `login_username` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `instances` ADD `auto_reply_enabled` integer DEFAULT false NOT NULL;