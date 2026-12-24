CREATE TABLE `ryze_planner_subtask_runs` (
  `runId` text PRIMARY KEY NOT NULL,
  `contractId` text NOT NULL REFERENCES `ryze_planner_contracts` (`contractId`) ON DELETE cascade,
  `ownerId` integer NOT NULL REFERENCES `users` (`id`) ON DELETE cascade,
  `taskId` text NOT NULL REFERENCES `ryze_tasks` (`id`) ON DELETE cascade,
  `ryzeSessionId` text NOT NULL REFERENCES `ryze_sessions` (`id`) ON DELETE cascade,
  `subtaskId` text NOT NULL,
  `specialistRole` text NOT NULL CHECK (`specialistRole` IN ('researcher','implementer','reviewer')),
  `dependenciesJson` text NOT NULL,
  `openCodeSessionId` text NOT NULL UNIQUE,
  `status` text NOT NULL CHECK (`status` IN ('PLANNED','RUNNING','COMPLETED','FAILED','BLOCKED','CANCELLED','INTERRUPTED')),
  `attemptNumber` integer NOT NULL DEFAULT 0 CHECK (`attemptNumber` BETWEEN 0 AND 2),
  `resultDigest` text,
  `failureReason` text,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  UNIQUE (`contractId`, `subtaskId`)
);
--> statement-breakpoint
CREATE INDEX `ryze_planner_subtask_owner_task_idx` ON `ryze_planner_subtask_runs` (`ownerId`,`taskId`,`status`);
--> statement-breakpoint
CREATE INDEX `ryze_planner_subtask_session_idx` ON `ryze_planner_subtask_runs` (`ownerId`,`ryzeSessionId`,`openCodeSessionId`);
