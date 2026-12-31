import { readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RyzeTaskContract } from "./ryzePlanner";

const dbMocks = vi.hoisted(() => ({
  addTaskLog: vi.fn(async () => undefined),
  getSqliteDatabase: vi.fn(),
  getTask: vi.fn(async () => null),
  getOpenCodeSessionId: vi.fn(),
  saveOpenCodeSessionId: vi.fn(),
  listActiveSkillGuidance: vi.fn(async () => []),
  updateTask: vi.fn(async () => undefined),
}));
const openCodeMocks = vi.hoisted(() => ({
  createOpenCodeConversation: vi.fn(),
  sendOpenCodePrompt: vi.fn(),
  sendOpenCodePromptDetailed: vi.fn(),
  interruptOpenCodeSession: vi.fn(async () => ({ interrupted: true })),
  OpenCodeNoProgressError: class OpenCodeNoProgressError extends Error {
    sessionId = "unused-session";
    inactivityMs = 600_000;
  },
  OpenCodeModelError: class OpenCodeModelError extends Error {
    failureCategory: string;
    toolEvidence: import("./openCode").OpenCodeToolEvidence[];
    constructor(failureCategory: string, toolEvidence: import("./openCode").OpenCodeToolEvidence[]) {
      super("Synthetic provider/model failure.");
      this.name = "OpenCodeModelError";
      this.failureCategory = failureCategory;
      this.toolEvidence = toolEvidence;
    }
  },
}));
const plannerMocks = vi.hoisted(() => ({
  shouldUseRyzePlanner: vi.fn(() => true),
  planRyzeTask: vi.fn(),
  buildNerdAgentContractPrompt: vi.fn(() => "[server-validated task contract]"),
  buildNerdAgentSubtaskPrompt: vi.fn((_plan: unknown, _identity: unknown, subtaskId: string) => `[server-validated subtask:${subtaskId}]`),
  verifyRyzeResult: vi.fn(),
}));

vi.mock("./db", () => dbMocks);
vi.mock("./openCode", () => openCodeMocks);
vi.mock("./ryzePlanner", () => ({
  ...plannerMocks,
  RyzePlannerError: class RyzePlannerError extends Error { category = "invalid_plan"; },
}));

import { runOpenCodeChat } from "./routers/ryze";

const ownerId = 91;
const taskId = "task-replay-transport";
const ryzeSessionId = "session-replay-transport";
let sqlite: Database.Database;

