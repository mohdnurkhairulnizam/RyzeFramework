import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, like, lte, ne, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import { readMigrationFiles } from "drizzle-orm/migrator";
import path from "node:path";
import crypto from "node:crypto";
import { ensureResearchRunSchema } from "./governedResearchRuns";
import { ensureExecutableSkillsSchema } from "./governedExecutableSkillStore";
import { nanoid } from "nanoid";
import {
  ryzeFiles,
  ryzeMemory,
  ryzeOpenCodeSessions,
  ryzePlannerOpenCodeSessions,
  ryzePlannerContracts,
  ryzeSessions,
  ryzeSettings,
  ryzeFreeLlmApiProfiles,
  ryzeSkills,
  ryzeTaskLogs,
  ryzeTasks,
  ryzeOwnerContinuations,
  ryzeApprovalRequests,
  ryzeWorkerCommands,
  ryzeWorkerEvents,
  ryzeRecoveryIncidents,
  ryzeWorkers,
  ryzeTelegramAccounts,
  ryzeTelegramAccess,
  ryzeTelegramSubadmins,
  ryzeTelegramLogs,
  ryzeIdentityProfiles,
  ryzeIdentityRevisions,
  ryzeSystemMemory,
  ryzeMemoryProjectionOutbox,
  ryzeSkillRegistryRevisions,
  ryzeSkillRegistryEvents,
  ryzeGovernedActionJournal,
  type User,
  users,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { buildPortableExport } from "./ryzeExport";
import { filterOwnedRecords, requireOwnedRecord } from "./ryzeOwnership";
import {
  PRODUCTION_FILE_RETENTION_POLICY,
  type FileRetentionPolicy,
} from "../shared/fileRetention";
import { ensureStage2SchemaCompatibility } from "./stage2SchemaCompatibility";
import { assertImmutableApprovedFields, assertSkillStatusTransition, assertValidRollbackPointer, assertValidSkillRegistryRevision, redactSkillRegistryRevision, type SkillRegistryRevision, type SkillStatus } from "./skillRegistry";
import { encryptProfileExport, decryptProfileExport, encryptStoredApiKey, maskApiKey, profileView, decryptProfileSecret, validateProfileInput } from "./freeLlmApiProfiles";
import { approvalArgumentKeys, approvalExpiresAt, isApprovalCurrent } from "./approvalRequests";
import { continuationInputDigest, isContinuationExpired, validateContinuationText, type OwnerContinuationKind } from "./ownerContinuation";
import { reconcileRyzePlannerContractsOnStartup, SQLiteRyzePlannerContractStore } from "./ryzePlannerContractStore";
import { reconcileRyzePlannerSubtasksOnStartup } from "./ryzePlannerSubtaskStore";

let _db: ReturnType<typeof drizzle> | null = null;
let _sqlite: Database.Database | null = null;

export async function getDb() {
  if (!_db) {
    mkdirSync(path.dirname(ENV.databasePath), { recursive: true });
    _sqlite = new Database(ENV.databasePath);
    _sqlite.pragma("foreign_keys = ON");
    _sqlite.pragma("journal_mode = WAL");
    _sqlite.pragma("busy_timeout = 5000");
    _db = drizzle(_sqlite);
    const migrationsFolder = path.resolve(process.cwd(), "drizzle/sqlite");
    migrateRyzeDatabase(_db, _sqlite, migrationsFolder);
    // Any persisted PREPARED/DISPATCHED contract is uncertain after restart;
    // interrupt it before routers can observe or resume work. Never replay it.
    reconcileRyzePlannerContractsOnStartup(_sqlite);
    reconcileRyzePlannerSubtasksOnStartup(_sqlite);
    ensureStage2SchemaCompatibility(_sqlite);
    ensureSelfModificationApprovalSchema(_sqlite);
    ensureGovernedActionJournalSchema(_sqlite);
    ensureCapabilitySnapshotSchema(_sqlite);
    ensureTaskLifecycleSchema(_sqlite);
    ensureFileContentHashSchema(_sqlite);
    ensureExternalConsultationSchema(_sqlite);
    ensureResearchRunSchema(_sqlite);
    ensureExecutableSkillsSchema(_sqlite);
    ensureGroupListeningSchema(_sqlite);
  }
  return _db;
}

export async function getSqliteDatabase() {
  await getDb();
  if (!_sqlite) throw new Error("Ryze SQLite database is not initialized.");
  return _sqlite;
}

export function getSqlite() {
  if (!_sqlite) throw new Error("Ryze SQLite database is not initialized.");
  return _sqlite;
}

export function ensureGroupListeningSchema(sqlite: Database.Database) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_group_listening_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chatId TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','active','expired')),
    requestedBy TEXT NOT NULL,
    workerId TEXT NOT NULL,
    senderId TEXT NOT NULL,
    messageId TEXT NOT NULL,
    durationMinutes INTEGER,
    activeUntil INTEGER,
    notifiedAt INTEGER,
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL,
    UNIQUE(userId, chatId)
  );
  CREATE INDEX IF NOT EXISTS ryze_group_listening_expiry_idx ON ryze_group_listening_sessions(status, activeUntil, notifiedAt);`);
}

export function ensureExternalConsultationSchema(sqlite: Database.Database) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_external_consultations (
    consultationId TEXT PRIMARY KEY NOT NULL,
    ownerId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parentTaskId TEXT NOT NULL REFERENCES ryze_tasks(id) ON DELETE CASCADE,
    ownerScope TEXT NOT NULL,
    contractDigest TEXT NOT NULL,
    contract TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running','accepted','stopped','failed','interrupted','uncertain')),
    rounds TEXT NOT NULL,
    acceptedEvidenceDigest TEXT,
    stopReason TEXT,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updatedAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ryze_external_consultations_owner_task_uq ON ryze_external_consultations(ownerId, parentTaskId, consultationId);
  CREATE INDEX IF NOT EXISTS ryze_external_consultations_owner_status_idx ON ryze_external_consultations(ownerId, status, updatedAt);`);
  const columns = sqlite.pragma("table_info('ryze_external_consultations')") as Array<{ name: string }>;
  if (!columns.some(column => column.name === "idempotencyKey")) sqlite.exec("ALTER TABLE ryze_external_consultations ADD COLUMN idempotencyKey TEXT");
  sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS ryze_external_consultations_owner_idempotency_uq ON ryze_external_consultations(ownerId, idempotencyKey) WHERE idempotencyKey IS NOT NULL");
}

export function ensureSelfModificationApprovalSchema(sqlite: Database.Database) {
  const columns = sqlite.pragma("table_info('ryze_settings')") as Array<{ name: string }>;
  if (!columns.some(column => column.name === "selfModificationApprovalCodeHash")) {
    sqlite.exec("ALTER TABLE `ryze_settings` ADD COLUMN `selfModificationApprovalCodeHash` text");
  }
}

export function ensureCapabilitySnapshotSchema(sqlite: Database.Database) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_capability_snapshots (
    id TEXT PRIMARY KEY NOT NULL,
    userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    applicationStartedAt TEXT NOT NULL,
    snapshotDigest TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );
  CREATE INDEX IF NOT EXISTS ryze_capability_snapshots_owner_idx ON ryze_capability_snapshots(userId, createdAt);`);
}

export function ensureGovernedActionJournalSchema(sqlite: Database.Database) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_governed_action_journal (
    id TEXT PRIMARY KEY NOT NULL, jobId TEXT NOT NULL, proposalId TEXT NOT NULL,
    ownerScope TEXT NOT NULL, workspaceId TEXT NOT NULL, sequence INTEGER NOT NULL,
    actionType TEXT NOT NULL, methodKey TEXT NOT NULL, inputDigest TEXT NOT NULL,
    allowedScopeDigest TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('planned','running','succeeded','failed','interrupted','rolled_back')),
    startedAt INTEGER, finishedAt INTEGER, failureCategory TEXT, resultDigest TEXT,
    checkpointId TEXT, retryOrdinal INTEGER NOT NULL DEFAULT 0, evidence TEXT,
    recoveryDecision TEXT CHECK (recoveryDecision IS NULL OR recoveryDecision IN ('rollback_required','retry_allowed','new_proposal_required','no_action')),
    recoveryAt INTEGER,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000), UNIQUE(jobId, sequence)
  );
  CREATE INDEX IF NOT EXISTS ryze_governed_action_owner_idx ON ryze_governed_action_journal(ownerScope, createdAt);
  CREATE INDEX IF NOT EXISTS ryze_governed_action_recovery_idx ON ryze_governed_action_journal(ownerScope, status, createdAt);
  CREATE TRIGGER IF NOT EXISTS ryze_governed_action_no_delete BEFORE DELETE ON ryze_governed_action_journal BEGIN SELECT RAISE(ABORT, 'governed action journal is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS ryze_governed_action_status_guard BEFORE UPDATE OF status ON ryze_governed_action_journal
    WHEN NOT ((OLD.status='planned' AND NEW.status IN ('running','failed','interrupted')) OR
      (OLD.status='running' AND NEW.status IN ('succeeded','failed','interrupted')) OR
      (OLD.status IN ('succeeded','failed','interrupted') AND NEW.status='rolled_back') OR OLD.status=NEW.status)
    BEGIN SELECT RAISE(ABORT, 'invalid governed action journal transition'); END;`);
  const columns = sqlite.pragma("table_info('ryze_governed_action_journal')") as Array<{ name: string }>;
  if (!columns.some(column => column.name === "recoveryDecision")) sqlite.exec("ALTER TABLE ryze_governed_action_journal ADD COLUMN recoveryDecision TEXT");
  if (!columns.some(column => column.name === "recoveryAt")) sqlite.exec("ALTER TABLE ryze_governed_action_journal ADD COLUMN recoveryAt INTEGER");
}

export function ensureTaskLifecycleSchema(sqlite: Database.Database) {
  const columns = sqlite.pragma("table_info('ryze_tasks')") as Array<{ name: string }>;
  const additions: Array<[string, string]> = [
    ["lifecycleState", "TEXT NOT NULL DEFAULT 'RECEIVED'"], ["acceptanceCriteria", "TEXT"],
    ["executionEvidence", "TEXT"], ["nextAction", "TEXT"], ["stopReason", "TEXT"],
    ["responseCompletedAt", "INTEGER"], ["actionCompletedAt", "INTEGER"], ["taskCompletedAt", "INTEGER"],
  ];
  for (const [name, definition] of additions) {
    if (!columns.some(column => column.name === name)) sqlite.exec(`ALTER TABLE ryze_tasks ADD COLUMN \`${name}\` ${definition}`);
  }
}

/** Migration 0029: persist the verified SHA-256 of each stored file (used by exact-file delivery acknowledgement). */
export function ensureFileContentHashSchema(sqlite: Database.Database) {
  const columns = sqlite.pragma("table_info('ryze_files')") as Array<{ name: string }>;
  if (!columns.some(column => column.name === "contentHash")) sqlite.exec("ALTER TABLE `ryze_files` ADD COLUMN `contentHash` text");
}

