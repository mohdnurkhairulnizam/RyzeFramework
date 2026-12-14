import { and, asc, eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "./db";
import { ryzeGovernedActionJournal } from "../drizzle/schema";
import { digestEvidence, sanitizeEvidence } from "./governedOpenCodeWorkspace";

export const JOURNAL_STATUSES = ["planned", "running", "succeeded", "failed", "interrupted", "rolled_back"] as const;
export type JournalStatus = typeof JOURNAL_STATUSES[number];
export type FailureCategory = "timeout" | "policy" | "scope" | "process" | "test" | "crash" | "unknown";
export type RecoveryDecision = "rollback_required" | "retry_allowed" | "new_proposal_required" | "no_action";

const ownerPattern = /^owner:[0-9]+$/;
const idPattern = /^[A-Za-z0-9_-]{8,120}$/;
function assertId(value: string, label: string) { if (!idPattern.test(value)) throw new Error(`Invalid ${label}.`); }
function assertOwner(value: string) { if (!ownerPattern.test(value)) throw new Error("Invalid owner scope."); }

export async function journalPreAction(input: {
  jobId: string; proposalId: string; ownerScope: string; workspaceId: string; sequence: number;
  actionType: string; methodKey: string; input: unknown; allowedScope: unknown;
  checkpointId?: string; retryOrdinal?: number;
}) {
  assertId(input.jobId, "job identifier"); assertId(input.proposalId, "proposal identifier"); assertId(input.workspaceId, "workspace identifier"); assertOwner(input.ownerScope);
  if (!Number.isSafeInteger(input.sequence) || input.sequence < 0) throw new Error("Invalid journal sequence.");
  const db = await getDb();
  const inputDigest = digestEvidence(input.input);
  const allowedScopeDigest = digestEvidence(input.allowedScope);
  const [row] = await db.insert(ryzeGovernedActionJournal).values({
    id: `action_${nanoid(18)}`, jobId: input.jobId, proposalId: input.proposalId, ownerScope: input.ownerScope,
    workspaceId: input.workspaceId, sequence: input.sequence, actionType: input.actionType.slice(0, 100),
    methodKey: input.methodKey.slice(0, 160), inputDigest, allowedScopeDigest, status: "planned",
    checkpointId: input.checkpointId ?? null, retryOrdinal: input.retryOrdinal ?? 0,
    evidence: sanitizeEvidence({ event: "pre_action", inputDigest, allowedScopeDigest }, 8 * 1024),
  }).returning();
  return row!;
}

export async function startJournalAction(ownerScope: string, jobId: string, id: string) {
  assertOwner(ownerScope); assertId(jobId, "job identifier"); assertId(id, "journal identifier");
  const db = await getDb();
  const result = await db.update(ryzeGovernedActionJournal).set({ status: "running", startedAt: new Date() })
    .where(and(eq(ryzeGovernedActionJournal.id, id), eq(ryzeGovernedActionJournal.jobId, jobId), eq(ryzeGovernedActionJournal.ownerScope, ownerScope), eq(ryzeGovernedActionJournal.status, "planned")));
  return result.changes > 0;
}

export async function bindJournalCheckpoint(input: { ownerScope: string; jobId: string; id: string; checkpointId: string }) {
  assertOwner(input.ownerScope); assertId(input.jobId, "job identifier"); assertId(input.id, "journal identifier"); assertId(input.checkpointId, "checkpoint identifier");
  const db = await getDb();
  const result = await db.update(ryzeGovernedActionJournal).set({ checkpointId: input.checkpointId }).where(and(
    eq(ryzeGovernedActionJournal.id, input.id), eq(ryzeGovernedActionJournal.jobId, input.jobId), eq(ryzeGovernedActionJournal.ownerScope, input.ownerScope), eq(ryzeGovernedActionJournal.status, "running"),
  ));
  return result.changes > 0;
}

export async function finishJournalAction(input: { ownerScope: string; jobId: string; id: string; status: Extract<JournalStatus, "succeeded" | "failed" | "interrupted" | "rolled_back">; result?: unknown; failureCategory?: FailureCategory; evidence?: unknown }) {
  assertOwner(input.ownerScope); assertId(input.jobId, "job identifier"); assertId(input.id, "journal identifier");
  const db = await getDb();
  const evidence = input.evidence === undefined ? null : sanitizeEvidence(input.evidence);
  const result = await db.update(ryzeGovernedActionJournal).set({
    status: input.status, finishedAt: new Date(), resultDigest: input.result === undefined ? null : digestEvidence(input.result),
    failureCategory: input.failureCategory ?? null, evidence,
  }).where(and(eq(ryzeGovernedActionJournal.id, input.id), eq(ryzeGovernedActionJournal.jobId, input.jobId), eq(ryzeGovernedActionJournal.ownerScope, input.ownerScope), input.status === "rolled_back" ? sql`${ryzeGovernedActionJournal.status} IN ('succeeded', 'failed', 'interrupted')` : sql`${ryzeGovernedActionJournal.status} IN ('planned', 'running')`));
  return result.changes > 0;
}

export async function recoverInterruptedActions(ownerScope: string, reason = "process crash or restart") {
  assertOwner(ownerScope);
  const db = await getDb();
  const rows = await db.select().from(ryzeGovernedActionJournal).where(and(eq(ryzeGovernedActionJournal.ownerScope, ownerScope), eq(ryzeGovernedActionJournal.status, "running")));
  for (const row of rows) {
    await db.update(ryzeGovernedActionJournal).set({ status: "interrupted", finishedAt: new Date(), failureCategory: "crash", evidence: sanitizeEvidence({ event: "recovery", reason, priorStatus: row.status }, 8 * 1024) }).where(and(eq(ryzeGovernedActionJournal.id, row.id), eq(ryzeGovernedActionJournal.ownerScope, ownerScope), eq(ryzeGovernedActionJournal.status, "running")));
  }
  return rows.length;
}

export async function recordRecoveryDecision(input: { ownerScope: string; id: string; decision: RecoveryDecision; evidence: unknown }) {
  assertOwner(input.ownerScope); assertId(input.id, "journal identifier");
  const db = await getDb();
  const result = await db.update(ryzeGovernedActionJournal).set({
    recoveryDecision: input.decision,
    recoveryAt: new Date(),
    evidence: sanitizeEvidence({ recoveryDecision: input.decision, ...(typeof input.evidence === "object" && input.evidence ? input.evidence : { detail: input.evidence }) }, 16 * 1024),
  }).where(and(eq(ryzeGovernedActionJournal.id, input.id), eq(ryzeGovernedActionJournal.ownerScope, input.ownerScope), eq(ryzeGovernedActionJournal.status, "interrupted")));
  return result.changes > 0;
}

export async function recordWatchdogIncidentReference(input: { ownerScope: string; id: string; incidentId: string }) {
  assertOwner(input.ownerScope); assertId(input.id, "journal identifier");
  if (!/^incident-[A-Za-z0-9_.-]{1,100}\.json$/.test(input.incidentId)) throw new Error("Invalid watchdog incident reference.");
  const db = await getDb();
  const [row] = await db.select({ evidence: ryzeGovernedActionJournal.evidence }).from(ryzeGovernedActionJournal).where(and(eq(ryzeGovernedActionJournal.id, input.id), eq(ryzeGovernedActionJournal.ownerScope, input.ownerScope))).limit(1);
  if (!row) return false;
  let prior: Record<string, unknown> = {};
  try { const parsed = row.evidence ? JSON.parse(row.evidence) : {}; if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) prior = parsed as Record<string, unknown>; } catch { /* replace malformed evidence with a bounded reference record */ }
  const refs = Array.from(new Set([...(Array.isArray(prior.watchdogIncidentRefs) ? prior.watchdogIncidentRefs.filter((value): value is string => typeof value === "string") : []), input.incidentId])).slice(-64);
  const result = await db.update(ryzeGovernedActionJournal).set({ evidence: sanitizeEvidence({ ...prior, watchdogIncidentRefs: refs }, 16 * 1024) }).where(and(eq(ryzeGovernedActionJournal.id, input.id), eq(ryzeGovernedActionJournal.ownerScope, input.ownerScope)));
  return result.changes > 0;
}

export async function listActionJournal(ownerScope: string, jobId?: string) {
  assertOwner(ownerScope);
  const db = await getDb();
  return db.select().from(ryzeGovernedActionJournal).where(jobId ? and(eq(ryzeGovernedActionJournal.ownerScope, ownerScope), eq(ryzeGovernedActionJournal.jobId, jobId)) : eq(ryzeGovernedActionJournal.ownerScope, ownerScope)).orderBy(asc(ryzeGovernedActionJournal.createdAt), asc(ryzeGovernedActionJournal.sequence));
}

export async function latestActionForJob(ownerScope: string, jobId: string) {
  const rows = await listActionJournal(ownerScope, jobId);
  return rows.at(-1) ?? null;
}
