import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-recovery-lesson-test-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-recovery-lesson-owner");

const db = await import("./db");
const learning = await import("./recoveryIncidentLearning");

let ownerId: number;
let otherOwnerId: number;

function incident(overrides: Partial<Parameters<typeof db.recordRecoveryIncident>[1]> = {}) {
  return {
    incidentId: `incident-${Math.random().toString(16).slice(2, 10)}-0000-4000-8000-000000000000`,
    serviceKey: "ryze" as const,
    state: "recovered" as const,
    attempt: 1,
    startedAt: "2026-12-26T00:00:00Z",
    finishedAt: "2026-12-26T00:00:03Z",
    probeStatus: "healthy",
    httpCode: 200,
    pid: 4242,
    installedRevision: "rev-abc123",
    diagnosticRef: "incident-test.json",
    notificationStatus: "queued" as const,
    ...overrides,
  };
}

beforeAll(async () => {
  await db.getDb();
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
  await db.upsertUser({ openId: "ryze-recovery-lesson-other", name: "Other", loginMethod: "local-password", role: "user" });
  otherOwnerId = (await db.getUserByOpenId("ryze-recovery-lesson-other"))!.id;
});

beforeEach(async () => {
  await db.getDb();
  // Recovery incidents are append-only by trigger; each test uses unique incident IDs.
  db.getSqlite().exec("DELETE FROM ryze_memory");
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("recovery incident to Experience Memory candidate", () => {
  it("creates one pending candidate lesson for a recorded incident without activating it", async () => {
    const row = incident();
    await db.recordRecoveryIncident(ownerId, row);

    const first = await learning.recordRecoveryIncidentLessonCandidate(ownerId, row.incidentId);
    expect(first.created).toBe(true);
    expect(first.memoryId).toMatch(/^mem_/);

    const entry = await db.getMemoryForUser(ownerId, first.memoryId!);
    expect(entry).toMatchObject({
      category: "experience",
      memoryType: "episodic",
      status: "candidate",
      createdBy: "system_process",
      sensitivity: "normal",
      sourceRef: `recovery-incident:${row.incidentId}`,
      derivedFrom: row.incidentId,
    });
    expect(entry!.content).toContain(row.incidentId);
    expect(entry!.content).toContain("state=recovered");
    expect(entry!.content).toContain("attempt=1/3");
    expect(entry!.content.length).toBeLessThanOrEqual(learning.RECOVERY_INCIDENT_LESSON_MAX_CHARS);
    expect(JSON.parse(entry!.tags)).toEqual(["recovery-incident", "service:ryze", "state:recovered"]);

    // A candidate is not retrievable as active memory until the owner approves it.
    const active = await db.searchClassifiedMemory(ownerId, { category: "experience", query: row.incidentId });
    expect(active.some(item => item.id === first.memoryId)).toBe(false);
  });

  it("is idempotent per incident and records one candidate for duplicate callbacks", async () => {
    const row = incident({ state: "restart_failed", probeStatus: "restart_failed", httpCode: null });
    await db.recordRecoveryIncident(ownerId, row);

    const first = await learning.recordRecoveryIncidentLessonCandidate(ownerId, row.incidentId);
    const second = await learning.recordRecoveryIncidentLessonCandidate(ownerId, row.incidentId);
    expect(first.created).toBe(true);
    expect(second).toEqual({ created: false, memoryId: first.memoryId });

    const sqlite = db.getSqlite();
    const count = sqlite.prepare("SELECT COUNT(*) AS c FROM ryze_memory WHERE sourceRef = ?").get(`recovery-incident:${row.incidentId}`) as { c: number };
    expect(count.c).toBe(1);
  });

  it("does not create a lesson for a missing incident or another owner's incident", async () => {
    const row = incident();
    await db.recordRecoveryIncident(ownerId, row);

    expect(await learning.recordRecoveryIncidentLessonCandidate(ownerId, "incident-missing")).toEqual({ created: false, memoryId: null });
    expect(await learning.recordRecoveryIncidentLessonCandidate(otherOwnerId, row.incidentId)).toEqual({ created: false, memoryId: null });
    expect(await learning.listRecoveryIncidentLessons(otherOwnerId)).toEqual([]);
  });

  it("keeps the lesson bounded and sanitized even for oversized incident metadata", async () => {
    const row = incident({ installedRevision: "r".repeat(40), probeStatus: "p".repeat(40) });
    await db.recordRecoveryIncident(ownerId, row);
    const created = await learning.recordRecoveryIncidentLessonCandidate(ownerId, row.incidentId);
    const entry = await db.getMemoryForUser(ownerId, created.memoryId!);
    expect(entry!.content.length).toBeLessThanOrEqual(learning.RECOVERY_INCIDENT_LESSON_MAX_CHARS);
    expect(entry!.content).toContain(`installed revision ${"r".repeat(40)}`);

    const oversized = learning.describeRecoveryIncident({
      incidentId: "i".repeat(200), serviceKey: "s".repeat(200), state: "recovered", attempt: 3,
      probeStatus: "p".repeat(200), httpCode: 200, pid: 1, installedRevision: "r".repeat(200),
    });
    expect(oversized.length).toBeLessThanOrEqual(learning.RECOVERY_INCIDENT_LESSON_MAX_CHARS);
  });

  it("lists only the owner's recovery incident lessons with the parsed incident identity", async () => {
    const a = incident();
    const b = incident({ serviceKey: "opencode", state: "rollback_required", probeStatus: "blocked", httpCode: null, pid: null });
    await db.recordRecoveryIncident(ownerId, a);
    await db.recordRecoveryIncident(ownerId, b);
    await learning.recordRecoveryIncidentLessonCandidate(ownerId, a.incidentId);
    await learning.recordRecoveryIncidentLessonCandidate(ownerId, b.incidentId);

    const lessons = await learning.listRecoveryIncidentLessons(ownerId);
    expect(lessons).toHaveLength(2);
    expect(lessons.map(item => item.incidentId).sort()).toEqual([a.incidentId, b.incidentId].sort());
    expect(lessons.every(item => item.status === "candidate")).toBe(true);
    const rollback = lessons.find(item => item.incidentId === b.incidentId)!;
    expect(rollback.content).toContain("state=rollback_required");
    expect(rollback.tags).toContain("service:opencode");
  });

  it("activates a candidate only on explicit owner approval and archives on rejection", async () => {
    const a = incident();
    const b = incident();
    await db.recordRecoveryIncident(ownerId, a);
    await db.recordRecoveryIncident(ownerId, b);
    const approved = await learning.recordRecoveryIncidentLessonCandidate(ownerId, a.incidentId);
    const rejected = await learning.recordRecoveryIncidentLessonCandidate(ownerId, b.incidentId);

    expect(await learning.resolveRecoveryIncidentLesson(ownerId, approved.memoryId!, "approve")).toEqual({ memoryId: approved.memoryId, status: "active" });
    const active = await db.getMemoryForUser(ownerId, approved.memoryId!);
    expect(active).toMatchObject({ status: "active", createdBy: "ryze_candidate_approved" });

    expect(await learning.resolveRecoveryIncidentLesson(ownerId, rejected.memoryId!, "reject")).toEqual({ memoryId: rejected.memoryId, status: "archived" });
    expect((await db.getMemoryForUser(ownerId, rejected.memoryId!))!.status).toBe("archived");

    // A resolved lesson cannot be resolved a second time.
    await expect(learning.resolveRecoveryIncidentLesson(ownerId, approved.memoryId!, "reject")).rejects.toThrow(/pending/);
  });

  it("allows only one competing owner decision to win the candidate CAS", async () => {
    const row = incident();
    await db.recordRecoveryIncident(ownerId, row);
    const created = await learning.recordRecoveryIncidentLessonCandidate(ownerId, row.incidentId);
    const outcomes = await Promise.allSettled([
      learning.resolveRecoveryIncidentLesson(ownerId, created.memoryId!, "approve"),
      learning.resolveRecoveryIncidentLesson(ownerId, created.memoryId!, "reject"),
    ]);

    const fulfilled = outcomes.filter((result) => result.status === "fulfilled");
    expect(fulfilled).toHaveLength(1);
    expect(outcomes.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await db.getMemoryForUser(ownerId, created.memoryId!))!.status).toBe(fulfilled[0].status === "fulfilled" ? fulfilled[0].value.status : "");
  });

  it("rejects an ordinary candidate that spoofs the incident source-reference prefix", async () => {
    const row = incident();
    await db.recordRecoveryIncident(ownerId, row);
    const ordinary = await db.addMemory(ownerId, {
      scope: "evolving", kind: "procedural", category: "experience", memoryType: "procedural",
      content: "An ordinary candidate memory.", tags: ["ordinary"], status: "candidate", createdBy: "system_process",
    });
    db.getSqlite().prepare("UPDATE ryze_memory SET sourceRef = ? WHERE id = ?")
      .run(`recovery-incident:${row.incidentId}spoof`, ordinary);

    await expect(learning.resolveRecoveryIncidentLesson(ownerId, ordinary, "approve")).rejects.toThrow(/not found/);
    expect((await db.getMemoryForUser(ownerId, ordinary))!.status).toBe("candidate");
  });

  it("rejects a candidate whose content no longer matches its recorded incident lesson", async () => {
    const row = incident();
    await db.recordRecoveryIncident(ownerId, row);
    const created = await learning.recordRecoveryIncidentLessonCandidate(ownerId, row.incidentId);
    db.getSqlite().prepare("UPDATE ryze_memory SET content = ? WHERE id = ?").run("forged lesson", created.memoryId);

    await expect(learning.resolveRecoveryIncidentLesson(ownerId, created.memoryId!, "reject")).rejects.toThrow(/not found/);
    expect((await db.getMemoryForUser(ownerId, created.memoryId!))!.status).toBe("candidate");
  });

  it("fails closed for foreign owners and for memories that are not recovery incident lessons", async () => {
    const row = incident();
    await db.recordRecoveryIncident(ownerId, row);
    const created = await learning.recordRecoveryIncidentLessonCandidate(ownerId, row.incidentId);

    await expect(learning.resolveRecoveryIncidentLesson(otherOwnerId, created.memoryId!, "approve")).rejects.toThrow(/not found/);

    const ordinary = await db.addMemory(ownerId, {
      scope: "evolving", kind: "procedural", category: "experience", memoryType: "procedural",
      content: "An ordinary candidate memory that is not a recovery lesson.",
      tags: ["ordinary"], status: "candidate", createdBy: "system_process",
    });
    await expect(learning.resolveRecoveryIncidentLesson(ownerId, ordinary, "approve")).rejects.toThrow(/not found/);
  });
});