export function migrateRyzeDatabase(db: ReturnType<typeof drizzle>, sqlite: Database.Database, migrationsFolder: string) {
  const migrations = readMigrationFiles({ migrationsFolder });
  const journal = JSON.parse(readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as {
    entries: Array<{ tag: string; when: number }>;
  };
  const index = journal.entries.findIndex((entry) => entry.tag === "0021_telegram_group_sessions");
  const migration = journal.entries[index];
  if (!migration) throw new Error("Telegram group-session migration metadata is incomplete.");
  const migrationIndex = migrations.findIndex((entry) => entry.folderMillis === migration.when);
  if (migrationIndex < 0) throw new Error("Telegram group-session migration SQL is missing from the migration sequence.");

  runRyzeMigrations(db, migrations.slice(0, migrationIndex), migrationsFolder);
  ensureTelegramGroupSessionSchema(sqlite);
  runRyzeMigrations(db, migrations.slice(migrationIndex), migrationsFolder);
}

export function runRyzeMigrations(db: ReturnType<typeof drizzle>, migrations: ReturnType<typeof readMigrationFiles>, migrationsFolder: string) {
  const runner = db as unknown as {
    dialect: { migrate: (items: ReturnType<typeof readMigrationFiles>, session: unknown, config: { migrationsFolder: string }) => void };
    session: unknown;
  };
  runner.dialect.migrate(migrations, runner.session, { migrationsFolder });
}

export function ensureTelegramGroupSessionSchema(sqlite: Database.Database) {
  const sessionsTable = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ryze_sessions'").get();
  if (!sessionsTable) throw new Error("The ryze_sessions table is missing after prior migrations.");
  const columns = sqlite.pragma("table_info('ryze_sessions')") as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "telegramGroupChatId")) {
    sqlite.exec("ALTER TABLE `ryze_sessions` ADD COLUMN `telegramGroupChatId` text");
  }
  const createIndex = "CREATE UNIQUE INDEX IF NOT EXISTS `ryze_sessions_telegram_group_uq` ON `ryze_sessions` (`userId`,`telegramGroupChatId`) WHERE `telegramGroupChatId` IS NOT NULL";
  const normalizeSql = (value: string) => value.toLowerCase().replace(/[\s`\"\[\]]/g, "");
  const expectedIndexSql = normalizeSql(createIndex.replace(" IF NOT EXISTS", ""));
  sqlite.exec(createIndex);
  const indexRow = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'ryze_sessions_telegram_group_uq'").get() as { sql: string } | undefined;
  if (!indexRow?.sql || normalizeSql(indexRow.sql) !== expectedIndexSql) {
    sqlite.transaction(() => {
      sqlite.exec("DROP INDEX IF EXISTS `ryze_sessions_telegram_group_uq`");
      sqlite.exec(createIndex);
    })();
  }
  const repairedIndex = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'ryze_sessions_telegram_group_uq'").get() as { sql: string } | undefined;
  if (!repairedIndex?.sql || normalizeSql(repairedIndex.sql) !== expectedIndexSql) {
    throw new Error("The Telegram group-session index could not be repaired to the required owner/group scope.");
  }
}

export async function closeDb() {
  _sqlite?.close();
  _sqlite = null;
  _db = null;
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database is unavailable.");
  return db;
}

export async function upsertUser(user: typeof users.$inferInsert): Promise<void> {
  const db = await requireDb();
  await db.insert(users).values({
    ...user,
    role: user.role ?? (user.openId === ENV.ownerOpenId ? "admin" : "user"),
    lastSignedIn: new Date(),
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: users.openId,
    set: {
      name: user.name ?? null,
      email: user.email ?? null,
      loginMethod: user.loginMethod ?? null,
      lastSignedIn: new Date(),
      updatedAt: new Date(),
    },
  });
}

export async function getUserByOpenId(openId: string) {
  const db = await requireDb();
  const rows = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return rows[0];
}

export async function ensureLocalOwner() {
  await upsertUser({
    openId: ENV.localOwnerOpenId,
    name: ENV.localOwnerName,
    loginMethod: "local-password",
    role: "admin",
  });
  const owner = await getUserByOpenId(ENV.localOwnerOpenId);
  if (!owner) throw new Error("Could not initialize the local owner account.");
  await ensureSettings(owner.id);
  return owner;
}

export async function ensureSettings(userId: number) {
  const db = await requireDb();
  await db.insert(ryzeSettings).values({ userId }).onConflictDoUpdate({ target: ryzeSettings.userId, set: { updatedAt: new Date() } });
  const rows = await db.select().from(ryzeSettings).where(eq(ryzeSettings.userId, userId)).limit(1);
  return rows[0]!;
}

type PlannerApprovalBinding = {
  contractId: string;
  ownerId: number;
  taskId: string;
  sessionId: string;
  contractDigest: string;
  status: string;
};

type ApprovalRequestRow = typeof ryzeApprovalRequests.$inferSelect;

function approvalPlannerIdentityFilters(binding: PlannerApprovalBinding | null) {
  return binding
    ? [
      eq(ryzeApprovalRequests.plannerContractId, binding.contractId),
      eq(ryzeApprovalRequests.plannerTaskId, binding.taskId),
      eq(ryzeApprovalRequests.plannerContractDigest, binding.contractDigest),
    ]
    : [
      isNull(ryzeApprovalRequests.plannerContractId),
      isNull(ryzeApprovalRequests.plannerTaskId),
      isNull(ryzeApprovalRequests.plannerContractDigest),
    ];
}

function hasPlannerApprovalIdentity(row: ApprovalRequestRow) {
  return row.plannerContractId !== null || row.plannerTaskId !== null || row.plannerContractDigest !== null;
}

async function isCurrentPlannerApprovalIdentity(row: ApprovalRequestRow) {
  const values = [row.plannerContractId, row.plannerTaskId, row.plannerContractDigest];
  if (values.every(value => value === null)) return true;
  if (values.some(value => value === null)) return false;
  try {
    const binding = await getPlannerOpenCodeSessionBinding(row.userId, row.sessionId);
    return Boolean(binding
      && binding.status === "DISPATCHED"
      && binding.contractId === row.plannerContractId
      && binding.taskId === row.plannerTaskId
      && binding.contractDigest === row.plannerContractDigest);
  } catch {
    return false;
  }
}

function plannerApprovalStillDispatched() {
  return sql`(EXISTS (
    SELECT 1
    FROM ryze_planner_opencode_sessions AS planner_session
    JOIN ryze_planner_contracts AS planner_contract ON planner_contract.contractId = planner_session.contractId
    WHERE planner_session.contractId = ${ryzeApprovalRequests.plannerContractId}
      AND planner_session.ownerId = ${ryzeApprovalRequests.userId}
      AND planner_session.openCodeSessionId = ${ryzeApprovalRequests.sessionId}
      AND planner_session.ryzeSessionId = planner_contract.sessionId
      AND planner_contract.ownerId = ${ryzeApprovalRequests.userId}
      AND planner_contract.taskId = ${ryzeApprovalRequests.plannerTaskId}
      AND planner_contract.contractDigest = ${ryzeApprovalRequests.plannerContractDigest}
      AND planner_contract.status = 'DISPATCHED'
  ) OR EXISTS (
    SELECT 1
    FROM ryze_planner_subtask_runs AS planner_subtask
    JOIN ryze_planner_contracts AS planner_contract ON planner_contract.contractId = planner_subtask.contractId
    WHERE planner_subtask.contractId = ${ryzeApprovalRequests.plannerContractId}
      AND planner_subtask.ownerId = ${ryzeApprovalRequests.userId}
      AND planner_subtask.openCodeSessionId = ${ryzeApprovalRequests.sessionId}
      AND planner_subtask.ryzeSessionId = planner_contract.sessionId
      AND planner_contract.ownerId = ${ryzeApprovalRequests.userId}
      AND planner_contract.taskId = ${ryzeApprovalRequests.plannerTaskId}
      AND planner_contract.contractDigest = ${ryzeApprovalRequests.plannerContractDigest}
      AND planner_contract.status = 'DISPATCHED'
      AND planner_subtask.status IN ('PLANNED','RUNNING')
  ))`;
}

async function expireStalePlannerApprovalRequests(userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeApprovalRequests).where(and(
    eq(ryzeApprovalRequests.userId, userId),
    inArray(ryzeApprovalRequests.status, ["pending", "approved"]),
    or(isNotNull(ryzeApprovalRequests.plannerContractId), isNotNull(ryzeApprovalRequests.plannerTaskId), isNotNull(ryzeApprovalRequests.plannerContractDigest)),
  ));
  for (const row of rows) {
    if (await isCurrentPlannerApprovalIdentity(row)) continue;
    await db.update(ryzeApprovalRequests).set({ status: "expired" }).where(and(
      eq(ryzeApprovalRequests.id, row.id),
      eq(ryzeApprovalRequests.userId, userId),
      inArray(ryzeApprovalRequests.status, ["pending", "approved"]),
    ));
  }
}

export async function createApprovalRequest(input: {
  userId: number;
  sessionId: string;
  toolName: string;
  risk: string;
  inputDigest: string;
  input: unknown;
}) {
  const db = await requireDb();
  const plannerBinding = await getPlannerOpenCodeSessionBinding(input.userId, input.sessionId);
  if (plannerBinding && plannerBinding.status !== "DISPATCHED") throw new Error("Planner-bound approval requires the current server-bound contract to be dispatched.");
  const plannerIdentity = approvalPlannerIdentityFilters(plannerBinding);
  const now = new Date();
  await db.update(ryzeApprovalRequests).set({ status: "expired" }).where(and(
    eq(ryzeApprovalRequests.userId, input.userId),
    eq(ryzeApprovalRequests.sessionId, input.sessionId),
    eq(ryzeApprovalRequests.toolName, input.toolName),
    eq(ryzeApprovalRequests.inputDigest, input.inputDigest),
    ...plannerIdentity,
    eq(ryzeApprovalRequests.status, "pending"),
    lte(ryzeApprovalRequests.expiresAt, now),
  ));
  const [existing] = await db.select().from(ryzeApprovalRequests).where(and(
    eq(ryzeApprovalRequests.userId, input.userId),
    eq(ryzeApprovalRequests.sessionId, input.sessionId),
    eq(ryzeApprovalRequests.toolName, input.toolName),
    eq(ryzeApprovalRequests.inputDigest, input.inputDigest),
    ...plannerIdentity,
    eq(ryzeApprovalRequests.status, "pending"),
    gt(ryzeApprovalRequests.expiresAt, now),
  )).orderBy(desc(ryzeApprovalRequests.requestedAt)).limit(1);
  if (existing) return existing;
  const id = `approval_${nanoid(16)}`;
  const [row] = await db.insert(ryzeApprovalRequests).values({
    id,
    userId: input.userId,
    sessionId: input.sessionId,
    plannerContractId: plannerBinding?.contractId ?? null,
    plannerTaskId: plannerBinding?.taskId ?? null,
    plannerContractDigest: plannerBinding?.contractDigest ?? null,
    toolName: input.toolName,
    risk: input.risk,
    inputDigest: input.inputDigest,
    argumentKeys: JSON.stringify(approvalArgumentKeys(input.input)),
    expiresAt: approvalExpiresAt(now),
  }).returning();
  return row!;
}

export async function listPendingApprovalRequests(userId: number) {
  const db = await requireDb();
  const now = new Date();
  await expireStalePlannerApprovalRequests(userId);
  await db.update(ryzeApprovalRequests).set({ status: "expired" }).where(and(eq(ryzeApprovalRequests.userId, userId), eq(ryzeApprovalRequests.status, "pending"), lte(ryzeApprovalRequests.expiresAt, now)));
  const rows = await db.select().from(ryzeApprovalRequests)
    .where(and(eq(ryzeApprovalRequests.userId, userId), eq(ryzeApprovalRequests.status, "pending"), gt(ryzeApprovalRequests.expiresAt, now)))
    .orderBy(desc(ryzeApprovalRequests.requestedAt));
  return rows.map(row => ({ ...row, argumentKeys: JSON.parse(row.argumentKeys) as string[] }));
}

export async function resolveApprovalRequest(userId: number, id: string, status: "approved" | "denied", resolutionRef: string) {
  const db = await requireDb();
  const now = new Date();
  await expireStalePlannerApprovalRequests(userId);
  await db.update(ryzeApprovalRequests).set({ status: "expired" }).where(and(eq(ryzeApprovalRequests.id, id), eq(ryzeApprovalRequests.userId, userId), eq(ryzeApprovalRequests.status, "pending"), lte(ryzeApprovalRequests.expiresAt, now)));
  const [request] = await db.select().from(ryzeApprovalRequests).where(and(eq(ryzeApprovalRequests.id, id), eq(ryzeApprovalRequests.userId, userId))).limit(1);
  if (!request || !await isCurrentPlannerApprovalIdentity(request)) return false;
  const plannerIdentityIsCurrent = hasPlannerApprovalIdentity(request) ? plannerApprovalStillDispatched() : undefined;
  const result = await db.update(ryzeApprovalRequests).set({ status, resolvedAt: new Date(), resolutionRef })
    .where(and(eq(ryzeApprovalRequests.id, id), eq(ryzeApprovalRequests.userId, userId), eq(ryzeApprovalRequests.status, "pending"), gt(ryzeApprovalRequests.expiresAt, now), ...(plannerIdentityIsCurrent ? [plannerIdentityIsCurrent] : [])));
  if (result.changes === 0 && hasPlannerApprovalIdentity(request)) await expireStalePlannerApprovalRequests(userId);
  return result.changes > 0;
}

export async function consumeApprovedApprovalRequest(input: { userId: number; sessionId: string; toolName: string; inputDigest: string }) {
  const db = await requireDb();
  const plannerBinding = await getPlannerOpenCodeSessionBinding(input.userId, input.sessionId);
  const plannerIdentity = approvalPlannerIdentityFilters(plannerBinding);
  const now = new Date();
  await expireStalePlannerApprovalRequests(input.userId);
  await db.update(ryzeApprovalRequests).set({ status: "expired" }).where(and(
    eq(ryzeApprovalRequests.userId, input.userId), eq(ryzeApprovalRequests.sessionId, input.sessionId),
    eq(ryzeApprovalRequests.toolName, input.toolName), eq(ryzeApprovalRequests.inputDigest, input.inputDigest),
    ...plannerIdentity,
    eq(ryzeApprovalRequests.status, "approved"), lte(ryzeApprovalRequests.expiresAt, now),
  ));
  const [row] = await db.select().from(ryzeApprovalRequests).where(and(
    eq(ryzeApprovalRequests.userId, input.userId),
    eq(ryzeApprovalRequests.sessionId, input.sessionId),
    eq(ryzeApprovalRequests.toolName, input.toolName),
    eq(ryzeApprovalRequests.inputDigest, input.inputDigest),
    ...plannerIdentity,
    eq(ryzeApprovalRequests.status, "approved"),
    gt(ryzeApprovalRequests.expiresAt, now),
  )).orderBy(desc(ryzeApprovalRequests.resolvedAt)).limit(1);
  if (!row || !isApprovalCurrent(row.expiresAt, now)) return null;
  if (!await isCurrentPlannerApprovalIdentity(row)) {
    await db.update(ryzeApprovalRequests).set({ status: "expired" }).where(and(eq(ryzeApprovalRequests.id, row.id), eq(ryzeApprovalRequests.status, "approved")));
    return null;
  }
  const plannerIdentityIsCurrent = hasPlannerApprovalIdentity(row) ? plannerApprovalStillDispatched() : undefined;
  const result = await db.update(ryzeApprovalRequests).set({ status: "consumed" }).where(and(
    eq(ryzeApprovalRequests.id, row.id),
    eq(ryzeApprovalRequests.userId, input.userId),
    eq(ryzeApprovalRequests.sessionId, input.sessionId),
    eq(ryzeApprovalRequests.toolName, input.toolName),
    eq(ryzeApprovalRequests.inputDigest, input.inputDigest),
    ...plannerIdentity,
    eq(ryzeApprovalRequests.status, "approved"),
    gt(ryzeApprovalRequests.expiresAt, now),
    ...(plannerIdentityIsCurrent ? [plannerIdentityIsCurrent] : []),
  ));
  if (result.changes === 0 && hasPlannerApprovalIdentity(row)) await expireStalePlannerApprovalRequests(input.userId);
  return result.changes > 0 ? row : null;
}

export async function listFreeLlmApiProfiles(userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeFreeLlmApiProfiles).where(eq(ryzeFreeLlmApiProfiles.userId, userId)).orderBy(asc(ryzeFreeLlmApiProfiles.createdAt));
  return rows.map(profileView);
}

export async function saveFreeLlmApiProfile(userId: number, input: { id?: string; label: string; baseUrl: string; model: string; apiKey: string; selected?: boolean }) {
  const db = await requireDb();
  const normalized = validateProfileInput(input);
  const id = input.id ?? `freellmapi_${nanoid(16)}`;
  const values = { id, userId, label: normalized.label, baseUrl: normalized.baseUrl, model: normalized.model, encryptedApiKey: encryptStoredApiKey(normalized.apiKey), apiKeyMask: maskApiKey(normalized.apiKey), selected: Boolean(input.selected), updatedAt: new Date() };
  db.transaction(tx => {
    if (input.selected) tx.update(ryzeFreeLlmApiProfiles).set({ selected: false, updatedAt: new Date() }).where(eq(ryzeFreeLlmApiProfiles.userId, userId)).run();
    tx.insert(ryzeFreeLlmApiProfiles).values({ ...values, createdAt: new Date() }).onConflictDoUpdate({ target: ryzeFreeLlmApiProfiles.id, set: { label: values.label, baseUrl: values.baseUrl, model: values.model, encryptedApiKey: values.encryptedApiKey, apiKeyMask: values.apiKeyMask, selected: values.selected, updatedAt: values.updatedAt } }).run();
  });
  const [row] = await db.select().from(ryzeFreeLlmApiProfiles).where(and(eq(ryzeFreeLlmApiProfiles.userId, userId), eq(ryzeFreeLlmApiProfiles.id, id))).limit(1);
  return row ? profileView(row) : null;
}

export async function selectFreeLlmApiProfile(userId: number, id: string) {
  const db = await requireDb();
  const [row] = await db.select().from(ryzeFreeLlmApiProfiles).where(and(eq(ryzeFreeLlmApiProfiles.userId, userId), eq(ryzeFreeLlmApiProfiles.id, id))).limit(1);
  if (!row) throw new Error("FreeLLMAPI profile not found.");
  db.transaction(tx => {
    tx.update(ryzeFreeLlmApiProfiles).set({ selected: false, updatedAt: new Date() }).where(eq(ryzeFreeLlmApiProfiles.userId, userId)).run();
    tx.update(ryzeFreeLlmApiProfiles).set({ selected: true, updatedAt: new Date() }).where(and(eq(ryzeFreeLlmApiProfiles.userId, userId), eq(ryzeFreeLlmApiProfiles.id, id))).run();
  });
  return { ...profileView(row), apiKey: decryptProfileSecret(row.encryptedApiKey) };
}

export async function deleteFreeLlmApiProfile(userId: number, id: string) {
  const db = await requireDb();
  const result = await db.delete(ryzeFreeLlmApiProfiles).where(and(eq(ryzeFreeLlmApiProfiles.userId, userId), eq(ryzeFreeLlmApiProfiles.id, id)));
  return result.changes > 0;
}

export async function exportFreeLlmApiProfiles(userId: number, passphrase: string) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeFreeLlmApiProfiles).where(eq(ryzeFreeLlmApiProfiles.userId, userId));
  return encryptProfileExport(rows, passphrase);
}

export async function importFreeLlmApiProfiles(userId: number, serialized: string, passphrase: string) {
  const payload = decryptProfileExport(serialized, passphrase);
  let imported = 0;
  for (const profile of payload.profiles) {
    if (!profile || typeof profile.label !== "string" || typeof profile.baseUrl !== "string" || typeof profile.model !== "string" || typeof profile.apiKey !== "string" || profile.apiKey.length < 8) throw new Error("The export contains an invalid provider profile.");
    await saveFreeLlmApiProfile(userId, { label: profile.label, baseUrl: profile.baseUrl, model: profile.model, apiKey: profile.apiKey, selected: Boolean(profile.selected) });
    imported++;
  }
  return { imported, profiles: await listFreeLlmApiProfiles(userId) };
}

function hashTelegramCode(code: string) {
  return crypto.createHash("sha256").update(code).digest("hex");
}

function safeTelegramEqual(left: string, right: string) {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isTemporaryAuthorizationActive(expiresAt: Date | null | undefined, now = Date.now()) {
  return Boolean(expiresAt && expiresAt.getTime() > now);
}

export async function getTelegramControl(userId: number) {
  const db = await requireDb();
  await db.insert(ryzeTelegramAccess).values({ userId }).onConflictDoNothing();
  const [account] = await db.select().from(ryzeTelegramAccounts).where(eq(ryzeTelegramAccounts.userId, userId)).limit(1);
  const [access] = await db.select().from(ryzeTelegramAccess).where(eq(ryzeTelegramAccess.userId, userId)).limit(1);
  const subadmins = await db.select().from(ryzeTelegramSubadmins)
    .where(and(eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.status, "active")))
    .orderBy(asc(ryzeTelegramSubadmins.createdAt));
  const logs = await db.select().from(ryzeTelegramLogs).where(eq(ryzeTelegramLogs.userId, userId)).orderBy(desc(ryzeTelegramLogs.createdAt)).limit(100);
  return { account: account ?? null, access: access ?? null, subadmins, logs };
}

export async function saveTelegramAccount(userId: number, input: { label: string; phoneMasked: string; telegramUserId?: string; status?: "configured" | "authorized" | "paused" | "removed" }) {
  const db = await requireDb();
  const existing = await db.select({ id: ryzeTelegramAccounts.id }).from(ryzeTelegramAccounts).where(eq(ryzeTelegramAccounts.userId, userId)).limit(1);
  if (existing[0]) await db.update(ryzeTelegramAccounts).set({ ...input, updatedAt: new Date() }).where(and(eq(ryzeTelegramAccounts.id, existing[0].id), eq(ryzeTelegramAccounts.userId, userId)));
  else await db.insert(ryzeTelegramAccounts).values({ userId, label: input.label, phoneMasked: input.phoneMasked, telegramUserId: input.telegramUserId ?? null, status: input.status ?? "configured" });
  const [account] = await db.select().from(ryzeTelegramAccounts).where(eq(ryzeTelegramAccounts.userId, userId)).limit(1);
  return account!;
}

export async function removeTelegramAccount(userId: number) {
  const db = await requireDb();
  await db.update(ryzeTelegramAccounts).set({ status: "removed", updatedAt: new Date() }).where(eq(ryzeTelegramAccounts.userId, userId));
  await db.update(ryzeTelegramAccess).set({ temporaryTelegramUserId: null, temporaryExpiresAt: null, secretCodeHash: null, secretCodeExpiresAt: null, permanentSecretCodeHash: null, updatedAt: new Date() }).where(eq(ryzeTelegramAccess.userId, userId));
  return getTelegramControl(userId);
}

export async function setTelegramAdminIdentity(userId: number, identity: string) {
  const db = await requireDb();
  const normalized = identity.trim();
  if (/^[1-9]\d{0,31}$/.test(normalized)) {
    const [collision] = await db.select({ id: ryzeTelegramSubadmins.id }).from(ryzeTelegramSubadmins)
      .where(and(eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.telegramUserId, normalized), eq(ryzeTelegramSubadmins.status, "active"))).limit(1);
    if (collision) throw new Error("The permanent admin identity cannot also be a sub-admin.");
  }
  const values = normalized.startsWith("@") ? { adminTelegramUserId: null, adminTelegramUsername: normalized.slice(1).toLowerCase() } : { adminTelegramUserId: normalized, adminTelegramUsername: null };
  await db.insert(ryzeTelegramAccess).values({ userId, ...values }).onConflictDoUpdate({ target: ryzeTelegramAccess.userId, set: { ...values, updatedAt: new Date() } });
  return getTelegramControl(userId);
}

export type TelegramSubadminPermission = "chat_only" | "assistant" | "operations";

function normalizeTelegramSubadminIdentity(identity: string) {
  const value = identity.trim();
  if (/^[1-9]\d{0,31}$/.test(value)) return value;
  if (/^@[A-Za-z0-9_]{5,32}$/.test(value)) return `@${value.slice(1).toLowerCase()}`;
  throw new Error("Sub-admin identity must be a positive numeric Telegram user ID or a valid @username.");
}

export async function saveTelegramSubadmin(userId: number, input: { telegramUserId: string; displayName: string; permission: TelegramSubadminPermission }) {
  const db = await requireDb();
  const telegramUserId = normalizeTelegramSubadminIdentity(input.telegramUserId);
  const displayName = input.displayName.trim();
  if (!displayName || displayName.length > 80 || /[\u0000-\u001f\u007f]/.test(displayName)) throw new Error("Sub-admin name must contain 1–80 printable characters.");
  if (!["chat_only", "assistant", "operations"].includes(input.permission)) throw new Error("Sub-admin permission level is invalid.");

  const [access] = await db.select().from(ryzeTelegramAccess).where(eq(ryzeTelegramAccess.userId, userId)).limit(1);
  if ((/^\d/.test(telegramUserId) && access?.adminTelegramUserId === telegramUserId)
      || (telegramUserId.startsWith("@") && access?.adminTelegramUsername === telegramUserId.slice(1))) {
    throw new Error("The permanent admin identity cannot also be a sub-admin.");
  }
  const [existing] = await db.select().from(ryzeTelegramSubadmins)
    .where(and(eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.telegramUserId, telegramUserId), eq(ryzeTelegramSubadmins.status, "active"))).limit(1);

  let version: number;
  if (existing) {
    const changed = existing.displayName !== displayName || existing.permission !== input.permission;
    version = existing.version + (changed ? 1 : 0);
    if (changed) {
      const result = await db.update(ryzeTelegramSubadmins).set({ displayName, permission: input.permission, version, updatedAt: new Date() })
        .where(and(eq(ryzeTelegramSubadmins.id, existing.id), eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.status, "active"), eq(ryzeTelegramSubadmins.version, existing.version)));
      if (!result.changes) throw new Error("That Telegram ID changed concurrently; refresh the list and retry.");
    }
    await addTelegramLog(userId, { direction: "system", telegramUserId, messagePreview: `Sub-admin ${changed ? "updated" : "confirmed"} (role: ${input.permission}, version: ${version}).`, status: `subadmin-updated:v${version}` });
  } else {
    const [removed] = await db.select().from(ryzeTelegramSubadmins)
      .where(and(eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.telegramUserId, telegramUserId), eq(ryzeTelegramSubadmins.status, "removed")))
      .orderBy(desc(ryzeTelegramSubadmins.updatedAt)).limit(1);
    const active = await db.select({ id: ryzeTelegramSubadmins.id }).from(ryzeTelegramSubadmins)
      .where(and(eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.status, "active"))).limit(50);
    if (active.length >= 50) throw new Error("This owner already has the maximum of 50 active sub-admins.");
    if (removed) {
      version = removed.version + 1;
      const result = await db.update(ryzeTelegramSubadmins).set({ displayName, permission: input.permission, version, status: "active", updatedAt: new Date() })
        .where(and(eq(ryzeTelegramSubadmins.id, removed.id), eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.status, "removed"), eq(ryzeTelegramSubadmins.version, removed.version)));
      if (!result.changes) throw new Error("That Telegram ID changed concurrently; refresh the list and retry.");
      await addTelegramLog(userId, { direction: "system", telegramUserId, messagePreview: `Sub-admin re-added (role: ${input.permission}, version: ${version}). Previous sessions remain inaccessible.`, status: `subadmin-readded:v${version}` });
    } else {
      version = 1;
      try {
        await db.insert(ryzeTelegramSubadmins).values({ userId, telegramUserId, displayName, permission: input.permission, version, status: "active" });
      } catch (error) {
        const [concurrent] = await db.select({ id: ryzeTelegramSubadmins.id }).from(ryzeTelegramSubadmins)
          .where(and(eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.telegramUserId, telegramUserId), eq(ryzeTelegramSubadmins.status, "active"))).limit(1);
        if (concurrent) throw new Error("That Telegram ID was added concurrently; refresh the list and edit its entry.");
        throw error;
      }
      await addTelegramLog(userId, { direction: "system", telegramUserId, messagePreview: `Sub-admin added (role: ${input.permission}, version: 1).`, status: "subadmin-added:v1" });
    }
  }
  return getTelegramControl(userId);
}

export async function removeTelegramSubadmin(userId: number, telegramUserId: string) {
  const db = await requireDb();
  telegramUserId = normalizeTelegramSubadminIdentity(telegramUserId);
  const [access] = await db.select().from(ryzeTelegramAccess).where(eq(ryzeTelegramAccess.userId, userId)).limit(1);
  if ((/^\d/.test(telegramUserId) && access?.adminTelegramUserId === telegramUserId)
      || (telegramUserId.startsWith("@") && access?.adminTelegramUsername === telegramUserId.slice(1))) {
    throw new Error("The permanent admin identity cannot be removed as a sub-admin.");
  }
  const [existing] = await db.select().from(ryzeTelegramSubadmins)
    .where(and(eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.telegramUserId, telegramUserId), eq(ryzeTelegramSubadmins.status, "active"))).limit(1);
  if (!existing) throw new Error("Active sub-admin was not found.");
  const version = existing.version + 1;
  const result = await db.update(ryzeTelegramSubadmins).set({ status: "removed", version, updatedAt: new Date() })
    .where(and(eq(ryzeTelegramSubadmins.id, existing.id), eq(ryzeTelegramSubadmins.userId, userId), eq(ryzeTelegramSubadmins.status, "active"), eq(ryzeTelegramSubadmins.version, existing.version)));
  if (!result.changes) throw new Error("That Telegram ID changed concurrently; refresh the list and retry.");
  await addTelegramLog(userId, { direction: "system", telegramUserId, messagePreview: `Sub-admin removed (version: ${version}).`, status: `subadmin-removed:v${version}` });
  return getTelegramControl(userId);
}

export async function setTelegramPermanentCode(userId: number, code: string) {
  const db = await requireDb();
  await db.insert(ryzeTelegramAccess).values({ userId, permanentSecretCodeHash: hashTelegramCode(code.trim()) }).onConflictDoUpdate({ target: ryzeTelegramAccess.userId, set: { permanentSecretCodeHash: hashTelegramCode(code.trim()), updatedAt: new Date() } });
  await addTelegramLog(userId, { direction: "system", messagePreview: "Permanent Telegram recovery code changed.", status: "recovery-code-updated" });
  return getTelegramControl(userId);
}

export async function issueTelegramSecretCode(userId: number) {
  const db = await requireDb();
  const code = crypto.randomBytes(6).toString("hex").toUpperCase();
  const expires = new Date(Date.now() + 15 * 60 * 1000);
  await db.insert(ryzeTelegramAccess).values({ userId, secretCodeHash: hashTelegramCode(code), secretCodeExpiresAt: expires }).onConflictDoUpdate({ target: ryzeTelegramAccess.userId, set: { secretCodeHash: hashTelegramCode(code), secretCodeExpiresAt: expires, updatedAt: new Date() } });
  await addTelegramLog(userId, { direction: "system", messagePreview: "Temporary Telegram authorization code generated.", status: "code-issued" });
  return { code, expiresAt: expires };
}

export async function authorizeTelegramSender(userId: number, telegramUserId: string, codeText: string) {
  const db = await requireDb();
  const [access] = await db.select().from(ryzeTelegramAccess).where(eq(ryzeTelegramAccess.userId, userId)).limit(1);
  const suppliedHash = hashTelegramCode(codeText.trim());
  const valid = Boolean(
    (access?.secretCodeHash && access.secretCodeExpiresAt && access.secretCodeExpiresAt.getTime() > Date.now() && safeTelegramEqual(suppliedHash, access.secretCodeHash)) ||
    (access?.permanentSecretCodeHash && safeTelegramEqual(suppliedHash, access.permanentSecretCodeHash))
  );
  if (!valid) return false;
  const expires = new Date(Date.now() + 60 * 60 * 1000);
  await db.update(ryzeTelegramAccess).set({ temporaryTelegramUserId: telegramUserId, temporaryExpiresAt: expires, secretCodeHash: null, secretCodeExpiresAt: null, updatedAt: new Date() }).where(eq(ryzeTelegramAccess.userId, userId));
  await addTelegramLog(userId, { direction: "system", telegramUserId, messagePreview: "Temporary Telegram sender authorization accepted.", status: "temporary-authorized" });
  return true;
}

export async function isTelegramAuthorizationCode(userId: number, codeText: string) {
  const db = await requireDb();
  const [access] = await db.select({
    secretCodeHash: ryzeTelegramAccess.secretCodeHash,
    secretCodeExpiresAt: ryzeTelegramAccess.secretCodeExpiresAt,
    permanentSecretCodeHash: ryzeTelegramAccess.permanentSecretCodeHash,
  }).from(ryzeTelegramAccess).where(eq(ryzeTelegramAccess.userId, userId)).limit(1);
  const suppliedHash = hashTelegramCode(codeText.trim());
  return Boolean(
    (access?.secretCodeHash && access.secretCodeExpiresAt && access.secretCodeExpiresAt.getTime() > Date.now() && safeTelegramEqual(suppliedHash, access.secretCodeHash))
    || (access?.permanentSecretCodeHash && safeTelegramEqual(suppliedHash, access.permanentSecretCodeHash))
  );
}

export type TelegramSenderAuthorization = {
  kind: "owner" | "subadmin";
  telegramUserId: string;
  displayName: string;
  permission: "owner" | TelegramSubadminPermission;
  subadminId?: number;
  subadminIdentity?: string;
  version?: number;
};

export async function getTelegramSenderAuthorization(userId: number, telegramUserId: string, telegramUsername?: string): Promise<TelegramSenderAuthorization | null> {
  const db = await requireDb();
  const [access] = await db.select().from(ryzeTelegramAccess).where(eq(ryzeTelegramAccess.userId, userId)).limit(1);
  if (access?.adminTelegramUserId === telegramUserId ||
      (access?.adminTelegramUsername && telegramUsername && access.adminTelegramUsername === telegramUsername.replace(/^@/, "").toLowerCase())) {
    return { kind: "owner", telegramUserId, displayName: "Owner", permission: "owner" };
  }
  const [subadmin] = await db.select().from(ryzeTelegramSubadmins).where(and(
    eq(ryzeTelegramSubadmins.userId, userId),
    eq(ryzeTelegramSubadmins.telegramUserId, telegramUserId),
    eq(ryzeTelegramSubadmins.status, "active"),
  )).limit(1);
  if (subadmin) return {
    kind: "subadmin", telegramUserId, displayName: subadmin.displayName,
    permission: subadmin.permission, subadminId: subadmin.id, subadminIdentity: subadmin.telegramUserId, version: subadmin.version,
  };
  const usernameIdentity = telegramUsername && /^[A-Za-z0-9_]{5,32}$/.test(telegramUsername.replace(/^@/, ""))
    ? `@${telegramUsername.replace(/^@/, "").toLowerCase()}` : null;
  if (usernameIdentity) {
    const [usernameSubadmin] = await db.select().from(ryzeTelegramSubadmins).where(and(
      eq(ryzeTelegramSubadmins.userId, userId),
      eq(ryzeTelegramSubadmins.telegramUserId, usernameIdentity),
      eq(ryzeTelegramSubadmins.status, "active"),
    )).limit(1);
    if (usernameSubadmin) return {
      kind: "subadmin", telegramUserId, displayName: usernameSubadmin.displayName,
      permission: usernameSubadmin.permission, subadminId: usernameSubadmin.id, subadminIdentity: usernameSubadmin.telegramUserId, version: usernameSubadmin.version,
    };
  }
  if (access?.temporaryTelegramUserId === telegramUserId && isTemporaryAuthorizationActive(access.temporaryExpiresAt)) {
    return { kind: "owner", telegramUserId, displayName: "Temporary owner-authorized sender", permission: "owner" };
  }
  return null;
}

export async function ensureTelegramSubadminSession(userId: number, authorization: TelegramSenderAuthorization) {
  if (authorization.kind !== "subadmin" || !authorization.subadminId || !authorization.version) throw new Error("A current sub-admin identity is required to create its session.");
  const db = await requireDb();
  const [membership] = await db.select().from(ryzeTelegramSubadmins).where(and(
    eq(ryzeTelegramSubadmins.id, authorization.subadminId),
    eq(ryzeTelegramSubadmins.userId, userId),
    eq(ryzeTelegramSubadmins.telegramUserId, authorization.subadminIdentity ?? authorization.telegramUserId),
    eq(ryzeTelegramSubadmins.status, "active"),
    eq(ryzeTelegramSubadmins.version, authorization.version),
  )).limit(1);
  if (!membership) throw new Error("The sub-admin membership changed before its session could be selected.");
  const whereSession = and(
    eq(ryzeSessions.userId, userId),
    eq(ryzeSessions.telegramSubadminId, membership.id),
    eq(ryzeSessions.telegramSubadminVersion, membership.version),
    eq(ryzeSessions.status, "active"),
  );
  const [existing] = await db.select().from(ryzeSessions).where(whereSession).limit(1);
  if (existing) return requireOwnedRecord(existing, userId);

  const session = {
    id: `sess_${nanoid(12)}`,
    userId,
    name: `Telegram ${membership.displayName.slice(0, 28)} #${membership.id} v${membership.version}`.slice(0, 80),
    telegramSubadminId: membership.id,
    telegramSubadminVersion: membership.version,
  };
  try {
    await db.insert(ryzeSessions).values(session);
    return session;
  } catch (error) {
    const [concurrent] = await db.select().from(ryzeSessions).where(whereSession).limit(1);
    if (concurrent) return requireOwnedRecord(concurrent, userId);
    throw error;
  }
}

