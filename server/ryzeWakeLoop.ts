import { and, eq, lte, ne } from "drizzle-orm";
import { addTaskLog, addTelegramLog, getDb, getWorkerForUser, queueWorkerCommand, updateTask } from "./db";
import { executeApprovedImageProposal } from "./selfModification";
import { ryzeSelfModificationProposals, ryzeTasks, users } from "../drizzle/schema";
import { recoverGovernedOpenCodeStartup } from "./governedOpenCodeRecovery";
import { reconcileGovernedDispatchJobs } from "./governedTaskDispatcher";
import { reconcileSpecialistAssignments } from "./specialistAssignments";
import { runDueOwnerAutomations } from "./ownerAutomations";
import { claimExpiredGroupListening, GROUP_LISTENING_EXPIRY_NOTICE, listeningReplyKey, releaseExpiredGroupListeningClaim } from "./groupListening";
import crypto from "node:crypto";

export const RYZE_WAKE_INTERVAL_MS = 5_000;
export const RYZE_IMAGE_TASK_TIMEOUT_MS = 2 * 60 * 1_000;

export type RyzeClockSnapshot = {
  epochMs: number;
  iso: string;
  localDate: string;
  localTime: string;
  timezone: string;
  weekday: string;
};

export function readRyzeClock(now = new Date()): RyzeClockSnapshot {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZoneName: "longOffset",
  });
  const parts = Object.fromEntries(formatter.formatToParts(now).filter(part => part.type !== "literal").map(part => [part.type, part.value]));
  return {
    epochMs: now.getTime(),
    iso: now.toISOString(),
    localDate: `${parts.year}-${parts.month}-${parts.day}`,
    localTime: `${parts.hour}:${parts.minute}:${parts.second}`,
    timezone: parts.timeZoneName ?? "local",
    weekday: new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(now),
  };
}

export type WakeResult = {
  checkedAt: RyzeClockSnapshot;
  checked: number;
  executed: number;
  skipped: number;
  errors: number;
};

let wakeInProgress = false;

/**
 * The wake loop is deliberately narrow. It can only claim the explicit
 * owner_approved state created by the governed self-modification workflow.
 * It cannot create a proposal, approve a proposal, widen scope, or execute a
 * generic pending task.
 */
