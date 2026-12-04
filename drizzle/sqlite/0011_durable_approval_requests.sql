CREATE TABLE `ryze_approval_requests` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `sessionId` text NOT NULL,
  `toolName` text NOT NULL,
  `risk` text NOT NULL,
  `inputDigest` text NOT NULL,
  `argumentKeys` text NOT NULL DEFAULT '[]',
  `status` text NOT NULL DEFAULT 'pending',
  `requestedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `resolvedAt` integer,
  `resolutionRef` text
);
--> statement-breakpoint
CREATE INDEX `ryze_approval_requests_owner_status_idx` ON `ryze_approval_requests` (`userId`, `status`, `requestedAt`);
--> statement-breakpoint
CREATE INDEX `ryze_approval_requests_match_idx` ON `ryze_approval_requests` (`userId`, `sessionId`, `toolName`, `inputDigest`, `status`);
