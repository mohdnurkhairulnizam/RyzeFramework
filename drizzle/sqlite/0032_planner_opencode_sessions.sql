CREATE TABLE `ryze_planner_opencode_sessions` (
  `contractId` text PRIMARY KEY NOT NULL,
  `ownerId` integer NOT NULL,
  `ryzeSessionId` text NOT NULL,
  `openCodeSessionId` text NOT NULL,
  `createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
  FOREIGN KEY (`contractId`) REFERENCES `ryze_planner_contracts` (`contractId`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`ownerId`) REFERENCES `users` (`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`ryzeSessionId`) REFERENCES `ryze_sessions` (`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_planner_opencode_sessions_opencode_id_uq` ON `ryze_planner_opencode_sessions` (`openCodeSessionId`);
--> statement-breakpoint
CREATE INDEX `ryze_planner_opencode_sessions_owner_session_idx` ON `ryze_planner_opencode_sessions` (`ownerId`,`ryzeSessionId`);
