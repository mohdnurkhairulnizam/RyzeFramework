CREATE TABLE `ryze_freellmapi_profiles` (
  `id` text PRIMARY KEY NOT NULL,
  `userId` integer NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `label` text NOT NULL,
  `baseUrl` text NOT NULL,
  `model` text NOT NULL,
  `encryptedApiKey` text NOT NULL,
  `apiKeyMask` text NOT NULL,
  `selected` integer NOT NULL DEFAULT 0,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ryze_freellmapi_profiles_owner_label_uq` ON `ryze_freellmapi_profiles` (`userId`, `label`);
--> statement-breakpoint
CREATE INDEX `ryze_freellmapi_profiles_owner_idx` ON `ryze_freellmapi_profiles` (`userId`, `updatedAt`);
