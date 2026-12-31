import { and, asc, desc, eq, lte } from "drizzle-orm";
import crypto from "node:crypto";
import { ryzeAutomations } from "../drizzle/schema";
import { addTaskLog, createSession, createTask, getDb } from "./db";

// Owner automations (2026-12-26): a recurring owner instruction that the
// existing five-second wake loop fires on its own interval. Each run creates a
// normal owner session + task and executes it through the same chat pipeline
// (runOpenCodeChat), so planner binding, the OpenCode bridge, Owner Direct Mode
// and tool audit apply unchanged. Automations only run while Ryze is running.

export const OWNER_AUTOMATION_MIN_INTERVAL_MINUTES = 1;
export const OWNER_AUTOMATION_MAX_INTERVAL_MINUTES = 525_600;
export const OWNER_AUTOMATION_DUE_LIMIT = 5;

export type AutomationRunnerInput = { userId: number; sessionId: string; taskId: string; prompt: string };
export type AutomationRunner = (input: AutomationRunnerInput) => Promise<{ success: boolean; summary: string }>;
export type AutomationRunOutcome = "completed" | "failed";

export type OwnerAutomationView = {
  id: string; name: string; instruction: string; intervalMinutes: number; status: "active" | "paused";
  nextRunAt: string; lastRunAt: string | null; lastTaskId: string | null; lastOutcome: "completed" | "failed" | null; runCount: number; createdAt: string | null;
};

function cleanName(value: string): string {
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 120) throw new Error("Automation name must be 1-120 characters.");
  return name;
}
function cleanInstruction(value: string): string {
  const instruction = value.trim();
  if (instruction.length < 1 || instruction.length > 4000) throw new Error("Automation instruction must be 1-4000 characters.");
  return instruction;
}
function cleanInterval(value: number): number {
  const minutes = Math.floor(value);
  if (!Number.isFinite(minutes) || minutes < OWNER_AUTOMATION_MIN_INTERVAL_MINUTES || minutes > OWNER_AUTOMATION_MAX_INTERVAL_MINUTES) throw new Error(`Automation interval must be ${OWNER_AUTOMATION_MIN_INTERVAL_MINUTES}-${OWNER_AUTOMATION_MAX_INTERVAL_MINUTES} minutes.`);
  return minutes;
}
function view(row: typeof ryzeAutomations.$inferSelect): OwnerAutomationView {
  return {
    id: row.id, name: row.name, instruction: row.instruction, intervalMinutes: row.intervalMinutes, status: row.status,
    nextRunAt: row.nextRunAt.toISOString(), lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null, lastTaskId: row.lastTaskId ?? null,
    lastOutcome: row.lastOutcome ?? null, runCount: row.runCount, createdAt: row.createdAt ? row.createdAt.toISOString() : null,
  };
}

export async function createOwnerAutomation(input: { ownerId: number; name: string; instruction: string; intervalMinutes: number; firstRunInMinutes?: number }): Promise<OwnerAutomationView> {
  const db = await getDb();
  const now = new Date();
  const firstRunInMinutes = input.firstRunInMinutes === undefined ? input.intervalMinutes : Math.max(0, Math.floor(input.firstRunInMinutes));
  if (firstRunInMinutes > OWNER_AUTOMATION_MAX_INTERVAL_MINUTES) throw new Error("First run delay is too large.");
  const row: typeof ryzeAutomations.$inferSelect = {
    id: `automation_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`,
    userId: input.ownerId, name: cleanName(input.name), instruction: cleanInstruction(input.instruction), intervalMinutes: cleanInterval(input.intervalMinutes),
    status: "active", nextRunAt: new Date(now.getTime() + firstRunInMinutes * 60_000), lastRunAt: null, lastTaskId: null, lastSessionId: null, lastOutcome: null, runCount: 0, createdAt: now, updatedAt: now,
  };
  await db.insert(ryzeAutomations).values(row);
  return view(row);
}

export async function listOwnerAutomations(ownerId: number, limit = 50): Promise<OwnerAutomationView[]> {
  const db = await getDb();
  const rows = await db.select().from(ryzeAutomations).where(eq(ryzeAutomations.userId, ownerId)).orderBy(desc(ryzeAutomations.createdAt)).limit(Math.max(1, Math.min(100, limit)));
  return rows.map(view);
}

