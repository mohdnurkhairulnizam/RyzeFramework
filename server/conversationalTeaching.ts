import crypto from "node:crypto";
import {
  approveOwnerCorrection,
  autoSaveOwnerCorrectionMemory,
  captureOwnerCorrection,
  getPendingCorrectionForSession,
  retrieveCorrectionLessons,
  rejectOwnerCorrection,
} from "./correctionBridge";
import { getLatestTaskForSession } from "./db";
import type { CorrectionType } from "./correctionBridge";
import { judgeOwnerCorrection, type OwnerCorrectionJudgment } from "./ownerCorrectionJudge";

export type ConversationalTeachingResult =
  | { handled: false }
  | { handled: true; kind: "saved" | "review" | "save_failed" | "approved" | "rejected"; summary: string; correctionId?: string; lessonId?: string };

type ConversationalTeachingDependencies = {
  pending?: (userId: number, sessionId: string) => Promise<{ id: string; correctionType: CorrectionType } | null>;
  latestTask?: (userId: number, sessionId: string) => Promise<{ id: string; prompt: string; summary?: string | null } | null>;
  existingLessons?: (userId: number) => Promise<Array<{ id: string; content: string }>>;
  judge?: (input: { ownerMessage: string; previousRequest: string; previousRyzeResponse: string; existingLessons?: Array<{ id: string; content: string }> }) => Promise<OwnerCorrectionJudgment | null>;
  capture?: (userId: number, input: Parameters<typeof captureOwnerCorrection>[1]) => Promise<{ id: string }>;
  save?: (userId: number, correctionId: string, supersedesMemoryIds?: string[]) => Promise<{ saved: true; memory: { id: string } } | { saved: false; needsOwnerReview: boolean }>;
};

function digest(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function detectOwnerApproval(prompt: string) {
  return /^(?:yes|y|approve|approved|confirm|confirmed|save(?:\s+it|\s+this)?|remember(?:\s+it|\s+this)?|do\s+it)[.!\s]*$/i.test(prompt.trim());
}

export function detectOwnerRejection(prompt: string) {
  return /^(?:no|n|reject|rejected|cancel|cancel it|not now|do not save|don't save)[.!\s]*$/i.test(prompt.trim());
}

export async function handleConversationalTeaching(
  userId: number,
  sessionId: string,
  prompt: string,
  dependencies: ConversationalTeachingDependencies = {},
): Promise<ConversationalTeachingResult> {
  const pending = await (dependencies.pending ?? getPendingCorrectionForSession)(userId, sessionId);
  if (pending && detectOwnerApproval(prompt)) {
    const approved = await approveOwnerCorrection(userId, pending.id, {
      ownerConfirmed: true,
      memoryType: "procedural",
      tags: ["owner-correction", pending.correctionType, "conversation"],
    });
    if (!approved.memory) return { handled: true, kind: "rejected", summary: "The correction was not saved." };
    return {
      handled: true,
      kind: "approved",
      correctionId: pending.id,
      lessonId: approved.memory.id,
      summary: "The correction was saved as Experience Memory after your confirmation. No permissions, code, routing rules, or regression tests were changed.",
    };
  }
  if (pending && detectOwnerRejection(prompt)) {
    await rejectOwnerCorrection(userId, pending.id);
    return {
      handled: true,
      kind: "rejected",
      correctionId: pending.id,
      summary: "Understood. I did not save the proposed correction as memory.",
    };
  }

  const latestTask = await (dependencies.latestTask ?? getLatestTaskForSession)(userId, sessionId);
  if (!latestTask) return { handled: false };

  let judgment: OwnerCorrectionJudgment | null;
  try {
    const existingLessons = dependencies.existingLessons
      ? await dependencies.existingLessons(userId)
      : await retrieveCorrectionLessons(userId, undefined, 12);
    judgment = await (dependencies.judge ?? judgeOwnerCorrection)({
      ownerMessage: prompt,
      previousRequest: latestTask.prompt,
      previousRyzeResponse: latestTask.summary ?? "",
      existingLessons,
    });
  } catch {
    // A provider error or invalid AI decision must never create a memory lesson.
    return { handled: false };
  }
  if (!judgment || judgment.decision !== "save") return { handled: false };

  let correction;
  try {
    correction = await (dependencies.capture ?? captureOwnerCorrection)(userId, {
      sourceChannel: "owner-conversation-ai-judge",
      sourceTaskId: latestTask.id,
      sourceSessionId: sessionId,
      originalRequestRef: latestTask.id,
      originalAnswerRef: latestTask.id,
      originalAnswerDigest: digest(latestTask.summary ?? latestTask.prompt),
      ownerStatement: prompt.trim(),
      correctionType: judgment.correctionType as CorrectionType,
      proposedLesson: judgment.lesson,
      reviewSnapshot: JSON.stringify({ decisionAuthority: "ai", confidence: judgment.confidence, ...(judgment.providerId ? { providerId: judgment.providerId } : {}) }),
    });
  } catch {
    return {
      handled: true,
      kind: "save_failed",
      summary: "I interpreted that as a correction, but could not record it safely. No Experience Memory lesson was saved.",
    };
  }

  let result;
  try {
    result = await (dependencies.save ?? autoSaveOwnerCorrectionMemory)(userId, correction.id, judgment.supersedesMemoryIds ?? []);
  } catch {
    return {
      handled: true,
      kind: "save_failed",
      correctionId: correction.id,
      summary: "I interpreted that as a correction, but the Experience Memory save failed its safety checks. No code, routing rule, or regression test was changed.",
    };
  }

  if (result.saved === false && result.needsOwnerReview) {
    return {
      handled: true,
      kind: "review",
      correctionId: correction.id,
      summary: "I interpreted that as a correction, but an existing Experience Memory may conflict. I have not saved it automatically. Reply “yes” to approve this memory lesson or “no” to discard it.",
    };
  }
  if (!result.saved) {
    return {
      handled: true,
      kind: "save_failed",
      correctionId: correction.id,
      summary: "I decided not to save that correction as Experience Memory. No code, routing rule, or regression test was changed.",
    };
  }
  return {
    handled: true,
    kind: "saved",
    correctionId: correction.id,
    lessonId: result.memory.id,
    summary: `I judged this to be a useful correction and saved it as Experience Memory (lesson ${result.memory.id}). This does not change code, routing rules, permissions, or regression tests.`,
  };
}
