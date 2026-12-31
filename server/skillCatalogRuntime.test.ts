import { readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  addTaskLog: vi.fn(),
  getSqliteDatabase: vi.fn(),
  getTask: vi.fn(),
  getOpenCodeSessionId: vi.fn(),
  savePlannerOpenCodeSessionId: vi.fn(),
  saveOpenCodeSessionId: vi.fn(),
  listActiveSkillGuidance: vi.fn(),
  updateTask: vi.fn(),
}));
const openCodeMocks = vi.hoisted(() => ({
  createOpenCodeConversation: vi.fn(),
  sendOpenCodePrompt: vi.fn(),
  sendOpenCodePromptDetailed: vi.fn(),
  interruptOpenCodeSession: vi.fn(async () => ({ interrupted: true })),
  OpenCodeCancellationError: class OpenCodeCancellationError extends Error {
    constructor() { super("The OpenCode request was cancelled by the owner."); this.name = "OpenCodeCancellationError"; }
  },
  OpenCodeNoProgressError: class OpenCodeNoProgressError extends Error {
    sessionId = "opencode-session";
    inactivityMs = 10 * 60_000;
  },
  OpenCodeModelError: class OpenCodeModelError extends Error {
    failureCategory: string;
    toolEvidence: unknown[];
    constructor(failureCategory: string, toolEvidence: unknown[]) {
      super("OpenCode reported a provider authentication failure.");
      this.name = "OpenCodeModelError";
      this.failureCategory = failureCategory;
      this.toolEvidence = toolEvidence;
    }
  },
  getIntegrationStatus: vi.fn(),
}));
const plannerMocks = vi.hoisted(() => ({
  buildNerdAgentContractPrompt: vi.fn(() => "[validated contract prompt]"),
  buildNerdAgentSubtaskPrompt: vi.fn(() => "[validated specialist prompt]"),
  planRyzeTask: vi.fn(),
  shouldUseRyzePlanner: vi.fn(() => false),
  verifyRyzeResult: vi.fn(async () => ({ verified: false, status: "incomplete", criteria: [], limitations: [], evidenceDigest: "evidence-digest" })),
}));

vi.mock("./db", () => dbMocks);
vi.mock("./openCode", () => openCodeMocks);
vi.mock("./ryzePlanner", () => ({ ...plannerMocks, RyzePlannerError: class RyzePlannerError extends Error { category = "provider_failure"; } }));

import { requestOpenCodeTaskCancellation, runOpenCodeChat } from "./routers/ryze";

let sqlite: Database.Database;

