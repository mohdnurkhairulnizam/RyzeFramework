import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import http, { type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import type { RyzeTaskContract } from "./ryzePlanner";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-planner-approval-bridge-"));
const bridgePassword = "planner-bridge-acceptance-password";
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_DATABASE_PATH", path.join(dataRoot, "ryze.sqlite"));
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "planner-approval-bridge-owner");
vi.stubEnv("RYZE_LOCAL_OWNER_NAME", "Planner Approval Bridge Test Owner");
vi.stubEnv("RYZE_OPENCODE_TOOLS_ENABLED", "true");
vi.stubEnv("RYZE_OPENCODE_SERVER_PASSWORD", bridgePassword);
vi.stubEnv("RYZE_MEMPALACE_MODE", "disabled");

const db = await import("./db");
const { SQLiteRyzePlannerContractStore } = await import("./ryzePlannerContractStore");
const { registerOpenCodeToolBridge } = await import("./openCodeToolBridge");
const { appRouter } = await import("./routers");

type Owner = NonNullable<Awaited<ReturnType<typeof db.getUserByOpenId>>>;
let owner: Owner;
let server: Server | undefined;
let port = 0;
let serial = 0;

beforeAll(async () => {
  await db.getDb();
  owner = await db.ensureLocalOwner();
  const app = express();
  app.use(express.json());
  registerOpenCodeToolBridge(app);
  server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  port = (server.address() as { port: number }).port;
});

beforeEach(async () => {
  await db.getDb();
  db.getSqlite().exec("DELETE FROM ryze_approval_requests; DELETE FROM ryze_planner_opencode_sessions; DELETE FROM ryze_planner_contracts; DELETE FROM ryze_tasks; DELETE FROM ryze_sessions;");
});

afterAll(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

async function createDispatchedContract() {
  serial += 1;
  const session = await db.createSession(owner.id, `Planner bridge acceptance ${serial}`);
  const task = await db.createTask(owner.id, session.id, `Approval bridge task ${serial}`, "ryze-planner-approval-bridge-test");
  const contract: RyzeTaskContract = {
    objective: "Simulate one bounded controlled action",
    userIntent: "The owner asks for a safe dry-run demonstration",
    deliverables: [{ type: "evidence", description: "A structured simulation result" }],
    subtasks: [{ id: "simulate", specialist: "implementer", dependsOn: [], description: "Request the dry-run simulation", completionCriteria: ["The action remains a simulation"] }],
    inputs: ["The owner's request"],
    constraints: ["Never execute a process", "Do not expand permissions"],
    acceptanceCriteria: ["The result states that no process was started"],
    escalation: "Block if approval or evidence is missing",
    contractVersion: "ryze-task-contract-v1",
    ownerId: owner.id,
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
  const openCodeSessionId = `planner-bridge-${serial.toString().padStart(4, "0")}`;
  await db.savePlannerOpenCodeSessionId(owner.id, stored.contractId, openCodeSessionId);
  store.transition({ ownerId: owner.id, contractId: stored.contractId, contractDigest, expectedStatus: "PREPARED", status: "DISPATCHED" });
  return { task, stored, store, openCodeSessionId };
}

const simulationInput = { scriptName: "approval-bridge-test.ps1", scriptText: "Write-Output safe-simulation", dryRun: true as const };
function ownerCaller() {
  return appRouter.createCaller({ user: owner, req: {} as never, res: {} as never });
}

async function executeThroughBridge(sessionId: string) {
  const response = await fetch(`http://127.0.0.1:${port}/api/opencode/v1/tools/execute`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`opencode:${bridgePassword}`).toString("base64")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ sessionId, toolName: "ryze_simulate_controlled_script", input: simulationInput }),
    signal: AbortSignal.timeout(5_000),
  });
  return { status: response.status, body: await response.json() as Record<string, any> };
}

