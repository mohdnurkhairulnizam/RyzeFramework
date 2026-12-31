import express from "express";
import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getTelegramControl: vi.fn(), getUserByOpenId: vi.fn(), getWorkerForUser: vi.fn(),
  queueWorkerCommand: vi.fn(), recordRecoveryIncident: vi.fn(), getRecoveryIncident: vi.fn(),
}));
const learningMocks = vi.hoisted(() => ({ recordRecoveryIncidentLessonCandidate: vi.fn() }));
const noticeKeys = vi.hoisted(() => new Set<string>());
vi.mock("./db", () => mocks);
vi.mock("./recoveryIncidentLearning", () => learningMocks);
vi.mock("./recoveryIncidentNotifications", async importOriginal => {
  const actual = await importOriginal<typeof import("./recoveryIncidentNotifications")>();
  return { ...actual, queueRecoveryNotice: async (userId: number, incident: { incidentId: string; serviceKey: string; state: string; attempt: number }, target: string) => {
    if (noticeKeys.has(incident.incidentId)) return { id: 1 };
    const row = await mocks.queueWorkerCommand(userId, "primary", "send_message", {
      chatId: target, senderId: target, sourceMessageId: actual.recoveryNoticeSourceId(incident.incidentId),
      replyKey: actual.recoveryNoticeReplyKey(incident.incidentId), text: actual.recoveryNoticeText(incident),
    });
    noticeKeys.add(incident.incidentId);
    return row;
  } };
});
vi.mock("./_core/env", () => ({ ENV: { localMode: true, workerToken: "test-watchdog-token", workerOwnerOpenId: "owner" } }));

import { registerWatchdogRoutes } from "./watchdogApi";

