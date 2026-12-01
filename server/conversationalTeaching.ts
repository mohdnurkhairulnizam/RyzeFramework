import crypto from "node:crypto";
import { approveOwnerCorrection, captureOwnerCorrection, getPendingCorrectionForSession, rejectOwnerCorrection } from "./correctionBridge";
import { getLatestTaskForSession } from "./db";
import type { CorrectionType } from "./correctionBridge";

export type ConversationalTeachingResult =
  | { handled: false }
  | { handled: true; kind: "proposal" | "approved" | "rejected"; summary: string; correctionId?: string; lessonId?: string };

function digest(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function detectOwnerCorrection(prompt: string): { type: CorrectionType; lesson: string } | null {
  const text = prompt.trim();
  const lower = text.toLocaleLowerCase();
  const explicit = [
    /\b(?:my|the|your|that|this|previous)\s+(?:answer|response|diagnosis|analysis|plan|result)\s+(?:was|is)\s+(?:wrong|incorrect|not right)\b/i,
    /\b(?:you|ryze)\s+(?:misunderstood|got it wrong|made a mistake|are wrong)\b/i,
    /^\s*no[,.]?\s+(?:i\s+(?:was|meant|asked)|what\s+i\s+meant|the\s+request\s+was)\b/i,
    /\b(?:you|ryze)\s+(?:answered|responded to)\s+(?:a\s+)?different\s+(?:question|request)\b/i,
    /\bthat\s+(?:does not|doesn't)\s+answer\s+what\s+i\s+asked\b/i,
    /\b(?:correction|correcting you|that is not the problem|that is not the issue)\b/i,
    /\bthe\s+(?:real|actual)\s+(?:problem|issue)\s+(?:was|is)\b/i,
    /\b(?:i want to correct|please correct|correction:)\b/i,
    /\bdo not\s+(?:debug|change|modify)\b.*\btelegram\b/i,
  ];
  if (!explicit.some(pattern => pattern.test(text))) return null;
  const type: CorrectionType = /\b(?:capability gap|missing capability|cannot|can't|unable to|does not know how)\b/i.test(text)
    ? "capability_gap"
    : /\b(?:telegram|transport|communication medium)\b/i.test(lower) && /\b(?:do not|don't|not)\b/i.test(lower)
      ? "safety_boundary_lesson"
      : /\b(?:preference|prefer|always|normally|format)\b/i.test(lower)
        ? "communication_preference"
        : "interpretation_error";
  const lessonMatch = text.match(/\blesson\s*:\s*(.+)$/i);
  const lesson = (lessonMatch?.[1] ?? text).trim().replace(/\s+/g, " ").slice(0, 5000);
  return { type, lesson };
}

export function detectOwnerApproval(prompt: string) {
  return /^(?:yes|y|approve|approved|confirm|confirmed|save(?:\s+it|\s+this)?|remember(?:\s+it|\s+this)?|do\s+it)[.!\s]*$/i.test(prompt.trim());
}

export function detectOwnerRejection(prompt: string) {
  return /^(?:no|n|reject|rejected|cancel|cancel it|not now|do not save|don't save)[.!\s]*$/i.test(prompt.trim());
}

export async function handleConversationalTeaching(userId: number, sessionId: string, prompt: string): Promise<ConversationalTeachingResult> {
  const pending = await getPendingCorrectionForSession(userId, sessionId);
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
      summary: `Correction approved and saved as Experience Memory (lesson ${approved.memory.id}). It will guide future bounded retrieval. No permissions, System Memory, or Telegram behavior was changed.`,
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
  const detected = detectOwnerCorrection(prompt);
  if (!detected) return { handled: false };
  const original = await getLatestTaskForSession(userId, sessionId);
  if (!original) return { handled: false };
  const correction = await captureOwnerCorrection(userId, {
    sourceChannel: "owner-conversation",
    sourceTaskId: original.id,
    sourceSessionId: sessionId,
    originalRequestRef: original.id,
    originalAnswerRef: original.id,
    originalAnswerDigest: digest(original.summary ?? original.prompt),
    ownerStatement: prompt.trim(),
    correctionType: detected.type,
    proposedLesson: detected.lesson,
  });
  return {
    handled: true,
    kind: "proposal",
    correctionId: correction.id,
    summary: `I detected this as a correction to task ${original.id}. Proposed Experience Memory lesson: “${detected.lesson}” Reply “yes” to save it, or “no” to discard it. It will not change permissions, System Memory, Telegram behavior, or activate a skill.`,
  };
}
