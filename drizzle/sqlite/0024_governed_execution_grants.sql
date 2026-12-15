CREATE TABLE `ryze_governed_execution_grants` (
  `id` text PRIMARY KEY NOT NULL,
  `ownerId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `ownerScope` text NOT NULL,
  `taskId` text NOT NULL REFERENCES `ryze_tasks`(`id`) ON DELETE CASCADE,
  `proposalId` text NOT NULL REFERENCES `ryze_self_modification_proposals`(`id`) ON DELETE CASCADE,
  `proposalHash` text NOT NULL,
  `snapshotId` text NOT NULL,
  `snapshotHash` text NOT NULL,
  `workspaceId` text NOT NULL,
  `workspaceManifestHash` text NOT NULL,
  `profile` text NOT NULL,
  `capabilityKey` text NOT NULL,
  `approvalId` text,
  `channel` text NOT NULL,
  `deliveryTarget` text NOT NULL,
  `nonceHash` text NOT NULL,
  `status` text NOT NULL DEFAULT 'pending',
  `issuedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `expiresAt` integer NOT NULL,
  `consumedAt` integer,
  `revokedAt` integer,
  `dispatchJobId` text
);
--> statement-breakpoint
CREATE INDEX `ryze_governed_grant_owner_status_idx` ON `ryze_governed_execution_grants` (`ownerId`,`status`,`expiresAt`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_governed_grant_dispatch_uq` ON `ryze_governed_execution_grants` (`dispatchJobId`);
--> statement-breakpoint
CREATE TABLE `ryze_governed_dispatch_jobs` (
  `id` text PRIMARY KEY NOT NULL,
  `ownerId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `taskId` text NOT NULL REFERENCES `ryze_tasks`(`id`) ON DELETE CASCADE,
  `proposalId` text NOT NULL REFERENCES `ryze_self_modification_proposals`(`id`) ON DELETE CASCADE,
  `grantId` text NOT NULL REFERENCES `ryze_governed_execution_grants`(`id`) ON DELETE CASCADE,
  `status` text NOT NULL DEFAULT 'queued',
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `startedAt` integer,
  `finishedAt` integer,
  `evidenceDigest` text,
  `failureReason` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_governed_dispatch_grant_uq` ON `ryze_governed_dispatch_jobs` (`grantId`);
--> statement-breakpoint
CREATE INDEX `ryze_governed_dispatch_owner_status_idx` ON `ryze_governed_dispatch_jobs` (`ownerId`,`status`,`createdAt`);
