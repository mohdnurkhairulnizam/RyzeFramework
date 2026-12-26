CREATE TABLE `ryze_automations` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users` (`id`) ON DELETE cascade,
  `name` text NOT NULL CHECK (length(trim(`name`)) BETWEEN 1 AND 120),
  `instruction` text NOT NULL CHECK (length(trim(`instruction`)) BETWEEN 1 AND 4000),
  `intervalMinutes` integer NOT NULL CHECK (`intervalMinutes` BETWEEN 1 AND 525600),
  `status` text NOT NULL DEFAULT 'active' CHECK (`status` IN ('active','paused')),
  `nextRunAt` integer NOT NULL,
  `lastRunAt` integer,
  `lastTaskId` text,
  `lastSessionId` text,
  `lastOutcome` text CHECK (`lastOutcome` IS NULL OR `lastOutcome` IN ('completed','failed')),
  `runCount` integer NOT NULL DEFAULT 0 CHECK (`runCount` >= 0),
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE INDEX `ryze_automations_due_idx` ON `ryze_automations` (`status`, `nextRunAt`);
