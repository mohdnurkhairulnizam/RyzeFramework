import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ryzeSessions, ryzeTasks } from "../drizzle/schema";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-stage3-sqlite-transactions-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "stage3-sqlite-transactions-owner");

const db = await import("./db");
let ownerId: number;
let otherOwnerId: number;

beforeAll(async () => {
  await db.ensureLocalOwner();
  ownerId = (await db.getUserByOpenId("stage3-sqlite-transactions-owner"))!.id;
  await db.upsertUser({ openId: "stage3-sqlite-transactions-other", name: "Other owner", loginMethod: "local-password", role: "user" });
  otherOwnerId = (await db.getUserByOpenId("stage3-sqlite-transactions-other"))!.id;
  expect(db.getSqlite().pragma("foreign_keys", { simple: true })).toBe(1);
});

beforeEach(async () => {
  await db.getDb();
  db.getSqlite().prepare("DELETE FROM ryze_sessions WHERE userId IN (?, ?)").run(ownerId, otherOwnerId);
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("Stage 3 synchronous SQLite session deletion", () => {
  it("deletes one owned session and cascades its tasks through real SQLite", async () => {
    const session = await db.createSession(ownerId, "Single-delete regression");
    await db.createTask(ownerId, session.id, "Owned session deletion", "regression");
    expect(await db.deleteSessionForUser(ownerId, session.id)).toEqual({ sessionId: session.id, deleted: true });
    expect(db.getSqlite().prepare("SELECT 1 FROM ryze_sessions WHERE id = ?").get(session.id)).toBeUndefined();
    expect(db.getSqlite().prepare("SELECT 1 FROM ryze_tasks WHERE sessionId = ?").get(session.id)).toBeUndefined();
  });

  it("deletes exactly the selected owned sessions and leaves unselected owned sessions intact", async () => {
    const first = await db.createSession(ownerId, "Bulk-delete first");
    const second = await db.createSession(ownerId, "Bulk-delete second");
    const retained = await db.createSession(ownerId, "Bulk-delete retained");
    await db.createTask(ownerId, first.id, "First owned task", "regression");
    await db.createTask(ownerId, second.id, "Second owned task", "regression");
    const result = await db.deleteSessionsForUser(ownerId, [second.id, first.id, second.id, "  "]);
    expect(result).toEqual({ sessionIds: [second.id, first.id], deleted: true });
    expect(db.getSqlite().prepare("SELECT id FROM ryze_sessions WHERE userId = ? ORDER BY id").all(ownerId)).toEqual([{ id: retained.id }]);
    expect(db.getSqlite().prepare("SELECT sessionId FROM ryze_tasks WHERE userId = ?").all(ownerId)).toEqual([]);
  });

  it("rejects a foreign-owned session without deleting any selected owned session", async () => {
    const owned = await db.createSession(ownerId, "Foreign selection retained");
    const foreign = await db.createSession(otherOwnerId, "Foreign selection retained");
    await expect(db.deleteSessionsForUser(ownerId, [owned.id, foreign.id])).rejects.toThrow("not owned by this account");
    const rows = db.getSqlite().prepare("SELECT id, userId FROM ryze_sessions WHERE id IN (?, ?) ORDER BY id").all(owned.id, foreign.id);
    expect(rows).toEqual(expect.arrayContaining([{ id: owned.id, userId: ownerId }, { id: foreign.id, userId: otherOwnerId }]));
    await expect(db.deleteSessionForUser(ownerId, foreign.id)).rejects.toThrow("Session not found for this owner");
    expect(db.getSqlite().prepare("SELECT userId FROM ryze_sessions WHERE id = ?").get(foreign.id)).toEqual({ userId: otherOwnerId });
  });

  it("rolls back all earlier deletes when a real SQLite statement aborts the bulk transaction", async () => {
    const first = await db.createSession(ownerId, "Rollback first");
    const second = await db.createSession(ownerId, "Rollback second");
    await db.createTask(ownerId, first.id, "Rollback-owned task", "regression");
    const sqlite = db.getSqlite();
    sqlite.exec(`CREATE TRIGGER stage3_test_abort_session_delete
      BEFORE DELETE ON ryze_sessions WHEN OLD.id = '${second.id}'
      BEGIN SELECT RAISE(ABORT, 'stage3 synthetic deletion rollback'); END;`);
    try {
      await expect(db.deleteSessionsForUser(ownerId, [first.id, second.id]))
        .rejects.toThrow("stage3 synthetic deletion rollback");
      const expected = [first, second].map(row => ({ id: row.id })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      expect(sqlite.prepare("SELECT id FROM ryze_sessions WHERE userId = ? ORDER BY id").all(ownerId)).toEqual(expected);
      expect(sqlite.prepare("SELECT 1 FROM ryze_tasks WHERE sessionId = ?").get(first.id)).toBeTruthy();
    } finally {
      sqlite.exec("DROP TRIGGER IF EXISTS stage3_test_abort_session_delete");
    }
  });
});
