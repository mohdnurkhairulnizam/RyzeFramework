CREATE TABLE `ryze_subagents` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users` (`id`) ON DELETE cascade,
  `parentTaskId` text,
  `goal` text NOT NULL CHECK (length(trim(`goal`)) BETWEEN 8 AND 2000),
  `status` text NOT NULL DEFAULT 'running' CHECK (`status` IN ('running','completed','failed')),
  `childTaskId` text NOT NULL,
  `childSessionId` text NOT NULL,
  `summary` text,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `completedAt` integer
);
--> statement-breakpoint
CREATE INDEX `ryze_subagents_owner_idx` ON `ryze_subagents` (`userId`, `createdAt`);
