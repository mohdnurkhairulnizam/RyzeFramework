import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  real,
  sqliteTable,
  text,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const timestampMs = (name: string) =>
  integer(name, { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  openId: text("openId").notNull().unique(),
  name: text("name"),
  email: text("email"),
  loginMethod: text("loginMethod"),
  role: text("role", { enum: ["admin", "user"] }).default("user").notNull(),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
  lastSignedIn: timestampMs("lastSignedIn"),
});

export const ryzeSessions = sqliteTable("ryze_sessions", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  telegramSubadminId: integer("telegramSubadminId"),
  telegramSubadminVersion: integer("telegramSubadminVersion"),
  telegramGroupChatId: text("telegramGroupChatId"),
  telegramPrivateChatId: text("telegramPrivateChatId"),
  status: text("status", { enum: ["active", "archived"] }).default("active").notNull(),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_sessions_user_name_uq").on(table.userId, table.name),
  uniqueIndex("ryze_sessions_telegram_subadmin_version_uq").on(table.userId, table.telegramSubadminId, table.telegramSubadminVersion),
  uniqueIndex("ryze_sessions_telegram_group_uq").on(table.userId, table.telegramGroupChatId).where(sql`${table.telegramGroupChatId} IS NOT NULL`),
  uniqueIndex("ryze_sessions_telegram_private_uq").on(table.userId, table.telegramPrivateChatId).where(sql`${table.telegramPrivateChatId} IS NOT NULL`),
]);

export const ryzeOpenCodeSessions = sqliteTable("ryze_opencode_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  ryzeSessionId: text("ryzeSessionId").notNull().references(() => ryzeSessions.id, { onDelete: "cascade" }),
  openCodeSessionId: text("openCodeSessionId").notNull(),
  createdAt: timestampMs("createdAt"),
}, (table) => [
  uniqueIndex("ryze_opencode_sessions_user_session_uq").on(table.userId, table.ryzeSessionId),
  uniqueIndex("ryze_opencode_sessions_opencode_id_uq").on(table.openCodeSessionId),
]);

export const ryzeTasks = sqliteTable("ryze_tasks", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  sessionId: text("sessionId").notNull().references(() => ryzeSessions.id, { onDelete: "cascade" }),
  prompt: text("prompt").notNull(),
  action: text("action").notNull(),
  timerDueAt: integer("timerDueAt", { mode: "timestamp_ms" }),
  timerPrompt: text("timerPrompt"),
  status: text("status", { enum: ["PENDING", "IN_PROGRESS", "COMPLETED", "FAILED"] }).default("PENDING").notNull(),
  lifecycleState: text("lifecycleState", { enum: ["RECEIVED", "UNDERSTANDING", "PLANNING", "EXECUTING", "OBSERVING", "VERIFYING", "CONTINUING", "COMPLETED", "AWAITING_APPROVAL", "BLOCKED", "BUDGET_EXHAUSTED", "CANCELLED", "RESPONSE_COMPLETED", "ACTION_COMPLETED"] }).default("RECEIVED").notNull(),
  acceptanceCriteria: text("acceptanceCriteria"),
  executionEvidence: text("executionEvidence"),
  nextAction: text("nextAction"),
  stopReason: text("stopReason"),
  responseCompletedAt: timestampMs("responseCompletedAt"),
  actionCompletedAt: timestampMs("actionCompletedAt"),
  taskCompletedAt: timestampMs("taskCompletedAt"),
  summary: text("summary"),
  retryCount: integer("retryCount").default(0).notNull(),
  completedSteps: integer("completedSteps").default(0).notNull(),
  totalSteps: integer("totalSteps").default(1).notNull(),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
  completedAt: integer("completedAt", { mode: "timestamp_ms" }),
});