describe("planner-bound OpenCode bridge approval acceptance", () => {
  it("requires dashboard owner approval, consumes it once, and refuses same-input cross-contract or replay execution", async () => {
    const first = await createDispatchedContract();
    const initial = await executeThroughBridge(first.openCodeSessionId);
    expect(initial.status).toBe(409);
    expect(initial.body).toMatchObject({ status: "confirmation_required", approvalRequest: { status: "pending", toolName: "ryze_simulate_controlled_script" } });
    const approvalId = initial.body.approvalRequest.id as string;
    const pendingAudit = db.getSqlite().prepare("SELECT message FROM ryze_task_logs WHERE taskId = ? ORDER BY sequence").all(first.task.id) as Array<{ message: string }>;
    expect(pendingAudit.map(row => row.message).join("\n")).toContain('"event":"attempt"');
    expect(pendingAudit.map(row => row.message).join("\n")).toContain('"decision":"confirmation_required"');
    expect(pendingAudit.map(row => row.message).join("\n")).not.toContain("Write-Output safe-simulation");
    const [created] = await db.getSqlite().prepare("SELECT plannerContractId, plannerTaskId, plannerContractDigest, status FROM ryze_approval_requests WHERE id = ?").all(approvalId) as Array<Record<string, unknown>>;
    expect(created).toMatchObject({ plannerContractId: first.stored.contractId, plannerTaskId: first.task.id, plannerContractDigest: first.stored.contractDigest, status: "pending" });

    const ownerResolution = await ownerCaller().ryze.resolveApprovalRequest({ id: approvalId, decision: "approved" });
    expect(ownerResolution).toEqual({ id: approvalId, status: "approved" });
    const approvedExecution = await executeThroughBridge(first.openCodeSessionId);
    expect(approvedExecution.status).toBe(200);
    expect(approvedExecution.body).toMatchObject({ status: "completed", value: { simulated: true, exitCode: 0, stderr: "" } });
    expect((approvedExecution.body.value as { stdout: string }).stdout).toContain("No process was started.");
    expect(db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(approvalId)).toEqual({ status: "consumed" });
    const completedAudit = db.getSqlite().prepare("SELECT message FROM ryze_task_logs WHERE taskId = ? ORDER BY sequence").all(first.task.id) as Array<{ message: string }>;
    expect(completedAudit.map(row => row.message).join("\n")).toContain('"event":"outcome"');
    expect(completedAudit.map(row => row.message).join("\n")).toContain('"status":"completed"');

    const replay = await executeThroughBridge(first.openCodeSessionId);
    expect(replay.status).toBe(409);
    expect(replay.body.status).toBe("confirmation_required");
    expect(replay.body.approvalRequest.id).not.toBe(approvalId);

    const second = await createDispatchedContract();
    const crossContractReplay = await executeThroughBridge(second.openCodeSessionId);
    expect(crossContractReplay.status).toBe(409);
    expect(crossContractReplay.body.status).toBe("confirmation_required");
    expect(crossContractReplay.body.approvalRequest.id).not.toBe(approvalId);
    expect(db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(approvalId)).toEqual({ status: "consumed" });
  });

  it("expires pending approval through the dashboard owner procedure after its planner contract becomes terminal", async () => {
    const contract = await createDispatchedContract();
    const pending = await executeThroughBridge(contract.openCodeSessionId);
    expect(pending.status).toBe(409);
    const approvalId = pending.body.approvalRequest.id as string;

    contract.store.transition({ ownerId: owner.id, contractId: contract.stored.contractId, contractDigest: contract.stored.contractDigest, expectedStatus: "DISPATCHED", status: "INCOMPLETE", stopReason: "Acceptance test ended the planner contract before owner approval." });
    await expect(ownerCaller().ryze.resolveApprovalRequest({ id: approvalId, decision: "approved" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await db.listPendingApprovalRequests(owner.id)).toEqual([]);
    expect(db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(approvalId)).toEqual({ status: "expired" });

    const blocked = await executeThroughBridge(contract.openCodeSessionId);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toContain("server-bound contract is dispatched");
  });
});