export async function ensureTelegramGroupSession(userId: number, groupChatId: string) {
  if (!/^-[1-9]\d{0,31}$/.test(groupChatId)) throw new Error("A valid negative Telegram group chat ID is required to create its session.");
  const db = await requireDb();
  const whereSession = and(
    eq(ryzeSessions.userId, userId),
    eq(ryzeSessions.telegramGroupChatId, groupChatId),
    eq(ryzeSessions.status, "active"),
  );
  const [existing] = await db.select().from(ryzeSessions).where(whereSession).limit(1);
  if (existing) return requireOwnedRecord(existing, userId);

  const session = {
    id: `sess_${nanoid(12)}`,
    userId,
    name: `Telegram owner group ${groupChatId}`.slice(0, 80),
    telegramGroupChatId: groupChatId,
  };
  try {
    await db.insert(ryzeSessions).values(session);
    return session;
  } catch (error) {
    const [concurrent] = await db.select().from(ryzeSessions).where(whereSession).limit(1);
    if (concurrent) return requireOwnedRecord(concurrent, userId);
    throw error;
  }
}

export async function ensureTelegramPrivateSession(userId: number, chatId: string) {
  if (!/^\d{1,32}$/.test(chatId)) throw new Error("A valid private Telegram chat ID is required to create its session.");
  const db = await requireDb();
  const whereSession = and(
    eq(ryzeSessions.userId, userId),
    eq(ryzeSessions.telegramPrivateChatId, chatId),
    eq(ryzeSessions.status, "active"),
  );
  const [existing] = await db.select().from(ryzeSessions).where(whereSession).limit(1);
  if (existing) return requireOwnedRecord(existing, userId);
  const session = {
    id: `sess_${nanoid(12)}`,
    userId,
    name: `Telegram private ${chatId}`.slice(0, 80),
    telegramPrivateChatId: chatId,
  };
  try {
    await db.insert(ryzeSessions).values(session);
    return session;
  } catch (error) {
    const [concurrent] = await db.select().from(ryzeSessions).where(whereSession).limit(1);
    if (concurrent) return requireOwnedRecord(concurrent, userId);
    throw error;
  }
}

