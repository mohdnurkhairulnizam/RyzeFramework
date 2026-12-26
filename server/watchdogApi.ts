import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { getTelegramControl, getUserByOpenId, getWorkerForUser, queueWorkerCommand, recordRecoveryIncident } from "./db";
import { ENV } from "./_core/env";
import { ownerAuthorization } from "./ownerAuthorization";
import { listActionJournal, recordWatchdogIncidentReference } from "./governedActionJournal";

const incidentSchema = z.object({
  incidentId: z.string().regex(/^[a-f0-9-]{16,64}$/i),
  service: z.enum(["ryze", "opencode", "freellmapi"]),
  state: z.enum(["recovered", "restart_failed", "restart_denied_unverified_pid", "rollback_required"]),
  attempt: z.number().int().min(0).max(3),
  started_at: z.string().max(40),
  finished_at: z.string().max(40),
  probe_status: z.enum(["healthy", "unreachable", "http_error", "credential_unavailable", "restart_failed", "blocked"]),
  http_code: z.number().int().min(100).max(599).nullable(),
  pid: z.number().int().positive().nullable(),
  installed_revision: z.string().max(40),
  diagnostic_ref: z.string().regex(/^incident-[A-Za-z0-9_.-]{1,100}\.json$/),
}).strict();

function loopback(req: Request) {
  const address = req.socket.remoteAddress?.replace(/^::ffff:/, "");
  return address === "127.0.0.1" || address === "::1";
}
function authorized(req: Request) {
  const supplied = (req.header("authorization") ?? "").replace(/^Bearer /, "").trim();
  const expected = ENV.workerToken;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return Boolean(expected && supplied && a.length === b.length && crypto.timingSafeEqual(a, b));
}
function sendError(res: Response, status: number, code: string, message: string) {
  res.status(status).json({ error: { code, message } });
}

export function registerWatchdogRoutes(app: Express) {
  app.post("/api/watchdog/v1/incidents", async (req, res) => {
    if (!ENV.localMode) return void sendError(res, 404, "NOT_FOUND", "Watchdog endpoint is available only in local Ryze mode.");
    if (!loopback(req)) return void sendError(res, 403, "LOOPBACK_ONLY", "Watchdog endpoint is loopback-only.");
    if (!authorized(req)) return void sendError(res, 401, "UNAUTHORIZED_WATCHDOG", "Watchdog authentication failed.");
    const parsed = incidentSchema.safeParse(req.body);
    if (!parsed.success) return void sendError(res, 400, "INVALID_INCIDENT", "Recovery incident payload is invalid.");
    try {
      if (!ENV.workerOwnerOpenId) return void sendError(res, 503, "OWNER_UNAVAILABLE", "Local owner is not configured.");
      const owner = await getUserByOpenId(ENV.workerOwnerOpenId);
      if (!owner) return void sendError(res, 503, "OWNER_UNAVAILABLE", "Local owner is not registered.");
      const userId = ownerAuthorization(owner.id, "telegram_bridge").userId;
      const input = parsed.data;
      const wantsNotice = true;
      const control = wantsNotice ? await getTelegramControl(userId) : null;
      const target = control?.access?.adminTelegramUserId;
      const worker = target && /^\d{1,32}$/.test(target) ? await getWorkerForUser(userId, "primary") : null;
      const canNotify = Boolean(target && /^\d{1,32}$/.test(target) && worker?.status === "online" && !worker.automationPaused);
      const row = await recordRecoveryIncident(userId, {
        incidentId: input.incidentId,
        serviceKey: input.service,
        state: input.state,
        attempt: input.attempt,
        startedAt: input.started_at,
        finishedAt: input.finished_at,
        probeStatus: input.probe_status,
        httpCode: input.http_code,
        pid: input.pid,
        installedRevision: input.installed_revision || "unknown",
        diagnosticRef: input.diagnostic_ref,
        notificationStatus: !wantsNotice ? "not_applicable" : canNotify ? "queued" : target ? "worker_unavailable" : "not_configured",
      });
      if (!row) return res.json({ accepted: true, duplicate: true, notified: false });
      try {
        const latest = (await listActionJournal(`owner:${userId}`)).at(-1);
        if (latest && ["planned", "running", "interrupted"].includes(latest.status)) await recordWatchdogIncidentReference({ ownerScope: `owner:${userId}`, id: latest.id, incidentId: input.diagnostic_ref });
      } catch {
        // Incident persistence and owner notification remain authoritative even if
        // the optional governed-action linkage is unavailable during recovery.
      }
      try {
        // WP-5: convert the recorded incident into a pending Experience Memory
        // candidate. It stays a candidate until the owner approves it.
        const { recordRecoveryIncidentLessonCandidate } = await import("./recoveryIncidentLearning");
        await recordRecoveryIncidentLessonCandidate(userId, input.incidentId);
      } catch {
        // A lesson candidate is optional learning evidence; it must never block
        // incident recording or the owner notification below.
      }
      if (canNotify && target) {
        const text = `Ryze watchdog: ${input.service} recovery state is ${input.state.replaceAll("_", " ")}. Attempt ${input.attempt}/3. Check the dashboard incident panel.`;
        const contentHash = crypto.createHash("sha256").update(text).digest("hex");
        const replyKey = crypto.createHash("sha256").update(`watchdog-notice\0${input.incidentId}`).digest("hex");
        await queueWorkerCommand(userId, "primary", "send_message", {
          chatId: target,
          senderId: target,
          sourceMessageId: `watchdog:${input.incidentId}`,
          replyKey,
          contentHash,
          text,
        });
      }
      return res.json({ accepted: true, duplicate: false, notified: canNotify });
    } catch {
      return void sendError(res, 500, "INCIDENT_WRITE_FAILED", "Recovery incident could not be recorded.");
    }
  });
}
