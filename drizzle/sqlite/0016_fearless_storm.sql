CREATE TABLE `ryze_telegram_subadmins` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`userId` integer NOT NULL,
	`telegramUserId` text NOT NULL,
	`displayName` text NOT NULL,
	`permission` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_telegram_subadmins_owner_tg_active_uq` ON `ryze_telegram_subadmins` (`userId`,`telegramUserId`) WHERE status = 'active';--> statement-breakpoint
CREATE INDEX `ryze_telegram_subadmins_owner_status_idx` ON `ryze_telegram_subadmins` (`userId`,`status`,`updatedAt`);--> statement-breakpoint
ALTER TABLE `ryze_sessions` ADD `telegramSubadminId` integer;--> statement-breakpoint
ALTER TABLE `ryze_sessions` ADD `telegramSubadminVersion` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_sessions_telegram_subadmin_version_uq` ON `ryze_sessions` (`userId`,`telegramSubadminId`,`telegramSubadminVersion`);