export async function isTelegramSubadminOpenCodeSession(userId: number, openCodeSessionId: string) {
  const db = await requireDb();
  const [session] = await db.select({ telegramSubadminId: ryzeSessions.telegramSubadminId })
    .from(ryzeOpenCodeSessions)
    .innerJoin(ryzeSessions, eq(ryzeOpenCodeSessions.ryzeSessionId, ryzeSessions.id))
    .where(and(eq(ryzeOpenCodeSessions.userId, userId), eq(ryzeOpenCodeSessions.openCodeSessionId, openCodeSessionId))).limit(1);
  return Boolean(session?.telegramSubadminId);
}

export async function getRyzeSessionForOpenCodeSession(userId: number, openCodeSessionId: string) {
  const db = await requireDb();
  const [session] = await db.select({
    id: ryzeSessions.id,
    telegramSubadminId: ryzeSessions.telegramSubadminId,
    telegramSubadminVersion: ryzeSessions.telegramSubadminVersion,
    status: ryzeSessions.status,
  }).from(ryzeOpenCodeSessions)
    .innerJoin(ryzeSessions, eq(ryzeOpenCodeSessions.ryzeSessionId, ryzeSessions.id))
    .where(and(eq(ryzeOpenCodeSessions.userId, userId), eq(ryzeOpenCodeSessions.openCodeSessionId, openCodeSessionId), eq(ryzeSessions.userId, userId)))
    .limit(1);
  const [plannerSession] = await db.select({
    id: ryzeSessions.id,
    telegramSubadminId: ryzeSessions.telegramSubadminId,
    telegramSubadminVersion: ryzeSessions.telegramSubadminVersion,
    status: ryzeSessions.status,
  }).from(ryzePlannerOpenCodeSessions)
    .innerJoin(ryzePlannerContracts, eq(ryzePlannerOpenCodeSessions.contractId, ryzePlannerContracts.contractId))
    .innerJoin(ryzeSessions, eq(ryzePlannerOpenCodeSessions.ryzeSessionId, ryzeSessions.id))
    .where(and(
      eq(ryzePlannerOpenCodeSessions.ownerId, userId),
      eq(ryzePlannerOpenCodeSessions.openCodeSessionId, openCodeSessionId),
      eq(ryzePlannerContracts.ownerId, userId),
      eq(ryzePlannerContracts.sessionId, ryzePlannerOpenCodeSessions.ryzeSessionId),
      eq(ryzeSessions.userId, userId),
    )).limit(1);
  const subtaskMapping = getSqlite().prepare(`SELECT c.sessionId AS id FROM ryze_planner_subtask_runs r
    JOIN ryze_planner_contracts c ON c.contractId = r.contractId
    JOIN ryze_sessions s ON s.id = r.ryzeSessionId
    WHERE r.ownerId = ? AND r.openCodeSessionId = ? AND c.ownerId = ? AND c.status = 'DISPATCHED'
      AND c.sessionId = r.ryzeSessionId AND s.userId = ? LIMIT 1`).get(userId, openCodeSessionId, userId, userId) as { id: string } | undefined;
  const boundPlannerSession = plannerSession ?? (subtaskMapping ? await db.select({ id: ryzeSessions.id, telegramSubadminId: ryzeSessions.telegramSubadminId, telegramSubadminVersion: ryzeSessions.telegramSubadminVersion, status: ryzeSessions.status }).from(ryzeSessions).where(and(eq(ryzeSessions.id, subtaskMapping.id), eq(ryzeSessions.userId, userId))).limit(1).then(rows => rows[0]) : undefined);
  if (boundPlannerSession && !await getPlannerOpenCodeSessionBinding(userId, openCodeSessionId)) return null;
  if (session && boundPlannerSession) return null;
  return boundPlannerSession ?? session ?? null;
}

export async function getPlannerOpenCodeSessionBinding(userId: number, openCodeSessionId: string) {
  await requireDb();
  const mapping = getSqlite().prepare(`SELECT contractId, ownerId, ryzeSessionId FROM ryze_planner_opencode_sessions WHERE ownerId = ? AND openCodeSessionId = ?
    UNION ALL SELECT contractId, ownerId, ryzeSessionId FROM ryze_planner_subtask_runs WHERE ownerId = ? AND openCodeSessionId = ? AND status IN ('PLANNED','RUNNING') LIMIT 1`).get(userId, openCodeSessionId, userId, openCodeSessionId) as {
      contractId: string; ownerId: number; ryzeSessionId: string;
    } | undefined;
  if (!mapping || Number(mapping.ownerId) !== userId) return null;
  const contract = new SQLiteRyzePlannerContractStore(getSqlite()).get(userId, mapping.contractId);
  if (!contract || contract.sessionId !== mapping.ryzeSessionId) return null;
  return {
    contractId: contract.contractId,
    ownerId: contract.ownerId,
    taskId: contract.taskId,
    sessionId: contract.sessionId,
    contractDigest: contract.contractDigest,
    status: contract.status,
  };
}

export async function isTelegramSenderAllowed(userId: number, telegramUserId: string, telegramUsername?: string) {
  return Boolean(await getTelegramSenderAuthorization(userId, telegramUserId, telegramUsername));
}

export async function addTelegramLog(userId: number, input: { direction: "incoming" | "outgoing" | "system"; telegramUserId?: string; chatId?: string; messagePreview: string; status: string; accountId?: number }) {
  const db = await requireDb();
  await db.insert(ryzeTelegramLogs).values({ userId, accountId: input.accountId ?? null, direction: input.direction, telegramUserId: input.telegramUserId ?? null, chatId: input.chatId ?? null, messagePreview: input.messagePreview.slice(0, 500), status: input.status });
}

export async function listTelegramConversationLogs(userId: number, chatId: string, limit = 80) {
  const db = await requireDb();
  return db.select({ direction: ryzeTelegramLogs.direction, messagePreview: ryzeTelegramLogs.messagePreview, status: ryzeTelegramLogs.status, createdAt: ryzeTelegramLogs.createdAt })
    .from(ryzeTelegramLogs)
    .where(and(eq(ryzeTelegramLogs.userId, userId), eq(ryzeTelegramLogs.chatId, chatId)))
    .orderBy(desc(ryzeTelegramLogs.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
}

export async function hasTelegramReplyBeenSent(userId: number, replyKey: string) {
  const db = await requireDb();
  const rows = await db.select({ id: ryzeTelegramLogs.id }).from(ryzeTelegramLogs).where(and(eq(ryzeTelegramLogs.userId, userId), eq(ryzeTelegramLogs.direction, "outgoing"), eq(ryzeTelegramLogs.status, `sent:${replyKey}`))).limit(1);
  return Boolean(rows[0]);
}

export async function hasTelegramReplyRecord(userId: number, replyKey: string) {
  const db = await requireDb();
  const sent = await hasTelegramReplyBeenSent(userId, replyKey);
  if (sent) return true;
  const rows = await db.select({ id: ryzeTelegramLogs.id }).from(ryzeTelegramLogs).where(and(eq(ryzeTelegramLogs.userId, userId), eq(ryzeTelegramLogs.direction, "system"), eq(ryzeTelegramLogs.status, `queued:${replyKey}`))).limit(1);
  return Boolean(rows[0]);
}

export async function getWorkerForUser(userId: number, workerId: string) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeWorkers).where(and(eq(ryzeWorkers.userId, userId), eq(ryzeWorkers.id, workerId))).limit(1);
  return rows[0] ?? null;
}

export async function getWorkerCommand(userId: number, workerId: string, commandId: number) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeWorkerCommands).where(and(eq(ryzeWorkerCommands.userId, userId), eq(ryzeWorkerCommands.workerId, workerId), eq(ryzeWorkerCommands.id, commandId))).limit(1);
  return rows[0] ?? null;
}

function hashSelfModificationApprovalCode(code: string) {
  return crypto.createHash("sha256").update(code, "utf8").digest("hex");
}

export async function setSelfModificationApprovalCode(userId: number, code: string) {
  const normalized = code.trim();
  if (!/^[\x21-\x7E]{8,128}$/.test(normalized)) throw new Error("Master approval code must be 8-128 printable characters.");
  const db = await requireDb();
  await ensureSettings(userId);
  await db.update(ryzeSettings).set({ selfModificationApprovalCodeHash: hashSelfModificationApprovalCode(normalized), updatedAt: new Date() }).where(eq(ryzeSettings.userId, userId));
  return { configured: true };
}

export async function getSelfModificationApprovalCodeHash(userId: number) {
  const db = await requireDb();
  const [row] = await db.select({ codeHash: ryzeSettings.selfModificationApprovalCodeHash }).from(ryzeSettings).where(eq(ryzeSettings.userId, userId)).limit(1);
  return row?.codeHash ?? null;
}

export async function updateSafeSettings(userId: number, input: { provider: string; ryzeModel: string; nerdModel: string; demoMode: boolean; selfModificationApprovalCode?: string }) {
  const db = await requireDb();
  await ensureSettings(userId);
  if (input.selfModificationApprovalCode !== undefined && !/^[\x21-\x7E]{8,128}$/.test(input.selfModificationApprovalCode)) throw new Error("Master approval code must be 8-128 printable characters.");
  const codeHash = input.selfModificationApprovalCode === undefined ? undefined : hashSelfModificationApprovalCode(input.selfModificationApprovalCode.trim());
  await db.update(ryzeSettings).set({
    provider: input.provider,
    ryzeModel: input.ryzeModel,
    nerdModel: input.nerdModel,
    demoMode: input.demoMode,
    externalLlmEnabled: false,
    emailEnabled: false,
    telegramEnabled: false,
    ...(codeHash === undefined ? {} : { selfModificationApprovalCodeHash: codeHash }),
    updatedAt: new Date(),
  }).where(eq(ryzeSettings.userId, userId));
  return ensureSettings(userId);
}

export async function listSessions(userId: number) {
  const db = await requireDb();
  return db.select().from(ryzeSessions).where(and(eq(ryzeSessions.userId, userId), eq(ryzeSessions.status, "active"))).orderBy(desc(ryzeSessions.updatedAt));
}

export async function createSession(userId: number, name?: string) {
  const db = await requireDb();
  const requestedName = name?.trim();
  if (requestedName) {
    const session = { id: `sess_${nanoid(12)}`, userId, name: requestedName.slice(0, 80) };
    await db.insert(ryzeSessions).values(session);
    return session;
  }

  for (let attempt = 0; attempt < 32; attempt += 1) {
    const existingNames = await db.select({ name: ryzeSessions.name }).from(ryzeSessions).where(eq(ryzeSessions.userId, userId));
    const usedNames = new Set(existingNames.map(session => session.name));
    let suffix = 1;
    let sessionName = "New sandbox chat";
    while (usedNames.has(sessionName)) {
      suffix += 1;
      sessionName = `New sandbox chat ${suffix}`.slice(0, 80);
    }
    const session = { id: `sess_${nanoid(12)}`, userId, name: sessionName };
    try {
      await db.insert(ryzeSessions).values(session);
      return session;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("ryze_sessions.userId") || !message.includes("ryze_sessions.name")) throw error;
    }
  }
  throw new Error("Could not create a unique sandbox chat after concurrent retries.");
}

export async function deleteSessionForUser(userId: number, sessionId: string) {
  const db = await requireDb();
  const [session] = await db.select({ id: ryzeSessions.id }).from(ryzeSessions)
    .where(and(eq(ryzeSessions.id, sessionId), eq(ryzeSessions.userId, userId))).limit(1);
  if (!session) throw new Error("Session not found for this owner.");
  await db.delete(ryzeSessions).where(and(eq(ryzeSessions.id, sessionId), eq(ryzeSessions.userId, userId)));
  return { sessionId, deleted: true };
}

export async function deleteSessionsForUser(userId: number, sessionIds: string[]) {
  const ids = Array.from(new Set(sessionIds.map(id => id.trim()).filter(Boolean)));
  if (!ids.length) throw new Error("Select at least one session.");
  const db = await requireDb();
  db.transaction(tx => {
    const owned = tx.select({ id: ryzeSessions.id }).from(ryzeSessions)
      .where(and(eq(ryzeSessions.userId, userId), inArray(ryzeSessions.id, ids))).all();
    if (owned.length !== ids.length || owned.some(row => row.id && !ids.includes(row.id))) {
      throw new Error("One or more selected sessions are not owned by this account.");
    }
    const result = tx.delete(ryzeSessions)
      .where(and(eq(ryzeSessions.userId, userId), inArray(ryzeSessions.id, ids))).run();
    if (result.changes !== ids.length) throw new Error("Session deletion did not match the exact owned selection.");
  });
  return { sessionIds: ids, deleted: true };
}

export async function ensureSession(userId: number, preferredSessionId?: string) {
  const db = await requireDb();
  if (preferredSessionId) {
    const existing = await db.select().from(ryzeSessions).where(and(
      eq(ryzeSessions.id, preferredSessionId), eq(ryzeSessions.userId, userId),
      sql`${ryzeSessions.telegramGroupChatId} IS NULL`, sql`${ryzeSessions.telegramPrivateChatId} IS NULL`, sql`${ryzeSessions.telegramSubadminId} IS NULL`,
    )).limit(1);
    if (existing[0]) return requireOwnedRecord(existing[0], userId);
  }
  const sessions = await db.select().from(ryzeSessions).where(and(
    eq(ryzeSessions.userId, userId), eq(ryzeSessions.status, "active"),
    sql`${ryzeSessions.telegramGroupChatId} IS NULL`, sql`${ryzeSessions.telegramPrivateChatId} IS NULL`, sql`${ryzeSessions.telegramSubadminId} IS NULL`,
  )).orderBy(desc(ryzeSessions.updatedAt)).limit(1);
  return sessions[0] ?? createSession(userId);
}

