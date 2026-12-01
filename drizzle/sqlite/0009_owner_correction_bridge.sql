CREATE TABLE `ryze_owner_corrections` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `ownerScope` text NOT NULL,
  `sourceChannel` text NOT NULL,
  `sourceTaskId` text REFERENCES `ryze_tasks`(`id`) ON DELETE SET NULL,
  `sourceSessionId` text REFERENCES `ryze_sessions`(`id`) ON DELETE SET NULL,
  `sourceMessageRef` text,
  `originalRequestRef` text,
  `originalAnswerRef` text,
  `originalAnswerDigest` text,
  `ownerStatement` text NOT NULL,
  `correctionType` text NOT NULL,
  `proposedLesson` text NOT NULL,
  `approvalStatus` text NOT NULL DEFAULT 'pending',
  `reviewSnapshot` text,
  `candidateMemoryId` text,
  `capabilityProposalId` text,
  `supersedesCorrectionId` text,
  `outcomeRef` text,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE INDEX `ryze_owner_corrections_owner_status_idx` ON `ryze_owner_corrections` (`userId`, `approvalStatus`, `updatedAt`);
--> statement-breakpoint
CREATE INDEX `ryze_owner_corrections_task_idx` ON `ryze_owner_corrections` (`userId`, `sourceTaskId`);
