ALTER TABLE `ryze_skill_registry_revisions` ADD COLUMN `sourceCatalog` text CHECK (`sourceCatalog` IS NULL OR `sourceCatalog` IN ('ecc', 'public'));
--> statement-breakpoint
ALTER TABLE `ryze_skill_registry_revisions` ADD COLUMN `sourceItemId` text;
--> statement-breakpoint
ALTER TABLE `ryze_skill_registry_revisions` ADD COLUMN `sourceVersion` text;
--> statement-breakpoint
ALTER TABLE `ryze_skill_registry_revisions` ADD COLUMN `sourceHash` text;
--> statement-breakpoint
ALTER TABLE `ryze_skill_registry_revisions` ADD COLUMN `activationMode` text NOT NULL DEFAULT 'declarative' CHECK (`activationMode` IN ('declarative', 'adapter_required', 'catalog_only'));
--> statement-breakpoint
ALTER TABLE `ryze_skill_registry_revisions` ADD COLUMN `instructionContent` text NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE `ryze_skill_registry_events` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `ownerScope` text NOT NULL,
  `skillId` text NOT NULL,
  `revision` text NOT NULL,
  `action` text NOT NULL CHECK (`action` IN ('proposed', 'validated', 'approved', 'activated', 'disabled', 'rollback')),
  `detail` text NOT NULL DEFAULT '{}',
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE INDEX `ryze_skill_registry_events_owner_skill_idx` ON `ryze_skill_registry_events` (`userId`, `ownerScope`, `skillId`, `createdAt`);