export async function getOpenCodeSessionId(userId: number, ryzeSessionId: string) {
  const db = await requireDb();
  const rows = await db.select({ openCodeSessionId: ryzeOpenCodeSessions.openCodeSessionId })
    .from(ryzeOpenCodeSessions)
    .where(and(eq(ryzeOpenCodeSessions.userId, userId), eq(ryzeOpenCodeSessions.ryzeSessionId, ryzeSessionId)))
    .limit(1);
  return rows[0]?.openCodeSessionId ?? null;
}

export async function saveOpenCodeSessionId(userId: number, ryzeSessionId: string, openCodeSessionId: string) {
  const db = await requireDb();
  const [plannerMapping] = await db.select({ contractId: ryzePlannerOpenCodeSessions.contractId })
    .from(ryzePlannerOpenCodeSessions).where(eq(ryzePlannerOpenCodeSessions.openCodeSessionId, openCodeSessionId)).limit(1);
  if (plannerMapping) throw new Error("Cannot reuse a planner-contract OpenCode session for an ordinary Ryze session.");
  const ownedSession = await db.select({ id: ryzeSessions.id }).from(ryzeSessions)
    .where(and(eq(ryzeSessions.id, ryzeSessionId), eq(ryzeSessions.userId, userId))).limit(1);
  if (!ownedSession[0]) throw new Error("Cannot link an OpenCode session to a Ryze session owned by another user.");
  await db.insert(ryzeOpenCodeSessions).values({ userId, ryzeSessionId, openCodeSessionId })
    .onConflictDoUpdate({
      target: [ryzeOpenCodeSessions.userId, ryzeOpenCodeSessions.ryzeSessionId],
      set: { openCodeSessionId },
    });
}

export async function savePlannerOpenCodeSessionId(userId: number, contractId: string, openCodeSessionId: string) {
  await requireDb();
  if (!Number.isSafeInteger(userId) || userId < 1 || !/^[A-Za-z0-9_-]{8,100}$/.test(openCodeSessionId)) {
    throw new Error("Planner OpenCode session identity is invalid.");
  }
  const sqlite = getSqlite();
  return sqlite.transaction(() => {
    const contract = new SQLiteRyzePlannerContractStore(sqlite).get(userId, contractId);
    if (!contract) throw new Error("Planner OpenCode session owner/task/session binding is invalid.");
    if (contract.status !== "PREPARED") throw new Error("Planner OpenCode session can only be bound to a prepared contract.");
    const existing = sqlite.prepare("SELECT openCodeSessionId FROM ryze_planner_opencode_sessions WHERE contractId = ?").get(contractId) as { openCodeSessionId: string } | undefined;
    if (existing) {
      if (existing.openCodeSessionId === openCodeSessionId) return;
      throw new Error("Planner contract already has a different OpenCode session; refusing remap.");
    }
    const collision = sqlite.prepare(`SELECT 1 AS found FROM ryze_opencode_sessions WHERE openCodeSessionId = ?
      UNION ALL SELECT 1 AS found FROM ryze_planner_opencode_sessions WHERE openCodeSessionId = ? LIMIT 1`).get(openCodeSessionId, openCodeSessionId);
    if (collision) throw new Error("OpenCode session is already bound to another Ryze session or planner contract.");
    sqlite.prepare(`INSERT INTO ryze_planner_opencode_sessions (contractId, ownerId, ryzeSessionId, openCodeSessionId)
      VALUES (?, ?, ?, ?)`).run(contractId, userId, contract.sessionId, openCodeSessionId);
  })();
}

export async function clearOpenCodeSessionMappings(userId: number) {
  const db = await requireDb();
  await db.delete(ryzeOpenCodeSessions).where(eq(ryzeOpenCodeSessions.userId, userId));
  await db.delete(ryzePlannerOpenCodeSessions).where(eq(ryzePlannerOpenCodeSessions.ownerId, userId));
}

export async function createTask(userId: number, sessionId: string, prompt: string, action: string) {
  const db = await requireDb();
  const task = { id: `task_${nanoid(14)}`, userId, sessionId, prompt: prompt.slice(0, 5000), action, status: "PENDING" as const, lifecycleState: "RECEIVED" as const, acceptanceCriteria: "The owner objective must be verified from actual action or task evidence; a model response alone is only a response.", nextAction: "Understand the request and select an authorized execution method.", totalSteps: 1 };
  await db.insert(ryzeTasks).values(task);
  await db.update(ryzeSessions).set({ updatedAt: new Date() }).where(and(eq(ryzeSessions.id, sessionId), eq(ryzeSessions.userId, userId)));
  return task;
}

export async function updateTask(userId: number, taskId: string, values: Partial<typeof ryzeTasks.$inferInsert>) {
  const db = await requireDb();
  const now = new Date();
  const normalized: Partial<typeof ryzeTasks.$inferInsert> = { ...values };
  // Keep older callers lifecycle-safe while they are migrated: the legacy status
  // remains query-compatible, but terminal writes also close the durable state.
  if (values.status === "COMPLETED" && values.lifecycleState === undefined) {
    normalized.lifecycleState = "COMPLETED";
    normalized.taskCompletedAt ??= now;
    normalized.responseCompletedAt ??= now;
    normalized.actionCompletedAt ??= now;
    normalized.nextAction ??= null;
    normalized.stopReason ??= "Task completed by the owning execution path.";
  } else if (values.status === "IN_PROGRESS" && values.lifecycleState !== undefined && values.lifecycleState !== "COMPLETED") {
    // A non-terminal lifecycle write must never leave a stale action-completion mark behind
    // (e.g. a task resumed for a new turn must not look like its action was already completed).
    if (values.actionCompletedAt === undefined) normalized.actionCompletedAt = null as unknown as Date;
    if (values.taskCompletedAt === undefined) normalized.taskCompletedAt = null as unknown as Date;
    if (values.completedAt === undefined) normalized.completedAt = null as unknown as Date;
  } else if (values.status === "FAILED" && values.lifecycleState === undefined) {
    normalized.lifecycleState = "BLOCKED";
    normalized.stopReason ??= typeof values.summary === "string" ? values.summary.slice(0, 1000) : "Task failed before verified completion.";
    normalized.nextAction ??= "Inspect the recorded failure and retry only through an authorized recovery path.";
  }
  await db.update(ryzeTasks).set({ ...normalized, updatedAt: now }).where(and(eq(ryzeTasks.id, taskId), eq(ryzeTasks.userId, userId)));
}

export async function getTask(userId: number, taskId: string) {
  const db = await requireDb();
  const [task] = await db.select().from(ryzeTasks).where(and(eq(ryzeTasks.id, taskId), eq(ryzeTasks.userId, userId))).limit(1);
  return task ?? null;
}

export async function createOwnerContinuation(input: {
  userId: number;
  taskId: string;
  sessionId: string;
  workerId: string;
  chatId: string;
  senderId: string;
  kind: OwnerContinuationKind;
  checkpoint: string;
  ownerPrompt: string;
  expiresAt: Date;
}) {
  const db = await requireDb();
  const checkpoint = validateContinuationText(input.checkpoint, "checkpoint", 240);
  const ownerPrompt = validateContinuationText(input.ownerPrompt, "ownerPrompt", 1000);
  if (input.expiresAt.getTime() <= Date.now()) throw new Error("Continuation expiry must be in the future.");
  const id = `cont_${nanoid(16)}`;
  const [row] = await db.insert(ryzeOwnerContinuations).values({
    id, userId: input.userId, taskId: input.taskId, sessionId: input.sessionId,
    workerId: input.workerId, chatId: input.chatId, senderId: input.senderId,
    kind: input.kind, checkpoint, ownerPrompt,
    resumeSignalDigest: continuationInputDigest("owner-resume-confirmation-v1"),
    expiresAt: input.expiresAt, lastNotifiedAt: new Date(),
  }).returning();
  return row!;
}

export async function getActiveOwnerContinuation(userId: number, chatId: string, senderId: string) {
  const db = await requireDb();
  const [row] = await db.select().from(ryzeOwnerContinuations).where(and(
    eq(ryzeOwnerContinuations.userId, userId),
    eq(ryzeOwnerContinuations.chatId, chatId),
    eq(ryzeOwnerContinuations.senderId, senderId),
    eq(ryzeOwnerContinuations.status, "waiting_for_owner"),
  )).orderBy(desc(ryzeOwnerContinuations.createdAt)).limit(1);
  if (!row) return null;
  if (isContinuationExpired(row.expiresAt)) {
    await db.update(ryzeOwnerContinuations).set({ status: "expired", updatedAt: new Date(), failureReason: "Owner continuation expired before a resume signal was received." }).where(eq(ryzeOwnerContinuations.id, row.id));
    await updateTask(userId, row.taskId, { status: "FAILED", summary: "The owner verification window expired before Ryze received a resume confirmation.", completedAt: new Date() });
    return null;
  }
  return row;
}

export async function resumeOwnerContinuation(userId: number, id: string) {
  const db = await requireDb();
  const result = await db.update(ryzeOwnerContinuations).set({ status: "resuming", resumedAt: new Date(), updatedAt: new Date() }).where(and(
    eq(ryzeOwnerContinuations.id, id),
    eq(ryzeOwnerContinuations.userId, userId),
    eq(ryzeOwnerContinuations.status, "waiting_for_owner"),
  ));
  return result.changes > 0;
}

export async function completeOwnerContinuation(userId: number, id: string, status: "completed" | "failed" | "cancelled", reason?: string) {
  const db = await requireDb();
  const result = await db.update(ryzeOwnerContinuations).set({ status, failureReason: reason ?? null, completedAt: new Date(), updatedAt: new Date() }).where(and(
    eq(ryzeOwnerContinuations.id, id),
    eq(ryzeOwnerContinuations.userId, userId),
    eq(ryzeOwnerContinuations.status, "resuming"),
  ));
  return result.changes > 0;
}

export async function getLatestTaskForSession(userId: number, sessionId: string) {
  const db = await requireDb();
  const [task] = await db.select().from(ryzeTasks).where(and(
    eq(ryzeTasks.userId, userId),
    eq(ryzeTasks.sessionId, sessionId),
    // Owner-correction workflow tasks are control records, not owner requests.
    // Excluding them prevents a later correction from being attached to the
    // previous correction proposal instead of the latest substantive task.
    ne(ryzeTasks.action, "owner_correction"),
  )).orderBy(desc(ryzeTasks.createdAt)).limit(1);
  return task ?? null;
}

export async function getSessionTaskHistory(userId: number, sessionId: string) {
  const db = await requireDb();
  const [session] = await db.select({ id: ryzeSessions.id, name: ryzeSessions.name }).from(ryzeSessions)
    .where(and(eq(ryzeSessions.id, sessionId), eq(ryzeSessions.userId, userId))).limit(1);
  if (!session) throw new Error("Session not found for this owner.");
  const tasks = await db.select().from(ryzeTasks).where(and(
    eq(ryzeTasks.userId, userId),
    eq(ryzeTasks.sessionId, sessionId),
  )).orderBy(asc(ryzeTasks.createdAt));
  return { session, tasks };
}

export async function addTaskLog(userId: number, taskId: string, actor: "ryze" | "nerd" | "system", level: "info" | "success" | "warning" | "error", message: string) {
  const db = await requireDb();
  const sequenceRows = await db.select({ count: sql<number>`count(*)` }).from(ryzeTaskLogs).where(and(eq(ryzeTaskLogs.taskId, taskId), eq(ryzeTaskLogs.userId, userId)));
  const sequence = Number(sequenceRows[0]?.count ?? 0) + 1;
  await db.insert(ryzeTaskLogs).values({ id: undefined, userId, taskId, sequence, actor, level, message: message.slice(0, 2000) });
}

type MemoryCategory = "system" | "experience" | "personal";
type MemoryType = "episodic" | "semantic" | "procedural" | "preference" | "project";
type MemorySensitivity = "normal" | "restricted";
const MEMORY_SOURCE_SYSTEM_ID = "local-ryze";

export async function addMemory(userId: number, input: {
  scope: "core" | "evolving"; kind: string; content: string; tags: string[]; outcome?: "SUCCESS" | "FAIL" | "NEUTRAL";
  category?: Exclude<MemoryCategory, "system">; memoryType?: MemoryType; sourceRef?: string; derivedFrom?: string;
  createdBy?: "owner" | "ryze_candidate_approved" | "system_process"; sensitivity?: MemorySensitivity;
  status?: "candidate" | "active" | "superseded" | "archived" | "legacy_unclassified";
}) {
  const db = await requireDb();
  if ((input.category && !input.memoryType) || (!input.category && input.memoryType)) throw new Error("Memory category and type must be supplied together.");
  const classified = Boolean(input.category && input.memoryType);
  const id = `mem_${nanoid(14)}`;
  await db.insert(ryzeMemory).values({
    id, userId, scope: input.scope, legacyScope: input.scope,
    category: input.category ?? null, memoryType: input.memoryType ?? null, ownerScope: `owner:${userId}`,
    sourceSystemId: classified ? MEMORY_SOURCE_SYSTEM_ID : null, branchId: "main", sourceRef: input.sourceRef ?? null, derivedFrom: input.derivedFrom ?? null,
    createdBy: input.createdBy ?? (classified ? "system_process" : null), version: classified ? 1 : null,
    status: classified ? (input.status ?? "active") : "legacy_unclassified", sensitivity: input.sensitivity ?? "normal", syncStatus: "local",
    kind: input.kind.slice(0, 64), content: input.content.slice(0, 5000), tags: JSON.stringify(input.tags.slice(0, 12)), outcome: input.outcome ?? "NEUTRAL",
  });
  return id;
}

type MemorySearchOptions = {
  query?: string;
  category?: MemoryCategory;
  memoryType?: MemoryType;
  includeArchived?: boolean;
  includeSuperseded?: boolean;
  sortOrder?: "relevance" | "createdAtAsc";
  limit?: number;
};

const MEMORY_SEARCH_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "both", "by", "date", "did", "do", "for", "from", "how", "i", "in", "include", "is", "it", "list", "me", "my", "of", "on", "or", "order", "records", "show", "that", "the", "this", "to", "was", "what", "which", "while", "with", "you",
  "current", "earlier", "previous", "prior", "historical", "history", "chronological", "chronologically", "request", "must", "should", "would",
  "system", "personal", "experience", "episodic", "semantic", "procedural", "preference", "memories", "memory",
]);

function normalizeSearchToken(value: string) {
  let token = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (token.length > 5 && token.endsWith("ies")) token = `${token.slice(0, -3)}y`;
  else if (token.length > 4 && token.endsWith("s") && !token.endsWith("ss")) token = token.slice(0, -1);
  if (["retain", "retained", "retains", "retaining", "preserve", "preserves", "preserved", "preserving"].includes(token)) token = "preserve";
  return token;
}

