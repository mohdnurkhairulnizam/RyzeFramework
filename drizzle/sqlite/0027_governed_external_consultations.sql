CREATE TABLE `ryze_external_consultations` (
  `consultationId` text PRIMARY KEY NOT NULL,
  `ownerId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
  `parentTaskId` text NOT NULL REFERENCES `ryze_tasks`(`id`) ON DELETE cascade,
  `ownerScope` text NOT NULL,
  `contractDigest` text NOT NULL,
  `contract` text NOT NULL,
  `status` text NOT NULL CHECK (`status` IN ('running','accepted','stopped','failed','interrupted','uncertain')),
  `rounds` text NOT NULL,
  `acceptedEvidenceDigest` text,
  `stopReason` text,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_external_consultations_owner_task_uq` ON `ryze_external_consultations` (`ownerId`,`parentTaskId`,`consultationId`);
--> statement-breakpoint
CREATE INDEX `ryze_external_consultations_owner_status_idx` ON `ryze_external_consultations` (`ownerId`,`status`,`updatedAt`);
