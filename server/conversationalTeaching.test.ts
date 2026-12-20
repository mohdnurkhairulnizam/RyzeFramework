import { describe, expect, it, vi } from "vitest";
import type { ModelProvider } from "./modelProvider";
import { judgeOwnerCorrection } from "./ownerCorrectionJudge";
import { detectOwnerApproval, detectOwnerRejection, handleConversationalTeaching } from "./conversationalTeaching";

function testProvider(response: string, configured = true): ModelProvider {
  return {
    profile: {
      id: "ollama",
      displayName: "Test model",
      apiCompatibility: "ollama-native-chat",
      model: "test-model",
      privacy: "local_loopback",
      configured,
      authorization: configured ? "none_required" : "needs_setup",
      capabilities: { chat: configured, structuredJson: configured, toolCalling: false },
    },
    completeStructured: vi.fn(async () => response),
    health: vi.fn(async () => configured ? "connected" : "not_configured"),
  };
}

const correctionMessage = "Correction: your previous response misunderstood me. That was a text-only prompt, not a request to analyze a file.";
const previousRequest = "Explain what a CSV parser does.";
const previousRyzeResponse = "I could not find a recent file from this private chat.";

function fakeTeachingDependencies(overrides: Partial<Parameters<typeof handleConversationalTeaching>[3]> = {}) {
  return {
    pending: vi.fn(async () => null),
    latestTask: vi.fn(async () => ({ id: "task_owner_original", prompt: previousRequest, summary: previousRyzeResponse })),
    judge: vi.fn(async () => ({
      decision: "save" as const,
      correctionType: "interpretation_error" as const,
      confidence: 0.97,
      lesson: "Treat explicit text-only wording as no request to analyze an uploaded file.",
    })),
    capture: vi.fn(async () => ({ id: "corr_ai_test" })),
    save: vi.fn(async () => ({ saved: true as const, memory: { id: "memory_ai_test" } })),
    ...overrides,
  };
}

