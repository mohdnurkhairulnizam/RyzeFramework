CREATE TABLE `ryze_catalog_adapter_proposals` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `ownerScope` text NOT NULL,
  `providerKey` text NOT NULL,
  `proposalHash` text NOT NULL,
  `catalogSnapshot` text NOT NULL,
  `boundary` text NOT NULL,
  `proposal` text NOT NULL,
  `status` text NOT NULL DEFAULT 'proposed' CHECK (`status` IN ('proposed', 'isolated', 'validated', 'approved', 'active', 'blocked')),
  `validationEvidence` text,
  `ownerApprovalId` text,
  `rollbackCheckpointId` text,
  `recipeKey` text,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  UNIQUE (`userId`, `proposalHash`)
);
--> statement-breakpoint
CREATE INDEX `ryze_catalog_adapter_owner_status_idx` ON `ryze_catalog_adapter_proposals` (`userId`, `status`, `updatedAt`);
--> statement-breakpoint
CREATE INDEX `ryze_catalog_adapter_owner_provider_idx` ON `ryze_catalog_adapter_proposals` (`userId`, `providerKey`, `status`);