export const ryzePlannerContracts = sqliteTable("ryze_planner_contracts", {
  contractId: text("contractId").primaryKey(),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: text("taskId").notNull().references(() => ryzeTasks.id, { onDelete: "cascade" }),
  sessionId: text("sessionId").notNull().references(() => ryzeSessions.id, { onDelete: "cascade" }),
  contractVersion: text("contractVersion").notNull(),
  contractDigest: text("contractDigest").notNull(),
  plannerProviderProfileId: text("plannerProviderProfileId", { enum: ["freellmapi", "ollama"] }).notNull(),
  executorProviderProfileId: text("executorProviderProfileId", { enum: ["freellmapi"] }).notNull(),
  contractJson: text("contractJson").notNull(),
  status: text("status", { enum: ["PREPARED", "DISPATCHED", "VERIFIED", "INCOMPLETE", "BLOCKED", "FAILED", "CANCELLED", "INTERRUPTED"] }).notNull(),
  verificationEvidenceDigest: text("verificationEvidenceDigest"),
  stopReason: text("stopReason"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_planner_contracts_owner_task_uq").on(table.ownerId, table.taskId),
  index("ryze_planner_contracts_owner_status_idx").on(table.ownerId, table.status, table.updatedAt),
  check("ryze_planner_contracts_status_ck", sql`${table.status} IN ('PREPARED','DISPATCHED','VERIFIED','INCOMPLETE','BLOCKED','FAILED','CANCELLED','INTERRUPTED')`),
  check("ryze_planner_contracts_provider_ck", sql`${table.plannerProviderProfileId} IN ('freellmapi','ollama') AND ${table.executorProviderProfileId} = 'freellmapi'`),
]);

export const ryzePlannerOpenCodeSessions = sqliteTable("ryze_planner_opencode_sessions", {
  contractId: text("contractId").primaryKey().references(() => ryzePlannerContracts.contractId, { onDelete: "cascade" }),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  ryzeSessionId: text("ryzeSessionId").notNull().references(() => ryzeSessions.id, { onDelete: "cascade" }),
  openCodeSessionId: text("openCodeSessionId").notNull(),
  createdAt: timestampMs("createdAt"),
}, (table) => [
  uniqueIndex("ryze_planner_opencode_sessions_opencode_id_uq").on(table.openCodeSessionId),
  index("ryze_planner_opencode_sessions_owner_session_idx").on(table.ownerId, table.ryzeSessionId),
]);

export const ryzePlannerSubtaskRuns = sqliteTable("ryze_planner_subtask_runs", {
  runId: text("runId").primaryKey(),
  contractId: text("contractId").notNull().references(() => ryzePlannerContracts.contractId, { onDelete: "cascade" }),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: text("taskId").notNull().references(() => ryzeTasks.id, { onDelete: "cascade" }),
  ryzeSessionId: text("ryzeSessionId").notNull().references(() => ryzeSessions.id, { onDelete: "cascade" }),
  subtaskId: text("subtaskId").notNull(),
  specialistRole: text("specialistRole", { enum: ["researcher", "implementer", "reviewer"] }).notNull(),
  dependenciesJson: text("dependenciesJson").notNull(),
  openCodeSessionId: text("openCodeSessionId").notNull().unique(),
  status: text("status", { enum: ["PLANNED", "RUNNING", "COMPLETED", "FAILED", "BLOCKED", "CANCELLED", "INTERRUPTED"] }).notNull(),
  attemptNumber: integer("attemptNumber").notNull().default(0),
  resultDigest: text("resultDigest"),
  failureReason: text("failureReason"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_planner_subtask_contract_id_uq").on(table.contractId, table.subtaskId),
  index("ryze_planner_subtask_owner_task_idx").on(table.ownerId, table.taskId, table.status),
  check("ryze_planner_subtask_status_ck", sql`${table.status} IN ('PLANNED','RUNNING','COMPLETED','FAILED','BLOCKED','CANCELLED','INTERRUPTED')`),
  check("ryze_planner_subtask_role_ck", sql`${table.specialistRole} IN ('researcher','implementer','reviewer')`),
]);

export const ryzeOwnerContinuations = sqliteTable("ryze_owner_continuations", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: text("taskId").notNull().references(() => ryzeTasks.id, { onDelete: "cascade" }),
  sessionId: text("sessionId").notNull(),
  workerId: text("workerId").notNull(),
  chatId: text("chatId").notNull(),
  senderId: text("senderId").notNull(),
  kind: text("kind", { enum: ["browser_verification"] }).notNull(),
  status: text("status", { enum: ["waiting_for_owner", "resuming", "completed", "failed", "cancelled", "expired"] }).notNull().default("waiting_for_owner"),
  checkpoint: text("checkpoint").notNull(),
  ownerPrompt: text("ownerPrompt").notNull(),
  resumeSignalDigest: text("resumeSignalDigest").notNull(),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
  lastNotifiedAt: integer("lastNotifiedAt", { mode: "timestamp_ms" }),
  resumedAt: integer("resumedAt", { mode: "timestamp_ms" }),
  completedAt: integer("completedAt", { mode: "timestamp_ms" }),
  failureReason: text("failureReason"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  index("ryze_owner_continuations_owner_status_idx").on(table.userId, table.status, table.updatedAt),
  index("ryze_owner_continuations_chat_idx").on(table.userId, table.chatId, table.senderId, table.status),
]);

export const ryzeTaskLogs = sqliteTable("ryze_task_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: text("taskId").notNull().references(() => ryzeTasks.id, { onDelete: "cascade" }),
  sequence: integer("sequence").notNull(),
  actor: text("actor", { enum: ["ryze", "nerd", "system"] }).notNull(),
  level: text("level", { enum: ["info", "success", "warning", "error"] }).default("info").notNull(),
  message: text("message").notNull(),
  createdAt: timestampMs("createdAt"),
}, (table) => [uniqueIndex("ryze_task_logs_task_sequence_uq").on(table.taskId, table.sequence)]);

export const ryzeApprovalRequests = sqliteTable("ryze_approval_requests", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  sessionId: text("sessionId").notNull(),
  plannerContractId: text("plannerContractId").references(() => ryzePlannerContracts.contractId, { onDelete: "cascade" }),
  plannerTaskId: text("plannerTaskId"),
  plannerContractDigest: text("plannerContractDigest"),
  toolName: text("toolName").notNull(),
  risk: text("risk").notNull(),
  inputDigest: text("inputDigest").notNull(),
  argumentKeys: text("argumentKeys").notNull().default("[]"),
  status: text("status", { enum: ["pending", "approved", "denied", "consumed", "expired"] }).notNull().default("pending"),
  requestedAt: timestampMs("requestedAt"),
  resolvedAt: integer("resolvedAt", { mode: "timestamp_ms" }),
  resolutionRef: text("resolutionRef"),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }),
}, (table) => [
  index("ryze_approval_requests_owner_status_idx").on(table.userId, table.status, table.requestedAt),
  index("ryze_approval_requests_match_idx").on(table.userId, table.sessionId, table.toolName, table.inputDigest, table.status),
  index("ryze_approval_requests_planner_binding_idx").on(table.userId, table.plannerContractId, table.plannerTaskId, table.status),
  index("ryze_approval_requests_expiry_idx").on(table.userId, table.status, table.expiresAt),
]);

export const ryzeMemory = sqliteTable("ryze_memory", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  scope: text("scope", { enum: ["core", "evolving"] }).notNull(),
  legacyScope: text("legacyScope", { enum: ["core", "evolving"] }),
  category: text("category", { enum: ["system", "experience", "personal"] }),
  memoryType: text("memoryType", { enum: ["episodic", "semantic", "procedural", "preference", "project"] }),
  ownerScope: text("ownerScope").notNull().default("owner"),
  sourceSystemId: text("sourceSystemId"),
  branchId: text("branchId").notNull().default("main"),
  sourceRef: text("sourceRef"),
  derivedFrom: text("derivedFrom"),
  createdBy: text("createdBy", { enum: ["owner", "ryze_candidate_approved", "system_process"] }),
  updatedAt: timestampMs("updatedAt"),
  version: integer("version"),
  status: text("status", { enum: ["candidate", "active", "superseded", "archived", "legacy_unclassified"] }).default("legacy_unclassified"),
  sensitivity: text("sensitivity", { enum: ["normal", "restricted"] }).default("normal"),
  syncStatus: text("syncStatus", { enum: ["local", "pending", "synced", "conflicted"] }).default("local"),
  kind: text("kind").notNull(),
  content: text("content").notNull(),
  tags: text("tags").notNull(),
  outcome: text("outcome", { enum: ["SUCCESS", "FAIL", "NEUTRAL"] }).default("NEUTRAL").notNull(),
  createdAt: timestampMs("createdAt"),
});

export const ryzeIdentityProfiles = sqliteTable("ryze_identity_profiles", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  role: text("role").notNull(),
  description: text("description").notNull(),
  communicationStyle: text("communicationStyle").notNull(),
  workingPrinciples: text("workingPrinciples").notNull(),
  version: integer("version").notNull().default(1),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [uniqueIndex("ryze_identity_profiles_user_uq").on(table.userId)]);