describe("watchdog incident endpoint", () => {
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    noticeKeys.clear();
    mocks.getUserByOpenId.mockResolvedValue({ id: 7 });
    mocks.getTelegramControl.mockResolvedValue({ access: { adminTelegramUserId: "123456" } });
    mocks.getWorkerForUser.mockResolvedValue({ status: "online", automationPaused: false });
    mocks.recordRecoveryIncident.mockResolvedValue({ incidentId: "0123456789abcdef0123456789abcdef" });
    mocks.getRecoveryIncident.mockResolvedValue({
      incidentId: valid.incidentId, serviceKey: valid.service, state: valid.state, attempt: valid.attempt,
      startedAt: valid.started_at, finishedAt: valid.finished_at, probeStatus: valid.probe_status,
      httpCode: valid.http_code, pid: valid.pid, installedRevision: valid.installed_revision, diagnosticRef: valid.diagnostic_ref,
    });
    mocks.queueWorkerCommand.mockResolvedValue({ id: 1 });
    learningMocks.recordRecoveryIncidentLessonCandidate.mockResolvedValue({ created: true, memoryId: "mem_test" });
    const app = express();
    app.use(express.json());
    registerWatchdogRoutes(app);
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("test server did not bind");
    baseUrl = `http://127.0.0.1:${address.port}/api/watchdog/v1/incidents`;
  });

  afterEach(async () => {
    if (server?.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  const valid = {
    incidentId: "01234567-89ab-cdef-0123-456789abcdef",
    service: "ryze", state: "recovered", attempt: 1,
    started_at: "2026-12-06T00:00:00Z", finished_at: "2026-12-06T00:00:03Z",
    probe_status: "healthy", http_code: 200, pid: 1111,
    installed_revision: "package-1.0.0", diagnostic_ref: "incident-1234-abcd.json",
  };

  it("rejects missing bearer auth and invalid payloads before writing", async () => {
    const denied = await fetch(baseUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(valid) });
    expect(denied.status).toBe(401);
    const invalid = await fetch(baseUrl, { method: "POST", headers: { authorization: "Bearer test-watchdog-token", "content-type": "application/json" }, body: JSON.stringify({ ...valid, service: "other" }) });
    expect(invalid.status).toBe(400);
    expect(mocks.recordRecoveryIncident).not.toHaveBeenCalled();
  });

  it("records under the local owner and queues at most one private-chat notice per incident", async () => {
    mocks.recordRecoveryIncident.mockResolvedValueOnce({ incidentId: valid.incidentId }).mockResolvedValueOnce(null);
    const send = () => fetch(baseUrl, {
      method: "POST",
      headers: { authorization: "Bearer test-watchdog-token", "content-type": "application/json" },
      body: JSON.stringify(valid),
    });
    const first = await send();
    const firstBody = await first.json();
    expect(first.status).toBe(200);
    expect(firstBody).toEqual({ accepted: true, duplicate: false, notified: true });
    expect(mocks.recordRecoveryIncident).toHaveBeenCalledWith(7, expect.objectContaining({
      incidentId: valid.incidentId, serviceKey: "ryze", state: "recovered", notificationStatus: "queued",
    }));
    expect(mocks.queueWorkerCommand).toHaveBeenCalledTimes(1);
    expect(mocks.queueWorkerCommand).toHaveBeenCalledWith(7, "primary", "send_message", expect.objectContaining({ chatId: "123456", senderId: "123456" }));
    expect(learningMocks.recordRecoveryIncidentLessonCandidate).toHaveBeenCalledTimes(1);
    expect(learningMocks.recordRecoveryIncidentLessonCandidate).toHaveBeenCalledWith(7, valid.incidentId);
    const duplicate = await send();
    expect(await duplicate.json()).toEqual({ accepted: true, duplicate: true, notified: false });
    expect(mocks.queueWorkerCommand).toHaveBeenCalledTimes(1);
    expect(learningMocks.recordRecoveryIncidentLessonCandidate).toHaveBeenCalledTimes(1);
  });

  it.each([
    { started_at: "not-a-timestamp" },
    { finished_at: "2026-12-05T00:00:00Z" },
    { installed_revision: "Bearer private-secret" },
    { diagnostic_ref: "../incident-escape.json" },
  ])("rejects malformed diagnostic evidence before persistence: %j", async fields => {
    const response = await fetch(baseUrl, {
      method: "POST", headers: { authorization: "Bearer test-watchdog-token", "content-type": "application/json" },
      body: JSON.stringify({ ...valid, ...fields }),
    });
    expect(response.status).toBe(400);
    expect(mocks.recordRecoveryIncident).not.toHaveBeenCalled();
    expect(mocks.queueWorkerCommand).not.toHaveBeenCalled();
  });

  it("retries the missing first enqueue after intake persistence succeeded but queueing failed", async () => {
    mocks.recordRecoveryIncident.mockResolvedValueOnce({ incidentId: valid.incidentId }).mockResolvedValueOnce(null);
    mocks.queueWorkerCommand.mockRejectedValueOnce(new Error("queue unavailable"));
    const send = () => fetch(baseUrl, {
      method: "POST", headers: { authorization: "Bearer test-watchdog-token", "content-type": "application/json" }, body: JSON.stringify(valid),
    });
    expect((await send()).status).toBe(500);
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ accepted: true, duplicate: true });
    expect(mocks.queueWorkerCommand).toHaveBeenCalledTimes(2);
    expect(mocks.queueWorkerCommand.mock.calls[0][3].replyKey).toBe(mocks.queueWorkerCommand.mock.calls[1][3].replyKey);
  });

  it("rejects duplicate IDs with foreign or changed immutable incident evidence", async () => {
    mocks.recordRecoveryIncident.mockResolvedValue(null);
    mocks.getRecoveryIncident.mockResolvedValueOnce(null).mockResolvedValueOnce({ serviceKey: "opencode" });
    for (let index = 0; index < 2; index += 1) {
      const response = await fetch(baseUrl, {
        method: "POST", headers: { authorization: "Bearer test-watchdog-token", "content-type": "application/json" }, body: JSON.stringify(valid),
      });
      expect(response.status).toBe(409);
    }
    expect(mocks.queueWorkerCommand).not.toHaveBeenCalled();
  });

  it("keeps incident recording and notification authoritative when a lesson candidate cannot be prepared", async () => {
    learningMocks.recordRecoveryIncidentLessonCandidate.mockRejectedValueOnce(new Error("lesson store unavailable"));
    const response = await fetch(baseUrl, {
      method: "POST", headers: { authorization: "Bearer test-watchdog-token", "content-type": "application/json" },
      body: JSON.stringify(valid),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: true, duplicate: false, notified: true });
    expect(mocks.recordRecoveryIncident).toHaveBeenCalledOnce();
    expect(mocks.queueWorkerCommand).toHaveBeenCalledOnce();
  });

  it("does not notify when Telegram receiving is paused or the permanent admin ID is not numeric", async () => {
    mocks.getWorkerForUser.mockResolvedValue({ status: "online", automationPaused: true });
    const response = await fetch(baseUrl, {
      method: "POST", headers: { authorization: "Bearer test-watchdog-token", "content-type": "application/json" },
      body: JSON.stringify({ ...valid, state: "rollback_required" }),
    });
    expect(response.status).toBe(200);
    expect(mocks.queueWorkerCommand).not.toHaveBeenCalled();
    expect(mocks.recordRecoveryIncident).toHaveBeenCalledWith(7, expect.objectContaining({ notificationStatus: "worker_unavailable" }));
  });

  it.each(["restart_failed", "rollback_required"] as const)("notifies the same permanent private-chat identity when recovery is %s", async state => {
    const response = await fetch(baseUrl, {
      method: "POST", headers: { authorization: "Bearer test-watchdog-token", "content-type": "application/json" },
      body: JSON.stringify({ ...valid, state, probe_status: state === "restart_failed" ? "restart_failed" : "blocked" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: true, duplicate: false, notified: true });
    expect(mocks.queueWorkerCommand).toHaveBeenCalledOnce();
    expect(mocks.queueWorkerCommand.mock.calls[0][3]).toMatchObject({ chatId: "123456", senderId: "123456" });
  });
});
