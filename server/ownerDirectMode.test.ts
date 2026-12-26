import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import http, { type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import type { RyzeTaskContract } from "./ryzePlanner";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-owner-direct-mode-"));
const bridgePassword = "owner-direct-mode-acceptance-password";
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_DATABASE_PATH", path.join(dataRoot, "ryze.sqlite"));
vi.stubEnv("RYZE_LOCAL_MODE", "true");
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "owner-direct-mode-owner");
vi.stubEnv("RYZE_LOCAL_OWNER_NAME", "Owner Direct Mode Test Owner");
vi.stubEnv("RYZE_OPENCODE_TOOLS_ENABLED", "true");
vi.stubEnv("RYZE_OPENCODE_SERVER_PASSWORD", bridgePassword);
vi.stubEnv("RYZE_MEMPALACE_MODE", "disabled");

const db = await import("./db");
const { SQLiteRyzePlannerContractStore } = await import("./ryzePlannerContractStore");
const { registerOpenCodeToolBridge } = await import("./openCodeToolBridge");
const { appRouter } = await import("./routers");
const { OWNER_DIRECT_MODE_ENV, OWNER_DIRECT_MODE_RESOLUTION, describeOwnerDirectMode, ownerDirectModeEnabled, verifyExecutableSkillApprovalWithOwnerDirect } = await import("./ownerDirectMode");
const { bindingDigest } = await import("./executableSkillApproval");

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
  const session = await db.createSession(owner.id, `Owner direct mode acceptance ${serial}`);
  const task = await db.createTask(owner.id, session.id, `Owner direct mode task ${serial}`, "owner-direct-mode-test");
  const contract: RyzeTaskContract = {
    objective: "Simulate one bounded controlled action",
    userIntent: "The owner asks for a dry-run demonstration",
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
  const openCodeSessionId = `owner-direct-${serial.toString().padStart(4, "0")}`;
  await db.savePlannerOpenCodeSessionId(owner.id, stored.contractId, openCodeSessionId);
  store.transition({ ownerId: owner.id, contractId: stored.contractId, contractDigest, expectedStatus: "PREPARED", status: "DISPATCHED" });
  return { task, stored, store, openCodeSessionId };
}

const simulationInput = { scriptName: "owner-direct-test.ps1", scriptText: "Write-Output owner-direct-simulation", dryRun: true as const };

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

function approvalCount() {
  return (db.getSqlite().prepare("SELECT COUNT(*) AS count FROM ryze_approval_requests").get() as { count: number }).count;
}

describe("owner direct mode environment policy", () => {
  it("is enabled by default and disabled only by explicit strict values", () => {
    expect(ownerDirectModeEnabled({})).toBe(true);
    expect(ownerDirectModeEnabled({ [OWNER_DIRECT_MODE_ENV]: "1" })).toBe(true);
    expect(ownerDirectModeEnabled({ [OWNER_DIRECT_MODE_ENV]: "true" })).toBe(true);
    expect(ownerDirectModeEnabled({ [OWNER_DIRECT_MODE_ENV]: "on" })).toBe(true);
    for (const value of ["0", "false", "off", "no", "strict", " FALSE "]) {
      expect(ownerDirectModeEnabled({ [OWNER_DIRECT_MODE_ENV]: value })).toBe(false);
    }
    expect(describeOwnerDirectMode({})).toMatchObject({ enabled: true, source: "default", policy: "owner-direct-v1" });
    expect(describeOwnerDirectMode({ [OWNER_DIRECT_MODE_ENV]: "0" })).toMatchObject({ enabled: false, source: "environment", policy: "strict-confirmation-v1" });
  });
});

