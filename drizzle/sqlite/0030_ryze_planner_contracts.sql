CREATE TABLE `ryze_planner_contracts` (
  `contractId` text PRIMARY KEY NOT NULL,
  `ownerId` integer NOT NULL,
  `taskId` text NOT NULL,
  `sessionId` text NOT NULL,
  `contractVersion` text NOT NULL,
  `contractDigest` text NOT NULL,
  `plannerProviderProfileId` text NOT NULL,
  `executorProviderProfileId` text NOT NULL,
  `contractJson` text NOT NULL,
  `status` text NOT NULL,
  `verificationEvidenceDigest` text,
  `stopReason` text,
  `createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
  `updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
  CONSTRAINT `ryze_planner_contracts_status_ck` CHECK (`status` IN ('PREPARED','DISPATCHED','VERIFIED','INCOMPLETE','BLOCKED','FAILED','CANCELLED','INTERRUPTED')),
  CONSTRAINT `ryze_planner_contracts_provider_ck` CHECK (`plannerProviderProfileId` IN ('freellmapi','ollama') AND `executorProviderProfileId` = 'freellmapi'),
  FOREIGN KEY (`ownerId`) REFERENCES `users` (`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`taskId`) REFERENCES `ryze_tasks` (`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`sessionId`) REFERENCES `ryze_sessions` (`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_planner_contracts_owner_task_uq` ON `ryze_planner_contracts` (`ownerId`,`taskId`);
--> statement-breakpoint
CREATE INDEX `ryze_planner_contracts_owner_status_idx` ON `ryze_planner_contracts` (`ownerId`,`status`,`updatedAt`);
