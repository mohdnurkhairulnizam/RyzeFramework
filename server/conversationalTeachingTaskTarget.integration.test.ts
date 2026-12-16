import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-correction-task-target-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "correction-task-target-owner");

const db = await import("./db");

let ownerId = 0;
let sessionId = "";

beforeAll(async () => {
  await db.getDb();
  ownerId = (await db.ensureLocalOwner()).id;
  sessionId = (await db.createSession(ownerId, "Correction target test")).id;
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("owner correction task targeting", () => {
  it("does not use a previous owner-correction proposal as the next correction's source task", async () => {
    const original = await db.createTask(ownerId, sessionId, "Original owner request", "safe_analysis");
    await new Promise(resolve => setTimeout(resolve, 1100));
    await db.createTask(ownerId, sessionId, "Proposed correction lesson", "owner_correction");

    const latest = await db.getLatestTaskForSession(ownerId, sessionId);

    expect(latest?.id).toBe(original.id);
    expect(latest?.action).toBe("safe_analysis");
  });
});
