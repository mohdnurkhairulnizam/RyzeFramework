ALTER TABLE `ryze_sessions` ADD COLUMN `telegramPrivateChatId` text;
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_sessions_telegram_private_uq` ON `ryze_sessions` (`userId`,`telegramPrivateChatId`) WHERE `telegramPrivateChatId` IS NOT NULL;
