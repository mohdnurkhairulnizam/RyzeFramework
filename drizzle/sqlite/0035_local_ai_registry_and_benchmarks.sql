CREATE TABLE `ryze_local_ai_models` (
  `modelId` text PRIMARY KEY NOT NULL,
  `ownerId` integer NOT NULL REFERENCES `users` (`id`) ON DELETE cascade,
  `displayName` text NOT NULL CHECK (length(trim(`displayName`)) BETWEEN 1 AND 120),
  `modelFamily` text CHECK (`modelFamily` IS NULL OR length(`modelFamily`) <= 80),
  `parameterCount` integer CHECK (`parameterCount` IS NULL OR `parameterCount` > 0),
  `quantization` text CHECK (`quantization` IS NULL OR length(`quantization`) <= 40),
  `sizeBytes` integer NOT NULL CHECK (`sizeBytes` > 0),
  `contextCapacity` integer CHECK (`contextCapacity` IS NULL OR `contextCapacity` BETWEEN 1 AND 524288),
  `format` text NOT NULL DEFAULT 'GGUF' CHECK (`format` = 'GGUF'),
  `modelPath` text NOT NULL,
  `fileSha256` text NOT NULL CHECK (length(`fileSha256`) = 64 AND `fileSha256` NOT GLOB '*[^a-f0-9]*'),
  `compatibilityStatus` text NOT NULL DEFAULT 'unverified' CHECK (`compatibilityStatus` IN ('unverified','compatible','incompatible')),
  `lastCompatibilityRuntimeVersion` text,
  `lastCompatibilityRuntimeBinarySha256` text CHECK (`lastCompatibilityRuntimeBinarySha256` IS NULL OR (length(`lastCompatibilityRuntimeBinarySha256`) = 64 AND `lastCompatibilityRuntimeBinarySha256` NOT GLOB '*[^a-f0-9]*')),
  `lastCompatibilityCheckedAt` integer,
  `knownLimitationsJson` text NOT NULL DEFAULT '[]' CHECK (json_valid(`knownLimitationsJson`)),
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  UNIQUE (`ownerId`, `fileSha256`),
  UNIQUE (`modelId`, `ownerId`)
);
--> statement-breakpoint
CREATE INDEX `ryze_local_ai_models_owner_compat_idx` ON `ryze_local_ai_models` (`ownerId`,`compatibilityStatus`,`updatedAt`);
--> statement-breakpoint
CREATE TABLE `ryze_local_ai_benchmark_runs` (
  `benchmarkId` text PRIMARY KEY NOT NULL,
  `modelId` text NOT NULL,
  `ownerId` integer NOT NULL REFERENCES `users` (`id`) ON DELETE cascade,
  `status` text NOT NULL CHECK (`status` IN ('RUNNING','SUCCESS','FAILED','CANCELLED')),
  `verified` integer NOT NULL DEFAULT 0 CHECK (`verified` IN (0,1)),
  `modelFileSha256` text NOT NULL CHECK (length(`modelFileSha256`) = 64 AND `modelFileSha256` NOT GLOB '*[^a-f0-9]*'),
  `runtimeVersion` text NOT NULL CHECK (length(trim(`runtimeVersion`)) BETWEEN 1 AND 120),
  `runtimeBinarySha256` text CHECK (`runtimeBinarySha256` IS NULL OR (length(`runtimeBinarySha256`) = 64 AND `runtimeBinarySha256` NOT GLOB '*[^a-f0-9]*')),
  `hardwareJson` text NOT NULL CHECK (json_valid(`hardwareJson`)),
  `configJson` text NOT NULL CHECK (json_valid(`configJson`)),
  `metricsJson` text CHECK (`metricsJson` IS NULL OR json_valid(`metricsJson`)),
  `taskResultsJson` text CHECK (`taskResultsJson` IS NULL OR json_valid(`taskResultsJson`)),
  `overallScore` real CHECK (`overallScore` IS NULL OR `overallScore` BETWEEN 0 AND 100),
  `failureCategory` text,
  `startedAt` integer NOT NULL,
  `completedAt` integer,
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  CONSTRAINT `ryze_local_ai_benchmarks_model_owner_fk` FOREIGN KEY (`modelId`, `ownerId`) REFERENCES `ryze_local_ai_models` (`modelId`, `ownerId`) ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ryze_local_ai_benchmarks_owner_time_idx` ON `ryze_local_ai_benchmark_runs` (`ownerId`,`startedAt` DESC);
--> statement-breakpoint
CREATE INDEX `ryze_local_ai_benchmarks_owner_model_time_idx` ON `ryze_local_ai_benchmark_runs` (`ownerId`,`modelId`,`startedAt` DESC);
--> statement-breakpoint
CREATE TABLE `ryze_local_ai_preferences` (
  `ownerId` integer PRIMARY KEY NOT NULL REFERENCES `users` (`id`) ON DELETE cascade,
  `selectionProfile` text NOT NULL DEFAULT 'BALANCE' CHECK (`selectionProfile` IN ('BALANCE','PERFORMANCE','FAST')),
  `selectedModelId` text REFERENCES `ryze_local_ai_models` (`modelId`) ON DELETE SET NULL,
  `automaticSwitchingEnabled` integer NOT NULL DEFAULT 0 CHECK (`automaticSwitchingEnabled` IN (0,1)),
  `fastMinimumQualityScore` real CHECK (`fastMinimumQualityScore` IS NULL OR `fastMinimumQualityScore` BETWEEN 0 AND 100),
  `fastMinimumReliabilityScore` real CHECK (`fastMinimumReliabilityScore` IS NULL OR `fastMinimumReliabilityScore` BETWEEN 0 AND 1),
  `maxPeakRamMb` real CHECK (`maxPeakRamMb` IS NULL OR `maxPeakRamMb` > 0),
  `maxCpuUtilizationPercent` real CHECK (`maxCpuUtilizationPercent` IS NULL OR `maxCpuUtilizationPercent` BETWEEN 0 AND 100),
  `scoringWeightsJson` text NOT NULL DEFAULT '{"quality":0.35,"speed":0.25,"ramEfficiency":0.2,"reliability":0.15,"startup":0.05}' CHECK (json_valid(`scoringWeightsJson`)),
  `updatedAt` integer NOT NULL DEFAULT (unixepoch() * 1000),
  CONSTRAINT `ryze_local_ai_preferences_selected_model_owner_fk` FOREIGN KEY (`selectedModelId`, `ownerId`) REFERENCES `ryze_local_ai_models` (`modelId`, `ownerId`)
);

--> statement-breakpoint
CREATE TABLE `ryze_local_ai_route_events` (
  `eventId` text PRIMARY KEY NOT NULL,
  `ownerId` integer NOT NULL REFERENCES `users` (`id`) ON DELETE cascade,
  `primaryProvider` text NOT NULL DEFAULT 'freellmapi' CHECK (`primaryProvider` = 'freellmapi'),
  `actualProvider` text CHECK (`actualProvider` IS NULL OR `actualProvider` IN ('freellmapi','koboldcpp')),
  `fallbackReason` text CHECK (`fallbackReason` IS NULL OR `fallbackReason` = 'primary_unavailable'),
  `outcome` text NOT NULL CHECK (`outcome` IN ('SUCCESS','FAILED')),
  `failureCategory` text CHECK (`failureCategory` IS NULL OR `failureCategory` IN ('unauthorized','not_configured','invalid_response','unavailable','invalid_prompt','unknown')),
  `requestSha256` text NOT NULL CHECK (length(`requestSha256`) = 64 AND `requestSha256` NOT GLOB '*[^a-f0-9]*'),
  `responseSha256` text CHECK (`responseSha256` IS NULL OR (length(`responseSha256`) = 64 AND `responseSha256` NOT GLOB '*[^a-f0-9]*')),
  `createdAt` integer NOT NULL DEFAULT (unixepoch() * 1000)
);
--> statement-breakpoint
CREATE INDEX `ryze_local_ai_route_events_owner_time_idx` ON `ryze_local_ai_route_events` (`ownerId`,`createdAt` DESC);