beforeEach(() => {
  vi.clearAllMocks();
  sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE ryze_sessions (id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id));
    CREATE TABLE ryze_tasks (id TEXT PRIMARY KEY, userId INTEGER NOT NULL, sessionId TEXT NOT NULL);
    INSERT INTO users (id) VALUES (${ownerId});
    INSERT INTO ryze_sessions (id, userId) VALUES ('${ryzeSessionId}', ${ownerId});
    INSERT INTO ryze_tasks (id, userId, sessionId) VALUES ('${taskId}', ${ownerId}, '${ryzeSessionId}');
  `);
  for (const migration of ["0030_ryze_planner_contracts.sql", "0034_planner_subtask_runs.sql"]) {
    sqlite.exec(readFileSync(path.resolve(process.cwd(), "drizzle/sqlite", migration), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  dbMocks.getSqliteDatabase.mockResolvedValue(sqlite);
  openCodeMocks.createOpenCodeConversation.mockImplementation(async (title: string) => title.includes(": audit") ? "opencode-audit-not-started" : title.includes(": draft") ? "opencode-draft-fail" : "opencode-research-pass");
  plannerMocks.buildNerdAgentSubtaskPrompt.mockImplementation((_plan: unknown, _identity: unknown, subtaskId: string) => `[server-validated subtask:${subtaskId}]`);
  plannerMocks.verifyRyzeResult.mockResolvedValue({ verified: false, status: "incomplete", criteria: [], limitations: [], evidenceDigest: "not-run" });
});

afterEach(() => sqlite.close());

const partialEvidence: import("./openCode").OpenCodeToolEvidence[] = [
  { kind: "call", callId: "write-effect-1", name: "ryze_write_memory", status: null, inputKeys: ["text"], resultKeys: [], verifiedResult: false },
  { kind: "result", callId: "write-effect-1", name: "ryze_write_memory", status: "completed", inputKeys: [], resultKeys: ["saved"], verifiedResult: true },
];

async function preparePlan(subtasks: RyzeTaskContract["subtasks"]) {
  const contract: RyzeTaskContract = {
    objective: "Complete only the owner-requested specialist work and report a verified result.",
    userIntent: "Owner requests a bounded report after a write.",
    deliverables: [{ type: "markdown", description: "A result summary" }],
    subtasks,
    inputs: ["Owner's request"],
    constraints: ["Do not expand permissions or scope"],
    acceptanceCriteria: ["The requested outcome is supported by correlated evidence"],
    escalation: "BLOCK and reconcile any uncertain dispatched effects",
    contractVersion: "ryze-task-contract-v1", ownerId, taskId, sessionId: ryzeSessionId,
    providerProfileId: "freellmapi", executorProviderProfileId: "freellmapi",
    permissions: ["ryze-live-tool-registry"],
    workspace: { boundary: "opencode-owner-session", paths: "defined-by-each-approved-ryze-tool" },
    limits: { maxSubtasks: 4, maxDeliverables: 3, maxPromptChars: 32000, maxProviderOutputChars: 16000 },
    escalationPolicy: "block-with-reason",
  };
  const plan = { contract, digest: createHash("sha256").update(JSON.stringify(contract)).digest("hex"), providerProfileId: "freellmapi" as const };
  plannerMocks.planRyzeTask.mockResolvedValue(plan);
  return plan;
}

function dependentAssignments(): RyzeTaskContract["subtasks"] {
  return [
    { id: "research", specialist: "researcher", dependsOn: [], description: "Write the bounded memory record", completionCriteria: ["The bounded write returns correlated evidence"] },
    { id: "draft", specialist: "implementer", dependsOn: ["research"], description: "Draft from the completed research", completionCriteria: ["The draft uses completed dependency evidence"] },
    { id: "audit", specialist: "reviewer", dependsOn: ["draft"], description: "Audit the dependent draft", completionCriteria: ["The audit is based on a completed draft"] },
  ];
}

describe("planner dispatched-work replay boundary", () => {
  it("does not redispatch or start dependents after a transport exception following an effect", async () => {
    await preparePlan(dependentAssignments());
    let effects = 0;
    openCodeMocks.sendOpenCodePrompt.mockImplementation(async (sessionId: string) => {
      if (sessionId === "opencode-research-pass") {
        effects += 1;
        return { text: "Research result received for verification.", toolEvidence: partialEvidence };
      }
      if (sessionId === "opencode-draft-fail") {
        effects += 1; // The effect happened, but this transport exception carries no evidence.
        throw new Error("synthetic polling/transport connection reset");
      }
      throw new Error("An undispatched dependent must never start.");
    });

    const result = await runOpenCodeChat(ownerId, ryzeSessionId, { id: taskId, prompt: "Write a record and then draft and audit a report." });

    expect(result.success).toBe(false);
    expect(result.summary).toContain("failed after dispatch");
    expect(result.summary).toContain("automatic replay is disabled");
    expect(result.summary).toContain("1 completed-assignment evidence record(s) were preserved");
    expect(openCodeMocks.sendOpenCodePrompt).toHaveBeenCalledTimes(2);
    expect(openCodeMocks.sendOpenCodePrompt.mock.calls.map(call => call[0])).toEqual(["opencode-research-pass", "opencode-draft-fail"]);
    expect(effects).toBe(2);
    expect(plannerMocks.buildNerdAgentSubtaskPrompt).toHaveBeenCalledTimes(2);
    for (const call of plannerMocks.buildNerdAgentSubtaskPrompt.mock.calls) {
      expect(call[5]).not.toHaveProperty("priorCorrection");
      expect(call[5]).not.toHaveProperty("correction");
    }
    expect(plannerMocks.verifyRyzeResult).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT status FROM ryze_planner_subtask_runs WHERE subtaskId = 'research'").get()).toEqual({ status: "COMPLETED" });
    expect(sqlite.prepare("SELECT status, attemptNumber, failureReason FROM ryze_planner_subtask_runs WHERE subtaskId = 'draft'").get()).toMatchObject({ status: "BLOCKED", attemptNumber: 1, failureReason: expect.stringContaining("not replayed") });
    expect(sqlite.prepare("SELECT status, failureReason FROM ryze_planner_subtask_runs WHERE subtaskId = 'audit'").get()).toMatchObject({ status: "BLOCKED", failureReason: expect.stringContaining("required specialist dependency did not complete") });
    expect(sqlite.prepare("SELECT status, ownerId, taskId, sessionId, verificationEvidenceDigest FROM ryze_planner_contracts").get()).toEqual({ status: "BLOCKED", ownerId, taskId, sessionId: ryzeSessionId, verificationEvidenceDigest: null });
    const update = dbMocks.updateTask.mock.calls.at(-1)?.[2] as { executionEvidence: string; status: string; lifecycleState: string; stopReason: string; actionCompletedAt: unknown; taskCompletedAt: unknown };
    expect(update).toMatchObject({ status: "FAILED", lifecycleState: "BLOCKED", stopReason: "opencode_specialist_transport_uncertainty", actionCompletedAt: null, taskCompletedAt: null });
    const evidence = JSON.parse(update.executionEvidence) as { providerFailure: unknown; partialToolEvidence: unknown[] };
    expect(evidence.providerFailure).toMatchObject({ category: "specialist_transport_uncertainty", partialActionObserved: false, dispatchUncertainty: true, automaticReplayDisabled: true });
    expect(evidence.partialToolEvidence).toEqual(partialEvidence);
    expect(evidence.partialToolEvidence).toHaveLength(2);
  });

  it("preserves a model error's own partial evidence and still dispatches only once", async () => {
    await preparePlan([dependentAssignments()[0]!]);
    openCodeMocks.sendOpenCodePrompt.mockImplementation(async () => {
      throw new openCodeMocks.OpenCodeModelError("provider_rate_limit", partialEvidence);
    });

    const result = await runOpenCodeChat(ownerId, ryzeSessionId, { id: taskId, prompt: "Write the bounded memory record and report the result." });
    expect(result.success).toBe(false);
    expect(result.summary).toContain("partial effects may already have occurred");
    expect(openCodeMocks.sendOpenCodePrompt).toHaveBeenCalledTimes(1);
    expect(plannerMocks.buildNerdAgentSubtaskPrompt).toHaveBeenCalledTimes(1);
    expect(sqlite.prepare("SELECT status, attemptNumber FROM ryze_planner_subtask_runs").get()).toEqual({ status: "INTERRUPTED", attemptNumber: 1 });
    const update = dbMocks.updateTask.mock.calls.at(-1)?.[2] as { executionEvidence: string; lifecycleState: string };
    expect(update.lifecycleState).toBe("BLOCKED");
    const evidence = JSON.parse(update.executionEvidence) as { providerFailure: unknown; partialToolEvidence: unknown[] };
    expect(evidence.providerFailure).toMatchObject({ category: "provider_rate_limit", partialActionObserved: true, automaticReplayDisabled: true });
    expect(evidence.partialToolEvidence).toEqual(partialEvidence);
  });
});
