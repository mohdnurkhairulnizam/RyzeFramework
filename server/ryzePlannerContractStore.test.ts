import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reconcileRyzePlannerContractsOnStartup, SQLiteRyzePlannerContractStore } from "./ryzePlannerContractStore";
import { SQLiteRyzePlannerSubtaskStore } from "./ryzePlannerSubtaskStore";
import type { RyzeTaskContract } from "./ryzePlanner";

let sqlite: Database.Database;

function contractFor(ownerId = 1, taskId = "task-a", sessionId = "session-a"): RyzeTaskContract {
  return {
    objective: "Produce and verify a short report",
    userIntent: "The owner requests a report based on supplied evidence",
    deliverables: [{ type: "markdown", description: "A concise report" }],
    subtasks: [{ id: "review", specialist: "researcher", dependsOn: [], description: "Review supplied evidence", completionCriteria: ["Evidence reviewed"] }],
    inputs: ["The owner's request"],
    constraints: ["Do not expand permissions"],
    acceptanceCriteria: ["The report answers the objective"],
    escalation: "Block if evidence is missing",
    contractVersion: "ryze-task-contract-v1",
    ownerId,
    taskId,
    sessionId,
    providerProfileId: "ollama",
    executorProviderProfileId: "freellmapi",
    permissions: ["ryze-live-tool-registry"],
    workspace: { boundary: "opencode-owner-session", paths: "defined-by-each-approved-ryze-tool" },
    limits: { maxSubtasks: 4, maxDeliverables: 3, maxPromptChars: 32000, maxProviderOutputChars: 16000 },
    escalationPolicy: "block-with-reason",
  };
}

function plan(ownerId = 1, taskId = "task-a", sessionId = "session-a") {
  const contract = contractFor(ownerId, taskId, sessionId);
  return { contract, contractDigest: createHash("sha256").update(JSON.stringify(contract)).digest("hex") };
}

