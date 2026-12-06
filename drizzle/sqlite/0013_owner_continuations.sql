CREATE TABLE `ryze_owner_continuations` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `taskId` text NOT NULL REFERENCES `ryze_tasks`(`id`) ON DELETE CASCADE,
  `sessionId` text NOT NULL,
  `workerId` text NOT NULL,
  `chatId` text NOT NULL,
  `senderId` text NOT NULL,
  `kind` text NOT NULL,
  `status` text NOT NULL DEFAULT 'waiting_for_owner',
  `checkpoint` text NOT NULL,
  `ownerPrompt` text NOT NULL,
  `resumeSignalDigest` text NOT NULL,
  `expiresAt` integer NOT NULL,
  `lastNotifiedAt` integer,
  `resumedAt` integer,
  `completedAt` integer,
  `failureReason` text,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE INDEX `ryze_owner_continuations_owner_status_idx` ON `ryze_owner_continuations` (`userId`, `status`, `updatedAt`);
--> statement-breakpoint
CREATE INDEX `ryze_owner_continuations_chat_idx` ON `ryze_owner_continuations` (`userId`, `chatId`, `senderId`, `status`);
