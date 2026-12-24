import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RyzeTaskContract } from "./ryzePlanner";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-planner-approval-binding-test-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ryze-planner-approval-binding-owner");

const db = await import("./db");
const { SQLiteRyzePlannerContractStore } = await import("./ryzePlannerContractStore");
const requestInput = { action: "test-only", payload: { value: 1 } };
const inputDigest = (await import("./approvalRequests")).approvalInputDigest(requestInput);
let ownerId: number;
let serial = 0;

beforeAll(async () => {
  await db.getDb();
  const owner = await db.ensureLocalOwner();
  ownerId = owner.id;
});

beforeEach(async () => {
  await db.getDb();
  db.getSqlite().exec("DELETE FROM ryze_approval_requests; DELETE FROM ryze_planner_opencode_sessions; DELETE FROM ryze_planner_contracts; DELETE FROM ryze_tasks; DELETE FROM ryze_sessions;");
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

async function createDispatchedContract() {
  serial += 1;
  const session = await db.createSession(ownerId, `Approval planner session ${serial}`);
  const task = await db.createTask(ownerId, session.id, `Approval planner task ${serial}`, "ryze-planner-approval-test");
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
  const store = new SQLiteRyzePlannerContractStore(db.getSqlite());
  const stored = store.create({ contract, contractDigest });
  const openCodeSessionId = `opencode-planner-approval-${serial.toString().padStart(4, "0")}`;
  await db.savePlannerOpenCodeSessionId(ownerId, stored.contractId, openCodeSessionId);
  store.transition({ ownerId, contractId: stored.contractId, contractDigest, expectedStatus: "PREPARED", status: "DISPATCHED" });
  return { session, task, stored, store, openCodeSessionId };
}

function approvalRequest(openCodeSessionId: string) {
  return {
    userId: ownerId,
    sessionId: openCodeSessionId,
    toolName: "ryze_controlled_test",
    risk: "L2_CONTROLLED_EXECUTION",
    inputDigest,
    input: requestInput,
  };
}

describe("planner-bound approval identity and replay controls", () => {
  it("persists server-derived contract, task, and digest and isolates duplicate requests across contracts", async () => {
    const first = await createDispatchedContract();
    const second = await createDispatchedContract();

    const firstRequest = await db.createApprovalRequest(approvalRequest(first.openCodeSessionId));
    const duplicate = await db.createApprovalRequest(approvalRequest(first.openCodeSessionId));
    const secondRequest = await db.createApprovalRequest(approvalRequest(second.openCodeSessionId));

    expect(firstRequest).toMatchObject({
      plannerContractId: first.stored.contractId,
      plannerTaskId: first.task.id,
      plannerContractDigest: first.stored.contractDigest,
    });
    expect(duplicate.id).toBe(firstRequest.id);
    expect(secondRequest.id).not.toBe(firstRequest.id);
    expect(secondRequest).toMatchObject({
      plannerContractId: second.stored.contractId,
      plannerTaskId: second.task.id,
      plannerContractDigest: second.stored.contractDigest,
    });
    expect(() => db.getSqlite().prepare("UPDATE ryze_approval_requests SET plannerTaskId = NULL WHERE id = ?").run(firstRequest.id)).toThrow(/planner approval identity/);
  });

  it("resolves and consumes only the exact planner identity once, rejecting cross-contract replay", async () => {
    const first = await createDispatchedContract();
    const second = await createDispatchedContract();
    const request = await db.createApprovalRequest(approvalRequest(first.openCodeSessionId));
    expect(await db.resolveApprovalRequest(ownerId, request.id, "approved", "dashboard-test")).toBe(true);

    expect(await db.consumeApprovedApprovalRequest({ userId: ownerId, sessionId: second.openCodeSessionId, toolName: request.toolName, inputDigest })).toBeNull();
    expect(await db.consumeApprovedApprovalRequest({ userId: ownerId, sessionId: first.openCodeSessionId, toolName: request.toolName, inputDigest })).toMatchObject({
      id: request.id,
      plannerContractId: first.stored.contractId,
      plannerTaskId: first.task.id,
      plannerContractDigest: first.stored.contractDigest,
    });
    expect(await db.consumeApprovedApprovalRequest({ userId: ownerId, sessionId: first.openCodeSessionId, toolName: request.toolName, inputDigest })).toBeNull();
    const [persisted] = await (await db.getDb()).select().from((await import("../drizzle/schema")).ryzeApprovalRequests);
    expect(persisted.status).toBe("consumed");
  });

  it("binds a dispatched specialist child session to its exact owner/task/contract approval and expires it on completion", async () => {
    const contract = await createDispatchedContract();
    const childSessionId = `specialist-child-${serial.toString().padStart(4, "0")}`;
    db.getSqlite().prepare(`INSERT INTO ryze_planner_subtask_runs (runId,contractId,ownerId,taskId,ryzeSessionId,subtaskId,specialistRole,dependenciesJson,openCodeSessionId,status,attemptNumber,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,'RUNNING',0,?,?)`).run(`subtask_run_${serial}`, contract.stored.contractId, ownerId, contract.task.id, contract.session.id, "research", "researcher", "[]", childSessionId, Date.now(), Date.now());

    expect(await db.getRyzeSessionForOpenCodeSession(ownerId, childSessionId)).toMatchObject({ id: contract.session.id, telegramSubadminId: null, status: "active" });
    expect(await db.getPlannerOpenCodeSessionBinding(ownerId, childSessionId)).toMatchObject({ ownerId, taskId: contract.task.id, contractId: contract.stored.contractId, contractDigest: contract.stored.contractDigest, status: "DISPATCHED" });
    expect(await db.getRyzeSessionForOpenCodeSession(ownerId + 1, childSessionId)).toBeNull();
    const request = await db.createApprovalRequest({ ...approvalRequest(childSessionId), input: requestInput });
    expect(request).toMatchObject({ plannerContractId: contract.stored.contractId, plannerTaskId: contract.task.id, plannerContractDigest: contract.stored.contractDigest });
    expect(await db.resolveApprovalRequest(ownerId, request.id, "approved", "child-session-test")).toBe(true);
    expect(await db.consumeApprovedApprovalRequest({ userId: ownerId, sessionId: childSessionId, toolName: request.toolName, inputDigest })).toMatchObject({ id: request.id, plannerTaskId: contract.task.id, plannerContractId: contract.stored.contractId });

    const second = await db.createApprovalRequest({ ...approvalRequest(childSessionId), input: requestInput });
    contract.store.transition({ ownerId, contractId: contract.stored.contractId, contractDigest: contract.stored.contractDigest, expectedStatus: "DISPATCHED", status: "INCOMPLETE", stopReason: "Specialist contract completed before approval consumption." });
    expect(await db.resolveApprovalRequest(ownerId, second.id, "approved", "child-session-test")).toBe(false);
    expect(await db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(second.id)).toMatchObject({ status: "expired" });
  });

  it("expires a pending approval instead of resolving after its planner contract becomes terminal", async () => {
    const contract = await createDispatchedContract();
    const request = await db.createApprovalRequest(approvalRequest(contract.openCodeSessionId));
    contract.store.transition({ ownerId, contractId: contract.stored.contractId, contractDigest: contract.stored.contractDigest, expectedStatus: "DISPATCHED", status: "INCOMPLETE", stopReason: "Test contract ended before owner approval." });

    expect(await db.resolveApprovalRequest(ownerId, request.id, "approved", "dashboard-test")).toBe(false);
    expect(await db.listPendingApprovalRequests(ownerId)).toEqual([]);
    const [persisted] = await (await db.getDb()).select().from((await import("../drizzle/schema")).ryzeApprovalRequests);
    expect(persisted.status).toBe("expired");
    await expect(db.createApprovalRequest(approvalRequest(contract.openCodeSessionId))).rejects.toThrow(/requires the current server-bound contract to be dispatched/);
  });

  it("expires an already-approved request when the contract ends and refuses replay", async () => {
    const contract = await createDispatchedContract();
    const request = await db.createApprovalRequest(approvalRequest(contract.openCodeSessionId));
    expect(await db.resolveApprovalRequest(ownerId, request.id, "approved", "dashboard-test")).toBe(true);
    contract.store.transition({ ownerId, contractId: contract.stored.contractId, contractDigest: contract.stored.contractDigest, expectedStatus: "DISPATCHED", status: "INCOMPLETE", stopReason: "Test contract ended before approved call replay." });

    expect(await db.consumeApprovedApprovalRequest({ userId: ownerId, sessionId: contract.openCodeSessionId, toolName: request.toolName, inputDigest })).toBeNull();
    const [persisted] = await (await db.getDb()).select().from((await import("../drizzle/schema")).ryzeApprovalRequests);
    expect(persisted.status).toBe("expired");
  });

  it("expires a tampered task binding before owner resolution", async () => {
    const contract = await createDispatchedContract();
    const request = await db.createApprovalRequest(approvalRequest(contract.openCodeSessionId));
    db.getSqlite().prepare("UPDATE ryze_approval_requests SET plannerTaskId = ? WHERE id = ?").run("different-task-binding", request.id);

    expect(await db.resolveApprovalRequest(ownerId, request.id, "approved", "dashboard-test")).toBe(false);
    const [persisted] = await (await db.getDb()).select().from((await import("../drizzle/schema")).ryzeApprovalRequests);
    expect(persisted.status).toBe("expired");
  });

  it("fails closed and expires approval after durable contract snapshot tampering", async () => {
    const contract = await createDispatchedContract();
    const request = await db.createApprovalRequest(approvalRequest(contract.openCodeSessionId));
    db.getSqlite().prepare("UPDATE ryze_planner_contracts SET contractJson = ? WHERE contractId = ?")
      .run(JSON.stringify({ ...contract.stored.contract, objective: "tampered objective" }), contract.stored.contractId);

    expect(await db.resolveApprovalRequest(ownerId, request.id, "approved", "dashboard-test")).toBe(false);
    const [persisted] = await (await db.getDb()).select().from((await import("../drizzle/schema")).ryzeApprovalRequests);
    expect(persisted.status).toBe("expired");
  });
});