describe("AI-led correction learning", () => {
  it("asks the configured structured model to judge a correction using the immediately previous exchange", async () => {
    const answer = JSON.stringify({
      decision: "save", correctionType: "interpretation_error", confidence: 0.96,
      lesson: "Treat an explicit text-only prompt as not requesting file analysis.", supersedesMemoryIds: [],
    });
    const provider = testProvider(answer);
    const result = await judgeOwnerCorrection({ ownerMessage: correctionMessage, previousRequest, previousRyzeResponse }, provider);

    expect(result).toMatchObject({ decision: "save", correctionType: "interpretation_error", confidence: 0.96 });
    const call = vi.mocked(provider.completeStructured).mock.calls[0]?.[0];
    expect(call?.system).toContain("owner-feedback learning judge");
    expect(call?.system).toContain("When uncertain, choose ignore");
    expect(JSON.parse(call?.user ?? "{}")).toMatchObject({
      ownerMessage: correctionMessage,
      previousTask: { request: previousRequest, ryzeResponse: previousRyzeResponse },
    });
    expect(call?.maxOutputChars).toBe(1200);
  });

  it("fails closed on an unconfigured provider, invalid output, low confidence, or an unsupported capability lesson", async () => {
    const notConfigured = testProvider("{}", false);
    await expect(judgeOwnerCorrection({ ownerMessage: correctionMessage, previousRequest, previousRyzeResponse }, notConfigured)).resolves.toBeNull();
    expect(notConfigured.completeStructured).not.toHaveBeenCalled();

    await expect(judgeOwnerCorrection({ ownerMessage: correctionMessage, previousRequest, previousRyzeResponse }, testProvider("not-json"))).resolves.toBeNull();

    for (const response of [
      JSON.stringify({ decision: "save", correctionType: "interpretation_error", confidence: 0.4, lesson: "Uncertain lesson" }),
      JSON.stringify({ decision: "save", correctionType: "capability_gap", confidence: 0.99, lesson: "Add a new executable skill" }),
      JSON.stringify({ decision: "save", correctionType: "workflow_lesson", confidence: 0.99, lesson: "" }),
    ]) {
      await expect(judgeOwnerCorrection({ ownerMessage: correctionMessage, previousRequest, previousRyzeResponse }, testProvider(response))).resolves.toMatchObject({ decision: "ignore" });
    }
  });

  it("allows supersession only for an exact existing Experience Memory ID supplied to the judge", async () => {
    const existingLessons = [{ id: "memory_old", content: "Old lesson" }];
    const valid = JSON.stringify({
      decision: "save", correctionType: "communication_preference", confidence: 0.96,
      lesson: "Use concise answers.", supersedesMemoryIds: ["memory_old"],
    });
    await expect(judgeOwnerCorrection({ ownerMessage: "Please replace that preference.", previousRequest, previousRyzeResponse, existingLessons }, testProvider(valid)))
      .resolves.toMatchObject({ decision: "save", supersedesMemoryIds: ["memory_old"] });

    const forgedId = JSON.stringify({
      decision: "save", correctionType: "communication_preference", confidence: 0.96,
      lesson: "Use concise answers.", supersedesMemoryIds: ["memory_not_provided"],
    });
    await expect(judgeOwnerCorrection({ ownerMessage: "Please replace that preference.", previousRequest, previousRyzeResponse, existingLessons }, testProvider(forgedId)))
      .resolves.toBeNull();
  });

  it("automatically saves a confident AI-judged correction to Experience Memory without asking yes/no", async () => {
    const dependencies = fakeTeachingDependencies();
    const result = await handleConversationalTeaching(7, "session_test", correctionMessage, dependencies);

    expect(result).toMatchObject({ handled: true, kind: "saved", correctionId: "corr_ai_test", lessonId: "memory_ai_test" });
    expect(dependencies.capture).toHaveBeenCalledWith(7, expect.objectContaining({
      sourceChannel: "owner-conversation-ai-judge",
      sourceTaskId: "task_owner_original",
      correctionType: "interpretation_error",
      proposedLesson: "Treat explicit text-only wording as no request to analyze an uploaded file.",
    }));
    expect(dependencies.save).toHaveBeenCalledWith(7, "corr_ai_test", []);
    expect(result.summary).not.toContain("Reply “yes”");
  });

  it("does not store ordinary feedback when the AI judge chooses ignore", async () => {
    const dependencies = fakeTeachingDependencies({ judge: vi.fn(async () => ({ decision: "ignore" as const, confidence: 0.98 })) });
    const result = await handleConversationalTeaching(7, "session_test", "Explain how file attachments work.", dependencies);

    expect(result).toEqual({ handled: false });
    expect(dependencies.capture).not.toHaveBeenCalled();
    expect(dependencies.save).not.toHaveBeenCalled();
  });

  it("does not save when the AI provider fails", async () => {
    const dependencies = fakeTeachingDependencies({ judge: vi.fn(async () => { throw new Error("provider unavailable"); }) });
    const result = await handleConversationalTeaching(7, "session_test", correctionMessage, dependencies);

    expect(result).toEqual({ handled: false });
    expect(dependencies.capture).not.toHaveBeenCalled();
    expect(dependencies.save).not.toHaveBeenCalled();
  });

  it("asks the owner only when memory governance detects a conflicting lesson", async () => {
    const dependencies = fakeTeachingDependencies({ save: vi.fn(async () => ({ saved: false as const, needsOwnerReview: true })) });
    const result = await handleConversationalTeaching(7, "session_test", correctionMessage, dependencies);

    expect(result).toMatchObject({ handled: true, kind: "review" });
    expect(result.summary).toContain("existing Experience Memory may conflict");
  });

  it("retains strict one-word yes/no handling for legacy pending corrections", () => {
    expect(detectOwnerApproval("yes")).toBe(true);
    expect(detectOwnerApproval("save this")).toBe(true);
    expect(detectOwnerApproval("yes, and also change Telegram")).toBe(false);
    expect(detectOwnerRejection("not now")).toBe(true);
    expect(detectOwnerRejection("no, keep working")).toBe(false);
  });
});