function seedPlannerPersistence() {
  sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE ryze_sessions (id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE ryze_tasks (id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, sessionId TEXT NOT NULL REFERENCES ryze_sessions(id) ON DELETE CASCADE);
    INSERT INTO users (id) VALUES (73);
    INSERT INTO ryze_sessions (id, userId) VALUES ('session-73', 73);
    INSERT INTO ryze_tasks (id, userId, sessionId) VALUES ('task-contract', 73, 'session-73');
  `);
  const migration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0030_ryze_planner_contracts.sql"), "utf8");
  sqlite.exec(migration.replaceAll("--> statement-breakpoint", ""));
  const subtaskMigration = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0034_planner_subtask_runs.sql"), "utf8");
  sqlite.exec(subtaskMigration.replaceAll("--> statement-breakpoint", ""));
  dbMocks.getSqliteDatabase.mockResolvedValue(sqlite);
}

describe("approved skill guidance at OpenCode runtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedPlannerPersistence();
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(false);
    dbMocks.getOpenCodeSessionId.mockResolvedValue("opencode-session");
    openCodeMocks.createOpenCodeConversation.mockResolvedValue("opencode-session-planner");
    openCodeMocks.interruptOpenCodeSession.mockResolvedValue({ interrupted: true });
    dbMocks.listActiveSkillGuidance.mockResolvedValue([
      {
        skillId: "safe-summarization",
        name: "Safe Summarization",
        description: "Summarize source material accurately",
        instructionContent: "Separate facts from uncertainty and cite the provided source.",
        contentHash: "a".repeat(64),
      },
      {
        skillId: "unrelated-gardening",
        name: "Gardening",
        description: "Plant care and soil guidance",
        instructionContent: "Prefer locally suitable plants.",
        contentHash: "b".repeat(64),
      },
    ]);
    openCodeMocks.sendOpenCodePrompt.mockResolvedValue("Summary complete.");
    openCodeMocks.sendOpenCodePromptDetailed.mockImplementation(async (openCodeSessionId: string, prompt: string, options: { signal?: AbortSignal }) => ({
      text: await openCodeMocks.sendOpenCodePrompt(openCodeSessionId, prompt, options), toolEvidence: [],
    }));
  });

  afterEach(() => sqlite.close());

  it("adds only relevant, bounded, owner-scoped guidance and never changes the tool call contract", async () => {
    const prompt = "Summarize the source accurately and separate facts from uncertainty.";
    const result = await runOpenCodeChat(73, "session-73", { id: "task-73", prompt });

    expect(result).toEqual({ success: true, summary: "Summary complete." });
    expect(dbMocks.listActiveSkillGuidance).toHaveBeenCalledWith(73);
    expect(openCodeMocks.sendOpenCodePrompt).toHaveBeenCalledTimes(1);
    const [sessionId, sentPrompt] = openCodeMocks.sendOpenCodePrompt.mock.calls[0] as [string, string];
    expect(sessionId).toBe("opencode-session");
    expect(sentPrompt).toContain(prompt);
    expect(sentPrompt).toContain("Safe Summarization: Separate facts from uncertainty and cite the provided source.");
    expect(sentPrompt).toContain("supplemental only");
    expect(sentPrompt).not.toContain("Prefer locally suitable plants.");
    expect(sentPrompt.length).toBeLessThanOrEqual(4800);
    expect(openCodeMocks.sendOpenCodePrompt.mock.calls[0]).toHaveLength(3);
    expect(openCodeMocks.sendOpenCodePrompt.mock.calls[0]?.[2]).toEqual({ signal: expect.any(AbortSignal) });
    expect(dbMocks.updateTask).toHaveBeenCalledWith(73, "task-73", expect.objectContaining({ status: "IN_PROGRESS", lifecycleState: "RESPONSE_COMPLETED", responseCompletedAt: expect.any(Date) }));
  });

  it("does not add guidance when it is not relevant to the prompt", async () => {
    dbMocks.listActiveSkillGuidance.mockResolvedValue([
      {
        skillId: "unrelated-gardening",
        name: "Gardening",
        description: "Plant care and soil guidance",
        instructionContent: "Prefer locally suitable plants.",
        contentHash: "b".repeat(64),
      },
    ]);
    const prompt = "What is 2 plus 2?";

    await runOpenCodeChat(73, "session-73", { id: "task-74", prompt });

    const sentPrompt = openCodeMocks.sendOpenCodePrompt.mock.calls[0]?.[1] as string;
    expect(sentPrompt).toMatch(/\[RYZE RUNTIME CONTEXT[^\]]*\]\n\nWhat is 2 plus 2\?$/);
    expect(sentPrompt).not.toContain("Prefer locally suitable plants.");
  });

  it("does not treat an unrelated successful tool result as verification of the owner objective", async () => {
    openCodeMocks.sendOpenCodePromptDetailed.mockResolvedValue({
      text: "I completed the requested Gmail and Facebook actions.",
      toolEvidence: [
        { kind: "call", callId: "memory-call-1", name: "ryze_write_memory", status: null, inputKeys: ["text"], resultKeys: [], verifiedResult: false },
        { kind: "result", callId: "memory-call-1", name: "ryze_write_memory", status: "completed", inputKeys: [], resultKeys: ["saved"], verifiedResult: true },
      ],
    });

    const result = await runOpenCodeChat(73, "session-73", { id: "task-unrelated-tool", prompt: "Verify the requested Gmail and Facebook changes." });

    expect(result.success).toBe(true);
    expect(result.summary).toContain("unverified");
    const update = dbMocks.updateTask.mock.calls.at(-1)?.[2] as Record<string, unknown>;
    expect(update).toMatchObject({ status: "IN_PROGRESS", lifecycleState: "CONTINUING" });
    expect(update).not.toHaveProperty("actionCompletedAt");
    expect(update).not.toHaveProperty("taskCompletedAt");
    expect(update.executionEvidence).toContain('"verified":false');
    expect(update.executionEvidence).not.toContain("verified tool result and Ryze accepted");
  });

  it("does not claim Browser Use success when session identity and fresh postconditions are not independently confirmed", async () => {
    openCodeMocks.sendOpenCodePromptDetailed.mockResolvedValue({
      text: "I filled and submitted the form in Edge.",
      toolEvidence: [
        { kind: "call", callId: "browser-call-1", name: "browser_use_browser_exec", status: null, inputKeys: ["code"], resultKeys: [], verifiedResult: false },
        { kind: "result", callId: "browser-call-1", name: "browser_use_browser_exec", status: "completed", inputKeys: [], resultKeys: ["success"], resultPreview: "{\"success\":true}", verifiedResult: true },
      ],
    });

    const result = await runOpenCodeChat(73, "session-73", { id: "task-browser-session", prompt: "Fill the form in my logged-in Edge session and verify it was submitted." });

    expect(result.summary).toContain("Browser Use");
    expect(result.summary).toContain("cannot independently confirm which Edge/browser session");
    expect(result.summary).toContain("Model response (unverified)");
    const update = dbMocks.updateTask.mock.calls.at(-1)?.[2] as Record<string, unknown>;
    expect(update).toMatchObject({ status: "IN_PROGRESS", lifecycleState: "CONTINUING" });
    expect(update).not.toHaveProperty("actionCompletedAt");
    expect(update).not.toHaveProperty("taskCompletedAt");
  });

  it("preserves partial tool evidence and blocks replay when a provider fails after tool activity", async () => {
    const partialEvidence = [
      { kind: "call", callId: "partial-call-1", name: "ryze_write_memory", status: null, inputKeys: ["text"], resultKeys: [], verifiedResult: false },
      { kind: "result", callId: "partial-call-1", name: "ryze_write_memory", status: "completed", inputKeys: [], resultKeys: ["saved"], verifiedResult: true },
    ];
    openCodeMocks.sendOpenCodePromptDetailed.mockRejectedValue(new openCodeMocks.OpenCodeModelError("provider_authentication", partialEvidence));

    const result = await runOpenCodeChat(73, "session-73", { id: "task-provider-failure", prompt: "Update the requested record and confirm the result." });

    expect(result.success).toBe(false);
    expect(result.summary).toMatch(/partial effects may already have occurred/i);
    expect(result.summary).toContain("unverified");
    const update = dbMocks.updateTask.mock.calls.at(-1)?.[2] as Record<string, unknown>;
    expect(update).toMatchObject({ status: "FAILED", lifecycleState: "BLOCKED" });
    expect(update.nextAction).toContain("reconcile");
    const evidence = JSON.parse(String(update.executionEvidence)) as Record<string, unknown>;
    expect(evidence).toMatchObject({
      providerFailure: { category: "provider_authentication", partialActionObserved: true },
      partialToolEvidence: [
        { kind: "call", callId: "partial-call-1", name: "ryze_write_memory" },
        { kind: "result", callId: "partial-call-1", name: "ryze_write_memory", verifiedResult: true },
      ],
    });
  });

  it("blocks before OpenCode session creation or dispatch when complex-request planning fails", async () => {
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(true);
    plannerMocks.planRyzeTask.mockRejectedValue(new Error("Ryze rejected the plan."));

    const result = await runOpenCodeChat(73, "session-73", { id: "task-complex", prompt: "Build a report and verify each finding" });

    expect(result.success).toBe(false);
    expect(openCodeMocks.createOpenCodeConversation).not.toHaveBeenCalled();
    expect(openCodeMocks.sendOpenCodePrompt).not.toHaveBeenCalled();
    expect(dbMocks.savePlannerOpenCodeSessionId).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_planner_contracts").get()).toEqual({ count: 0 });
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(73, "task-complex", expect.objectContaining({ status: "FAILED" }));
  });

  it("interrupts a no-progress run and records uncertainty without automatic replay", async () => {
    const stall = new openCodeMocks.OpenCodeNoProgressError();
    openCodeMocks.sendOpenCodePrompt.mockRejectedValue(stall);
    openCodeMocks.interruptOpenCodeSession.mockResolvedValue({ interrupted: false });

    const result = await runOpenCodeChat(73, "session-73", { id: "task-stalled", prompt: "Summarize this source." });

    expect(result.success).toBe(false);
    expect(result.summary).toContain("execution may still be active");
    expect(openCodeMocks.sendOpenCodePrompt).toHaveBeenCalledTimes(1);
    expect(openCodeMocks.interruptOpenCodeSession).toHaveBeenCalledWith("opencode-session");
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(73, "task-stalled", expect.objectContaining({
      status: "FAILED",
      lifecycleState: "BLOCKED",
      stopReason: "opencode_no_progress_interruption_unconfirmed",
      nextAction: expect.stringContaining("do not retry until reconciled"),
    }));
  });

  it("dispatches the server-validated contract rather than replacing it with the raw complex request", async () => {
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(true);
    const contract = {
      objective: "Produce and verify a report",
      userIntent: "The owner requests a verified report",
      deliverables: [{ type: "markdown", description: "A concise report" }],
      subtasks: [{ id: "review", specialist: "researcher", dependsOn: [], description: "Review supplied evidence", completionCriteria: ["Evidence reviewed"] }],
      inputs: ["The owner's request"],
      constraints: ["Do not expand permissions"],
      acceptanceCriteria: ["The report is checked"],
      escalation: "Block if evidence is missing",
      contractVersion: "ryze-task-contract-v1" as const,
      ownerId: 73,
      taskId: "task-contract",
      sessionId: "session-73",
      providerProfileId: "ollama" as const,
      executorProviderProfileId: "freellmapi" as const,
      permissions: ["ryze-live-tool-registry"] as ["ryze-live-tool-registry"],
      workspace: { boundary: "opencode-owner-session" as const, paths: "defined-by-each-approved-ryze-tool" as const },
      limits: { maxSubtasks: 4 as const, maxDeliverables: 3 as const, maxPromptChars: 32000 as const, maxProviderOutputChars: 16000 as const },
      escalationPolicy: "block-with-reason" as const,
    };
    const { createHash } = await import("node:crypto");
    const plan = { contract, digest: createHash("sha256").update(JSON.stringify(contract)).digest("hex"), providerProfileId: "ollama" as const };
    plannerMocks.planRyzeTask.mockResolvedValue(plan);
    openCodeMocks.sendOpenCodePrompt.mockImplementation(async () => {
      const row = sqlite.prepare("SELECT status FROM ryze_planner_contracts WHERE ownerId = 73 AND taskId = 'task-contract'").get() as { status: string } | undefined;
      expect(row?.status).toBe("DISPATCHED");
      return "Summary complete.";
    });

    const result = await runOpenCodeChat(73, "session-73", { id: "task-contract", prompt: "Build a report and verify each finding" });

    expect(result.success).toBe(false);
    expect(plannerMocks.buildNerdAgentContractPrompt).toHaveBeenCalledWith(plan, expect.objectContaining({ agentId: "nerdagent", ownerId: 73, taskId: "task-contract", sessionId: "session-73", contractDigest: plan.digest }), "Build a report and verify each finding", expect.any(String), undefined);
    expect(openCodeMocks.createOpenCodeConversation).toHaveBeenCalledWith("Ryze researcher: review");
    expect(openCodeMocks.sendOpenCodePrompt).toHaveBeenCalledWith("opencode-session-planner", "[validated specialist prompt]", { signal: expect.any(AbortSignal) });
    expect(plannerMocks.verifyRyzeResult).toHaveBeenCalledWith(expect.objectContaining({ plan, answer: "## review (researcher)\nSummary complete.", toolEvidence: [] }));
    const stored = sqlite.prepare("SELECT contractId, ownerId, taskId, sessionId, contractDigest, contractJson, status FROM ryze_planner_contracts").get() as Record<string, unknown>;
    expect(stored).toMatchObject({ ownerId: 73, taskId: "task-contract", sessionId: "session-73", contractDigest: plan.digest, status: "INCOMPLETE" });
    expect(sqlite.prepare("SELECT status FROM ryze_planner_subtask_runs WHERE ownerId = 73 AND subtaskId = 'review'").get()).toMatchObject({ status: "COMPLETED" });
    expect(JSON.parse(String(stored.contractJson))).toEqual(contract);
    const [, dispatchedIdentity] = plannerMocks.buildNerdAgentContractPrompt.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(dispatchedIdentity).toEqual({ agentId: "nerdagent", delegationId: stored.contractId, ownerId: 73, taskId: "task-contract", sessionId: "session-73", contractDigest: plan.digest });
    expect(dispatchedIdentity).not.toHaveProperty("permissions");
    const taskUpdate = dbMocks.updateTask.mock.calls.at(-1)?.[2] as { executionEvidence?: string };
    expect(JSON.parse(String(taskUpdate.executionEvidence))).toMatchObject({ contractDigest: plan.digest, delegationIdentity: dispatchedIdentity });
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(73, "task-contract", expect.objectContaining({ status: "IN_PROGRESS", lifecycleState: "CONTINUING", nextAction: expect.stringContaining("no automatic continuation was dispatched") }));
  });

  it("runs independent specialists in parallel and waits for declared dependencies", async () => {
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(true);
    const contract = {
      objective: "Produce and verify a report", userIntent: "The owner requests a verified report",
      deliverables: [{ type: "markdown", description: "A concise report" }],
      subtasks: [
        { id: "research", specialist: "researcher" as const, dependsOn: [] as string[], description: "Research evidence", completionCriteria: ["Evidence reviewed"] },
        { id: "review", specialist: "reviewer" as const, dependsOn: [] as string[], description: "Review evidence", completionCriteria: ["Evidence checked"] },
        { id: "implement", specialist: "implementer" as const, dependsOn: ["research"], description: "Draft report using research", completionCriteria: ["Draft prepared"] },
      ],
      inputs: ["The owner's request"], constraints: ["Do not expand permissions"], acceptanceCriteria: ["The report is checked"], escalation: "Block if evidence is missing",
      contractVersion: "ryze-task-contract-v1" as const, ownerId: 73, taskId: "task-contract", sessionId: "session-73",
      providerProfileId: "ollama" as const, executorProviderProfileId: "freellmapi" as const,
      permissions: ["ryze-live-tool-registry"] as ["ryze-live-tool-registry"],
      workspace: { boundary: "opencode-owner-session" as const, paths: "defined-by-each-approved-ryze-tool" as const },
      limits: { maxSubtasks: 4 as const, maxDeliverables: 3 as const, maxPromptChars: 32000 as const, maxProviderOutputChars: 16000 as const },
      escalationPolicy: "block-with-reason" as const,
    };
    const { createHash } = await import("node:crypto");
    const plan = { contract, digest: createHash("sha256").update(JSON.stringify(contract)).digest("hex"), providerProfileId: "ollama" as const };
    plannerMocks.planRyzeTask.mockResolvedValue(plan);
    plannerMocks.buildNerdAgentSubtaskPrompt.mockImplementation((_plan, _identity, id) => `specialist:${String(id)}`);
    openCodeMocks.createOpenCodeConversation
      .mockResolvedValueOnce("opencode-research-01")
      .mockResolvedValueOnce("opencode-review-001")
      .mockResolvedValueOnce("opencode-implement-1");
    const started: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    openCodeMocks.sendOpenCodePrompt.mockImplementation(async (sessionId: string) => {
      started.push(sessionId);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(resolve => setTimeout(resolve, 15));
      inFlight -= 1;
      return `result:${sessionId}`;
    });

    await runOpenCodeChat(73, "session-73", { id: "task-contract", prompt: "Build a report and verify each finding" });

    expect(maxInFlight).toBe(2);
    expect(started.slice(0, 2)).toEqual(["opencode-research-01", "opencode-review-001"]);
    expect(started[2]).toBe("opencode-implement-1");
    expect(plannerMocks.buildNerdAgentSubtaskPrompt).toHaveBeenCalledWith(plan, expect.any(Object), "implement", expect.any(String), expect.any(String), expect.objectContaining({ dependencyResults: [{ id: "research", text: "result:opencode-research-01" }] }));
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_planner_subtask_runs WHERE status = 'COMPLETED'").get()).toEqual({ count: 3 });
  });

  it("does not replay an uncertain dispatched specialist failure or run final verification", async () => {
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(true);
    const contract = {
      objective: "Produce and verify a report", userIntent: "The owner requests a verified report",
      deliverables: [{ type: "markdown", description: "A concise report" }],
      subtasks: [
        { id: "research", specialist: "researcher" as const, dependsOn: [] as string[], description: "Research evidence", completionCriteria: ["Evidence reviewed"] },
        { id: "draft", specialist: "implementer" as const, dependsOn: [] as string[], description: "Draft the report", completionCriteria: ["Draft prepared"] },
      ],
      inputs: ["The owner's request"], constraints: ["Do not expand permissions"], acceptanceCriteria: ["The report is checked"], escalation: "Block if evidence is missing",
      contractVersion: "ryze-task-contract-v1" as const, ownerId: 73, taskId: "task-contract", sessionId: "session-73",
      providerProfileId: "ollama" as const, executorProviderProfileId: "freellmapi" as const,
      permissions: ["ryze-live-tool-registry"] as ["ryze-live-tool-registry"],
      workspace: { boundary: "opencode-owner-session" as const, paths: "defined-by-each-approved-ryze-tool" as const },
      limits: { maxSubtasks: 4 as const, maxDeliverables: 3 as const, maxPromptChars: 32000 as const, maxProviderOutputChars: 16000 as const }, escalationPolicy: "block-with-reason" as const,
    };
    const { createHash } = await import("node:crypto");
    const plan = { contract, digest: createHash("sha256").update(JSON.stringify(contract)).digest("hex"), providerProfileId: "ollama" as const };
    plannerMocks.planRyzeTask.mockResolvedValue(plan);
    openCodeMocks.createOpenCodeConversation.mockResolvedValueOnce("opencode-research-fail").mockResolvedValueOnce("opencode-draft-pass");
    openCodeMocks.sendOpenCodePrompt.mockImplementation(async (sessionId: string) => {
      if (sessionId === "opencode-research-fail" && openCodeMocks.sendOpenCodePrompt.mock.calls.filter(call => call[0] === sessionId).length === 1) throw new Error("simulated transient specialist failure");
      return `result:${sessionId}`;
    });

    const result = await runOpenCodeChat(73, "session-73", { id: "task-contract", prompt: "Build a report and verify each finding" });

    expect(result.success).toBe(false);
    expect(openCodeMocks.sendOpenCodePrompt.mock.calls.map(call => call[0])).toEqual(["opencode-research-fail", "opencode-draft-pass"]);
    const researchPrompts = plannerMocks.buildNerdAgentSubtaskPrompt.mock.calls.filter(call => call[2] === "research");
    expect(researchPrompts).toHaveLength(1);
    expect(plannerMocks.buildNerdAgentSubtaskPrompt.mock.calls.filter(call => call[2] === "draft")).toHaveLength(1);
    expect(plannerMocks.verifyRyzeResult).not.toHaveBeenCalled();
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(73, "task-contract", expect.objectContaining({ status: "FAILED", lifecycleState: "BLOCKED", stopReason: "opencode_specialist_transport_uncertainty" }));
    expect(sqlite.prepare("SELECT status FROM ryze_planner_contracts WHERE taskId = 'task-contract'").get()).toMatchObject({ status: "BLOCKED" });
    expect(sqlite.prepare("SELECT status FROM ryze_planner_subtask_runs WHERE subtaskId = 'research'").get()).toMatchObject({ status: "BLOCKED" });
  });

  it("owner-cancels an active planner run without verification or automatic replay", async () => {
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(true);
    const contract = {
      objective: "Produce and verify a report",
      userIntent: "The owner requests a verified report",
      deliverables: [{ type: "markdown", description: "A concise report" }],
      subtasks: [{ id: "review", specialist: "researcher", dependsOn: [], description: "Review supplied evidence", completionCriteria: ["Evidence reviewed"] }],
      inputs: ["The owner's request"],
      constraints: ["Do not expand permissions"],
      acceptanceCriteria: ["The report is checked"],
      escalation: "Block if evidence is missing",
      contractVersion: "ryze-task-contract-v1" as const,
      ownerId: 73,
      taskId: "task-contract",
      sessionId: "session-73",
      providerProfileId: "ollama" as const,
      executorProviderProfileId: "freellmapi" as const,
      permissions: ["ryze-live-tool-registry"] as ["ryze-live-tool-registry"],
      workspace: { boundary: "opencode-owner-session" as const, paths: "defined-by-each-approved-ryze-tool" as const },
      limits: { maxSubtasks: 4 as const, maxDeliverables: 3 as const, maxPromptChars: 32000 as const, maxProviderOutputChars: 16000 as const },
      escalationPolicy: "block-with-reason" as const,
    };
    const { createHash } = await import("node:crypto");
    const plan = { contract, digest: createHash("sha256").update(JSON.stringify(contract)).digest("hex"), providerProfileId: "ollama" as const };
    plannerMocks.planRyzeTask.mockResolvedValue(plan);
    dbMocks.getTask.mockImplementation(async (ownerId: number, taskId: string) => ownerId === 73 && taskId === "task-contract"
      ? { id: taskId, userId: ownerId, status: "IN_PROGRESS" }
      : null);

    let signal: AbortSignal | undefined;
    let promptStarted!: () => void;
    const started = new Promise<void>(resolve => { promptStarted = resolve; });
    openCodeMocks.sendOpenCodePrompt.mockImplementation((_sessionId: string, _prompt: string, options?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      signal = options?.signal;
      signal?.addEventListener("abort", () => reject(new openCodeMocks.OpenCodeCancellationError()), { once: true });
      promptStarted();
    }));

    const running = runOpenCodeChat(73, "session-73", { id: "task-contract", prompt: "Build a report and verify each finding" });
    await started;
    await expect(requestOpenCodeTaskCancellation(74, "task-contract")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(signal?.aborted).toBe(false);
    expect(openCodeMocks.interruptOpenCodeSession).not.toHaveBeenCalled();

    await expect(requestOpenCodeTaskCancellation(73, "task-contract")).resolves.toEqual({ cancelRequested: true, providerInterruptionConfirmed: true });
    const result = await running;

    expect(result.success).toBe(false);
    expect(openCodeMocks.interruptOpenCodeSession).toHaveBeenCalledWith("opencode-session-planner");
    expect(openCodeMocks.sendOpenCodePrompt).toHaveBeenCalledTimes(1);
    expect(plannerMocks.verifyRyzeResult).not.toHaveBeenCalled();
    const stored = sqlite.prepare("SELECT status, verificationEvidenceDigest FROM ryze_planner_contracts WHERE taskId = 'task-contract'").get() as { status: string; verificationEvidenceDigest: string | null };
    expect(stored).toEqual({ status: "CANCELLED", verificationEvidenceDigest: null });
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(73, "task-contract", expect.objectContaining({ status: "FAILED", lifecycleState: "CANCELLED", nextAction: expect.stringContaining("before submitting a new owner-authorized request") }));
  });

  it("blocks an active task when OpenCode does not confirm interruption", async () => {
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(false);
    dbMocks.getTask.mockResolvedValue({ id: "task-uncertain", userId: 73, status: "IN_PROGRESS" });
    openCodeMocks.interruptOpenCodeSession.mockResolvedValueOnce({ interrupted: false });
    let promptStarted!: () => void;
    const started = new Promise<void>(resolve => { promptStarted = resolve; });
    openCodeMocks.sendOpenCodePrompt.mockImplementation((_sessionId: string, _prompt: string, options?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new openCodeMocks.OpenCodeCancellationError()), { once: true });
      promptStarted();
    }));

    const running = runOpenCodeChat(73, "session-73", { id: "task-uncertain", prompt: "Give a concise project overview" });
    await started;
    await expect(requestOpenCodeTaskCancellation(73, "task-uncertain")).resolves.toEqual({ cancelRequested: true, providerInterruptionConfirmed: false });
    const result = await running;

    expect(result.success).toBe(false);
    expect(openCodeMocks.sendOpenCodePrompt).toHaveBeenCalledTimes(1);
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(73, "task-uncertain", expect.objectContaining({
      status: "FAILED",
      lifecycleState: "BLOCKED",
      stopReason: "owner_cancel_requested_interruption_unconfirmed",
      nextAction: expect.stringContaining("automatic retry is disabled"),
    }));
  });
});