export const ryzeIdentityRevisions = sqliteTable("ryze_identity_revisions", {
  id: text("id").primaryKey(),
  profileId: text("profileId").notNull().references(() => ryzeIdentityProfiles.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  role: text("role").notNull(),
  description: text("description").notNull(),
  communicationStyle: text("communicationStyle").notNull(),
  workingPrinciples: text("workingPrinciples").notNull(),
  version: integer("version").notNull(),
  changedBy: text("changedBy", { enum: ["owner", "system_process"] }).notNull(),
  createdAt: timestampMs("createdAt"),
});

export const ryzeSystemMemory = sqliteTable("ryze_system_memory", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  memoryType: text("memoryType", { enum: ["episodic", "semantic", "procedural", "preference", "project"] }).notNull(),
  content: text("content").notNull(),
  tags: text("tags").notNull(),
  sourceSystemId: text("sourceSystemId").notNull(),
  branchId: text("branchId").notNull().default("main"),
  sourceRef: text("sourceRef"),
  derivedFrom: text("derivedFrom"),
  createdBy: text("createdBy", { enum: ["owner", "ryze_candidate_approved", "system_process"] }).notNull(),
  version: integer("version").notNull().default(1),
  status: text("status", { enum: ["candidate", "active", "superseded", "archived"] }).notNull().default("active"),
  sensitivity: text("sensitivity", { enum: ["normal", "restricted"] }).notNull().default("normal"),
  syncStatus: text("syncStatus", { enum: ["local", "pending", "synced", "conflicted"] }).notNull().default("local"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
});

export const ryzeMemoryProjectionOutbox = sqliteTable("ryze_memory_projection_outbox", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  memoryId: text("memoryId").notNull(),
  operation: text("operation", { enum: ["upsert", "delete"] }).notNull(),
  projectionKey: text("projectionKey").notNull(),
  payload: text("payload"),
  status: text("status", { enum: ["pending", "in_flight", "applied", "failed"] }).notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("lastError"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
  appliedAt: integer("appliedAt", { mode: "timestamp_ms" }),
}, (table) => [
  uniqueIndex("ryze_memory_projection_outbox_key_uq").on(table.userId, table.projectionKey),
]);

export const ryzeSkills = sqliteTable("ryze_skills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  xp: integer("xp").default(0).notNull(),
  level: integer("level").default(1).notNull(),
  successCount: integer("successCount").default(0).notNull(),
  failCount: integer("failCount").default(0).notNull(),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [uniqueIndex("ryze_skills_user_domain_uq").on(table.userId, table.domain)]);

export const ryzeSkillRegistryRevisions = sqliteTable("ryze_skill_registry_revisions", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  ownerScope: text("ownerScope").notNull(),
  skillId: text("skillId").notNull(),
  name: text("name").notNull(),
  tier: text("tier", { enum: ["core", "evolving"] }).notNull(),
  revision: text("revision").notNull(),
  status: text("status", { enum: ["proposed", "prepared", "isolated", "validated", "approved", "active", "monitored", "rolled_back", "retired", "blocked", "disabled"] }).notNull().default("proposed"),
  description: text("description").notNull(),
  permissions: text("permissions").notNull().default("[]"),
  dependencies: text("dependencies").notNull().default("[]"),
  inputContract: text("inputContract").notNull().default("{}"),
  outputContract: text("outputContract").notNull().default("{}"),
  contentHash: text("contentHash").notNull(),
  sourceCatalog: text("sourceCatalog", { enum: ["ecc", "public"] }),
  sourceItemId: text("sourceItemId"),
  sourceVersion: text("sourceVersion"),
  sourceHash: text("sourceHash"),
  activationMode: text("activationMode", { enum: ["declarative", "adapter_required", "catalog_only"] }).notNull().default("declarative"),
  instructionContent: text("instructionContent").notNull().default(""),
  previousRevision: text("previousRevision"),
  validationStatus: text("validationStatus", { enum: ["not-run", "passed", "failed", "expired"] }).notNull().default("not-run"),
  validationEvidence: text("validationEvidence"),
  ownerApprovalId: text("ownerApprovalId"),
  ownerApprovalAt: integer("ownerApprovalAt", { mode: "timestamp_ms" }),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_skill_registry_owner_skill_revision_uq").on(table.userId, table.skillId, table.revision),
]);

export const ryzeSkillRegistryEvents = sqliteTable("ryze_skill_registry_events", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  ownerScope: text("ownerScope").notNull(),
  skillId: text("skillId").notNull(),
  revision: text("revision").notNull(),
  action: text("action", { enum: ["proposed", "validated", "approved", "activated", "disabled", "rollback"] }).notNull(),
  detail: text("detail").notNull().default("{}"),
  createdAt: timestampMs("createdAt"),
}, (table) => [
  index("ryze_skill_registry_events_owner_skill_idx").on(table.userId, table.ownerScope, table.skillId, table.createdAt),
]);

export const ryzeCatalogAdapterProposals = sqliteTable("ryze_catalog_adapter_proposals", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  ownerScope: text("ownerScope").notNull(),
  providerKey: text("providerKey").notNull(),
  proposalHash: text("proposalHash").notNull(),
  catalogSnapshot: text("catalogSnapshot").notNull(),
  boundary: text("boundary").notNull(),
  proposal: text("proposal").notNull(),
  status: text("status", { enum: ["proposed", "isolated", "validated", "approved", "active", "blocked"] }).notNull().default("proposed"),
  validationEvidence: text("validationEvidence"),
  ownerApprovalId: text("ownerApprovalId"),
  rollbackCheckpointId: text("rollbackCheckpointId"),
  recipeKey: text("recipeKey"),
  archivedAt: integer("archivedAt", { mode: "timestamp_ms" }),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_catalog_adapter_owner_hash_uq").on(table.userId, table.proposalHash),
  index("ryze_catalog_adapter_owner_status_idx").on(table.userId, table.status, table.updatedAt),
  index("ryze_catalog_adapter_owner_provider_idx").on(table.userId, table.providerKey, table.status),
]);

