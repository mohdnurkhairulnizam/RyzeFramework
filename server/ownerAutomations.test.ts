import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-owner-automations-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_DATABASE_PATH", path.join(dataRoot, "ryze.sqlite"));
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "owner-automations-owner");
vi.stubEnv("RYZE_LOCAL_OWNER_NAME", "Owner Automations Test Owner");
vi.stubEnv("RYZE_MEMPALACE_MODE", "disabled");

const db = await import("./db");
const automations = await import("./ownerAutomations");
const { appRouter } = await import("./routers");
const { createOpenCodeLiveToolRegistry } = await import("./openCodeLiveTools");

type Owner = NonNullable<Awaited<ReturnType<typeof db.getUserByOpenId>>>;
let owner: Owner;

beforeAll(async () => {
  await db.getDb();
  owner = await db.ensureLocalOwner();
});

beforeEach(async () => {
  await db.getDb();
  db.getSqlite().exec("DELETE FROM ryze_automations; DELETE FROM ryze_tasks; DELETE FROM ryze_sessions;");
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

function ownerCaller() {
  return appRouter.createCaller({ user: owner, req: {} as never, res: {} as never });
}

describe("owner automation store", () => {
  it("creates, lists, validates, pauses, resumes and deletes owner automations", async () => {
    const created = await automations.createOwnerAutomation({ ownerId: owner.id, name: "  Morning   briefing ", instruction: " Summarise today's calendar and inbox. ", intervalMinutes: 60 });
    expect(created).toMatchObject({ name: "Morning briefing", instruction: "Summarise today's calendar and inbox.", intervalMinutes: 60, status: "active", runCount: 0, lastOutcome: null });
    await expect(automations.createOwnerAutomation({ ownerId: owner.id, name: "x", instruction: "y", intervalMinutes: 0 })).rejects.toThrow(/interval/i);
    await expect(automations.createOwnerAutomation({ ownerId: owner.id, name: "x", instruction: "   ", intervalMinutes: 5 })).rejects.toThrow(/instruction/i);
    expect((await automations.listOwnerAutomations(owner.id)).map(row => row.id)).toEqual([created.id]);

    const paused = await automations.setOwnerAutomationStatus(owner.id, created.id, "paused");
    expect(paused.status).toBe("paused");
    await expect(automations.setOwnerAutomationStatus(owner.id + 999, created.id, "paused")).rejects.toThrow(/not found/i);
    expect(await automations.deleteOwnerAutomation(owner.id + 999, created.id)).toBe(false);
    expect(await automations.deleteOwnerAutomation(owner.id, created.id)).toBe(true);
    expect(await automations.listOwnerAutomations(owner.id)).toEqual([]);
  });
});

describe("owner automation execution", () => {
  it("fires due automations once per interval, runs the instruction through the chat runner, and records the outcome", async () => {
    const created = await automations.createOwnerAutomation({ ownerId: owner.id, name: "Hourly check", instruction: "Check the inbox and report anything urgent.", intervalMinutes: 60, firstRunInMinutes: 0 });
    const now = new Date(Date.now() + 1_000);
    const calls: Array<{ prompt: string; taskId: string; sessionId: string }> = [];
    const runner = async (input: { prompt: string; taskId: string; sessionId: string }) => { calls.push(input); return { success: true, summary: "Inbox checked." }; };

    const early = await automations.runDueOwnerAutomations(new Date(Date.now() - 60_000), { runner });
    expect(early.due).toBe(0);

    const first = await automations.runDueOwnerAutomations(now, { runner });
    expect(first.due).toBe(1);
    expect(await Promise.all(first.launched)).toEqual(["completed"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].prompt).toBe("Check the inbox and report anything urgent.");

    const [row] = await automations.listOwnerAutomations(owner.id);
    expect(row).toMatchObject({ id: created.id, runCount: 1, lastOutcome: "completed", lastTaskId: calls[0].taskId, lastRunAt: now.toISOString(), nextRunAt: new Date(now.getTime() + 60 * 60_000).toISOString() });
    const task = db.getSqlite().prepare("SELECT prompt, action, sessionId FROM ryze_tasks WHERE id = ?").get(calls[0].taskId) as Record<string, unknown>;
    expect(task).toEqual({ prompt: "Check the inbox and report anything urgent.", action: "automation", sessionId: calls[0].sessionId });
    const logs = (db.getSqlite().prepare("SELECT message FROM ryze_task_logs WHERE taskId = ? ORDER BY sequence").all(calls[0].taskId) as Array<{ message: string }>).map(entry => entry.message).join("\n");
    expect(logs).toContain('Owner automation "Hourly check" started');
    expect(logs).toContain('Owner automation "Hourly check" completed: Inbox checked.');

    const sameTick = await automations.runDueOwnerAutomations(now, { runner });
    expect(sameTick.due).toBe(0);
    const later = await automations.runDueOwnerAutomations(new Date(now.getTime() + 61 * 60_000), { runner });
    expect(later.due).toBe(1);
    expect(await Promise.all(later.launched)).toEqual(["completed"]);
    expect((await automations.listOwnerAutomations(owner.id))[0].runCount).toBe(2);
  });

  it("records a failed outcome when the runner throws and does not fire paused automations", async () => {
    const created = await automations.createOwnerAutomation({ ownerId: owner.id, name: "Failing check", instruction: "Do something that fails.", intervalMinutes: 30, firstRunInMinutes: 0 });
    const now = new Date(Date.now() + 1_000);
    const failing = async () => { throw new Error("OpenCode unavailable"); };
    const first = await automations.runDueOwnerAutomations(now, { runner: failing });
    expect(await Promise.all(first.launched)).toEqual(["failed"]);
    const [row] = await automations.listOwnerAutomations(owner.id);
    expect(row).toMatchObject({ id: created.id, runCount: 1, lastOutcome: "failed" });
    const logs = (db.getSqlite().prepare("SELECT message FROM ryze_task_logs WHERE taskId = ? ORDER BY sequence").all(row.lastTaskId!) as Array<{ message: string }>).map(entry => entry.message).join("\n");
    expect(logs).toContain("OpenCode unavailable");

    await automations.setOwnerAutomationStatus(owner.id, created.id, "paused");
    const paused = await automations.runDueOwnerAutomations(new Date(now.getTime() + 120 * 60_000), { runner: async () => ({ success: true, summary: "should not run" }) });
    expect(paused.due).toBe(0);
  });

  it("exposes owner dashboard procedures and live OpenCode tools for automations", async () => {
    const caller = ownerCaller();
    const created = await caller.ryze.createAutomation({ name: "Dashboard automation", instruction: "List my files.", intervalMinutes: 15 });
    expect(created.status).toBe("active");
    expect((await caller.ryze.automations()).map(row => row.id)).toEqual([created.id]);
    expect((await caller.ryze.setAutomationStatus({ automationId: created.id, status: "paused" })).status).toBe("paused");
    expect(await caller.ryze.deleteAutomation({ automationId: created.id })).toEqual({ deleted: true });
    expect(await caller.ryze.automations()).toEqual([]);

    const registry = createOpenCodeLiveToolRegistry();
    expect(registry.list().map(tool => tool.name)).toEqual(expect.arrayContaining(["ryze_schedule_automation", "ryze_list_automations", "ryze_set_automation_status"]));
    const schedule = registry.get("ryze_schedule_automation")!;
    const scheduled = await schedule.execute({ name: "Agent automation", instruction: "Check my files.", intervalMinutes: 10, firstRunInMinutes: 5 }, { ownerId: owner.id } as never);
    expect(scheduled).toMatchObject({ name: "Agent automation", status: "active", intervalMinutes: 10 });
    const listed = await registry.get("ryze_list_automations")!.execute({}, { ownerId: owner.id } as never) as { automations: Array<{ id: string }> };
    expect(listed.automations.map(row => row.id)).toEqual([(scheduled as { automationId: string }).automationId]);
    const paused = await registry.get("ryze_set_automation_status")!.execute({ automationId: (scheduled as { automationId: string }).automationId, status: "paused" }, { ownerId: owner.id } as never);
    expect(paused).toMatchObject({ status: "paused" });
  });
});
