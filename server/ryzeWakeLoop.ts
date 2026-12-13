import { and, eq } from "drizzle-orm";
import { getDb } from "./db";
import { executeApprovedImageProposal } from "./selfModification";
import { ryzeSelfModificationProposals, users } from "../drizzle/schema";

export const RYZE_WAKE_INTERVAL_MS = 5_000;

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
    const rows = await db.select({ proposalId: ryzeSelfModificationProposals.id, approvalId: ryzeSelfModificationProposals.approvalId, userId: ryzeSelfModificationProposals.userId, taskId: ryzeSelfModificationProposals.taskId })
      .from(ryzeSelfModificationProposals)
      .innerJoin(users, eq(users.id, ryzeSelfModificationProposals.userId))
      .where(and(eq(ryzeSelfModificationProposals.status, "owner_approved"), eq(ryzeSelfModificationProposals.capabilityKey, "ryze_image_generation")));
    let executed = 0;
    let errors = 0;
    for (const row of rows) {
      if (!row.approvalId) { errors += 1; continue; }
      try {
        await executeApprovedImageProposal(row.userId, row.proposalId, row.approvalId, row.taskId ?? undefined);
        executed += 1;
      } catch {
        errors += 1;
      }
    }
    return { checkedAt, checked: rows.length, executed, skipped: Math.max(0, rows.length - executed - errors), errors };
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
