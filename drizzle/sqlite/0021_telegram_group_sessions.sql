ALTER TABLE `ryze_sessions` ADD COLUMN `telegramGroupChatId` text;
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_sessions_telegram_group_uq` ON `ryze_sessions` (`userId`,`telegramGroupChatId`) WHERE `telegramGroupChatId` IS NOT NULL;