export const ryzeOwnerCorrections = sqliteTable("ryze_owner_corrections", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  ownerScope: text("ownerScope").notNull(),
  sourceChannel: text("sourceChannel").notNull(),
  sourceTaskId: text("sourceTaskId").references(() => ryzeTasks.id, { onDelete: "set null" }),
  sourceSessionId: text("sourceSessionId").references(() => ryzeSessions.id, { onDelete: "set null" }),
  sourceMessageRef: text("sourceMessageRef"),
  originalRequestRef: text("originalRequestRef"),
  originalAnswerRef: text("originalAnswerRef"),
  originalAnswerDigest: text("originalAnswerDigest"),
  ownerStatement: text("ownerStatement").notNull(),
  correctionType: text("correctionType", { enum: ["interpretation_error", "planning_error", "execution_error", "validation_error", "factual_correction", "communication_preference", "workflow_lesson", "safety_boundary_lesson", "capability_gap", "not_a_correction"] }).notNull(),
  proposedLesson: text("proposedLesson").notNull(),
  approvalStatus: text("approvalStatus", { enum: ["pending", "approved", "ai_saved", "save_failed", "rejected", "superseded"] }).notNull().default("pending"),
  reviewSnapshot: text("reviewSnapshot"),
  candidateMemoryId: text("candidateMemoryId"),
  capabilityProposalId: text("capabilityProposalId"),
  supersedesCorrectionId: text("supersedesCorrectionId"),
  outcomeRef: text("outcomeRef"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
});

export const ryzeFiles = sqliteTable("ryze_files", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: text("taskId").references(() => ryzeTasks.id, { onDelete: "set null" }),
  storageKey: text("storageKey").notNull(),
  url: text("url").notNull(),
  originalName: text("originalName").notNull(),
  mimeType: text("mimeType").notNull(),
  byteSize: integer("byteSize").notNull(),
  category: text("category").notNull(),
  source: text("source", { enum: ["upload", "generated", "telegram"] }).notNull(),
  telegramChatId: text("telegramChatId"),
  telegramSenderId: text("telegramSenderId"),
  telegramMessageId: text("telegramMessageId"),
  sourceFileId: text("sourceFileId"),
  sourceContentHash: text("sourceContentHash"),
  generatorLabel: text("generatorLabel"),
  contentHash: text("contentHash"),
  createdAt: timestampMs("createdAt"),
}, (table) => [uniqueIndex("ryze_files_telegram_origin_uq").on(table.userId, table.telegramChatId, table.telegramMessageId)]);

export const ryzeSelfModificationProposals = sqliteTable("ryze_self_modification_proposals", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: text("taskId").references(() => ryzeTasks.id, { onDelete: "set null" }),
  ownerScope: text("ownerScope").notNull(),
  goal: text("goal").notNull(),
  capabilityKey: text("capabilityKey").notNull(),
  proposalHash: text("proposalHash").notNull(),
  proposal: text("proposal").notNull(),
  status: text("status", { enum: ["requested", "capability_gap_confirmed", "proposal_ready", "isolated", "tested", "owner_approved", "checkpointed", "promoted", "executed", "delivered", "rejected", "blocked", "test_failed", "promotion_failed", "execution_failed", "delivery_failed", "rolled_back"] }).notNull().default("requested"),
  approvalId: text("approvalId"),
  checkpointId: text("checkpointId"),
  testEvidence: text("testEvidence"),
  artifactFileId: text("artifactFileId"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_self_mod_owner_hash_uq").on(table.userId, table.proposalHash),
  index("ryze_self_mod_owner_status_idx").on(table.userId, table.status, table.updatedAt),
]);

export const ryzeSelfModificationApprovals = sqliteTable("ryze_self_modification_approvals", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  proposalId: text("proposalId").notNull().references(() => ryzeSelfModificationProposals.id, { onDelete: "cascade" }),
  proposalHash: text("proposalHash").notNull(),
  goal: text("goal").notNull(),
  channel: text("channel", { enum: ["dashboard", "telegram"] }).notNull(),
  deliveryTarget: text("deliveryTarget").notNull(),
  nonce: text("nonce").notNull(),
  codeVerifier: text("codeVerifier").notNull(),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
  status: text("status", { enum: ["pending", "consumed", "expired", "rejected"] }).notNull().default("pending"),
  consumedAt: integer("consumedAt", { mode: "timestamp_ms" }),
  createdAt: timestampMs("createdAt"),
  telegramUserId: text("telegramUserId"),
  telegramChatId: text("telegramChatId"),
  telegramRequestMessageId: text("telegramRequestMessageId"),
  sourceSnapshotId: text("sourceSnapshotId"),
  sourceSnapshotHash: text("sourceSnapshotHash"),
  workspaceId: text("workspaceId"),
  workspaceManifestHash: text("workspaceManifestHash"),
  executionProfile: text("executionProfile"),
  capabilityKey: text("capabilityKey"),
}, (table) => [
  index("ryze_self_mod_approval_owner_idx").on(table.userId, table.status, table.expiresAt),
]);

export const ryzeGovernedActionJournal = sqliteTable("ryze_governed_action_journal", {
  id: text("id").primaryKey(),
  jobId: text("jobId").notNull(),
  proposalId: text("proposalId").notNull(),
  ownerScope: text("ownerScope").notNull(),
  workspaceId: text("workspaceId").notNull(),
  sequence: integer("sequence").notNull(),
  actionType: text("actionType").notNull(),
  methodKey: text("methodKey").notNull(),
  inputDigest: text("inputDigest").notNull(),
  allowedScopeDigest: text("allowedScopeDigest").notNull(),
  status: text("status", { enum: ["planned", "running", "succeeded", "failed", "interrupted", "rolled_back"] }).notNull(),
  startedAt: integer("startedAt", { mode: "timestamp_ms" }),
  finishedAt: integer("finishedAt", { mode: "timestamp_ms" }),
  failureCategory: text("failureCategory"),
  resultDigest: text("resultDigest"),
  checkpointId: text("checkpointId"),
  retryOrdinal: integer("retryOrdinal").notNull().default(0),
  evidence: text("evidence"),
  recoveryDecision: text("recoveryDecision", { enum: ["rollback_required", "retry_allowed", "new_proposal_required", "no_action"] }),
  recoveryAt: integer("recoveryAt", { mode: "timestamp_ms" }),
  createdAt: timestampMs("createdAt"),
}, (table) => [
  uniqueIndex("ryze_governed_action_job_sequence_uq").on(table.jobId, table.sequence),
  index("ryze_governed_action_owner_idx").on(table.ownerScope, table.createdAt),
  index("ryze_governed_action_recovery_idx").on(table.ownerScope, table.status, table.createdAt),
]);

