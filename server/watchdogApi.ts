import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { getRecoveryIncident, getTelegramControl, getUserByOpenId, getWorkerForUser, recordRecoveryIncident } from "./db";
import { ENV } from "./_core/env";
import { ownerAuthorization } from "./ownerAuthorization";
import { listActionJournal, recordWatchdogIncidentReference } from "./governedActionJournal";

const incidentSchema = z.object({
  incidentId: z.string().regex(/^[a-f0-9-]{16,64}$/i),
  service: z.enum(["ryze", "opencode", "freellmapi"]),
  state: z.enum(["recovered", "restart_failed", "restart_denied_unverified_pid", "rollback_required"]),
  attempt: z.number().int().min(0).max(3),
  started_at: z.string().max(40).datetime({ offset: true }),
  finished_at: z.string().max(40).datetime({ offset: true }),
  probe_status: z.enum(["healthy", "unreachable", "http_error", "credential_unavailable", "restart_failed", "blocked"]),
  http_code: z.number().int().min(100).max(599).nullable(),
  pid: z.number().int().positive().nullable(),
  installed_revision: z.string().regex(/^(?:[a-f0-9]{40}|package-[0-9A-Za-z.+_-]{1,32}|unknown)$/i),
  diagnostic_ref: z.string().regex(/^incident-[A-Za-z0-9_.-]{1,100}\.json$/),
}).strict().refine(input => Date.parse(input.finished_at) >= Date.parse(input.started_at));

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
      if (!row) {
        const prior = await getRecoveryIncident(userId, input.incidentId);
        if (!prior || prior.serviceKey !== input.service || prior.state !== input.state || prior.attempt !== input.attempt ||
            prior.startedAt !== input.started_at || prior.finishedAt !== input.finished_at || prior.probeStatus !== input.probe_status ||
            prior.httpCode !== input.http_code || prior.pid !== input.pid || prior.installedRevision !== input.installed_revision ||
            prior.diagnosticRef !== input.diagnostic_ref) {
          return void sendError(res, 409, "INCIDENT_IDENTITY_CONFLICT", "Recovery incident identity does not match the recorded owner incident.");
        }
        // Repair only a missing first command using its original idempotency
        // key. A completed/failed command is retained, never automatically resent.
        if (canNotify && target) {
          const { queueRecoveryNotice } = await import("./recoveryIncidentNotifications");
          await queueRecoveryNotice(userId, { incidentId: prior.incidentId, serviceKey: prior.serviceKey, state: prior.state, attempt: prior.attempt }, target);
        }
        return res.json({ accepted: true, duplicate: true, notified: false });
      }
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
        // Delivery state is derived later from this command's acknowledgement
        // (queued -> acknowledged -> completed/failed), never assumed.
        const { queueRecoveryNotice } = await import("./recoveryIncidentNotifications");
        await queueRecoveryNotice(userId, { incidentId: input.incidentId, serviceKey: input.service, state: input.state, attempt: input.attempt }, target);
      }
      return res.json({ accepted: true, duplicate: false, notified: canNotify });
    } catch {
      return void sendError(res, 500, "INCIDENT_WRITE_FAILED", "Recovery incident could not be recorded.");
    }
  });
}
