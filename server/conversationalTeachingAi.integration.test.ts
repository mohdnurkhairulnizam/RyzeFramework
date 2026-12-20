import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-ai-correction-learning-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "ai-correction-learning-owner");

const db = await import("./db");
const bridge = await import("./correctionBridge");
const memoryRuntime = await import("./memoryProviderRuntime");
const { handleConversationalTeaching } = await import("./conversationalTeaching");

let ownerId = 0;
let sessionId = "";

beforeAll(async () => {
  await db.getDb();
  ownerId = (await db.ensureLocalOwner()).id;
  sessionId = (await db.createSession(ownerId, "AI correction learning integration test")).id;
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("AI correction learning persistence", () => {
  it("stores a confident AI-judged correction in Experience Memory without an owner yes/no step", async () => {
    const original = await db.createTask(ownerId, sessionId, "Explain what a CSV parser does.", "safe_analysis");
    await db.updateTask(ownerId, original.id, { status: "COMPLETED", summary: "I could not find a recent file from this private chat." });
    const result = await handleConversationalTeaching(ownerId, sessionId,
      "Correction: your previous response misunderstood me. That was a text-only prompt, not a request to analyze a file.", {
        pending: async () => null,
        judge: async () => ({
          decision: "save",
          correctionType: "interpretation_error",
          confidence: 0.97,
          lesson: "Treat explicit text-only wording as no request to analyze an uploaded file.",
        }),
      },
    );

    expect(result).toMatchObject({ handled: true, kind: "saved" });
    if (!result.handled || result.kind !== "saved" || !result.correctionId || !result.lessonId) throw new Error("Expected the AI correction to be saved.");
    expect(result.summary).not.toContain("Reply “yes”");

    const records = await bridge.listOwnerCorrections(ownerId);
    const correction = records.find(item => item.id === result.correctionId);
    expect(correction).toMatchObject({
      approvalStatus: "ai_saved",
      correctionType: "interpretation_error",
      sourceChannel: "owner-conversation-ai-judge",
      candidateMemoryId: result.lessonId,
    });
    expect(JSON.parse(correction!.reviewSnapshot ?? "{}")).toMatchObject({ decisionAuthority: "ai" });

    const lessons = await memoryRuntime.activeMemoryProvider.search({
      ownerId,
      category: "experience",
      query: "explicit text-only wording",
      limit: 12,
    });
    expect(lessons.find(item => item.id === result.lessonId)).toMatchObject({
      category: "experience",
      memoryType: "procedural",
      status: "active",
      content: "Treat explicit text-only wording as no request to analyze an uploaded file.",
    });
  });

  it("supersedes only an owner-owned active Experience lesson after the replacement is saved", async () => {
    const oldLesson = await memoryRuntime.activeMemoryProvider.store({
      ownerId,
      category: "experience",
      memoryType: "procedural",
      content: "Use long explanations by default.",
      tags: ["old-owner-preference"],
      source: { sourceSystemId: "integration-test" },
      createdBy: "owner",
      status: "active",
    });
    const task = await db.createTask(ownerId, sessionId, "Explain a concise answer preference.", "safe_analysis");
    const result = await handleConversationalTeaching(ownerId, sessionId, "Please replace my old answer preference.", {
      pending: async () => null,
      latestTask: async () => ({ id: task.id, prompt: task.prompt, summary: "Use long explanations." }),
      judge: async () => ({
        decision: "save",
        correctionType: "communication_preference",
        confidence: 0.97,
        lesson: "Prefer concise explanations by default.",
        supersedesMemoryIds: [oldLesson.id],
      }),
    });

    expect(result).toMatchObject({ handled: true, kind: "saved" });
    if (!result.handled || result.kind !== "saved" || !result.correctionId || !result.lessonId) throw new Error("Expected replacement lesson to save.");
    expect(await memoryRuntime.activeMemoryProvider.retrieve(ownerId, oldLesson.id)).toMatchObject({ status: "superseded" });
    expect(await memoryRuntime.activeMemoryProvider.retrieve(ownerId, result.lessonId)).toMatchObject({ status: "active", category: "experience" });
    const correction = (await bridge.listOwnerCorrections(ownerId)).find(item => item.id === result.correctionId);
    expect(JSON.parse(correction!.reviewSnapshot ?? "{}")).toMatchObject({ supersededMemoryIds: [oldLesson.id] });
  });
});
