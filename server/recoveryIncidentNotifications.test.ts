import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-recovery-notify-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "recovery-notify-owner");

const db = await import("./db");
const notices = await import("./recoveryIncidentNotifications");
let ownerId = 0;

let sequence = 0;
async function recordIncident(notificationStatus: "queued" | "not_configured" | "worker_unavailable" | "not_applicable") {
  sequence += 1;
  const incidentId = `incident-notify-${String(sequence).padStart(4, "0")}`;
  const incident = {
    incidentId, serviceKey: "ryze" as const, state: "recovered" as const, attempt: 1,
    startedAt: "2026-12-26T00:00:00Z", finishedAt: "2026-12-26T00:00:05Z", probeStatus: "healthy-200",
    httpCode: 200, pid: 4242, installedRevision: "rev-test", diagnosticRef: `diag:${incidentId}`, notificationStatus,
  };
  const row = await db.recordRecoveryIncident(ownerId, incident);
  if (!row) throw new Error("Incident was not recorded.");
  return incident;
}

function payloadOf(command: { payload: string | null }) {
  return JSON.parse(command.payload ?? "{}") as Record<string, unknown>;
}

beforeAll(async () => {
  await db.getDb();
  await db.ensureLocalOwner();
  ownerId = (await db.getUserByOpenId("recovery-notify-owner"))!.id;
  await db.setTelegramAdminIdentity(ownerId, "123456789");
  await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "test-host", version: "test", status: "online", automationPaused: false });
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("recovery incident owner notification delivery", () => {
  it("derives queued, acknowledged, and delivered states from the worker command lifecycle", async () => {
    const incident = await recordIncident("queued");
    const command = await notices.queueRecoveryNotice(ownerId, incident, "123456789");
    expect(command?.id).toBeGreaterThan(0);
    const payload = payloadOf(command!);
    expect(payload).toMatchObject({
      chatId: "123456789", senderId: "123456789", sourceMessageId: `watchdog:${incident.incidentId}`,
      replyKey: notices.recoveryNoticeReplyKey(incident.incidentId, 0),
      contentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(payload.text).toBe(notices.recoveryNoticeText(incident));

    const queued = await notices.describeIncidentNotification(ownerId, incident);
    expect(queued).toMatchObject({ incidentId: incident.incidentId, declaredStatus: "queued", delivery: "queued", commandId: command!.id, queuedCommands: 1, canRetry: false });

    await db.updateWorkerCommand(ownerId, "primary", command!.id, "acknowledged");
    expect((await notices.describeIncidentNotification(ownerId, incident)).delivery).toBe("acknowledged");

    await db.updateWorkerCommand(ownerId, "primary", command!.id, "completed");
    const delivered = await notices.describeIncidentNotification(ownerId, incident);
    expect(delivered).toMatchObject({ delivery: "delivered", canRetry: false, queuedCommands: 1 });
    expect(delivered.commandUpdatedAt).toBeTruthy();

    const listed = await notices.listRecoveryIncidentNotifications(ownerId, 30);
    expect(listed.find(item => item.incidentId === incident.incidentId)).toMatchObject({ delivery: "delivered" });
  });

  it("lets the owner retry a failed notification once, with a distinct reply key, and refuses duplicate retries", async () => {
    const incident = await recordIncident("queued");
    const first = await notices.queueRecoveryNotice(ownerId, incident, "123456789");
    await db.updateWorkerCommand(ownerId, "primary", first!.id, "failed");
    const failed = await notices.describeIncidentNotification(ownerId, incident);
    expect(failed).toMatchObject({ delivery: "failed", canRetry: true });

    const retried = await notices.retryRecoveryIncidentNotification(ownerId, incident.incidentId);
    expect(retried).toMatchObject({ incidentId: incident.incidentId, queued: true, retryAttempt: 2 });
    expect(retried.commandId).toBeGreaterThan(first!.id);
    const retryCommand = await db.getWorkerCommand(ownerId, "primary", retried.commandId!);
    const retryPayload = payloadOf(retryCommand!);
    expect(retryPayload.replyKey).toBe(notices.recoveryNoticeReplyKey(incident.incidentId, 2));
    expect(retryPayload.replyKey).not.toBe(payloadOf(first!).replyKey);
    expect(retryPayload.sourceMessageId).toBe(`watchdog:${incident.incidentId}`);
    expect(retryPayload.text).toBe(payloadOf(first!).text);

    const pending = await notices.describeIncidentNotification(ownerId, incident);
    expect(pending).toMatchObject({ delivery: "queued", queuedCommands: 2, canRetry: false });
    await expect(notices.retryRecoveryIncidentNotification(ownerId, incident.incidentId)).rejects.toThrow("already pending");

    await db.updateWorkerCommand(ownerId, "primary", retried.commandId!, "completed");
    expect((await notices.describeIncidentNotification(ownerId, incident)).delivery).toBe("delivered");
    await expect(notices.retryRecoveryIncidentNotification(ownerId, incident.incidentId)).rejects.toThrow("already delivered");
  });

  it("lets the owner queue a notification that was never sent because the worker was unavailable", async () => {
    const incident = await recordIncident("worker_unavailable");
    const notQueued = await notices.describeIncidentNotification(ownerId, incident);
    expect(notQueued).toMatchObject({ delivery: "not_queued", commandId: null, queuedCommands: 0, canRetry: true });
    const retried = await notices.retryRecoveryIncidentNotification(ownerId, incident.incidentId);
    expect(retried).toMatchObject({ queued: true, retryAttempt: 1 });
    const command = await db.getWorkerCommand(ownerId, "primary", retried.commandId!);
    expect(payloadOf(command!)).toMatchObject({ chatId: "123456789", sourceMessageId: `watchdog:${incident.incidentId}`, replyKey: notices.recoveryNoticeReplyKey(incident.incidentId, 1) });
  });

  it("never retries incidents that do not request a notification or lack an owner chat", async () => {
    const notApplicable = await recordIncident("not_applicable");
    const notConfigured = await recordIncident("not_configured");
    await db.setTelegramAdminIdentity(ownerId, "@owner_setup_pending");
    expect(await notices.describeIncidentNotification(ownerId, notApplicable)).toMatchObject({ delivery: "not_applicable", canRetry: false, queuedCommands: 0 });
    expect(await notices.describeIncidentNotification(ownerId, notConfigured)).toMatchObject({ delivery: "not_configured", canRetry: false, queuedCommands: 0 });
    await expect(notices.retryRecoveryIncidentNotification(ownerId, notApplicable.incidentId)).rejects.toThrow("does not request an owner notification");
    await expect(notices.retryRecoveryIncidentNotification(ownerId, notConfigured.incidentId)).rejects.toThrow("not configured");
    await expect(notices.retryRecoveryIncidentNotification(ownerId, "incident-does-not-exist")).rejects.toThrow("not found for this owner");
    await db.setTelegramAdminIdentity(ownerId, "123456789");
    expect(await notices.describeIncidentNotification(ownerId, notConfigured)).toMatchObject({ delivery: "not_queued", canRetry: true });
    expect((await notices.retryRecoveryIncidentNotification(ownerId, notConfigured.incidentId)).queued).toBe(true);
    expect((await db.getRecoveryIncident(ownerId, notConfigured.incidentId))?.notificationStatus).toBe("not_configured");
  });

  it("queues one original command for concurrent and repeated intake, including after completion", async () => {
    const incident = await recordIncident("queued");
    const commands = await Promise.all(Array.from({ length: 8 }, () => notices.queueRecoveryNotice(ownerId, incident, "123456789")));
    expect(new Set(commands.map(command => command?.id)).size).toBe(1);
    expect((await notices.describeIncidentNotification(ownerId, incident)).queuedCommands).toBe(1);
    await db.updateWorkerCommand(ownerId, "primary", commands[0]!.id, "completed");
    expect((await notices.queueRecoveryNotice(ownerId, incident, "123456789"))?.id).toBe(commands[0]!.id);
    expect((await notices.describeIncidentNotification(ownerId, incident)).delivery).toBe("delivered");
    await expect(notices.queueRecoveryNotice(ownerId, { ...incident, state: "restart_failed" }, "123456789")).rejects.toThrow("identity changed");
    await expect(notices.queueRecoveryNotice(ownerId, incident, "999999999")).rejects.toThrow("identity changed");
    expect((await notices.describeIncidentNotification(ownerId, incident)).queuedCommands).toBe(1);
  });

  it("uses one exact retry key when two owner retry requests race", async () => {
    const incident = await recordIncident("queued");
    const command = await notices.queueRecoveryNotice(ownerId, incident, "123456789");
    await db.updateWorkerCommand(ownerId, "primary", command!.id, "failed");
    const attempts = await Promise.allSettled(Array.from({ length: 2 }, () => notices.retryRecoveryIncidentNotification(ownerId, incident.incidentId)));
    expect(attempts.some(item => item.status === "fulfilled")).toBe(true);
    expect((await notices.describeIncidentNotification(ownerId, incident)).queuedCommands).toBe(2);
  });

  it("refuses to queue a retry while the Telegram worker is offline or paused", async () => {
    const incident = await recordIncident("worker_unavailable");
    await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "test-host", version: "test", status: "offline", automationPaused: false });
    await expect(notices.retryRecoveryIncidentNotification(ownerId, incident.incidentId)).rejects.toThrow("not online");
    await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "test-host", version: "test", status: "online", automationPaused: true });
    await expect(notices.retryRecoveryIncidentNotification(ownerId, incident.incidentId)).rejects.toThrow("not online");
    await db.upsertWorkerHeartbeat(ownerId, { workerId: "primary", hostname: "test-host", version: "test", status: "online", automationPaused: false });
    expect((await notices.retryRecoveryIncidentNotification(ownerId, incident.incidentId)).queued).toBe(true);
  });

  it("keeps incidents owner-scoped", async () => {
    await db.upsertUser({ openId: "recovery-notify-other", name: "other", loginMethod: "local-password", role: "user" });
    const other = (await db.getUserByOpenId("recovery-notify-other"))!;
    const incident = await recordIncident("worker_unavailable");
    expect(await db.getRecoveryIncident(other.id, incident.incidentId)).toBeNull();
    await expect(notices.retryRecoveryIncidentNotification(other.id, incident.incidentId)).rejects.toThrow("not found for this owner");
    expect((await notices.listRecoveryIncidentNotifications(other.id)).some(item => item.incidentId === incident.incidentId)).toBe(false);
  });
});
