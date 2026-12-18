ALTER TABLE `ryze_approval_requests` ADD COLUMN `expiresAt` integer;
--> statement-breakpoint
UPDATE `ryze_approval_requests` SET `expiresAt` = `requestedAt` + 900000 WHERE `expiresAt` IS NULL;
--> statement-breakpoint
CREATE INDEX `ryze_approval_requests_expiry_idx` ON `ryze_approval_requests` (`userId`, `status`, `expiresAt`);
