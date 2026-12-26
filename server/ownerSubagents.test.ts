import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-owner-subagents-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_DATABASE_PATH", path.join(dataRoot, "ryze.sqlite"));
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "owner-subagents-owner");
vi.stubEnv("RYZE_LOCAL_OWNER_NAME", "Owner Subagents Test Owner");
vi.stubEnv("RYZE_MEMPALACE_MODE", "disabled");

const db = await import("./db");
const subagents = await import("./ownerSubagents");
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
  db.getSqlite().exec("DELETE FROM ryze_subagents; DELETE FROM ryze_tasks; DELETE FROM ryze_sessions;");
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

function ownerCaller() {
  return appRouter.createCaller({ user: owner, req: {} as never, res: {} as never });
}

describe("owner sub-agents", () => {
  it("spawns a bounded sub-agent in its own session and task, records its outcome, and keeps the prompt scoped", async () => {
    const parentSession = await db.createSession(owner.id, "Parent session");
    const parentTask = await db.createTask(owner.id, parentSession.id, "Parent goal", "chat");
    const seen: Array<{ prompt: string; taskId: string; sessionId: string }> = [];
    const runner = async (input: { prompt: string; taskId: string; sessionId: string }) => { seen.push(input); return { success: true, summary: "Sub-agent finished: 3 files summarised." }; };

    const spawned = await subagents.spawnOwnerSubagent({ ownerId: owner.id, parentTaskId: parentTask.id, goal: "Summarise the three files in my storage folder.", context: "Owner is preparing a weekly report.", runner });
    expect(spawned.status).toBe("running");
    expect(await spawned.done).toBe("completed");
    expect(seen).toHaveLength(1);
    expect(seen[0].taskId).toBe(spawned.childTaskId);
    expect(seen[0].sessionId).toBe(spawned.childSessionId);
    expect(seen[0].prompt).toContain("Sub-agent task: Summarise the three files in my storage folder.");
    expect(seen[0].prompt).toContain("Context from the parent agent");
    expect(seen[0].prompt).toContain("Work only on this task");

    const listed = await subagents.listOwnerSubagents(owner.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: spawned.subagentId, parentTaskId: parentTask.id, status: "completed", summary: "Sub-agent finished: 3 files summarised.", childTaskId: spawned.childTaskId });
    const childTask = db.getSqlite().prepare("SELECT prompt, action FROM ryze_tasks WHERE id = ?").get(spawned.childTaskId) as Record<string, unknown>;
    expect(childTask.action).toBe("subagent");
    const parentLogs = (db.getSqlite().prepare("SELECT message FROM ryze_task_logs WHERE taskId = ? ORDER BY sequence").all(parentTask.id) as Array<{ message: string }>).map(entry => entry.message).join("\n");
    expect(parentLogs).toContain(`Spawned sub-agent ${spawned.subagentId}`);
    expect(await subagents.getOwnerSubagent(owner.id + 999, spawned.subagentId)).toBeNull();
  });

  it("records a failed sub-agent and rejects goals that are too short", async () => {
    await expect(subagents.spawnOwnerSubagent({ ownerId: owner.id, goal: "short" })).rejects.toThrow(/goal/i);
    const spawned = await subagents.spawnOwnerSubagent({ ownerId: owner.id, goal: "Run a task that will fail safely.", runner: async () => { throw new Error("model unavailable"); } });
    expect(await spawned.done).toBe("failed");
    const found = await subagents.getOwnerSubagent(owner.id, spawned.subagentId);
    expect(found).toMatchObject({ status: "failed", summary: "model unavailable" });
  });

  it("exposes spawn/status procedures and live tools", async () => {
    const caller = ownerCaller();
    const registry = createOpenCodeLiveToolRegistry();
    expect(registry.list().map(tool => tool.name)).toEqual(expect.arrayContaining(["ryze_spawn_subagent", "ryze_subagent_status"]));
    const status = registry.get("ryze_subagent_status")!;
    const empty = await status.execute({}, { ownerId: owner.id } as never);
    expect(empty).toEqual({ subagents: [] });
    expect(() => registry.get("ryze_spawn_subagent")!.validateInput({ goal: "tiny" })).toThrow();
    const listed = await caller.ryze.subagents();
    expect(listed).toEqual([]);
  });
});