function seedDatabase() {
  sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE ryze_sessions (id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE ryze_tasks (id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, sessionId TEXT NOT NULL REFERENCES ryze_sessions(id) ON DELETE CASCADE);
    INSERT INTO users (id) VALUES (1), (2);
    INSERT INTO ryze_sessions (id, userId) VALUES ('session-a', 1), ('session-b', 2);
    INSERT INTO ryze_tasks (id, userId, sessionId) VALUES ('task-a', 1, 'session-a'), ('task-b', 2, 'session-b');
  `);
  const migrationPath = path.resolve(process.cwd(), "drizzle/sqlite/0030_ryze_planner_contracts.sql");
  sqlite.exec(readFileSync(migrationPath, "utf8").replaceAll("--> statement-breakpoint", ""));
  const subtaskMigrationPath = path.resolve(process.cwd(), "drizzle/sqlite/0034_planner_subtask_runs.sql");
  sqlite.exec(readFileSync(subtaskMigrationPath, "utf8").replaceAll("--> statement-breakpoint", ""));
}

beforeEach(seedDatabase);
afterEach(() => sqlite.close());

describe("durable Ryze planner contract lifecycle", () => {
  it("persists an immutable snapshot with owner/task/session/provider/digest bindings", () => {
    const store = new SQLiteRyzePlannerContractStore(sqlite, () => 1_797_600_000_000);
    const prepared = plan();
    const record = store.create(prepared);

    expect(record).toMatchObject({
      ownerId: 1,
      taskId: "task-a",
      sessionId: "session-a",
      contractDigest: prepared.contractDigest,
      plannerProviderProfileId: "ollama",
      executorProviderProfileId: "freellmapi",
      status: "PREPARED",
      verificationEvidenceDigest: null,
      stopReason: null,
    });
    expect(record.contract).toEqual(prepared.contract);
    expect(store.get(2, record.contractId)).toBeNull();
  });

  it("rejects stale or cross-owner task/session bindings before writing a contract", () => {
    const store = new SQLiteRyzePlannerContractStore(sqlite);
    expect(() => store.create(plan(2, "task-a", "session-a"))).toThrow(/owner\/task\/session binding/);
    expect(() => store.create(plan(1, "task-a", "session-b"))).toThrow(/owner\/task\/session binding/);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_planner_contracts").get()).toEqual({ count: 0 });
  });

  it("rejects duplicate task contracts rather than replaying an earlier plan", () => {
    const store = new SQLiteRyzePlannerContractStore(sqlite);
    const prepared = plan();
    store.create(prepared);
    expect(() => store.create(prepared)).toThrow(/refusing replay or duplicate dispatch/);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_planner_contracts WHERE ownerId = 1 AND taskId = 'task-a'").get()).toEqual({ count: 1 });
  });

  it("persists owner-bound specialist runs, enforces bounded transitions, and reconciles running work after restart", () => {
    const contracts = new SQLiteRyzePlannerContractStore(sqlite);
    const prepared = contracts.create(plan());
    const runs = new SQLiteRyzePlannerSubtaskStore(sqlite, () => 1_797_600_000_000);
    const created = runs.create({ contract: prepared.contract, contractDigest: prepared.contractDigest, subtaskId: "review", openCodeSessionId: "session-review-1" });
    expect(created).toMatchObject({ ownerId: 1, contractId: prepared.contractId, specialistRole: "researcher", status: "PLANNED", attemptNumber: 0 });
    expect(runs.get(2, "session-review-1")).toBeNull();

    runs.transition({ ownerId: 1, contractId: prepared.contractId, subtaskId: "review", expected: "PLANNED", status: "RUNNING" });
    expect(() => runs.transition({ ownerId: 1, contractId: prepared.contractId, subtaskId: "review", expected: "RUNNING", status: "COMPLETED" })).toThrow(/result digest/);
    expect(runs.reconcile(1)).toBe(1);
    expect(runs.get(1, "session-review-1")).toMatchObject({ status: "INTERRUPTED", attemptNumber: 1 });
  });

  it("enforces compare-and-set state transitions and requires verified evidence", () => {
    const store = new SQLiteRyzePlannerContractStore(sqlite);
    const prepared = store.create(plan());
    const dispatched = store.transition({ ownerId: 1, contractId: prepared.contractId, contractDigest: prepared.contractDigest, expectedStatus: "PREPARED", status: "DISPATCHED" });
    expect(dispatched.status).toBe("DISPATCHED");
    expect(() => store.transition({ ownerId: 1, contractId: prepared.contractId, contractDigest: prepared.contractDigest, expectedStatus: "DISPATCHED", status: "VERIFIED" })).toThrow(/requires a valid evidence digest/);

    const verified = store.transition({ ownerId: 1, contractId: prepared.contractId, contractDigest: prepared.contractDigest, expectedStatus: "DISPATCHED", status: "VERIFIED", verificationEvidenceDigest: "a".repeat(64) });
    expect(verified).toMatchObject({ status: "VERIFIED", verificationEvidenceDigest: "a".repeat(64), stopReason: null });
    expect(() => store.transition({ ownerId: 1, contractId: prepared.contractId, contractDigest: prepared.contractDigest, expectedStatus: "DISPATCHED", status: "INCOMPLETE", stopReason: "stale transition" })).toThrow(/status changed/);
    expect(() => store.transition({ ownerId: 1, contractId: prepared.contractId, contractDigest: prepared.contractDigest, expectedStatus: "VERIFIED", status: "CANCELLED", stopReason: "late cancel" })).toThrow(/Invalid Ryze planner contract transition/);
  });

  it("records incomplete or cancelled outcomes with bounded, credential-redacted reasons", () => {
    const store = new SQLiteRyzePlannerContractStore(sqlite);
    const prepared = store.create(plan());
    store.transition({ ownerId: 1, contractId: prepared.contractId, contractDigest: prepared.contractDigest, expectedStatus: "PREPARED", status: "CANCELLED", stopReason: "Owner cancelled; token=sk-abcdefghijklmnopq" });
    expect(store.get(1, prepared.contractId)).toMatchObject({ status: "CANCELLED", stopReason: "Owner cancelled; token=[redacted]" });
  });

  it("reconciles uncertain prepared and dispatched work without replay", () => {
    const store = new SQLiteRyzePlannerContractStore(sqlite);
    const prepared = store.create(plan());
    const otherOwnerPrepared = store.create(plan(2, "task-b", "session-b"));
    const dispatched = store.transition({ ownerId: 1, contractId: prepared.contractId, contractDigest: prepared.contractDigest, expectedStatus: "PREPARED", status: "DISPATCHED" });

    expect(store.reconcile(1)).toBe(1);
    expect(store.get(1, prepared.contractId)).toMatchObject({ status: "INTERRUPTED", stopReason: expect.stringContaining("no provider request is automatically replayed") });
    expect(store.get(2, otherOwnerPrepared.contractId)?.status).toBe("PREPARED");

    const startResult = reconcileRyzePlannerContractsOnStartup(sqlite, 1_797_600_001_000);
    expect(startResult.changes).toBe(1);
    expect(store.get(2, otherOwnerPrepared.contractId)).toMatchObject({ status: "INTERRUPTED", updatedAt: 1_797_600_001_000 });
    expect(dispatched.status).toBe("DISPATCHED");
  });

  it("detects post-write contract snapshot tampering", () => {
    const store = new SQLiteRyzePlannerContractStore(sqlite);
    const record = store.create(plan());
    sqlite.prepare("UPDATE ryze_planner_contracts SET contractJson = ? WHERE contractId = ?").run(JSON.stringify({ ...record.contract, objective: "changed" }), record.contractId);
    expect(() => store.get(1, record.contractId)).toThrow(/digest does not match/);
  });
});
