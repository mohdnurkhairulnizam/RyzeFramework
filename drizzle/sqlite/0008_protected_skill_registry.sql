CREATE TABLE `ryze_skill_registry_revisions` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `ownerScope` text NOT NULL,
  `skillId` text NOT NULL,
  `name` text NOT NULL,
  `tier` text NOT NULL CHECK (`tier` IN ('core', 'evolving')),
  `revision` text NOT NULL,
  `status` text NOT NULL DEFAULT 'proposed' CHECK (`status` IN ('proposed', 'prepared', 'isolated', 'validated', 'approved', 'active', 'monitored', 'rolled_back', 'retired', 'blocked', 'disabled')),
  `description` text NOT NULL,
  `permissions` text NOT NULL DEFAULT '[]',
  `dependencies` text NOT NULL DEFAULT '[]',
  `inputContract` text NOT NULL DEFAULT '{}',
  `outputContract` text NOT NULL DEFAULT '{}',
  `contentHash` text NOT NULL,
  `previousRevision` text,
  `validationStatus` text NOT NULL DEFAULT 'not-run' CHECK (`validationStatus` IN ('not-run', 'passed', 'failed', 'expired')),
  `validationEvidence` text,
  `ownerApprovalId` text,
  `ownerApprovalAt` integer,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  UNIQUE (`userId`, `skillId`, `revision`)
);
--> statement-breakpoint
CREATE INDEX `ryze_skill_registry_owner_scope_idx` ON `ryze_skill_registry_revisions` (`userId`, `ownerScope`);
--> statement-breakpoint
CREATE INDEX `ryze_skill_registry_skill_history_idx` ON `ryze_skill_registry_revisions` (`userId`, `skillId`, `tier`, `revision`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_skill_registry_one_active_idx` ON `ryze_skill_registry_revisions` (`userId`, `skillId`, `tier`) WHERE `status` = 'active';