export const ryzeGovernedExecutionGrants = sqliteTable("ryze_governed_execution_grants", {
  id: text("id").primaryKey(),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  ownerScope: text("ownerScope").notNull(),
  taskId: text("taskId").notNull().references(() => ryzeTasks.id, { onDelete: "cascade" }),
  proposalId: text("proposalId").notNull().references(() => ryzeSelfModificationProposals.id, { onDelete: "cascade" }),
  proposalHash: text("proposalHash").notNull(),
  snapshotId: text("snapshotId").notNull(),
  snapshotHash: text("snapshotHash").notNull(),
  workspaceId: text("workspaceId").notNull(),
  workspaceManifestHash: text("workspaceManifestHash").notNull(),
  profile: text("profile").notNull(),
  capabilityKey: text("capabilityKey").notNull(),
  approvalId: text("approvalId"),
  channel: text("channel", { enum: ["telegram"] }).notNull(),
  deliveryTarget: text("deliveryTarget").notNull(),
  nonceHash: text("nonceHash").notNull(),
  status: text("status", { enum: ["pending", "consumed", "revoked", "expired"] }).notNull().default("pending"),
  issuedAt: timestampMs("issuedAt"),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
  consumedAt: integer("consumedAt", { mode: "timestamp_ms" }),
  revokedAt: integer("revokedAt", { mode: "timestamp_ms" }),
  dispatchJobId: text("dispatchJobId"),
  telegramUserId: text("telegramUserId"),
  telegramChatId: text("telegramChatId"),
  telegramRequestMessageId: text("telegramRequestMessageId"),
}, (table) => [
  index("ryze_governed_grant_owner_status_idx").on(table.ownerId, table.status, table.expiresAt),
  uniqueIndex("ryze_governed_grant_dispatch_uq").on(table.dispatchJobId),
]);

export const ryzeGovernedDispatchJobs = sqliteTable("ryze_governed_dispatch_jobs", {
  id: text("id").primaryKey(),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: text("taskId").notNull().references(() => ryzeTasks.id, { onDelete: "cascade" }),
  proposalId: text("proposalId").notNull().references(() => ryzeSelfModificationProposals.id, { onDelete: "cascade" }),
  grantId: text("grantId").notNull().references(() => ryzeGovernedExecutionGrants.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["queued", "running", "succeeded", "failed", "interrupted", "cancelled"] }).notNull().default("queued"),
  createdAt: timestampMs("createdAt"),
  startedAt: integer("startedAt", { mode: "timestamp_ms" }),
  finishedAt: integer("finishedAt", { mode: "timestamp_ms" }),
  evidenceDigest: text("evidenceDigest"),
  failureReason: text("failureReason"),
}, (table) => [
  uniqueIndex("ryze_governed_dispatch_grant_uq").on(table.grantId),
  index("ryze_governed_dispatch_owner_status_idx").on(table.ownerId, table.status, table.createdAt),
]);

export const ryzeSpecialistAssignments = sqliteTable("ryze_specialist_assignments", {
  id: text("id").primaryKey(),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentTaskId: text("parentTaskId").notNull().references(() => ryzeTasks.id, { onDelete: "cascade" }),
  channel: text("channel", { enum: ["telegram", "dashboard"] }).notNull(),
  deliveryTarget: text("deliveryTarget").notNull(),
  delegationId: text("delegationId").notNull().unique(),
  specialistRole: text("specialistRole", { enum: ["researcher", "implementer", "reviewer"] }).notNull(),
  executionIdentity: text("executionIdentity").notNull().unique(),
  workspaceId: text("workspaceId").notNull(),
  workspaceManifestHash: text("workspaceManifestHash").notNull(),
  sourceSnapshot: text("sourceSnapshot").notNull(),
  executionProfile: text("executionProfile").notNull(),
  permittedCapabilities: text("permittedCapabilities").notNull(),
  round: integer("round").notNull(),
  budgetRemaining: integer("budgetRemaining").notNull(),
  dispatchJobId: text("dispatchJobId"),
  status: text("status", { enum: ["PLANNED", "QUEUED", "RUNNING", "REVIEWING", "ACCEPTED", "CORRECTION_REQUIRED", "REASSIGNED", "BLOCKED", "CANCELLED", "INTERRUPTED"] }).notNull().default("PLANNED"),
  cancellationRequested: integer("cancellationRequested", { mode: "boolean" }).notNull().default(false),
  executionEvidence: text("executionEvidence"),
  resultDigest: text("resultDigest"),
  failureDetails: text("failureDetails"),
  nextAction: text("nextAction"),
  createdAt: timestampMs("createdAt"),
  startedAt: integer("startedAt", { mode: "timestamp_ms" }),
  completedAt: integer("completedAt", { mode: "timestamp_ms" }),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  index("ryze_specialist_owner_status_idx").on(table.ownerId, table.status, table.createdAt),
  index("ryze_specialist_parent_status_idx").on(table.parentTaskId, table.status),
]);

export const ryzeSettings = sqliteTable("ryze_settings", {
  userId: integer("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  demoMode: integer("demoMode", { mode: "boolean" }).default(true).notNull(),
  provider: text("provider").default("local-demo").notNull(),
  ryzeModel: text("ryzeModel").default("ryze-safe-demo").notNull(),
  nerdModel: text("nerdModel").default("nerd-safe-demo").notNull(),
  externalLlmEnabled: integer("externalLlmEnabled", { mode: "boolean" }).default(false).notNull(),
  emailEnabled: integer("emailEnabled", { mode: "boolean" }).default(false).notNull(),
  telegramEnabled: integer("telegramEnabled", { mode: "boolean" }).default(false).notNull(),
  selfModificationApprovalCodeHash: text("selfModificationApprovalCodeHash"),
  updatedAt: timestampMs("updatedAt"),
});

export const ryzeFreeLlmApiProfiles = sqliteTable("ryze_freellmapi_profiles", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  baseUrl: text("baseUrl").notNull(),
  model: text("model").notNull(),
  encryptedApiKey: text("encryptedApiKey").notNull(),
  apiKeyMask: text("apiKeyMask").notNull(),
  selected: integer("selected", { mode: "boolean" }).default(false).notNull(),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_freellmapi_profiles_owner_label_uq").on(table.userId, table.label),
  index("ryze_freellmapi_profiles_owner_idx").on(table.userId, table.updatedAt),
]);

