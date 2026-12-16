ALTER TABLE `ryze_external_consultations` ADD COLUMN `idempotencyKey` text;
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_external_consultations_owner_idempotency_uq` ON `ryze_external_consultations` (`ownerId`,`idempotencyKey`) WHERE `idempotencyKey` IS NOT NULL;