export async function runApprovedWorkWake(now = new Date()): Promise<WakeResult> {
  const checkedAt = readRyzeClock(now);
  if (wakeInProgress) return { checkedAt, checked: 0, executed: 0, skipped: 0, errors: 0 };
  wakeInProgress = true;
  try {
    const db = await getDb();
    let recoveryErrors = 0;
    const owners = await db.select({ id: users.id }).from(users);
    for (const owner of owners) {
      try { await recoverGovernedOpenCodeStartup(owner.id); } catch { recoveryErrors += 1; }
      try { await reconcileGovernedDispatchJobs(owner.id); } catch { recoveryErrors += 1; }
      try { await reconcileSpecialistAssignments(owner.id); } catch { recoveryErrors += 1; }
    }
    const rows = await db.select({ proposalId: ryzeSelfModificationProposals.id, approvalId: ryzeSelfModificationProposals.approvalId, userId: ryzeSelfModificationProposals.userId, taskId: ryzeSelfModificationProposals.taskId })
      .from(ryzeSelfModificationProposals)
      .innerJoin(users, eq(users.id, ryzeSelfModificationProposals.userId))
      .where(and(eq(ryzeSelfModificationProposals.status, "owner_approved"), eq(ryzeSelfModificationProposals.capabilityKey, "ryze_image_generation")));
    let executed = 0;
    let errors = recoveryErrors;
    for (const listening of claimExpiredGroupListening(checkedAt.epochMs)) {
      try {
        const worker = await getWorkerForUser(listening.userId, listening.workerId);
        if (!worker || worker.status !== "online" || worker.automationPaused) { releaseExpiredGroupListeningClaim(listening); continue; }
        const replyKey = listeningReplyKey(listening);
        const contentHash = crypto.createHash("sha256").update(GROUP_LISTENING_EXPIRY_NOTICE).digest("hex");
        await queueWorkerCommand(listening.userId, listening.workerId, "send_message", {
          chatId: listening.chatId, text: GROUP_LISTENING_EXPIRY_NOTICE,
          sourceMessageId: listening.messageId, replyKey, contentHash,
        });
        await addTelegramLog(listening.userId, { direction: "system", telegramUserId: listening.senderId, chatId: listening.chatId, messagePreview: GROUP_LISTENING_EXPIRY_NOTICE, status: `group-listening-expired:${replyKey}` });
        executed += 1;
      } catch {
        releaseExpiredGroupListeningClaim(listening);
        errors += 1;
      }
    }
    for (const row of rows) {
      if (!row.approvalId) { errors += 1; continue; }
      try {
        const result = await executeApprovedImageProposal(row.userId, row.proposalId, row.approvalId, row.taskId ?? undefined);
        if (row.taskId) {
          await addTaskLog(row.userId, row.taskId, "ryze", "success", `Approved work completed during the five-second wake cycle: ${result.summary}`);
          await addTaskLog(row.userId, row.taskId, "nerd", "success", `Generated artifact ${result.filename} is available in the owner file store.`);
          await updateTask(row.userId, row.taskId, {
            status: "COMPLETED",
            summary: `${result.summary} Artifact: ${result.filename}.`,
            completedSteps: 2,
            totalSteps: 2,
            completedAt: new Date(),
          });
        }
        executed += 1;
      } catch (error) {
        errors += 1;
        if (row.taskId) {
          const message = error instanceof Error ? error.message : "Approved work failed safely during the wake cycle.";
          await addTaskLog(row.userId, row.taskId, "system", "error", `Approved work failed during the five-second wake cycle: ${message}`);
          await updateTask(row.userId, row.taskId, {
            status: "FAILED",
            summary: "Approved work stopped safely during the wake cycle. Review the activity log and retry only after correcting the reported failure.",
            completedAt: new Date(),
          });
        }
      }
    }
    const deliveredRows = await db.select({ proposalId: ryzeSelfModificationProposals.id, userId: ryzeSelfModificationProposals.userId, taskId: ryzeSelfModificationProposals.taskId })
      .from(ryzeSelfModificationProposals)
      .innerJoin(ryzeTasks, eq(ryzeTasks.id, ryzeSelfModificationProposals.taskId!))
      .where(and(eq(ryzeSelfModificationProposals.status, "delivered"), eq(ryzeSelfModificationProposals.capabilityKey, "ryze_image_generation"), ne(ryzeTasks.status, "COMPLETED")));
    for (const row of deliveredRows) {
      if (!row.taskId) continue;
      const filename = `ryze-cat-${row.proposalId}.svg`;
      const summary = `The approved bounded image capability generated and delivered ${filename}.`;
      await addTaskLog(row.userId, row.taskId, "ryze", "success", `Wake-cycle reconciliation finalized the already-delivered artifact: ${filename}.`);
      await updateTask(row.userId, row.taskId, { status: "COMPLETED", summary, completedSteps: 2, totalSteps: 2, completedAt: new Date() });
    }
    const dueTimers = await db.select({ id: ryzeTasks.id, userId: ryzeTasks.userId, timerDueAt: ryzeTasks.timerDueAt, timerPrompt: ryzeTasks.timerPrompt })
      .from(ryzeTasks)
      .where(and(eq(ryzeTasks.action, "schedule_timer"), eq(ryzeTasks.status, "PENDING"), lte(ryzeTasks.timerDueAt, new Date(checkedAt.epochMs))));
    for (const timer of dueTimers) {
      const reminder = timer.timerPrompt?.trim() || "Your scheduled reminder is due.";
      await addTaskLog(timer.userId, timer.id, "ryze", "success", `Scheduled reminder due: ${reminder}`);
      await updateTask(timer.userId, timer.id, {
        status: "COMPLETED",
        summary: `Reminder due: ${reminder}`,
        completedSteps: 1,
        totalSteps: 1,
        completedAt: new Date(checkedAt.epochMs),
      });
    }
    let automationsDue = 0;
    try { automationsDue = (await runDueOwnerAutomations(new Date(checkedAt.epochMs))).due; } catch { errors += 1; }
    const nowMs = checkedAt.epochMs;
    const imageTasks = await db.select({ id: ryzeTasks.id, userId: ryzeTasks.userId, createdAt: ryzeTasks.createdAt })
      .from(ryzeTasks)
      .where(and(eq(ryzeTasks.action, "create_image"), ne(ryzeTasks.status, "COMPLETED"), ne(ryzeTasks.status, "FAILED")));
    const proposalRows = await db.select({ taskId: ryzeSelfModificationProposals.taskId })
      .from(ryzeSelfModificationProposals)
      .where(eq(ryzeSelfModificationProposals.capabilityKey, "ryze_image_generation"));
    const proposalTaskIds = new Set(proposalRows.map(row => row.taskId).filter((taskId): taskId is string => Boolean(taskId)));
    for (const task of imageTasks) {
      if (proposalTaskIds.has(task.id) || !task.createdAt || nowMs - task.createdAt.getTime() < RYZE_IMAGE_TASK_TIMEOUT_MS) continue;
      await addTaskLog(task.userId, task.id, "system", "error", "Image task timed out before a governed proposal was prepared. No image work was approved or executed.");
      await updateTask(task.userId, task.id, {
        status: "FAILED",
        summary: "Image request stopped safely because no governed proposal was prepared within the two-minute limit. Submit the request again if you still want to continue.",
        completedAt: new Date(nowMs),
      });
    }
    return { checkedAt, checked: rows.length + dueTimers.length + automationsDue, executed: executed + dueTimers.length + automationsDue, skipped: Math.max(0, rows.length - executed - errors), errors };
  } finally {
    wakeInProgress = false;
  }
}

export function startRyzeWakeLoop(): { stop: () => void } {
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped) return;
    void runApprovedWorkWake().catch(() => undefined);
  }, RYZE_WAKE_INTERVAL_MS);
  timer.unref();
  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
    },
  };
}