export const ryzeWorkers = sqliteTable("ryze_workers", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  hostname: text("hostname").notNull(),
  version: text("version").notNull(),
  status: text("status", { enum: ["online", "paused", "degraded", "offline"] }).default("offline").notNull(),
  automationPaused: integer("automationPaused", { mode: "boolean" }).default(false).notNull(),
  lastHeartbeatAt: integer("lastHeartbeatAt", { mode: "timestamp_ms" }),
  updatedAt: timestampMs("updatedAt"),
});

export const ryzeWorkerCommands = sqliteTable("ryze_worker_commands", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  workerId: text("workerId").notNull().references(() => ryzeWorkers.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  command: text("command").notNull(),
  payload: text("payload"),
  status: text("status", { enum: ["queued", "acknowledged", "completed", "failed"] }).default("queued").notNull(),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
});

export const ryzeWorkerEvents = sqliteTable("ryze_worker_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  workerId: text("workerId").notNull().references(() => ryzeWorkers.id, { onDelete: "cascade" }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  level: text("level", { enum: ["info", "warning", "error"] }).default("info").notNull(),
  eventType: text("eventType").notNull(),
  message: text("message").notNull(),
  createdAt: timestampMs("createdAt"),
});

export const ryzeRecoveryIncidents = sqliteTable("ryze_recovery_incidents", {
  incidentId: text("incidentId").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "restrict" }),
  serviceKey: text("serviceKey", { enum: ["ryze", "opencode", "freellmapi"] }).notNull(),
  state: text("state", { enum: ["recovered", "restart_failed", "restart_denied_unverified_pid", "rollback_required"] }).notNull(),
  attempt: integer("attempt").notNull(),
  startedAt: text("startedAt").notNull(),
  finishedAt: text("finishedAt").notNull(),
  probeStatus: text("probeStatus").notNull(),
  httpCode: integer("httpCode"),
  pid: integer("pid"),
  installedRevision: text("installedRevision").notNull(),
  diagnosticRef: text("diagnosticRef").notNull(),
  notificationStatus: text("notificationStatus", { enum: ["queued", "not_configured", "worker_unavailable", "not_applicable"] }).notNull(),
  createdAt: timestampMs("createdAt"),
}, (table) => [index("ryze_recovery_incidents_owner_created_idx").on(table.userId, table.createdAt)]);

export const ryzeTelegramAccounts = sqliteTable("ryze_telegram_accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  phoneMasked: text("phoneMasked").notNull(),
  telegramUserId: text("telegramUserId"),
  status: text("status", { enum: ["configured", "authorized", "paused", "removed"] }).default("configured").notNull(),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [uniqueIndex("ryze_telegram_accounts_user_uq").on(table.userId)]);

export const ryzeTelegramAccess = sqliteTable("ryze_telegram_access", {
  userId: integer("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  adminTelegramUserId: text("adminTelegramUserId"),
  adminTelegramUsername: text("adminTelegramUsername"),
  temporaryTelegramUserId: text("temporaryTelegramUserId"),
  temporaryExpiresAt: integer("temporaryExpiresAt", { mode: "timestamp_ms" }),
  secretCodeHash: text("secretCodeHash"),
  secretCodeExpiresAt: integer("secretCodeExpiresAt", { mode: "timestamp_ms" }),
  permanentSecretCodeHash: text("permanentSecretCodeHash"),
  updatedAt: timestampMs("updatedAt"),
});

export const ryzeTelegramSubadmins = sqliteTable("ryze_telegram_subadmins", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  telegramUserId: text("telegramUserId").notNull(),
  displayName: text("displayName").notNull(),
  permission: text("permission", { enum: ["chat_only", "assistant", "operations"] }).notNull(),
  status: text("status", { enum: ["active", "removed"] }).default("active").notNull(),
  version: integer("version").default(1).notNull(),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_telegram_subadmins_owner_tg_active_uq").on(table.userId, table.telegramUserId).where(sql`status = 'active'`),
  index("ryze_telegram_subadmins_owner_status_idx").on(table.userId, table.status, table.updatedAt),
  check("ryze_telegram_subadmins_tg_id_check", sql`(
    (length(${table.telegramUserId}) BETWEEN 1 AND 32 AND substr(${table.telegramUserId}, 1, 1) BETWEEN '1' AND '9' AND ${table.telegramUserId} NOT GLOB '*[^0-9]*')
    OR (length(${table.telegramUserId}) BETWEEN 6 AND 33 AND substr(${table.telegramUserId}, 1, 1) = '@' AND substr(${table.telegramUserId}, 2) NOT GLOB '*[^A-Za-z0-9_]*')
  )`),
  check("ryze_telegram_subadmins_name_check", sql`length(trim(${table.displayName})) BETWEEN 1 AND 80`),
  check("ryze_telegram_subadmins_permission_check", sql`${table.permission} IN ('chat_only', 'assistant', 'operations')`),
  check("ryze_telegram_subadmins_status_check", sql`${table.status} IN ('active', 'removed')`),
]);

export const ryzeTelegramGroups = sqliteTable("ryze_telegram_groups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: text("chatId").notNull(),
  title: text("title").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).default(false).notNull(),
  requireMention: integer("requireMention", { mode: "boolean" }).default(true).notNull(),
  version: integer("version").default(1).notNull(),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_telegram_groups_owner_chat_uq").on(table.userId, table.chatId),
  index("ryze_telegram_groups_owner_enabled_idx").on(table.userId, table.enabled),
  check("ryze_telegram_groups_chat_id_check", sql`length(${table.chatId}) BETWEEN 2 AND 32 AND substr(${table.chatId}, 1, 1) = '-' AND substr(${table.chatId}, 2, 1) BETWEEN '1' AND '9' AND substr(${table.chatId}, 2) NOT GLOB '*[^0-9]*'`),
  check("ryze_telegram_groups_title_check", sql`length(trim(${table.title})) BETWEEN 1 AND 160`),
]);

export const ryzeTelegramLogs = sqliteTable("ryze_telegram_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: integer("accountId").references(() => ryzeTelegramAccounts.id, { onDelete: "set null" }),
  direction: text("direction", { enum: ["incoming", "outgoing", "system"] }).notNull(),
  telegramUserId: text("telegramUserId"),
  chatId: text("chatId"),
  messagePreview: text("messagePreview").notNull(),
  status: text("status").notNull(),
  createdAt: timestampMs("createdAt"),
});

