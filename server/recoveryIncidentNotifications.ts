import crypto from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { ryzeWorkerCommands } from "../drizzle/schema";
import { getDb, getRecoveryIncident, getTelegramControl, getWorkerForUser, listRecoveryIncidents } from "./db";

// Recovery incidents are append-only, and the incident row only records that a
// notification was queued (or why it was not). Actual delivery is confirmed by
// the Telegram worker's command acknowledgement: send_message commands are
// marked completed only after the worker verifies the expected chat id and
// content hash. This module derives the delivery state from those commands and
// lets the owner retry a failed or never-queued notification.

export type RecoveryNotificationDeliveryState =
  | "not_applicable" | "not_configured" | "not_queued" | "queued" | "acknowledged" | "delivered" | "failed";

export type RecoveryIncidentNotificationView = {
  incidentId: string;
  serviceKey: string;
  state: string;
  attempt: number;
  declaredStatus: "queued" | "not_configured" | "worker_unavailable" | "not_applicable";
  delivery: RecoveryNotificationDeliveryState;
  commandId: number | null;
  commandUpdatedAt: string | null;
  queuedCommands: number;
  canRetry: boolean;
};

type NoticeTarget = { incidentId: string; serviceKey: string; state: string; attempt: number };

export function recoveryNoticeSourceId(incidentId: string) {
  return `watchdog:${incidentId}`;
}

export function recoveryNoticeReplyKey(incidentId: string, retryAttempt = 0) {
  const base = `watchdog-notice\0${incidentId}`;
  return crypto.createHash("sha256").update(retryAttempt > 0 ? `${base}\0retry\0${retryAttempt}` : base).digest("hex");
}

export function recoveryNoticeText(incident: Pick<NoticeTarget, "serviceKey" | "state" | "attempt">) {
  return `Ryze watchdog: ${incident.serviceKey} recovery state is ${incident.state.replaceAll("_", " ")}. Attempt ${incident.attempt}/3. Check the dashboard incident panel.`;
}

export async function queueRecoveryNotice(userId: number, incident: NoticeTarget, targetChatId: string, retryAttempt = 0) {
  const text = recoveryNoticeText(incident);
  const contentHash = crypto.createHash("sha256").update(text).digest("hex");
  const payload = {
    chatId: targetChatId,
    senderId: targetChatId,
    sourceMessageId: recoveryNoticeSourceId(incident.incidentId),
    replyKey: recoveryNoticeReplyKey(incident.incidentId, retryAttempt),
    contentHash,
    text,
  };
  const db = await getDb();
  // better-sqlite3 transactions must be synchronous. Serialize lookup+insert
  // so concurrent intake/retry calls cannot enqueue two identical sends.
  return db.transaction(tx => {
    const existing = tx.select().from(ryzeWorkerCommands).where(and(
      eq(ryzeWorkerCommands.userId, userId),
      eq(ryzeWorkerCommands.workerId, "primary"),
      eq(ryzeWorkerCommands.command, "send_message"),
      sql`json_extract(${ryzeWorkerCommands.payload}, '$.replyKey') = ${payload.replyKey}`,
    )).get();
    if (existing) {
      if (existing.payload !== JSON.stringify(payload)) throw new Error("Recovery notification identity changed; inspect the prior command before retrying.");
      return existing;
    }
    return tx.insert(ryzeWorkerCommands).values({
      userId, workerId: "primary", command: "send_message", payload: JSON.stringify(payload),
    }).returning().get();
  });
}

async function noticeCommands(userId: number, incidentId: string) {
  const db = await getDb();
  return db.select().from(ryzeWorkerCommands).where(and(
    eq(ryzeWorkerCommands.userId, userId),
    eq(ryzeWorkerCommands.command, "send_message"),
    sql`json_extract(${ryzeWorkerCommands.payload}, '$.sourceMessageId') = ${recoveryNoticeSourceId(incidentId)}`,
  )).orderBy(desc(ryzeWorkerCommands.id));
}

function deliveryFromCommandStatus(status: string): RecoveryNotificationDeliveryState {
  if (status === "completed") return "delivered";
  if (status === "failed") return "failed";
  if (status === "acknowledged") return "acknowledged";
  return "queued";
}

export async function describeIncidentNotification(userId: number, incident: {
  incidentId: string; serviceKey: string; state: string; attempt: number;
  notificationStatus: "queued" | "not_configured" | "worker_unavailable" | "not_applicable";
}): Promise<RecoveryIncidentNotificationView> {
  const base = { incidentId: incident.incidentId, serviceKey: incident.serviceKey, state: incident.state, attempt: incident.attempt, declaredStatus: incident.notificationStatus };
  if (incident.notificationStatus === "not_applicable") {
    return { ...base, delivery: "not_applicable", commandId: null, commandUpdatedAt: null, queuedCommands: 0, canRetry: false };
  }
  const commands = await noticeCommands(userId, incident.incidentId);
  const latest = commands[0];
  if (!latest) {
    const control = await getTelegramControl(userId);
    if (!control?.access?.adminTelegramUserId || !/^\d{1,32}$/.test(control.access.adminTelegramUserId)) {
      return { ...base, delivery: "not_configured", commandId: null, commandUpdatedAt: null, queuedCommands: 0, canRetry: false };
    }
    return { ...base, delivery: "not_queued", commandId: null, commandUpdatedAt: null, queuedCommands: 0, canRetry: true };
  }
  const delivery = deliveryFromCommandStatus(latest.status);
  return {
    ...base,
    delivery,
    commandId: latest.id,
    commandUpdatedAt: latest.updatedAt ? latest.updatedAt.toISOString() : null,
    queuedCommands: commands.length,
    canRetry: delivery === "failed",
  };
}

export async function listRecoveryIncidentNotifications(userId: number, limit = 30) {
  const incidents = await listRecoveryIncidents(userId, limit);
  const views: RecoveryIncidentNotificationView[] = [];
  for (const incident of incidents) views.push(await describeIncidentNotification(userId, incident));
  return views;
}

export async function retryRecoveryIncidentNotification(userId: number, incidentId: string) {
  const incident = await getRecoveryIncident(userId, incidentId);
  if (!incident) throw new Error("Recovery incident was not found for this owner.");
  if (incident.notificationStatus === "not_applicable") throw new Error("This incident does not request an owner notification.");
  const current = await describeIncidentNotification(userId, incident);
  if (current.delivery === "delivered") throw new Error("The owner notification was already delivered.");
  if (current.delivery === "queued" || current.delivery === "acknowledged") throw new Error("A notification command is already pending with the Telegram worker.");
  if (current.delivery === "not_configured") throw new Error("The owner Telegram chat is not configured; configure it before retrying.");
  if (current.delivery !== "failed" && current.delivery !== "not_queued") throw new Error("The owner notification cannot be retried in its current state.");
  const control = await getTelegramControl(userId);
  const target = control?.access?.adminTelegramUserId;
  if (!target || !/^\d{1,32}$/.test(target)) throw new Error("The owner Telegram chat is not configured.");
  const worker = await getWorkerForUser(userId, "primary");
  if (!worker || worker.status !== "online" || worker.automationPaused) throw new Error("The Telegram worker is not online; the notification cannot be queued now.");
  const retryAttempt = current.queuedCommands + 1;
  const queued = await queueRecoveryNotice(userId, { incidentId: incident.incidentId, serviceKey: incident.serviceKey, state: incident.state, attempt: incident.attempt }, target, retryAttempt);
  return { incidentId: incident.incidentId, queued: true, commandId: queued?.id ?? null, retryAttempt };
}
