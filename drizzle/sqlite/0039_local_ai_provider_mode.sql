ALTER TABLE `ryze_local_ai_preferences` ADD COLUMN `providerMode` text NOT NULL DEFAULT 'AUTO' CHECK (`providerMode` IN ('AUTO','FREELLMAPI','KOBOLDCPP'));