export const ryzeLocalAiModels = sqliteTable("ryze_local_ai_models", {
  modelId: text("modelId").primaryKey(),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  displayName: text("displayName").notNull(),
  modelFamily: text("modelFamily"),
  parameterCount: integer("parameterCount"),
  quantization: text("quantization"),
  sizeBytes: integer("sizeBytes").notNull(),
  contextCapacity: integer("contextCapacity"),
  format: text("format", { enum: ["GGUF"] }).default("GGUF").notNull(),
  modelPath: text("modelPath").notNull(),
  fileSha256: text("fileSha256").notNull(),
  compatibilityStatus: text("compatibilityStatus", { enum: ["unverified", "compatible", "incompatible"] }).default("unverified").notNull(),
  lastCompatibilityRuntimeVersion: text("lastCompatibilityRuntimeVersion"),
  lastCompatibilityRuntimeBinarySha256: text("lastCompatibilityRuntimeBinarySha256"),
  lastCompatibilityCheckedAt: integer("lastCompatibilityCheckedAt", { mode: "timestamp_ms" }),
  knownLimitationsJson: text("knownLimitationsJson").notNull().default("[]"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  uniqueIndex("ryze_local_ai_models_owner_hash_uq").on(table.ownerId, table.fileSha256),
  uniqueIndex("ryze_local_ai_models_model_owner_uq").on(table.modelId, table.ownerId),
  index("ryze_local_ai_models_owner_compat_idx").on(table.ownerId, table.compatibilityStatus, table.updatedAt),
  check("ryze_local_ai_models_display_name_ck", sql`length(trim(${table.displayName})) BETWEEN 1 AND 120`),
  check("ryze_local_ai_models_family_ck", sql`${table.modelFamily} IS NULL OR length(${table.modelFamily}) <= 80`),
  check("ryze_local_ai_models_parameter_count_ck", sql`${table.parameterCount} IS NULL OR ${table.parameterCount} > 0`),
  check("ryze_local_ai_models_quantization_ck", sql`${table.quantization} IS NULL OR length(${table.quantization}) <= 40`),
  check("ryze_local_ai_models_file_size_ck", sql`${table.sizeBytes} > 0`),
  check("ryze_local_ai_models_context_ck", sql`${table.contextCapacity} IS NULL OR ${table.contextCapacity} BETWEEN 1 AND 524288`),
  check("ryze_local_ai_models_format_ck", sql`${table.format} = 'GGUF'`),
  check("ryze_local_ai_models_compatibility_ck", sql`${table.compatibilityStatus} IN ('unverified','compatible','incompatible')`),
  check("ryze_local_ai_models_sha_ck", sql`length(${table.fileSha256}) = 64 AND ${table.fileSha256} NOT GLOB '*[^a-f0-9]*'`),
  check("ryze_local_ai_models_compat_runtime_sha_ck", sql`${table.lastCompatibilityRuntimeBinarySha256} IS NULL OR (length(${table.lastCompatibilityRuntimeBinarySha256}) = 64 AND ${table.lastCompatibilityRuntimeBinarySha256} NOT GLOB '*[^a-f0-9]*')`),
  check("ryze_local_ai_models_limitations_json_ck", sql`json_valid(${table.knownLimitationsJson})`),
]);

export const ryzeLocalAiBenchmarkRuns = sqliteTable("ryze_local_ai_benchmark_runs", {
  benchmarkId: text("benchmarkId").primaryKey(),
  modelId: text("modelId").notNull(),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["RUNNING", "SUCCESS", "FAILED", "CANCELLED"] }).notNull(),
  verified: integer("verified", { mode: "boolean" }).default(false).notNull(),
  modelFileSha256: text("modelFileSha256").notNull(),
  runtimeVersion: text("runtimeVersion").notNull(),
  runtimeBinarySha256: text("runtimeBinarySha256"),
  hardwareJson: text("hardwareJson").notNull(),
  configJson: text("configJson").notNull(),
  metricsJson: text("metricsJson"),
  taskResultsJson: text("taskResultsJson"),
  overallScore: real("overallScore"),
  failureCategory: text("failureCategory"),
  startedAt: integer("startedAt", { mode: "timestamp_ms" }).notNull(),
  completedAt: integer("completedAt", { mode: "timestamp_ms" }),
  createdAt: timestampMs("createdAt"),
}, (table) => [
  index("ryze_local_ai_benchmarks_owner_time_idx").on(table.ownerId, table.startedAt),
  index("ryze_local_ai_benchmarks_owner_model_time_idx").on(table.ownerId, table.modelId, table.startedAt),
  foreignKey({ columns: [table.modelId, table.ownerId], foreignColumns: [ryzeLocalAiModels.modelId, ryzeLocalAiModels.ownerId], name: "ryze_local_ai_benchmarks_model_owner_fk" }).onDelete("cascade"),
  check("ryze_local_ai_benchmarks_status_ck", sql`${table.status} IN ('RUNNING','SUCCESS','FAILED','CANCELLED')`),
  check("ryze_local_ai_benchmarks_verified_ck", sql`${table.verified} IN (0,1)`),
  check("ryze_local_ai_benchmarks_model_sha_ck", sql`length(${table.modelFileSha256}) = 64 AND ${table.modelFileSha256} NOT GLOB '*[^a-f0-9]*'`),
  check("ryze_local_ai_benchmarks_runtime_version_ck", sql`length(trim(${table.runtimeVersion})) BETWEEN 1 AND 120`),
  check("ryze_local_ai_benchmarks_runtime_sha_ck", sql`${table.runtimeBinarySha256} IS NULL OR (length(${table.runtimeBinarySha256}) = 64 AND ${table.runtimeBinarySha256} NOT GLOB '*[^a-f0-9]*')`),
  check("ryze_local_ai_benchmarks_hardware_json_ck", sql`json_valid(${table.hardwareJson})`),
  check("ryze_local_ai_benchmarks_config_json_ck", sql`json_valid(${table.configJson})`),
  check("ryze_local_ai_benchmarks_metrics_json_ck", sql`${table.metricsJson} IS NULL OR json_valid(${table.metricsJson})`),
  check("ryze_local_ai_benchmarks_task_results_json_ck", sql`${table.taskResultsJson} IS NULL OR json_valid(${table.taskResultsJson})`),
  check("ryze_local_ai_benchmarks_score_ck", sql`${table.overallScore} IS NULL OR ${table.overallScore} BETWEEN 0 AND 100`),
]);

