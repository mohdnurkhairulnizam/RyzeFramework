CREATE TABLE `ryze_recovery_incidents` (
  `incidentId` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE RESTRICT,
  `serviceKey` text NOT NULL CHECK (`serviceKey` IN ('ryze', 'opencode', 'freellmapi', 'browser_bridge')),
  `state` text NOT NULL CHECK (`state` IN ('recovered', 'restart_failed', 'restart_denied_unverified_pid', 'rollback_required')),
  `attempt` integer NOT NULL CHECK (`attempt` BETWEEN 0 AND 3),
  `startedAt` text NOT NULL,
  `finishedAt` text NOT NULL,
  `probeStatus` text NOT NULL CHECK (length(`probeStatus`) <= 40),
  `httpCode` integer,
  `pid` integer,
  `installedRevision` text NOT NULL CHECK (length(`installedRevision`) <= 40),
  `diagnosticRef` text NOT NULL CHECK (length(`diagnosticRef`) <= 120),
  `notificationStatus` text NOT NULL CHECK (`notificationStatus` IN ('queued', 'not_configured', 'worker_unavailable', 'not_applicable')),
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE INDEX `ryze_recovery_incidents_owner_created_idx` ON `ryze_recovery_incidents` (`userId`, `createdAt`);
--> statement-breakpoint
CREATE TRIGGER `ryze_recovery_incidents_no_update` BEFORE UPDATE ON `ryze_recovery_incidents` BEGIN SELECT RAISE(ABORT, 'recovery incidents are append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `ryze_recovery_incidents_no_delete` BEFORE DELETE ON `ryze_recovery_incidents` BEGIN SELECT RAISE(ABORT, 'recovery incidents are append-only'); END;