function memorySearchTerms(value: string) {
  const terms = (value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .map(normalizeSearchToken)
    .filter(token => (token.length > 2 || /^\d+$/.test(token)) && !MEMORY_SEARCH_STOP_WORDS.has(token));
  return terms.filter((token, index) => terms.indexOf(token) === index);
}

function inferredMemorySearchOptions(input: MemorySearchOptions) {
  const query = (input.query ?? "").toLowerCase();
  const historyIntent = /\b(earlier|previous|prior|historical|history|both|records|versions?)\b/.test(query);
  const chronologicalIntent = /\b(date\s+order|chronologically|chronological\s+order)\b/.test(query);
  return {
    includeSuperseded: input.includeSuperseded ?? historyIntent,
    supersededOnly: input.includeSuperseded === undefined
      && /\b(earlier|previous|prior|historical)\b/.test(query)
      && !/\b(both|all|records|versions?)\b/.test(query),
    sortOrder: input.sortOrder ?? (chronologicalIntent ? "createdAtAsc" : "relevance"),
  } as const;
}

function rankMemorySearchResults<T extends { id: string; content: string; tags: string; createdAt: Date; updatedAt: Date }>(
  rows: T[], query: string | undefined, options: MemorySearchOptions,
) {
  const queryTerms = memorySearchTerms(query ?? "");
  const hasInventoryIntent = /\b(list|all|records)\b/i.test(query ?? "");
  const { includeSuperseded, supersededOnly } = inferredMemorySearchOptions(options);
  const minMatches = queryTerms.length === 0 ? 0 : (hasInventoryIntent || includeSuperseded || supersededOnly ? 1 : Math.min(3, queryTerms.length));
  const ranked = rows.map(row => {
    const searchable = new Set(memorySearchTerms(`${row.content} ${row.tags}`));
    const score = queryTerms.reduce((sum, term) => sum + Number(searchable.has(term)), 0);
    return { row, score };
  }).filter(item => item.score >= minMatches);
  const { sortOrder } = inferredMemorySearchOptions(options);
  const returnMultiple = hasInventoryIntent || includeSuperseded || supersededOnly;
  const bestScore = ranked.reduce((best, item) => Math.max(best, item.score), 0);
  const relevant = returnMultiple ? ranked : ranked.filter(item => item.score === bestScore);
  relevant.sort((left, right) => {
    if (sortOrder === "createdAtAsc") return left.row.createdAt.getTime() - right.row.createdAt.getTime() || left.row.id.localeCompare(right.row.id);
    return right.score - left.score || right.row.updatedAt.getTime() - left.row.updatedAt.getTime() || right.row.createdAt.getTime() - left.row.createdAt.getTime() || left.row.id.localeCompare(right.row.id);
  });
  return relevant.slice(0, Math.min(Math.max(options.limit ?? 8, 1), 50)).map(item => item.row);
}

type SearchableMemoryStatus = "active" | "superseded" | "archived";

function statusFilters(input: MemorySearchOptions): SearchableMemoryStatus[] {
  const { includeSuperseded, supersededOnly } = inferredMemorySearchOptions(input);
  const statuses: SearchableMemoryStatus[] = supersededOnly ? ["superseded"] : ["active"];
  if (includeSuperseded && !statuses.includes("superseded")) statuses.push("superseded");
  if (input.includeArchived) statuses.push("archived");
  return statuses;
}

function searchTextFilter<TContent, TTags>(content: TContent, tags: TTags, query: string | undefined) {
  const terms = memorySearchTerms(query ?? "");
  if (!terms.length) return undefined;
  return or(...terms.flatMap(term => [like(content as never, `%${term}%`), like(tags as never, `%${term}%`)]));
}

const MAX_SEARCH_CANDIDATES = 1000;

export async function searchClassifiedMemory(userId: number, input: Omit<MemorySearchOptions, "category"> & { category?: Exclude<MemoryCategory, "system"> }) {
  const db = await requireDb();
  const filters = [eq(ryzeMemory.userId, userId), inArray(ryzeMemory.status, statusFilters(input))];
  if (input.category) filters.push(eq(ryzeMemory.category, input.category));
  if (input.memoryType) filters.push(eq(ryzeMemory.memoryType, input.memoryType));
  const textFilter = searchTextFilter(ryzeMemory.content, ryzeMemory.tags, input.query);
  if (textFilter) filters.push(textFilter);
  const rows = await db.select().from(ryzeMemory).where(and(...filters))
    .orderBy(desc(ryzeMemory.updatedAt), desc(ryzeMemory.createdAt)).limit(MAX_SEARCH_CANDIDATES);
  return rankMemorySearchResults(rows, input.query, input);
}

export async function getMemoryForUser(userId: number, memoryId: string) {
  const db = await requireDb();
  const [memory] = await db.select().from(ryzeMemory).where(and(eq(ryzeMemory.userId, userId), eq(ryzeMemory.id, memoryId))).limit(1);
  if (memory) return memory;
  const [systemMemory] = await db.select().from(ryzeSystemMemory).where(and(eq(ryzeSystemMemory.userId, userId), eq(ryzeSystemMemory.id, memoryId))).limit(1);
  return systemMemory ?? null;
}

export async function archiveMemoryForUser(userId: number, memoryId: string) {
  const db = await requireDb();
  await db.update(ryzeMemory).set({ status: "archived", updatedAt: new Date() }).where(and(eq(ryzeMemory.userId, userId), eq(ryzeMemory.id, memoryId)));
  await db.update(ryzeSystemMemory).set({ status: "archived", updatedAt: new Date() }).where(and(eq(ryzeSystemMemory.userId, userId), eq(ryzeSystemMemory.id, memoryId)));
}

export async function deleteMemoryForUser(userId: number, memoryId: string) {
  const db = await requireDb();
  await db.delete(ryzeMemory).where(and(eq(ryzeMemory.userId, userId), eq(ryzeMemory.id, memoryId)));
  await db.delete(ryzeSystemMemory).where(and(eq(ryzeSystemMemory.userId, userId), eq(ryzeSystemMemory.id, memoryId)));
}

export type MemoryProjectionOutboxOperation = "upsert" | "delete";
export type MemoryProjectionOutboxStatus = "pending" | "in_flight" | "applied" | "failed";

export async function enqueueMemoryProjection(input: {
  userId: number;
  memoryId: string;
  operation: MemoryProjectionOutboxOperation;
  projectionKey: string;
  payload?: string;
}) {
  const db = await requireDb();
  await db.insert(ryzeMemoryProjectionOutbox).values({
    userId: input.userId,
    memoryId: input.memoryId,
    operation: input.operation,
    projectionKey: input.projectionKey,
    payload: input.payload ?? null,
    status: "pending",
    attempts: 0,
    lastError: null,
    appliedAt: null,
  }).onConflictDoUpdate({
    target: [ryzeMemoryProjectionOutbox.userId, ryzeMemoryProjectionOutbox.projectionKey],
    set: {
      operation: input.operation,
      payload: input.payload ?? null,
      status: "pending",
      lastError: null,
      appliedAt: null,
      updatedAt: new Date(),
    },
  });
}

export async function resetInFlightMemoryProjections() {
  const db = await requireDb();
  await db.update(ryzeMemoryProjectionOutbox)
    .set({ status: "pending", updatedAt: new Date() })
    .where(eq(ryzeMemoryProjectionOutbox.status, "in_flight"));
}

export async function claimNextMemoryProjection() {
  const db = await requireDb();
  const [candidate] = await db.select().from(ryzeMemoryProjectionOutbox)
    .where(inArray(ryzeMemoryProjectionOutbox.status, ["pending", "failed"]))
    .orderBy(ryzeMemoryProjectionOutbox.updatedAt, ryzeMemoryProjectionOutbox.id)
    .limit(1);
  if (!candidate) return null;
  await db.update(ryzeMemoryProjectionOutbox).set({
    status: "in_flight",
    attempts: candidate.attempts + 1,
    updatedAt: new Date(),
  }).where(and(eq(ryzeMemoryProjectionOutbox.id, candidate.id), inArray(ryzeMemoryProjectionOutbox.status, ["pending", "failed"])));
  const [claimed] = await db.select().from(ryzeMemoryProjectionOutbox).where(eq(ryzeMemoryProjectionOutbox.id, candidate.id)).limit(1);
  return claimed?.status === "in_flight" ? claimed : null;
}

export async function markMemoryProjectionApplied(id: number) {
  const db = await requireDb();
  await db.update(ryzeMemoryProjectionOutbox).set({ status: "applied", lastError: null, appliedAt: new Date(), updatedAt: new Date() }).where(eq(ryzeMemoryProjectionOutbox.id, id));
}

export async function markMemoryProjectionFailed(id: number, error: string) {
  const db = await requireDb();
  await db.update(ryzeMemoryProjectionOutbox).set({ status: "failed", lastError: error.slice(0, 1000), updatedAt: new Date() }).where(eq(ryzeMemoryProjectionOutbox.id, id));
}

export async function listMemoryProjections(status?: MemoryProjectionOutboxStatus) {
  const db = await requireDb();
  return db.select().from(ryzeMemoryProjectionOutbox)
    .where(status ? eq(ryzeMemoryProjectionOutbox.status, status) : undefined)
    .orderBy(ryzeMemoryProjectionOutbox.id);
}

export async function getMemoryProjectionHealth() {
  const db = await requireDb();
  const rows = await db.select({
    status: ryzeMemoryProjectionOutbox.status,
    count: sql<number>`count(*)`,
  }).from(ryzeMemoryProjectionOutbox).groupBy(ryzeMemoryProjectionOutbox.status);
  const latestApplied = await db.select({ appliedAt: ryzeMemoryProjectionOutbox.appliedAt })
    .from(ryzeMemoryProjectionOutbox)
    .where(eq(ryzeMemoryProjectionOutbox.status, "applied"))
    .orderBy(desc(ryzeMemoryProjectionOutbox.appliedAt))
    .limit(1);
  const counts = { pending: 0, inFlight: 0, applied: 0, failed: 0 };
  for (const row of rows) {
    if (row.status === "in_flight") counts.inFlight = Number(row.count);
    else if (row.status === "pending" || row.status === "applied" || row.status === "failed") counts[row.status] = Number(row.count);
  }
  return {
    ...counts,
    lastSuccessfulReplayAt: latestApplied[0]?.appliedAt?.toISOString(),
  };
}

export async function getRyzeIdentity(userId: number) {
  const db = await requireDb();
  const [profile] = await db.select().from(ryzeIdentityProfiles).where(and(eq(ryzeIdentityProfiles.userId, userId), eq(ryzeIdentityProfiles.id, `identity_${userId}`))).limit(1);
  return profile ?? null;
}

export async function ensureRyzeIdentity(userId: number) {
  const db = await requireDb();
  const existing = await getRyzeIdentity(userId);
  if (existing) return existing;
  const profile = { id: `identity_${userId}`, userId, name: "Ryze", role: "single-owner local assistant", description: "A careful local assistant for the owner's approved work.", communicationStyle: "Clear, concise, and explicit about uncertainty and boundaries.", workingPrinciples: "Protect owner data, preserve sources, use bounded actions, and never bypass permissions.", version: 1 } as const;
  await db.insert(ryzeIdentityProfiles).values(profile);
  await db.insert(ryzeIdentityRevisions).values({ id: `identity_revision_${userId}_1`, profileId: profile.id, userId: profile.userId, name: profile.name, role: profile.role, description: profile.description, communicationStyle: profile.communicationStyle, workingPrinciples: profile.workingPrinciples, version: profile.version, changedBy: "system_process" });
  return getRyzeIdentity(userId);
}

export async function listIdentityRevisions(userId: number) {
  const db = await requireDb();
  return db.select().from(ryzeIdentityRevisions).where(eq(ryzeIdentityRevisions.userId, userId)).orderBy(desc(ryzeIdentityRevisions.version));
}

export async function updateRyzeIdentity(userId: number, input: { name: string; role: string; description: string; communicationStyle: string; workingPrinciples: string }) {
  const db = await requireDb();
  const current = await ensureRyzeIdentity(userId);
  const version = current!.version + 1;
  const values = { name: input.name.trim().slice(0, 120), role: input.role.trim().slice(0, 240), description: input.description.trim().slice(0, 2000), communicationStyle: input.communicationStyle.trim().slice(0, 2000), workingPrinciples: input.workingPrinciples.trim().slice(0, 4000) };
  await db.insert(ryzeIdentityRevisions).values({ id: `identity_revision_${userId}_${version}`, profileId: current!.id, userId, ...values, version, changedBy: "owner" });
  await db.update(ryzeIdentityProfiles).set({ ...values, version, updatedAt: new Date() }).where(and(eq(ryzeIdentityProfiles.id, current!.id), eq(ryzeIdentityProfiles.userId, userId)));
  return getRyzeIdentity(userId);
}

export async function createSystemMemory(userId: number, input: { memoryType: MemoryType; content: string; tags: string[]; sourceRef?: string; derivedFrom?: string; sensitivity?: MemorySensitivity }) {
  const db = await requireDb();
  const id = `sysmem_${nanoid(14)}`;
  await db.insert(ryzeSystemMemory).values({ id, userId, memoryType: input.memoryType, content: input.content.slice(0, 5000), tags: JSON.stringify(input.tags.slice(0, 12)), sourceSystemId: MEMORY_SOURCE_SYSTEM_ID, branchId: "main", sourceRef: input.sourceRef ?? null, derivedFrom: input.derivedFrom ?? null, createdBy: "owner", version: 1, status: "active", sensitivity: input.sensitivity ?? "normal", syncStatus: "local" });
  const [created] = await db.select().from(ryzeSystemMemory).where(and(eq(ryzeSystemMemory.id, id), eq(ryzeSystemMemory.userId, userId))).limit(1);
  return created!;
}

export async function searchSystemMemory(userId: number, input: MemorySearchOptions = {}) {
  const db = await requireDb();
  const filters = [eq(ryzeSystemMemory.userId, userId), inArray(ryzeSystemMemory.status, statusFilters(input))];
  const textFilter = searchTextFilter(ryzeSystemMemory.content, ryzeSystemMemory.tags, input.query);
  if (textFilter) filters.push(textFilter);
  const rows = await db.select().from(ryzeSystemMemory).where(and(...filters))
    .orderBy(desc(ryzeSystemMemory.updatedAt), desc(ryzeSystemMemory.createdAt)).limit(MAX_SEARCH_CANDIDATES);
  return rankMemorySearchResults(rows, input.query, { ...input, limit: input.limit ?? 20 });
}

export async function listSystemMemory(userId: number) {
  const db = await requireDb();
  return db.select().from(ryzeSystemMemory).where(eq(ryzeSystemMemory.userId, userId)).orderBy(desc(ryzeSystemMemory.updatedAt));
}

export async function searchMemory(userId: number, query: string) {
  const db = await requireDb();
  const terms = query.trim().split(/\s+/).filter((term) => term.length > 2).slice(0, 5);
  if (!terms.length) return db.select().from(ryzeMemory).where(eq(ryzeMemory.userId, userId)).orderBy(desc(ryzeMemory.createdAt)).limit(8);
  const pattern = `%${terms.join("%")}%`;
  return db.select().from(ryzeMemory).where(and(eq(ryzeMemory.userId, userId), like(ryzeMemory.content, pattern))).orderBy(desc(ryzeMemory.createdAt)).limit(8);
}

export async function awardSkill(userId: number, domain: string, success: boolean) {
  const db = await requireDb();
  const existing = await db.select().from(ryzeSkills).where(and(eq(ryzeSkills.userId, userId), eq(ryzeSkills.domain, domain))).limit(1);
  if (!existing[0]) {
    const xp = success ? 10 : 0;
    await db.insert(ryzeSkills).values({ userId, domain, xp, level: 1 + Math.floor(xp / 100), successCount: success ? 1 : 0, failCount: success ? 0 : 1 });
    return;
  }
  const xp = Math.max(0, existing[0].xp + (success ? 10 : -2));
  await db.update(ryzeSkills).set({ xp, level: 1 + Math.floor(xp / 100), successCount: existing[0].successCount + (success ? 1 : 0), failCount: existing[0].failCount + (success ? 0 : 1), updatedAt: new Date() }).where(eq(ryzeSkills.id, existing[0].id));
}

function parseRegistryJson<T>(value: string, field: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new Error(`Protected skill registry ${field} is malformed; inspection failed closed.`);
  }
}

function toSkillRegistryRevision(row: typeof ryzeSkillRegistryRevisions.$inferSelect): SkillRegistryRevision {
  return {
    ...row,
    permissions: parseRegistryJson(row.permissions, "permissions", [] as SkillRegistryRevision["permissions"]),
    dependencies: parseRegistryJson(row.dependencies, "dependencies", [] as string[]),
    inputContract: parseRegistryJson(row.inputContract, "inputContract", {}),
    outputContract: parseRegistryJson(row.outputContract, "outputContract", {}),
  };
}

