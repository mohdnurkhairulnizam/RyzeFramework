CREATE TABLE `ryze_telegram_groups` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
  `chatId` text NOT NULL,
  `title` text NOT NULL,
  `enabled` integer NOT NULL DEFAULT 0,
  `requireMention` integer NOT NULL DEFAULT 1,
  `version` integer NOT NULL DEFAULT 1,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  CONSTRAINT `ryze_telegram_groups_chat_id_check` CHECK (length(`chatId`) BETWEEN 2 AND 32 AND substr(`chatId`, 1, 1) = '-' AND substr(`chatId`, 2, 1) BETWEEN '1' AND '9' AND substr(`chatId`, 2) NOT GLOB '*[^0-9]*'),
  CONSTRAINT `ryze_telegram_groups_title_check` CHECK (length(trim(`title`)) BETWEEN 1 AND 160)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_telegram_groups_owner_chat_uq` ON `ryze_telegram_groups` (`userId`,`chatId`);
--> statement-breakpoint
CREATE INDEX `ryze_telegram_groups_owner_enabled_idx` ON `ryze_telegram_groups` (`userId`,`enabled`);
