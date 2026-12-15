CREATE TABLE `ryze_specialist_assignments` (
  `id` text PRIMARY KEY NOT NULL,
  `ownerId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `parentTaskId` text NOT NULL REFERENCES `ryze_tasks`(`id`) ON DELETE CASCADE,
  `channel` text NOT NULL,
  `deliveryTarget` text NOT NULL,
  `delegationId` text NOT NULL,
  `specialistRole` text NOT NULL,
  `executionIdentity` text NOT NULL,
  `workspaceId` text NOT NULL,
  `workspaceManifestHash` text NOT NULL,
  `sourceSnapshot` text NOT NULL,
  `executionProfile` text NOT NULL,
  `permittedCapabilities` text NOT NULL,
  `round` integer NOT NULL,
  `budgetRemaining` integer NOT NULL,
  `dispatchJobId` text,
  `status` text NOT NULL DEFAULT 'PLANNED',
  `cancellationRequested` integer NOT NULL DEFAULT 0,
  `executionEvidence` text,
  `resultDigest` text,
  `failureDetails` text,
  `nextAction` text,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `startedAt` integer,
  `completedAt` integer,
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_specialist_delegation_uq` ON `ryze_specialist_assignments` (`delegationId`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_specialist_execution_identity_uq` ON `ryze_specialist_assignments` (`executionIdentity`);
--> statement-breakpoint
CREATE INDEX `ryze_specialist_owner_status_idx` ON `ryze_specialist_assignments` (`ownerId`,`status`,`createdAt`);
--> statement-breakpoint
CREATE INDEX `ryze_specialist_parent_status_idx` ON `ryze_specialist_assignments` (`parentTaskId`,`status`);