export async function listSkillRegistryRevisions(userId: number, skillId?: string) {
  const db = await requireDb();
  const filters = [eq(ryzeSkillRegistryRevisions.userId, userId), eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`)];
  if (skillId) filters.push(eq(ryzeSkillRegistryRevisions.skillId, skillId));
  const rows = await db.select().from(ryzeSkillRegistryRevisions)
    .where(and(...filters))
    .orderBy(desc(ryzeSkillRegistryRevisions.updatedAt), desc(ryzeSkillRegistryRevisions.createdAt));
  return rows.map(row => redactSkillRegistryRevision(toSkillRegistryRevision(row)));
}

export async function getSkillRegistryRevision(userId: number, revisionId: string) {
  const db = await requireDb();
  const [row] = await db.select().from(ryzeSkillRegistryRevisions).where(and(
    eq(ryzeSkillRegistryRevisions.id, revisionId),
    eq(ryzeSkillRegistryRevisions.userId, userId),
    eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
  )).limit(1);
  return row ? redactSkillRegistryRevision(toSkillRegistryRevision(row)) : null;
}

function skillRegistryEventValues(userId: number, skillId: string, revision: string, action: "proposed" | "validated" | "approved" | "activated" | "disabled" | "rollback", detail: Record<string, unknown> = {}) {
  return {
    id: `skill_event_${nanoid(14)}`,
    userId,
    ownerScope: `owner:${userId}`,
    skillId,
    revision,
    action,
    detail: JSON.stringify(detail),
    createdAt: new Date(),
  };
}

export async function createSkillRegistryRevision(userId: number, input: {
  skillId: string; name: string; description: string; sourceCatalog: "ecc" | "public"; sourceItemId: string;
  sourceVersion: string; sourceHash: string; activationMode: "declarative" | "adapter_required" | "catalog_only";
  instructionContent: string; contentHash: string; permissions: string[]; dependencies: string[];
  inputContract: Record<string, unknown>; outputContract: Record<string, unknown>;
}) {
  const db = await requireDb();
  const ownerScope = `owner:${userId}`;
  const existing = await db.select().from(ryzeSkillRegistryRevisions).where(and(
    eq(ryzeSkillRegistryRevisions.userId, userId),
    eq(ryzeSkillRegistryRevisions.ownerScope, ownerScope),
    eq(ryzeSkillRegistryRevisions.skillId, input.skillId),
  ));
  if (existing.some(row => row.tier === "core")) throw new Error(`Skill ID ${input.skillId} is reserved for a protected core skill.`);
  const maxRevision = existing.reduce((max, row) => Math.max(max, Number(row.revision.replace(/^v/i, "").split(".")[0]) || 0), 0);
  const revision = `v${maxRevision + 1}`;
  const previousRevision = existing.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.revision ?? null;
  const now = new Date();
  const record: SkillRegistryRevision = {
    id: `skill_rev_${nanoid(14)}`, userId, ownerScope, skillId: input.skillId, name: input.name,
    tier: "evolving", revision, status: "proposed", description: input.description,
    permissions: input.permissions as SkillRegistryRevision["permissions"], dependencies: input.dependencies,
    inputContract: input.inputContract, outputContract: input.outputContract, contentHash: input.contentHash,
    sourceCatalog: input.sourceCatalog, sourceItemId: input.sourceItemId, sourceVersion: input.sourceVersion,
    sourceHash: input.sourceHash, activationMode: input.activationMode, instructionContent: input.instructionContent,
    previousRevision, validationStatus: "not-run", validationEvidence: null, ownerApprovalId: null,
    ownerApprovalAt: null, createdAt: now, updatedAt: now,
  };
  assertValidSkillRegistryRevision(record);
  db.transaction(tx => {
    tx.insert(ryzeSkillRegistryRevisions).values({
      ...record,
      permissions: JSON.stringify(record.permissions), dependencies: JSON.stringify(record.dependencies),
      inputContract: JSON.stringify(record.inputContract), outputContract: JSON.stringify(record.outputContract),
    }).run();
    tx.insert(ryzeSkillRegistryEvents).values(skillRegistryEventValues(userId, record.skillId, revision, "proposed", {
      catalog: input.sourceCatalog, sourceItemId: input.sourceItemId, sourceVersion: input.sourceVersion,
      sourceHash: input.sourceHash, contentHash: input.contentHash, activationMode: input.activationMode,
    })).run();
  });
  return redactSkillRegistryRevision(record);
}

async function ownedSkillRegistryRow(userId: number, revisionId: string) {
  const db = await requireDb();
  const [row] = await db.select().from(ryzeSkillRegistryRevisions).where(and(
    eq(ryzeSkillRegistryRevisions.id, revisionId),
    eq(ryzeSkillRegistryRevisions.userId, userId),
    eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
  )).limit(1);
  if (!row) throw new Error("Skill revision is missing or not owned by this user.");
  return { db, row, record: toSkillRegistryRevision(row) };
}

export async function getSkillRegistryReviewContent(userId: number, revisionId: string) {
  const { record } = await ownedSkillRegistryRow(userId, revisionId);
  return { ...redactSkillRegistryRevision(record), instructionContent: record.instructionContent ?? "" };
}

function assertValidStoredSkillContent(row: typeof ryzeSkillRegistryRevisions.$inferSelect, declarativeOnly = false) {
  const record = toSkillRegistryRevision(row);
  assertValidSkillRegistryRevision(record);
  const digest = crypto.createHash("sha256").update(row.instructionContent ?? "", "utf8").digest("hex");
  if (digest !== row.contentHash || !row.instructionContent || row.instructionContent.length > 4000) {
    throw new Error("Skill content failed the bounded integrity check.");
  }
  if ((declarativeOnly && row.activationMode !== "declarative") || (row.activationMode === "declarative" && record.permissions.some(permission => permission !== "L0_READ"))) {
    throw new Error("Declarative skills may request only L0_READ; adapter-required entries remain unavailable.");
  }
  return { record, digest };
}

export async function validateStoredSkillRegistryRevision(userId: number, revisionId: string, expectedContentHash: string) {
  const db = await requireDb();
  return db.transaction(tx => {
    const [row] = tx.select().from(ryzeSkillRegistryRevisions).where(and(
      eq(ryzeSkillRegistryRevisions.id, revisionId), eq(ryzeSkillRegistryRevisions.userId, userId),
      eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
    )).limit(1).all();
    if (!row) throw new Error("Skill revision is missing or not owned by this user.");
    if (row.status !== "proposed" || row.contentHash !== expectedContentHash) throw new Error("Validation must match the exact proposed revision and content hash.");
    const { record, digest } = assertValidStoredSkillContent(row);
    assertSkillStatusTransition(record.status, "prepared");
    assertSkillStatusTransition("prepared", "isolated");
    assertSkillStatusTransition("isolated", "validated");
    const evidence = `catalog-static-v1:${digest.slice(0, 24)}`;
    const updatedAt = new Date();
    const result = tx.update(ryzeSkillRegistryRevisions).set({ status: "validated", validationStatus: "passed", validationEvidence: evidence, updatedAt })
      .where(and(
        eq(ryzeSkillRegistryRevisions.id, revisionId), eq(ryzeSkillRegistryRevisions.userId, userId),
        eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`), eq(ryzeSkillRegistryRevisions.status, "proposed"),
        eq(ryzeSkillRegistryRevisions.contentHash, expectedContentHash),
      )).run();
    if (result.changes !== 1) throw new Error("Validation changed concurrently; review the current revision before retrying.");
    tx.insert(ryzeSkillRegistryEvents).values(skillRegistryEventValues(userId, row.skillId, row.revision, "validated", { evidence, contentHash: row.contentHash })).run();
    return redactSkillRegistryRevision({ ...record, status: "validated", validationStatus: "passed", validationEvidence: evidence, updatedAt });
  });
}

export async function approveSkillRegistryRevision(userId: number, revisionId: string, expectedContentHash: string) {
  const db = await requireDb();
  return db.transaction(tx => {
    const [row] = tx.select().from(ryzeSkillRegistryRevisions).where(and(
      eq(ryzeSkillRegistryRevisions.id, revisionId), eq(ryzeSkillRegistryRevisions.userId, userId),
      eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
    )).limit(1).all();
    if (!row) throw new Error("Skill revision is missing or not owned by this user.");
    if (row.status !== "validated" || row.validationStatus !== "passed" || row.contentHash !== expectedContentHash) throw new Error("Approval must match the exact validated revision and content hash.");
    if (row.ownerApprovalId !== null || row.ownerApprovalAt !== null) throw new Error("Approval must bind an unapproved validated revision.");
    const { record } = assertValidStoredSkillContent(row);
    const approvalId = `skill_approval_${nanoid(16)}`;
    const approvalAt = new Date();
    const approved: SkillRegistryRevision = { ...record, status: "approved", ownerApprovalId: approvalId, ownerApprovalAt: approvalAt, updatedAt: approvalAt };
    assertSkillStatusTransition(record.status, "approved");
    assertValidSkillRegistryRevision(approved);
    const result = tx.update(ryzeSkillRegistryRevisions).set({ status: "approved", ownerApprovalId: approvalId, ownerApprovalAt: approvalAt, updatedAt: approvalAt })
      .where(and(
        eq(ryzeSkillRegistryRevisions.id, revisionId), eq(ryzeSkillRegistryRevisions.userId, userId),
        eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`), eq(ryzeSkillRegistryRevisions.status, "validated"),
        eq(ryzeSkillRegistryRevisions.contentHash, expectedContentHash),
      )).run();
    if (result.changes !== 1) throw new Error("Approval changed concurrently; review the current validated revision before retrying.");
    tx.insert(ryzeSkillRegistryEvents).values(skillRegistryEventValues(userId, row.skillId, row.revision, "approved", { approvalId, contentHash: row.contentHash })).run();
    return redactSkillRegistryRevision(approved);
  });
}

export async function activateSkillRegistryRevision(userId: number, revisionId: string, expectedContentHash: string) {
  const db = await requireDb();
  return db.transaction(tx => {
    const [row] = tx.select().from(ryzeSkillRegistryRevisions).where(and(
      eq(ryzeSkillRegistryRevisions.id, revisionId), eq(ryzeSkillRegistryRevisions.userId, userId),
      eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
    )).limit(1).all();
    if (!row) throw new Error("Skill revision is missing or not owned by this user.");
    if (row.status !== "approved" || row.activationMode !== "declarative" || row.contentHash !== expectedContentHash) throw new Error("Only an exactly approved declarative revision can be activated; adapter-required entries remain unavailable.");
    const { record } = assertValidStoredSkillContent(row, true);
    const previousActive = tx.select().from(ryzeSkillRegistryRevisions).where(and(
      eq(ryzeSkillRegistryRevisions.userId, userId), eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
      eq(ryzeSkillRegistryRevisions.skillId, row.skillId), eq(ryzeSkillRegistryRevisions.status, "active"),
    )).all();
    if (previousActive.length > 1) throw new Error("Multiple active skill revisions are inconsistent; owner review is required.");
    const previous = previousActive[0];
    if (previous) {
      const previousRecord = assertValidStoredSkillContent(previous).record;
      assertSkillStatusTransition(previousRecord.status, "monitored");
      assertImmutableApprovedFields(previousRecord, previousRecord);
      const updated = tx.update(ryzeSkillRegistryRevisions).set({ status: "monitored", updatedAt: new Date() }).where(and(
        eq(ryzeSkillRegistryRevisions.id, previous.id), eq(ryzeSkillRegistryRevisions.userId, userId),
        eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`), eq(ryzeSkillRegistryRevisions.status, "active"),
        eq(ryzeSkillRegistryRevisions.contentHash, previous.contentHash),
      )).run();
      if (updated.changes !== 1) throw new Error("The previously active revision changed concurrently; review it before retrying activation.");
    }
    assertSkillStatusTransition(record.status, "active");
    const active: SkillRegistryRevision = { ...record, status: "active", updatedAt: new Date() };
    assertImmutableApprovedFields(record, active);
    assertValidSkillRegistryRevision(active);
    const updated = tx.update(ryzeSkillRegistryRevisions).set({ status: "active", updatedAt: active.updatedAt })
      .where(and(
        eq(ryzeSkillRegistryRevisions.id, revisionId), eq(ryzeSkillRegistryRevisions.userId, userId),
        eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`), eq(ryzeSkillRegistryRevisions.status, "approved"),
        eq(ryzeSkillRegistryRevisions.contentHash, expectedContentHash),
      )).run();
    if (updated.changes !== 1) throw new Error("Activation changed concurrently; review the approved revision before retrying.");
    tx.insert(ryzeSkillRegistryEvents).values(skillRegistryEventValues(userId, row.skillId, row.revision, "activated", {
      contentHash: row.contentHash, supersedesRevision: previous?.revision ?? null,
    })).run();
    return redactSkillRegistryRevision(active);
  });
}

export async function disableSkillRegistrySkill(userId: number, skillId: string) {
  const db = await requireDb();
  return db.transaction(tx => {
    const rows = tx.select().from(ryzeSkillRegistryRevisions).where(and(
      eq(ryzeSkillRegistryRevisions.userId, userId), eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
      eq(ryzeSkillRegistryRevisions.skillId, skillId), eq(ryzeSkillRegistryRevisions.status, "active"),
    )).all();
    if (!rows.length) throw new Error("No active owner-scoped skill revision was found.");
    if (rows.length !== 1) throw new Error("Multiple active skill revisions are inconsistent; owner review is required.");
    const [row] = rows;
    const record = toSkillRegistryRevision(row);
    assertValidSkillRegistryRevision(record);
    assertSkillStatusTransition(record.status, "disabled");
    const updatedAt = new Date();
    const updated = tx.update(ryzeSkillRegistryRevisions).set({ status: "disabled", updatedAt }).where(and(
      eq(ryzeSkillRegistryRevisions.id, row.id), eq(ryzeSkillRegistryRevisions.userId, userId),
      eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`), eq(ryzeSkillRegistryRevisions.status, "active"),
      eq(ryzeSkillRegistryRevisions.contentHash, row.contentHash),
    )).run();
    if (updated.changes !== 1) throw new Error("Disable changed concurrently; review the active revision before retrying.");
    tx.insert(ryzeSkillRegistryEvents).values(skillRegistryEventValues(userId, row.skillId, row.revision, "disabled", { contentHash: row.contentHash })).run();
    return redactSkillRegistryRevision({ ...record, status: "disabled", updatedAt });
  });
}

export async function rollbackSkillRegistrySkill(userId: number, skillId: string, targetRevision: string) {
  const db = await requireDb();
  return db.transaction(tx => {
    const rows = tx.select().from(ryzeSkillRegistryRevisions).where(and(
      eq(ryzeSkillRegistryRevisions.userId, userId), eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
      eq(ryzeSkillRegistryRevisions.skillId, skillId),
    )).all();
    const activeRows = rows.filter(row => row.status === "active");
    if (!activeRows.length) throw new Error("No active owner-scoped revision exists to roll back.");
    if (activeRows.length !== 1) throw new Error("Multiple active skill revisions are inconsistent; owner review is required.");
    const currentRow = activeRows[0];
    const targetRow = rows.find(row => row.revision === targetRevision);
    if (!targetRow) throw new Error("Rollback target does not exist.");
    const current = assertValidStoredSkillContent(currentRow).record;
    const target = toSkillRegistryRevision(targetRow);
    assertValidSkillRegistryRevision(target);
    assertValidRollbackPointer(current, target);
    assertSkillStatusTransition(current.status, "rolled_back");
    if (target.status === "monitored") assertSkillStatusTransition(target.status, "active");
    assertImmutableApprovedFields(current, current);
    assertImmutableApprovedFields(target, target);
    const updatedAt = new Date();
    const currentUpdate = tx.update(ryzeSkillRegistryRevisions).set({ status: "rolled_back", updatedAt }).where(and(
      eq(ryzeSkillRegistryRevisions.id, currentRow.id), eq(ryzeSkillRegistryRevisions.userId, userId),
      eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`), eq(ryzeSkillRegistryRevisions.status, "active"),
      eq(ryzeSkillRegistryRevisions.contentHash, currentRow.contentHash),
    )).run();
    if (currentUpdate.changes !== 1) throw new Error("The active rollback revision changed concurrently; review it before retrying.");
    const targetUpdate = tx.update(ryzeSkillRegistryRevisions).set({ status: "active", updatedAt }).where(and(
      eq(ryzeSkillRegistryRevisions.id, targetRow.id), eq(ryzeSkillRegistryRevisions.userId, userId),
      eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`), eq(ryzeSkillRegistryRevisions.status, targetRow.status),
      eq(ryzeSkillRegistryRevisions.contentHash, targetRow.contentHash),
    )).run();
    if (targetUpdate.changes !== 1) throw new Error("The rollback target changed concurrently; review retained history before retrying.");
    tx.insert(ryzeSkillRegistryEvents).values(skillRegistryEventValues(userId, skillId, current.revision, "rollback", {
      fromRevision: current.revision, toRevision: target.revision, targetContentHash: target.contentHash,
    })).run();
    return { fromRevision: current.revision, activeRevision: target.revision };
  });
}