export async function setOwnerAutomationStatus(ownerId: number, automationId: string, status: "active" | "paused"): Promise<OwnerAutomationView> {
  const db = await getDb();
  const now = new Date();
  const update: Partial<typeof ryzeAutomations.$inferInsert> = { status, updatedAt: now };
  if (status === "active") update.nextRunAt = now;
  const changed = await db.update(ryzeAutomations).set(update).where(and(eq(ryzeAutomations.id, automationId), eq(ryzeAutomations.userId, ownerId))).returning();
  if (!changed.length) throw new Error("Automation not found for this owner.");
  return view(changed[0]);
}

export async function deleteOwnerAutomation(ownerId: number, automationId: string): Promise<boolean> {
  const db = await getDb();
  const removed = await db.delete(ryzeAutomations).where(and(eq(ryzeAutomations.id, automationId), eq(ryzeAutomations.userId, ownerId))).returning({ id: ryzeAutomations.id });
  return removed.length > 0;
}

const defaultRunner: AutomationRunner = async ({ userId, sessionId, taskId, prompt }) => {
  const { runOpenCodeChat } = await import("./routers/ryze");
  const result = await runOpenCodeChat(userId, sessionId, { id: taskId, prompt });
  return { success: result.success, summary: result.summary };
};

/**
 * Fire every active automation whose nextRunAt is due. Each run is launched in
 * the background (the wake loop is not blocked by a long model turn) and its
 * promise resolves to the outcome after the automation row and task log are
 * updated. Returns the launched promises for tests and diagnostics.
 */
export async function runDueOwnerAutomations(now = new Date(), options: { runner?: AutomationRunner; limit?: number } = {}): Promise<{ due: number; launched: Array<Promise<AutomationRunOutcome>> }> {
  const db = await getDb();
  const due = await db.select().from(ryzeAutomations)
    .where(and(eq(ryzeAutomations.status, "active"), lte(ryzeAutomations.nextRunAt, now)))
    .orderBy(asc(ryzeAutomations.nextRunAt))
    .limit(Math.max(1, Math.min(20, options.limit ?? OWNER_AUTOMATION_DUE_LIMIT)));
  const runner = options.runner ?? defaultRunner;
  const launched: Array<Promise<AutomationRunOutcome>> = [];
  for (const automation of due) {
    try {
      const session = await createSession(automation.userId, `Automation: ${automation.name} #${automation.runCount + 1} ${now.toISOString().slice(0, 16)}`.slice(0, 120));
      const task = await createTask(automation.userId, session.id, automation.instruction, "automation");
      const nextRunAt = new Date(now.getTime() + automation.intervalMinutes * 60_000);
      await db.update(ryzeAutomations).set({ nextRunAt, lastRunAt: now, lastTaskId: task.id, lastSessionId: session.id, runCount: automation.runCount + 1, updatedAt: now })
        .where(and(eq(ryzeAutomations.id, automation.id), eq(ryzeAutomations.userId, automation.userId)));
      await addTaskLog(automation.userId, task.id, "system", "info", `Owner automation "${automation.name}" started (every ${automation.intervalMinutes} minutes; run ${automation.runCount + 1}).`);
      const run = Promise.resolve()
        .then(() => runner({ userId: automation.userId, sessionId: session.id, taskId: task.id, prompt: automation.instruction }))
        .then(async result => {
          const outcome: AutomationRunOutcome = result.success ? "completed" : "failed";
          await db.update(ryzeAutomations).set({ lastOutcome: outcome, updatedAt: new Date() }).where(and(eq(ryzeAutomations.id, automation.id), eq(ryzeAutomations.userId, automation.userId)));
          await addTaskLog(automation.userId, task.id, "system", result.success ? "success" : "error", `Owner automation "${automation.name}" ${outcome}: ${String(result.summary ?? "").slice(0, 500)}`);
          return outcome;
        })
        .catch(async error => {
          const message = error instanceof Error ? error.message : "Automation run failed safely.";
          await db.update(ryzeAutomations).set({ lastOutcome: "failed", updatedAt: new Date() }).where(and(eq(ryzeAutomations.id, automation.id), eq(ryzeAutomations.userId, automation.userId)));
          await addTaskLog(automation.userId, task.id, "system", "error", `Owner automation "${automation.name}" failed: ${message.slice(0, 300)}`).catch(() => undefined);
          return "failed" as const;
        });
      launched.push(run);
    } catch {
      // The automation row stays active with its previous nextRunAt; the next wake cycle retries.
      launched.push(Promise.resolve("failed"));
    }
  }
  return { due: due.length, launched };
}
