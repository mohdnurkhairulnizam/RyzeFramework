import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  addTaskLog: vi.fn(),
  getOpenCodeSessionId: vi.fn(),
  saveOpenCodeSessionId: vi.fn(),
  listActiveSkillGuidance: vi.fn(),
  updateTask: vi.fn(),
}));
const openCodeMocks = vi.hoisted(() => ({
  createOpenCodeConversation: vi.fn(),
  sendOpenCodePrompt: vi.fn(),
  getIntegrationStatus: vi.fn(),
}));
const plannerMocks = vi.hoisted(() => ({
  buildNerdAgentContractPrompt: vi.fn(() => "[validated contract prompt]"),
  planRyzeTask: vi.fn(),
  shouldUseRyzePlanner: vi.fn(() => false),
  verifyRyzeResult: vi.fn(async () => ({ verified: false, status: "incomplete", criteria: [], limitations: [], evidenceDigest: "evidence-digest" })),
}));

vi.mock("./db", () => dbMocks);
vi.mock("./openCode", () => openCodeMocks);
vi.mock("./ryzePlanner", () => ({ ...plannerMocks, RyzePlannerError: class RyzePlannerError extends Error { category = "provider_failure"; } }));

import { runOpenCodeChat } from "./routers/ryze";

describe("approved skill guidance at OpenCode runtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(false);
    dbMocks.getOpenCodeSessionId.mockResolvedValue("opencode-session");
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
  });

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
    expect(openCodeMocks.sendOpenCodePrompt.mock.calls[0]).toHaveLength(2);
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

  it("blocks before OpenCode session creation or dispatch when complex-request planning fails", async () => {
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(true);
    plannerMocks.planRyzeTask.mockRejectedValue(new Error("Ryze rejected the plan."));

    const result = await runOpenCodeChat(73, "session-73", { id: "task-complex", prompt: "Build a report and verify each finding" });

    expect(result.success).toBe(false);
    expect(openCodeMocks.createOpenCodeConversation).not.toHaveBeenCalled();
    expect(openCodeMocks.sendOpenCodePrompt).not.toHaveBeenCalled();
    expect(dbMocks.updateTask).toHaveBeenLastCalledWith(73, "task-complex", expect.objectContaining({ status: "FAILED" }));
  });

  it("dispatches the server-validated contract rather than replacing it with the raw complex request", async () => {
    plannerMocks.shouldUseRyzePlanner.mockReturnValue(true);
    const plan = { contract: { contractVersion: "ryze-task-contract-v1", acceptanceCriteria: ["The report is checked"], executorProviderProfileId: "freellmapi" }, digest: "contract-digest", providerProfileId: "ollama" };
    plannerMocks.planRyzeTask.mockResolvedValue(plan);

    await runOpenCodeChat(73, "session-73", { id: "task-contract", prompt: "Build a report and verify each finding" });

    expect(plannerMocks.buildNerdAgentContractPrompt).toHaveBeenCalledWith(plan, "Build a report and verify each finding", expect.any(String), undefined);
    expect(openCodeMocks.sendOpenCodePrompt).toHaveBeenCalledWith("opencode-session", "[validated contract prompt]");
    expect(plannerMocks.verifyRyzeResult).toHaveBeenCalledWith(expect.objectContaining({ plan, answer: "Summary complete.", toolEvidence: [] }));
  });
});