export async function listSkillRegistryEvents(userId: number, skillId: string) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeSkillRegistryEvents).where(and(
    eq(ryzeSkillRegistryEvents.userId, userId), eq(ryzeSkillRegistryEvents.ownerScope, `owner:${userId}`), eq(ryzeSkillRegistryEvents.skillId, skillId),
  )).orderBy(desc(ryzeSkillRegistryEvents.createdAt)).limit(100);
  return rows.map(row => ({ ...row, detail: parseRegistryJson(row.detail, "event detail", {} as Record<string, unknown>) }));
}

export async function listActiveSkillGuidance(userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeSkillRegistryRevisions).where(and(
    eq(ryzeSkillRegistryRevisions.userId, userId), eq(ryzeSkillRegistryRevisions.ownerScope, `owner:${userId}`),
    eq(ryzeSkillRegistryRevisions.status, "active"), eq(ryzeSkillRegistryRevisions.activationMode, "declarative"),
    eq(ryzeSkillRegistryRevisions.validationStatus, "passed"),
  )).orderBy(desc(ryzeSkillRegistryRevisions.updatedAt)).limit(12);
  return rows.filter(row => row.ownerApprovalId && row.ownerApprovalAt && row.permissions === JSON.stringify(["L0_READ"]) && row.instructionContent.length <= 4000)
    .map(row => ({ skillId: row.skillId, name: row.name, description: row.description, instructionContent: row.instructionContent, contentHash: row.contentHash }));
}

export async function saveFileMetadata(userId: number, input: { taskId?: string; storageKey: string; originalName: string; mimeType: string; byteSize: number; category: string; source: "upload" | "generated"; telegramOrigin?: { chatId: string; senderId: string; messageId: string }; sourceFileId?: string; sourceContentHash?: string; generatorLabel?: string; contentHash?: string }) {
  const db = await requireDb();
  const id = `file_${nanoid(14)}`;
  const file = { id, userId, taskId: input.taskId ?? null, storageKey: input.storageKey, url: `/api/files/${id}/download`, originalName: input.originalName, mimeType: input.mimeType, byteSize: input.byteSize, category: input.category, source: input.source, telegramChatId: input.telegramOrigin?.chatId ?? null, telegramSenderId: input.telegramOrigin?.senderId ?? null, telegramMessageId: input.telegramOrigin?.messageId ?? null, sourceFileId: input.sourceFileId ?? null, sourceContentHash: input.sourceContentHash ?? null, generatorLabel: input.generatorLabel ?? null, contentHash: input.contentHash ?? null };
  await db.insert(ryzeFiles).values(file);
  return file;
}

export async function saveTelegramFileMetadata(userId: number, input: { storageKey: string; originalName: string; mimeType: string; byteSize: number; chatId: string; senderId: string; messageId: string }) {
  const db = await requireDb();
  const existing = await db.select().from(ryzeFiles).where(and(
    eq(ryzeFiles.userId, userId),
    eq(ryzeFiles.telegramChatId, input.chatId),
    eq(ryzeFiles.telegramMessageId, input.messageId),
  )).limit(1);
  if (existing[0]) return existing[0];
  const id = `file_${nanoid(14)}`;
  const file = {
    id, userId, taskId: null, storageKey: input.storageKey, url: `/api/files/${id}/download`,
    originalName: input.originalName, mimeType: input.mimeType, byteSize: input.byteSize,
    category: "uploads", source: "telegram" as const, telegramChatId: input.chatId,
    telegramSenderId: input.senderId, telegramMessageId: input.messageId,
  };
  await db.insert(ryzeFiles).values(file).onConflictDoNothing();
  const [saved] = await db.select().from(ryzeFiles).where(and(
    eq(ryzeFiles.userId, userId),
    eq(ryzeFiles.telegramChatId, input.chatId),
    eq(ryzeFiles.telegramMessageId, input.messageId),
  )).limit(1);
  if (!saved) throw new Error("Telegram file metadata could not be persisted.");
  return saved;
}

export async function getLatestTelegramFile(
  userId: number,
  chatId: string,
  senderId: string,
  retentionPolicy: FileRetentionPolicy = PRODUCTION_FILE_RETENTION_POLICY,
) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeFiles).where(and(
    eq(ryzeFiles.userId, userId),
    eq(ryzeFiles.telegramChatId, chatId),
    eq(ryzeFiles.telegramSenderId, senderId),
    eq(ryzeFiles.source, "telegram"),
  )).orderBy(desc(ryzeFiles.createdAt), desc(sql`CAST(${ryzeFiles.telegramMessageId} AS INTEGER)`)).limit(1);
  const file = rows[0] ?? null;
  return file && file.createdAt.getTime() + retentionPolicy.retentionMs > Date.now() ? file : null;
}

export async function getLatestGeneratedTelegramFile(
  userId: number,
  chatId: string,
  senderId: string,
  retentionPolicy: FileRetentionPolicy = PRODUCTION_FILE_RETENTION_POLICY,
) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeFiles).where(and(
    eq(ryzeFiles.userId, userId),
    eq(ryzeFiles.telegramChatId, chatId),
    eq(ryzeFiles.telegramSenderId, senderId),
    eq(ryzeFiles.source, "generated"),
    eq(ryzeFiles.mimeType, "text/markdown"),
  )).orderBy(desc(ryzeFiles.createdAt)).limit(1);
  const file = rows[0] ?? null;
  return file && file.createdAt.getTime() + retentionPolicy.retentionMs > Date.now() ? file : null;
}

export async function getTelegramFileByOrigin(userId: number, chatId: string, messageId: string) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeFiles).where(and(
    eq(ryzeFiles.userId, userId),
    eq(ryzeFiles.telegramChatId, chatId),
    eq(ryzeFiles.telegramMessageId, messageId),
  )).limit(1);
  return rows[0] ?? null;
}

export async function listFiles(
  userId: number,
  retentionPolicy: FileRetentionPolicy = PRODUCTION_FILE_RETENTION_POLICY,
) {
  const db = await requireDb();
  const files = await db.select().from(ryzeFiles).where(eq(ryzeFiles.userId, userId)).orderBy(desc(ryzeFiles.createdAt));
  const cutoff = Date.now() - retentionPolicy.retentionMs;
  return files.filter((file) => file.createdAt.getTime() > cutoff);
}
export async function getFileForUser(
  fileId: string,
  userId: number,
  retentionPolicy: FileRetentionPolicy = PRODUCTION_FILE_RETENTION_POLICY,
) {
  const db = await requireDb();
  const rows = await db.select().from(ryzeFiles).where(and(eq(ryzeFiles.id, fileId), eq(ryzeFiles.userId, userId))).limit(1);
  const file = rows[0] ?? null;
  return file && file.createdAt.getTime() + retentionPolicy.retentionMs > Date.now() ? file : null;
}
export async function getFileForDeletion(fileId: string, userId: number) {
  const db = await requireDb();
  const [file] = await db.select().from(ryzeFiles).where(and(eq(ryzeFiles.id, fileId), eq(ryzeFiles.userId, userId))).limit(1);
  return file ?? null;
}
export async function deleteFileMetadataForUser(fileId: string, userId: number) {
  const db = await requireDb();
  await db.delete(ryzeFiles).where(and(eq(ryzeFiles.id, fileId), eq(ryzeFiles.userId, userId)));
}
export async function listExpiredFiles(cutoff: Date) {
  const db = await requireDb();
  return db.select().from(ryzeFiles).where(lte(ryzeFiles.createdAt, cutoff));
}

export async function getDashboard(
  userId: number,
  retentionPolicy: FileRetentionPolicy = PRODUCTION_FILE_RETENTION_POLICY,
) {
  const db = await requireDb();
  const [settings, sessions, tasks, logs, memory, skills, files] = await Promise.all([
    ensureSettings(userId),
    listSessions(userId),
    db.select().from(ryzeTasks).where(eq(ryzeTasks.userId, userId)).orderBy(desc(ryzeTasks.createdAt)).limit(60),
    db.select().from(ryzeTaskLogs).where(eq(ryzeTaskLogs.userId, userId)).orderBy(desc(ryzeTaskLogs.createdAt)).limit(360),
    db.select().from(ryzeMemory).where(eq(ryzeMemory.userId, userId)).orderBy(desc(ryzeMemory.createdAt)).limit(120),
    db.select().from(ryzeSkills).where(eq(ryzeSkills.userId, userId)).orderBy(desc(ryzeSkills.xp)),
    listFiles(userId, retentionPolicy),
  ]);
  const ownedSettings = requireOwnedRecord(settings, userId);
  const { selfModificationApprovalCodeHash, ...safeSettings } = ownedSettings;
  return scopeDashboardData(userId, {
    settings: { ...safeSettings, selfModificationApprovalCodeConfigured: Boolean(selfModificationApprovalCodeHash) },
    sessions,
    tasks,
    logs,
    memory,
    skills,
    files,
  });
}

export function scopeDashboardData<
  TSettings extends { userId: number },
  TSessions extends { userId: number },
  TTasks extends { userId: number },
  TLogs extends { userId: number },
  TMemory extends { userId: number },
  TSkills extends { userId: number },
  TFiles extends { userId: number },
>(userId: number, dashboard: {
  settings: TSettings;
  sessions: TSessions[];
  tasks: TTasks[];
  logs: TLogs[];
  memory: TMemory[];
  skills: TSkills[];
  files: TFiles[];
}) {
  return {
    settings: requireOwnedRecord(dashboard.settings, userId),
    sessions: filterOwnedRecords(dashboard.sessions, userId),
    tasks: filterOwnedRecords(dashboard.tasks, userId),
    logs: filterOwnedRecords(dashboard.logs, userId),
    memory: filterOwnedRecords(dashboard.memory, userId),
    skills: filterOwnedRecords(dashboard.skills, userId),
    files: filterOwnedRecords(dashboard.files, userId),
  };
}

export function buildUserScopedExport(userId: number, dashboard: any, stage2?: { identity?: unknown; identityRevisions?: unknown[]; systemMemory?: unknown[]; skillRegistry?: unknown[] }) {
  const scoped = scopeDashboardData(userId, dashboard);
  return buildPortableExport({
    settings: scoped.settings,
    sessions: scoped.sessions,
    tasks: scoped.tasks,
    taskLogs: scoped.logs,
    memory: scoped.memory,
    identity: stage2?.identity,
    identityRevisions: stage2?.identityRevisions,
    systemMemory: stage2?.systemMemory,
    skills: scoped.skills,
    skillRegistry: stage2?.skillRegistry ?? [],
    files: scoped.files,
  });
}

export async function exportUserSandbox(userId: number) {
  const [dashboard, identity, identityRevisions, systemMemory, skillRegistry] = await Promise.all([
    getDashboard(userId), ensureRyzeIdentity(userId), listIdentityRevisions(userId), listSystemMemory(userId), listSkillRegistryRevisions(userId),
  ]);
  return buildUserScopedExport(userId, dashboard, { identity, identityRevisions, systemMemory, skillRegistry });
}

export async function upsertWorkerHeartbeat(userId: number, input: {
  workerId: string;
  hostname: string;
  version: string;
  status: "online" | "paused" | "degraded" | "offline";
  automationPaused: boolean;
}) {
  const db = await requireDb();
  await db.insert(ryzeWorkers).values({
    id: input.workerId,
    userId,
    hostname: input.hostname,
    version: input.version,
    status: input.status,
    automationPaused: input.automationPaused,
    lastHeartbeatAt: new Date(),
    updatedAt: new Date(),
  }).onConflictDoUpdate({ target: ryzeWorkers.id, set: {
    userId,
    hostname: input.hostname,
    version: input.version,
    status: input.status,
    automationPaused: input.automationPaused,
    lastHeartbeatAt: new Date(),
    updatedAt: new Date(),
  } });
  const rows = await db.select().from(ryzeWorkers).where(and(eq(ryzeWorkers.id, input.workerId), eq(ryzeWorkers.userId, userId))).limit(1);
  return requireOwnedRecord(rows[0], userId);
}

export async function listWorkerCommands(userId: number, workerId: string, afterId: number) {
  const db = await requireDb();
  return db.select().from(ryzeWorkerCommands)
    .where(and(eq(ryzeWorkerCommands.userId, userId), eq(ryzeWorkerCommands.workerId, workerId), inArray(ryzeWorkerCommands.status, ["queued", "acknowledged"]), sql`${ryzeWorkerCommands.id} > ${afterId}`))
    .orderBy(ryzeWorkerCommands.id).limit(50);
}

export async function updateWorkerCommand(userId: number, workerId: string, commandId: number, status: "acknowledged" | "completed" | "failed") {
  const db = await requireDb();
  await db.update(ryzeWorkerCommands).set({ status, updatedAt: new Date() }).where(and(eq(ryzeWorkerCommands.id, commandId), eq(ryzeWorkerCommands.userId, userId), eq(ryzeWorkerCommands.workerId, workerId)));
}

export async function queueWorkerCommand(userId: number, workerId: string, command: string, payload?: Record<string, unknown>) {
  const db = await requireDb();
  const row = { workerId, userId, command, payload: payload ? JSON.stringify(payload) : null };
  await db.insert(ryzeWorkerCommands).values(row);
  const rows = await db.select().from(ryzeWorkerCommands).where(and(eq(ryzeWorkerCommands.userId, userId), eq(ryzeWorkerCommands.workerId, workerId))).orderBy(desc(ryzeWorkerCommands.id)).limit(1);
  return rows[0];
}

export async function addWorkerEvent(userId: number, input: { workerId: string; level: "info" | "warning" | "error"; eventType: string; message: string }) {
  const db = await requireDb();
  await db.insert(ryzeWorkerEvents).values({ userId, workerId: input.workerId, level: input.level, eventType: input.eventType, message: input.message.slice(0, 2000) });
}

export async function recordRecoveryIncident(userId: number, input: {
  incidentId: string;
  serviceKey: "ryze" | "opencode" | "freellmapi";
  state: "recovered" | "restart_failed" | "restart_denied_unverified_pid" | "rollback_required";
  attempt: number;
  startedAt: string;
  finishedAt: string;
  probeStatus: string;
  httpCode?: number | null;
  pid?: number | null;
  installedRevision: string;
  diagnosticRef: string;
  notificationStatus: "queued" | "not_configured" | "worker_unavailable" | "not_applicable";
}) {
  const db = await requireDb();
  const result = await db.insert(ryzeRecoveryIncidents).values({
    ...input,
    httpCode: input.httpCode ?? null,
    pid: input.pid ?? null,
    createdAt: new Date(),
    userId,
  }).onConflictDoNothing({ target: ryzeRecoveryIncidents.incidentId }).returning();
  return result[0] ?? null;
}

export async function getRecoveryIncident(userId: number, incidentId: string) {
  const db = await requireDb();
  const [row] = await db.select().from(ryzeRecoveryIncidents).where(and(eq(ryzeRecoveryIncidents.incidentId, incidentId), eq(ryzeRecoveryIncidents.userId, userId))).limit(1);
  return row ?? null;
}

export async function listRecoveryIncidents(userId: number, limit = 50) {
  const db = await requireDb();
  return db.select().from(ryzeRecoveryIncidents)
    .where(eq(ryzeRecoveryIncidents.userId, userId))
    .orderBy(desc(ryzeRecoveryIncidents.createdAt))
    .limit(Math.max(1, Math.min(50, Math.floor(limit))));
}
