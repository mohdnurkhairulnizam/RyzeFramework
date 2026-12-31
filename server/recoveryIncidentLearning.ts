import { and, desc, eq, like } from "drizzle-orm";
import { ryzeMemory, ryzeRecoveryIncidents } from "../drizzle/schema";
import { getDb } from "./db";
import { activeMemoryProvider } from "./memoryProviderRuntime";
import { assertNonSecretContent } from "./nonSecretContent";

/**
 * Stage 3 WP-5 item 10: convert recorded watchdog recovery incidents into
 * Experience Memory candidates through the Stage 2 memory contract.
 *
 * The candidate is deterministic, bounded, sanitized, owner-scoped and
 * idempotent per incident. It is only a candidate: nothing becomes active
 * Experience Memory until the owner approves it through the dashboard.
 * Recovery incidents never grant permissions, change policy, or trigger a
 * retry by themselves.
 */
export const RECOVERY_INCIDENT_SOURCE_SYSTEM = "watchdog-recovery-incident" as const;
export const RECOVERY_INCIDENT_SOURCE_REF_PREFIX = "recovery-incident:" as const;
export const RECOVERY_INCIDENT_LESSON_MAX_CHARS = 1000 as const;
const STORED_MEMORY_SOURCE_SYSTEM = "local-ryze" as const;

export type RecoveryIncidentState = "recovered" | "restart_failed" | "restart_denied_unverified_pid" | "rollback_required";

const STATE_SUMMARY: Record<RecoveryIncidentState, string> = {
  recovered: "The bounded watchdog restart restored a healthy probe for this service.",
  restart_failed: "The bounded watchdog restart did not restore a healthy probe; treat the active revision as suspect until a rollback decision is recorded.",
  restart_denied_unverified_pid: "The watchdog refused to restart because the recorded process identity could not be verified; no process was stopped.",
  rollback_required: "The watchdog reported that the active revision may be unhealthy and a rollback decision is required before the service is trusted again.",
};

export type RecoveryIncidentLessonCandidateInput = {
  incidentId: string;
  serviceKey: string;
  state: RecoveryIncidentState;
  attempt: number;
  probeStatus: string;
  httpCode: number | null;
  pid: number | null;
  installedRevision: string;
};

export function recoveryIncidentSourceRef(incidentId: string) {
  return `${RECOVERY_INCIDENT_SOURCE_REF_PREFIX}${incidentId}`;
}

/**
 * Deterministic, sanitized lesson text. Only bounded operational fields from the
 * incident record are used; no logs, prompts, paths, credentials or payloads.
 */
export function describeRecoveryIncident(incident: RecoveryIncidentLessonCandidateInput): string {
  const http = typeof incident.httpCode === "number" ? `, http=${incident.httpCode}` : "";
  const pid = typeof incident.pid === "number" ? `, pid=${incident.pid}` : "";
  const summary = STATE_SUMMARY[incident.state] ?? "The watchdog recorded this recovery state.";
  const text = `Watchdog recovery incident ${incident.incidentId} (${incident.serviceKey}): state=${incident.state}, attempt=${incident.attempt}/3, probe=${incident.probeStatus}${http}${pid}, installed revision ${incident.installedRevision || "unknown"}. ${summary}`;
  return text.slice(0, RECOVERY_INCIDENT_LESSON_MAX_CHARS);
}

function incidentTags(incident: RecoveryIncidentLessonCandidateInput) {
  return ["recovery-incident", `service:${incident.serviceKey}`, `state:${incident.state}`].map(tag => tag.slice(0, 80));
}

export async function recordRecoveryIncidentLessonCandidate(userId: number, incidentId: string): Promise<{ created: boolean; memoryId: string | null }> {
  const db = await getDb();
  const [incident] = await db.select().from(ryzeRecoveryIncidents).where(and(
    eq(ryzeRecoveryIncidents.incidentId, incidentId),
    eq(ryzeRecoveryIncidents.userId, userId),
  )).limit(1);
  if (!incident) return { created: false, memoryId: null };

  const sourceRef = recoveryIncidentSourceRef(incident.incidentId);
  const [existing] = await db.select({ id: ryzeMemory.id }).from(ryzeMemory).where(and(
    eq(ryzeMemory.userId, userId),
    eq(ryzeMemory.sourceRef, sourceRef),
  )).limit(1);
  if (existing) return { created: false, memoryId: existing.id };

  const input: RecoveryIncidentLessonCandidateInput = {
    incidentId: incident.incidentId,
    serviceKey: incident.serviceKey,
    state: incident.state as RecoveryIncidentState,
    attempt: incident.attempt,
    probeStatus: incident.probeStatus.slice(0, 40),
    httpCode: incident.httpCode ?? null,
    pid: incident.pid ?? null,
    installedRevision: (incident.installedRevision || "unknown").slice(0, 40),
  };
  const content = describeRecoveryIncident(input);
  const tags = incidentTags(input);
  assertNonSecretContent(content, ...tags);
  const entry = await activeMemoryProvider.store({
    ownerId: userId,
    category: "experience",
    memoryType: "episodic",
    content,
    tags,
    source: { sourceSystemId: RECOVERY_INCIDENT_SOURCE_SYSTEM, sourceRef, derivedFrom: [incident.incidentId] },
    createdBy: "system_process",
    sensitivity: "normal",
    status: "candidate",
  });
  return { created: true, memoryId: entry?.id ?? null };
}

