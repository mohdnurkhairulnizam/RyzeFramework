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

/**
 * Correction capture is intentionally conservative. It only runs when the
 * owner's message starts with an explicit correction of Ryze's prior answer.
 * Mentioning "correction", "fix", or "the actual problem" inside a task,
 * diagnostic report, quotation, or document is not correction intent.
 */
const EXPLICIT_CORRECTION_LEADS = [
  /^\s*(?:no[,.]?\s+)?(?:(?:my|the|your|that|this)\s+(?:previous\s+)?|previous\s+)(?:answer|response|diagnosis|analysis|plan|result)\s+(?:was|is)\s+(?:wrong|incorrect|not right)\b/i,
  /^\s*(?:you|ryze)\s+(?:misunderstood|got it wrong|made a mistake|are wrong)\b/i,
  /^\s*no[,.]?\s+(?:i\s+(?:was|meant|asked)|what\s+i\s+meant|the\s+request\s+was)\b/i,
  /^\s*(?:you|ryze)\s+(?:answered|responded to)\s+(?:a\s+)?different\s+(?:question|request)\b/i,
  /^\s*that\s+(?:does not|doesn't) answer what i asked\b/i,
  /^\s*correction\s*:\s*(?:(?:(?:your|the|that|this)\s+(?:previous\s+)?)(?:answer|response|diagnosis|analysis|plan|result)\b|(?:you|ryze)\b)/i,
  /^\s*(?:this is|i have)\s+(?:a\s+)?correction\s+(?:to|for)\s+(?:your|the previous)\s+(?:answer|response|diagnosis|analysis|plan|result)\b/i,
  /^\s*i\s+(?:want|need)\s+to correct\s+(?:your|the previous)\s+(?:answer|response|diagnosis|analysis|plan|result)\b/i,
  /^\s*please correct\s+(?:your|the previous)\s+(?:answer|response|diagnosis|analysis|plan|result)\b/i,
  /^\s*i\s+(?:want|need)\s+to correct\s+(?:what|something)\s+(?:you|ryze)\s+(?:said|wrote)\b/i,
] as const;

const MAX_PROPOSED_LESSON_LENGTH = 800;
const MAX_IMPLICIT_CORRECTION_PROMPT_LENGTH = 1200;

export function detectOwnerCorrection(prompt: string): { type: CorrectionType; lesson: string } | null {
  const text = prompt.trim();
  if (!text || !EXPLICIT_CORRECTION_LEADS.some(pattern => pattern.test(text))) return null;

  // Long operational prompts must not be converted wholesale into a memory
  // lesson. An owner can still provide a long correction by explicitly
  // supplying a concise "Lesson:" section.
  const lessonMatch = text.match(/(?:^|\n)lesson\s*:\s*([\s\S]+)$/i);
  const firstParagraph = text.split(/\r?\n\s*\r?\n/, 1)[0]?.trim() ?? text;
  if (!lessonMatch && (text.length > MAX_IMPLICIT_CORRECTION_PROMPT_LENGTH || firstParagraph.length > MAX_PROPOSED_LESSON_LENGTH)) {
    return null;
  }
  const lesson = (lessonMatch?.[1] ?? firstParagraph).trim().replace(/\s+/g, " ");
  if (!lesson || lesson.length > MAX_PROPOSED_LESSON_LENGTH) return null;

  const lower = text.toLocaleLowerCase();
  const type: CorrectionType = /\b(?:capability gap|missing capability|cannot|can't|unable to|does not know how)\b/i.test(text)
    ? "capability_gap"
    : /\b(?:telegram|transport|communication medium)\b/i.test(lower) && /\b(?:do not|don't|not)\b/i.test(lower)
      ? "safety_boundary_lesson"
      : /\b(?:preference|prefer|always|normally|format)\b/i.test(lower)
        ? "communication_preference"
        : "interpretation_error";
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
      summary: "Correction approved and saved as Experience Memory (lesson " + approved.memory.id + "). It will guide future bounded retrieval. No permissions, System Memory, or Telegram behavior was changed.",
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
    summary: "I detected this as a correction to task " + original.id + ". Proposed Experience Memory lesson: “" + detected.lesson + "” Reply “yes” to save it, or “no” to discard it. It will not change permissions, System Memory, Telegram behavior, or activate a skill.",
  };
}
