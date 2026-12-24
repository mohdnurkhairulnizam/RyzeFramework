import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RyzeTaskContract } from "./ryzePlanner";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-planner-opencode-session-test-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-planner-opencode-session-owner");

const db = await import("./db");
const { SQLiteRyzePlannerContractStore } = await import("./ryzePlannerContractStore");
let ownerId: number;
let serial = 0;

beforeAll(async () => {
  await db.getDb();
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
});

beforeEach(async () => {
  await db.getDb();
  db.getSqlite().exec("DELETE FROM ryze_planner_opencode_sessions; DELETE FROM ryze_planner_contracts; DELETE FROM ryze_tasks; DELETE FROM ryze_sessions;");
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

async function createContract() {
  serial += 1;
  const session = await db.createSession(ownerId, `Planner session ${serial}`);
  const task = await db.createTask(ownerId, session.id, `Planner task ${serial}`, "ryze-planner-test");
  const contract: RyzeTaskContract = {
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
    taskId: task.id,
    sessionId: session.id,
    providerProfileId: "ollama",
    executorProviderProfileId: "freellmapi",
    permissions: ["ryze-live-tool-registry"],
    workspace: { boundary: "opencode-owner-session", paths: "defined-by-each-approved-ryze-tool" },
    limits: { maxSubtasks: 4, maxDeliverables: 3, maxPromptChars: 32000, maxProviderOutputChars: 16000 },
    escalationPolicy: "block-with-reason",
  };
  const contractDigest = createHash("sha256").update(JSON.stringify(contract)).digest("hex");
  const stored = new SQLiteRyzePlannerContractStore(db.getSqlite()).create({ contract, contractDigest });
  return { session, task, stored };
}

describe("durable planner OpenCode session mapping", () => {
  it("binds separate contracts in one Ryze session to distinct OpenCode sessions and resolves exact server identity", async () => {
    const first = await createContract();
    const secondTask = await db.createTask(ownerId, first.session.id, "Second contract task", "ryze-planner-test");
    const secondContract: RyzeTaskContract = {
      ...first.stored.contract,
      taskId: secondTask.id,
      objective: "Produce a second report",
    };
    const secondDigest = createHash("sha256").update(JSON.stringify(secondContract)).digest("hex");
    const secondStored = new SQLiteRyzePlannerContractStore(db.getSqlite()).create({ contract: secondContract, contractDigest: secondDigest });

    await db.savePlannerOpenCodeSessionId(ownerId, first.stored.contractId, "opencode-planner-session-0001");
    await db.savePlannerOpenCodeSessionId(ownerId, secondStored.contractId, "opencode-planner-session-0002");

    expect(await db.getPlannerOpenCodeSessionBinding(ownerId, "opencode-planner-session-0001")).toMatchObject({
      contractId: first.stored.contractId,
      ownerId,
      taskId: first.task.id,
      sessionId: first.session.id,
      contractDigest: first.stored.contractDigest,
      status: "PREPARED",
    });
    expect(await db.getPlannerOpenCodeSessionBinding(ownerId, "opencode-planner-session-0002")).toMatchObject({
      contractId: secondStored.contractId,
      taskId: secondTask.id,
      sessionId: first.session.id,
      contractDigest: secondDigest,
    });
    expect(await db.getRyzeSessionForOpenCodeSession(ownerId, "opencode-planner-session-0001")).toMatchObject({ id: first.session.id, status: "active" });
    expect(await db.getRyzeSessionForOpenCodeSession(ownerId, "opencode-planner-session-0002")).toMatchObject({ id: first.session.id, status: "active" });
  });

  it("rejects foreign owners, remapping, cross-contract OpenCode reuse, and ordinary-session reuse", async () => {
    const first = await createContract();
    const second = await createContract();
    await db.savePlannerOpenCodeSessionId(ownerId, first.stored.contractId, "opencode-planner-session-1001");

    await expect(db.savePlannerOpenCodeSessionId(ownerId + 10, first.stored.contractId, "opencode-planner-session-1002")).rejects.toThrow(/owner\/task\/session binding/);
    await expect(db.savePlannerOpenCodeSessionId(ownerId, first.stored.contractId, "opencode-planner-session-1003")).rejects.toThrow(/already has a different OpenCode session/);
    await expect(db.savePlannerOpenCodeSessionId(ownerId, second.stored.contractId, "opencode-planner-session-1001")).rejects.toThrow(/already bound/);
    await expect(db.saveOpenCodeSessionId(ownerId, second.session.id, "opencode-planner-session-1001")).rejects.toThrow(/planner-contract OpenCode session/);

    const transition = new SQLiteRyzePlannerContractStore(db.getSqlite());
    transition.transition({ ownerId, contractId: first.stored.contractId, contractDigest: first.stored.contractDigest, expectedStatus: "PREPARED", status: "DISPATCHED" });
    expect(await db.getPlannerOpenCodeSessionBinding(ownerId, "opencode-planner-session-1001")).toMatchObject({ status: "DISPATCHED" });
    transition.transition({ ownerId, contractId: first.stored.contractId, contractDigest: first.stored.contractDigest, expectedStatus: "DISPATCHED", status: "INCOMPLETE", stopReason: "Bounded test completed without a verified result." });
    expect(await db.getPlannerOpenCodeSessionBinding(ownerId, "opencode-planner-session-1001")).toMatchObject({ status: "INCOMPLETE" });
  });

  it("clears planner mappings with ordinary OpenCode session mappings and then fails reverse lookup", async () => {
    const { stored } = await createContract();
    await db.savePlannerOpenCodeSessionId(ownerId, stored.contractId, "opencode-planner-session-2001");

    await db.clearOpenCodeSessionMappings(ownerId);

    expect(await db.getPlannerOpenCodeSessionBinding(ownerId, "opencode-planner-session-2001")).toBeNull();
    expect(await db.getRyzeSessionForOpenCodeSession(ownerId, "opencode-planner-session-2001")).toBeNull();
  });

  it("rejects a planner session whose durable contract snapshot no longer matches its digest", async () => {
    const { stored } = await createContract();
    await db.savePlannerOpenCodeSessionId(ownerId, stored.contractId, "opencode-planner-session-3001");
    db.getSqlite().prepare("UPDATE ryze_planner_contracts SET contractJson = ? WHERE contractId = ?")
      .run(JSON.stringify({ ...stored.contract, objective: "tampered objective" }), stored.contractId);

    await expect(db.getPlannerOpenCodeSessionBinding(ownerId, "opencode-planner-session-3001")).rejects.toThrow(/digest does not match/);
    await expect(db.getRyzeSessionForOpenCodeSession(ownerId, "opencode-planner-session-3001")).rejects.toThrow(/digest does not match/);
  });
});