export const ryzeLocalAiPreferences = sqliteTable("ryze_local_ai_preferences", {
  ownerId: integer("ownerId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  selectionProfile: text("selectionProfile", { enum: ["BALANCE", "PERFORMANCE", "FAST"] }).default("BALANCE").notNull(),
  providerMode: text("providerMode", { enum: ["AUTO", "FREELLMAPI", "KOBOLDCPP"] }).default("AUTO").notNull(),
  selectedModelId: text("selectedModelId").references(() => ryzeLocalAiModels.modelId, { onDelete: "set null" }),
  automaticSwitchingEnabled: integer("automaticSwitchingEnabled", { mode: "boolean" }).default(false).notNull(),
  fastMinimumQualityScore: real("fastMinimumQualityScore"),
  fastMinimumReliabilityScore: real("fastMinimumReliabilityScore"),
  maxPeakRamMb: real("maxPeakRamMb"),
  maxCpuUtilizationPercent: real("maxCpuUtilizationPercent"),
  scoringWeightsJson: text("scoringWeightsJson").notNull().default('{"quality":0.35,"speed":0.25,"ramEfficiency":0.2,"reliability":0.15,"startup":0.05}'),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  check("ryze_local_ai_preferences_profile_ck", sql`${table.selectionProfile} IN ('BALANCE','PERFORMANCE','FAST')`),
  check("ryze_local_ai_preferences_provider_mode_ck", sql`${table.providerMode} IN ('AUTO','FREELLMAPI','KOBOLDCPP')`),
  check("ryze_local_ai_preferences_automatic_switching_ck", sql`${table.automaticSwitchingEnabled} IN (0,1)`),
  check("ryze_local_ai_preferences_quality_ck", sql`${table.fastMinimumQualityScore} IS NULL OR ${table.fastMinimumQualityScore} BETWEEN 0 AND 100`),
  check("ryze_local_ai_preferences_reliability_ck", sql`${table.fastMinimumReliabilityScore} IS NULL OR ${table.fastMinimumReliabilityScore} BETWEEN 0 AND 1`),
  check("ryze_local_ai_preferences_ram_ck", sql`${table.maxPeakRamMb} IS NULL OR ${table.maxPeakRamMb} > 0`),
  check("ryze_local_ai_preferences_cpu_ck", sql`${table.maxCpuUtilizationPercent} IS NULL OR ${table.maxCpuUtilizationPercent} BETWEEN 0 AND 100`),
  check("ryze_local_ai_preferences_weights_json_ck", sql`json_valid(${table.scoringWeightsJson})`),
  foreignKey({ columns: [table.selectedModelId, table.ownerId], foreignColumns: [ryzeLocalAiModels.modelId, ryzeLocalAiModels.ownerId], name: "ryze_local_ai_preferences_selected_model_owner_fk" }),
]);

export const ryzeLocalAiRouteEvents = sqliteTable("ryze_local_ai_route_events", {
  eventId: text("eventId").primaryKey(),
  ownerId: integer("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  primaryProvider: text("primaryProvider", { enum: ["freellmapi"] }).default("freellmapi").notNull(),
  actualProvider: text("actualProvider", { enum: ["freellmapi", "koboldcpp"] }),
  fallbackReason: text("fallbackReason", { enum: ["primary_unavailable"] }),
  outcome: text("outcome", { enum: ["SUCCESS", "FAILED"] }).notNull(),
  failureCategory: text("failureCategory", { enum: ["unauthorized", "not_configured", "invalid_response", "unavailable", "invalid_prompt", "unknown"] }),
  requestSha256: text("requestSha256").notNull(),
  responseSha256: text("responseSha256"),
  createdAt: timestampMs("createdAt"),
}, (table) => [
  index("ryze_local_ai_route_events_owner_time_idx").on(table.ownerId, table.createdAt),
  check("ryze_local_ai_route_events_provider_ck", sql`${table.primaryProvider} = 'freellmapi' AND (${table.actualProvider} IS NULL OR ${table.actualProvider} IN ('freellmapi','koboldcpp'))`),
  check("ryze_local_ai_route_events_fallback_ck", sql`${table.fallbackReason} IS NULL OR ${table.fallbackReason} = 'primary_unavailable'`),
]);

export const ryzeCapabilitySnapshots = sqliteTable("ryze_capability_snapshots", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  applicationStartedAt: text("applicationStartedAt").notNull(),
  snapshotDigest: text("snapshotDigest").notNull(),
  snapshot: text("snapshot").notNull(),
  createdAt: timestampMs("createdAt"),
}, (table) => [
  index("ryze_capability_snapshots_owner_idx").on(table.userId, table.createdAt),
]);

export const ryzeAutomations = sqliteTable("ryze_automations", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  instruction: text("instruction").notNull(),
  intervalMinutes: integer("intervalMinutes").notNull(),
  status: text("status", { enum: ["active", "paused"] }).notNull().default("active"),
  nextRunAt: integer("nextRunAt", { mode: "timestamp_ms" }).notNull(),
  lastRunAt: integer("lastRunAt", { mode: "timestamp_ms" }),
  lastTaskId: text("lastTaskId"),
  lastSessionId: text("lastSessionId"),
  lastOutcome: text("lastOutcome", { enum: ["completed", "failed"] }),
  runCount: integer("runCount").notNull().default(0),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
}, (table) => [
  index("ryze_automations_due_idx").on(table.status, table.nextRunAt),
]);

export const ryzeSubagents = sqliteTable("ryze_subagents", {
  id: text("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentTaskId: text("parentTaskId"),
  goal: text("goal").notNull(),
  status: text("status", { enum: ["running", "completed", "failed"] }).notNull().default("running"),
  childTaskId: text("childTaskId").notNull(),
  childSessionId: text("childSessionId").notNull(),
  summary: text("summary"),
  createdAt: timestampMs("createdAt"),
  updatedAt: timestampMs("updatedAt"),
  completedAt: integer("completedAt", { mode: "timestamp_ms" }),
}, (table) => [
  index("ryze_subagents_owner_idx").on(table.userId, table.createdAt),
]);

export type User = typeof users.$inferSelect;