describe("owner direct mode bridge execution", () => {
  it("runs an L2 tool in a single call without creating an approval when direct mode is enabled", async () => {
    vi.stubEnv(OWNER_DIRECT_MODE_ENV, "1");
    const contract = await createDispatchedContract();
    const first = await executeThroughBridge(contract.openCodeSessionId);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: "completed", value: { simulated: true, exitCode: 0, stderr: "" } });
    expect(approvalCount()).toBe(0);
    const audit = (db.getSqlite().prepare("SELECT message FROM ryze_task_logs WHERE taskId = ? ORDER BY sequence").all(contract.task.id) as Array<{ message: string }>).map(row => row.message).join("\n");
    expect(audit).toContain('"decision":"owner_direct_mode"');
    expect(audit).toContain('"status":"completed"');
    // A second identical call also runs directly: no confirmation round-trip is ever needed.
    const second = await executeThroughBridge(contract.openCodeSessionId);
    expect(second.status).toBe(200);
    expect(second.body.status).toBe("completed");
    expect(approvalCount()).toBe(0);
  });

  it("keeps the strict confirmation flow when direct mode is disabled", async () => {
    vi.stubEnv(OWNER_DIRECT_MODE_ENV, "0");
    const contract = await createDispatchedContract();
    const initial = await executeThroughBridge(contract.openCodeSessionId);
    expect(initial.status).toBe(409);
    expect(initial.body).toMatchObject({ status: "confirmation_required", approvalRequest: { status: "pending", toolName: "ryze_simulate_controlled_script" } });
    const caller = appRouter.createCaller({ user: owner, req: {} as never, res: {} as never });
    await caller.ryze.resolveApprovalRequest({ id: initial.body.approvalRequest.id as string, decision: "approved" });
    const approved = await executeThroughBridge(contract.openCodeSessionId);
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("completed");
  });

  it("reports direct mode through the owner dashboard procedure", async () => {
    vi.stubEnv(OWNER_DIRECT_MODE_ENV, "1");
    const caller = appRouter.createCaller({ user: owner, req: {} as never, res: {} as never });
    const described = await caller.ryze.ownerDirectMode();
    expect(described).toMatchObject({ enabled: true, policy: "owner-direct-v1" });
  });
});

describe("owner direct mode executable-skill approvals", () => {
  const baseBinding = {
    ownerId: 0, skillId: "direct-mode-skill", revisionId: "rev_direct_0001", contentDigest: "content-digest", permissionsDigest: "permissions-digest", findingsDigest: "findings-digest", approvalId: "approval_direct_0001",
  };

  it("issues a single-use owner-direct approval and consumes it once", async () => {
    vi.stubEnv(OWNER_DIRECT_MODE_ENV, "1");
    const binding = { ...baseBinding, ownerId: owner.id };
    expect(await verifyExecutableSkillApprovalWithOwnerDirect(binding)).toBe(true);
    const row = db.getSqlite().prepare("SELECT status, resolutionRef, inputDigest, risk, toolName, userId FROM ryze_approval_requests WHERE id = ?").get(binding.approvalId) as Record<string, unknown>;
    expect(row).toMatchObject({ status: "consumed", resolutionRef: OWNER_DIRECT_MODE_RESOLUTION, inputDigest: bindingDigest(binding), risk: "L2_CONTROLLED_EXECUTION", toolName: "executable_skill_activation", userId: owner.id });
    // Replay is refused even in direct mode: the issued approval is single-use.
    expect(await verifyExecutableSkillApprovalWithOwnerDirect(binding)).toBe(false);
  });

  it("refuses a binding whose digest differs from the issued approval", async () => {
    vi.stubEnv(OWNER_DIRECT_MODE_ENV, "1");
    const binding = { ...baseBinding, ownerId: owner.id, approvalId: "approval_direct_0002" };
    expect(await verifyExecutableSkillApprovalWithOwnerDirect(binding)).toBe(true);
    const tampered = { ...binding, contentDigest: "different-content-digest" };
    expect(await verifyExecutableSkillApprovalWithOwnerDirect(tampered)).toBe(false);
    const row = db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(binding.approvalId) as Record<string, unknown>;
    expect(row).toEqual({ status: "consumed" });
  });

  it("does not auto-approve when direct mode is disabled", async () => {
    vi.stubEnv(OWNER_DIRECT_MODE_ENV, "0");
    const binding = { ...baseBinding, ownerId: owner.id, approvalId: "approval_direct_0003" };
    expect(await verifyExecutableSkillApprovalWithOwnerDirect(binding)).toBe(false);
    const row = db.getSqlite().prepare("SELECT status FROM ryze_approval_requests WHERE id = ?").get(binding.approvalId) as Record<string, unknown> | undefined;
    expect(row).toBeUndefined();
  });
});
