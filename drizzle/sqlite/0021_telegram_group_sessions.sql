CREATE UNIQUE INDEX IF NOT EXISTS `ryze_sessions_telegram_group_uq` ON `ryze_sessions` (`userId`,`telegramGroupChatId`) WHERE `telegramGroupChatId` IS NOT NULL;