export type RecoveryIncidentLessonView = {
  memoryId: string;
  incidentId: string;
  status: "candidate" | "active" | "superseded" | "archived" | "legacy_unclassified";
  memoryType: string | null;
  content: string;
  tags: string[];
  createdAt: string | null;
  updatedAt: string | null;
};

function parseTags(value: string) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
}

export async function listRecoveryIncidentLessons(userId: number, limit = 30): Promise<RecoveryIncidentLessonView[]> {
  const db = await getDb();
  const rows = await db.select().from(ryzeMemory).where(and(
    eq(ryzeMemory.userId, userId),
    like(ryzeMemory.sourceRef, `${RECOVERY_INCIDENT_SOURCE_REF_PREFIX}%`),
  )).orderBy(desc(ryzeMemory.createdAt)).limit(Math.max(1, Math.min(50, Math.floor(limit))));
  return rows.map(row => ({
    memoryId: row.id,
    incidentId: (row.sourceRef ?? "").slice(RECOVERY_INCIDENT_SOURCE_REF_PREFIX.length).slice(0, 80),
    status: row.status as RecoveryIncidentLessonView["status"],
    memoryType: row.memoryType ?? null,
    content: row.content,
    tags: parseTags(row.tags),
    createdAt: row.createdAt ? row.createdAt.toISOString() : null,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  }));
}

/**
 * Owner decision for one recovery-incident lesson candidate. Approval activates
 * the Experience Memory lesson for future bounded retrieval; rejection archives
 * it. Any other state, or a memory that is not a recovery-incident candidate,
 * fails closed.
 */
export async function resolveRecoveryIncidentLesson(userId: number, memoryId: string, decision: "approve" | "reject") {
  const db = await getDb();
  const [row] = await db.select().from(ryzeMemory).where(and(
    eq(ryzeMemory.id, memoryId),
    eq(ryzeMemory.userId, userId),
  )).limit(1);
  if (!row || !row.sourceRef?.startsWith(RECOVERY_INCIDENT_SOURCE_REF_PREFIX)) {
    throw new Error("Recovery incident lesson was not found for this owner.");
  }
  if (row.status !== "candidate") throw new Error("Only a pending recovery incident lesson candidate can be resolved.");
  const incidentId = row.sourceRef.slice(RECOVERY_INCIDENT_SOURCE_REF_PREFIX.length);
  if (!incidentId || row.sourceRef !== recoveryIncidentSourceRef(incidentId)) {
    throw new Error("Recovery incident lesson was not found for this owner.");
  }
  const [incident] = await db.select().from(ryzeRecoveryIncidents).where(and(
    eq(ryzeRecoveryIncidents.incidentId, incidentId),
    eq(ryzeRecoveryIncidents.userId, userId),
  )).limit(1);
  if (!incident) throw new Error("Recovery incident lesson was not found for this owner.");

  const input: RecoveryIncidentLessonCandidateInput = {
    incidentId: incident.incidentId,
    serviceKey: incident.serviceKey,
    state: incident.state as RecoveryIncidentState,
    attempt: incident.attempt,
    probeStatus: incident.probeStatus.slice(0, 40),
    httpCode: incident.httpCode ?? null,
    pid: incident.pid ?? null,
    installedRevision: (incident.installedRevision || "unknown").slice(0, 40),
  };
  const expectedContent = describeRecoveryIncident(input);
  if (row.sourceSystemId !== STORED_MEMORY_SOURCE_SYSTEM
    || row.sourceRef !== recoveryIncidentSourceRef(incident.incidentId)
    || row.derivedFrom !== incident.incidentId
    || row.category !== "experience"
    || row.memoryType !== "episodic"
    || row.createdBy !== "system_process"
    || row.content !== expectedContent) {
    throw new Error("Recovery incident lesson was not found for this owner.");
  }

  const now = new Date();
  const status = decision === "approve" ? "active" : "archived";
  const updates: Partial<typeof ryzeMemory.$inferInsert> = decision === "approve"
    ? { status: "active", createdBy: "ryze_candidate_approved", updatedAt: now }
    : { status: "archived", updatedAt: now };
  const updateQuery = db.update(ryzeMemory).set(updates).where(and(
    eq(ryzeMemory.id, memoryId),
    eq(ryzeMemory.userId, userId),
    eq(ryzeMemory.sourceSystemId, STORED_MEMORY_SOURCE_SYSTEM),
    eq(ryzeMemory.sourceRef, recoveryIncidentSourceRef(incident.incidentId)),
    eq(ryzeMemory.derivedFrom, incident.incidentId),
    eq(ryzeMemory.status, "candidate"),
    eq(ryzeMemory.category, "experience"),
    eq(ryzeMemory.memoryType, "episodic"),
    eq(ryzeMemory.createdBy, "system_process"),
    eq(ryzeMemory.content, expectedContent),
  ));
  const changed = await updateQuery.returning({ id: ryzeMemory.id });
  if (changed.length !== 1) throw new Error("Only a pending recovery incident lesson candidate can be resolved.");
  return { memoryId, status };
}
