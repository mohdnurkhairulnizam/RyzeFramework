CREATE TABLE `__new_ryze_telegram_subadmins` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`userId` integer NOT NULL,
	`telegramUserId` text NOT NULL,
	`displayName` text NOT NULL,
	`permission` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ryze_telegram_subadmins_tg_id_check" CHECK((
		(length("__new_ryze_telegram_subadmins"."telegramUserId") BETWEEN 1 AND 32 AND substr("__new_ryze_telegram_subadmins"."telegramUserId", 1, 1) BETWEEN '1' AND '9' AND "__new_ryze_telegram_subadmins"."telegramUserId" NOT GLOB '*[^0-9]*')
		OR (length("__new_ryze_telegram_subadmins"."telegramUserId") BETWEEN 6 AND 33 AND substr("__new_ryze_telegram_subadmins"."telegramUserId", 1, 1) = '@' AND substr("__new_ryze_telegram_subadmins"."telegramUserId", 2) NOT GLOB '*[^A-Za-z0-9_]*')
	)),
	CONSTRAINT "ryze_telegram_subadmins_name_check" CHECK(length(trim("__new_ryze_telegram_subadmins"."displayName")) BETWEEN 1 AND 80),
	CONSTRAINT "ryze_telegram_subadmins_permission_check" CHECK("__new_ryze_telegram_subadmins"."permission" IN ('chat_only', 'assistant', 'operations')),
	CONSTRAINT "ryze_telegram_subadmins_status_check" CHECK("__new_ryze_telegram_subadmins"."status" IN ('active', 'removed'))
);
--> statement-breakpoint
INSERT INTO `__new_ryze_telegram_subadmins`("id", "userId", "telegramUserId", "displayName", "permission", "status", "version", "createdAt", "updatedAt") SELECT "id", "userId", "telegramUserId", "displayName", "permission", "status", "version", "createdAt", "updatedAt" FROM `ryze_telegram_subadmins`;--> statement-breakpoint
DROP TABLE `ryze_telegram_subadmins`;--> statement-breakpoint
ALTER TABLE `__new_ryze_telegram_subadmins` RENAME TO `ryze_telegram_subadmins`;--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_telegram_subadmins_owner_tg_active_uq` ON `ryze_telegram_subadmins` (`userId`,`telegramUserId`) WHERE status = 'active';--> statement-breakpoint
CREATE INDEX `ryze_telegram_subadmins_owner_status_idx` ON `ryze_telegram_subadmins` (`userId`,`status`,`updatedAt`);
