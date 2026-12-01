import { and, desc, eq } from "drizzle-orm";
import crypto from "node:crypto";
import { nanoid } from "nanoid";
import { ryzeOwnerCorrections, ryzeSkillRegistryRevisions, ryzeTasks, ryzeSessions, ryzeMemory } from "../drizzle/schema";
import { getDb } from "./db";
import { activeMemoryProvider } from "./memoryProviderRuntime";
import { createReviewedMemory, type MemoryReviewSnapshot } from "./memoryGovernance";
import type { MemoryType } from "./memoryProvider";

export const CORRECTION_TYPES = ["interpretation_error", "planning_error", "execution_error", "validation_error", "factual_correction", "communication_preference", "workflow_lesson", "safety_boundary_lesson", "capability_gap", "not_a_correction"] as const;
export type CorrectionType = typeof CORRECTION_TYPES[number];

function digest(value: string) { return crypto.createHash("sha256").update(value).digest("hex"); }
function correctionSource(id: string) { return `owner-correction:${id}`; }

export async function captureOwnerCorrection(userId: number, input: {
  sourceChannel: string; sourceTaskId?: string; sourceSessionId?: string; sourceMessageRef?: string;
  originalRequestRef?: string; originalAnswerRef?: string; originalAnswerDigest?: string;
  ownerStatement: string; correctionType: CorrectionType; proposedLesson: string;
  supersedesCorrectionId?: string;
}) {
  const db = await getDb();
  if (input.sourceTaskId) {
    const [task] = await db.select({ id: ryzeTasks.id, sessionId: ryzeTasks.sessionId }).from(ryzeTasks)
      .where(and(eq(ryzeTasks.id, input.sourceTaskId), eq(ryzeTasks.userId, userId))).limit(1);
    if (!task) throw new Error("The referenced task is not owned by this user.");
    if (input.sourceSessionId && task.sessionId !== input.sourceSessionId) throw new Error("The correction task and session do not match.");
  }
  if (input.sourceSessionId) {
    const [session] = await db.select({ id: ryzeSessions.id }).from(ryzeSessions)
      .where(and(eq(ryzeSessions.id, input.sourceSessionId), eq(ryzeSessions.userId, userId))).limit(1);
    if (!session) throw new Error("The referenced session is not owned by this user.");
  }
  const id = `corr_${nanoid(14)}`;
  await db.insert(ryzeOwnerCorrections).values({
    id, userId, ownerScope: `owner:${userId}`, sourceChannel: input.sourceChannel.trim().slice(0, 80),
    sourceTaskId: input.sourceTaskId ?? null, sourceSessionId: input.sourceSessionId ?? null,
    sourceMessageRef: input.sourceMessageRef ?? null, originalRequestRef: input.originalRequestRef ?? null,
    originalAnswerRef: input.originalAnswerRef ?? null, originalAnswerDigest: input.originalAnswerDigest ?? null,
    ownerStatement: input.ownerStatement.trim().slice(0, 5000), correctionType: input.correctionType,
    proposedLesson: input.proposedLesson.trim().slice(0, 5000), supersedesCorrectionId: input.supersedesCorrectionId ?? null,
  });
  const [row] = await db.select().from(ryzeOwnerCorrections).where(and(eq(ryzeOwnerCorrections.id, id), eq(ryzeOwnerCorrections.userId, userId))).limit(1);
  return row!;
}

export async function listOwnerCorrections(userId: number, limit = 50) {
  const db = await getDb();
  return db.select().from(ryzeOwnerCorrections).where(and(eq(ryzeOwnerCorrections.userId, userId), eq(ryzeOwnerCorrections.ownerScope, `owner:${userId}`)))
    .orderBy(desc(ryzeOwnerCorrections.updatedAt)).limit(Math.min(Math.max(limit, 1), 100));
}

export async function getPendingCorrectionForSession(userId: number, sessionId: string) {
  const db = await getDb();
  const [row] = await db.select().from(ryzeOwnerCorrections).where(and(
    eq(ryzeOwnerCorrections.userId, userId),
    eq(ryzeOwnerCorrections.ownerScope, `owner:${userId}`),
    eq(ryzeOwnerCorrections.sourceSessionId, sessionId),
    eq(ryzeOwnerCorrections.approvalStatus, "pending"),
  )).orderBy(desc(ryzeOwnerCorrections.createdAt)).limit(1);
  return row ?? null;
}

export async function rejectOwnerCorrection(userId: number, correctionId: string) {
  const db = await getDb();
  const [correction] = await db.select({ id: ryzeOwnerCorrections.id, approvalStatus: ryzeOwnerCorrections.approvalStatus }).from(ryzeOwnerCorrections).where(and(
    eq(ryzeOwnerCorrections.id, correctionId),
    eq(ryzeOwnerCorrections.userId, userId),
    eq(ryzeOwnerCorrections.ownerScope, `owner:${userId}`),
  )).limit(1);
  if (!correction) throw new Error("Correction not found for this owner.");
  if (correction.approvalStatus !== "pending") throw new Error("Only pending corrections can be rejected.");
  await db.update(ryzeOwnerCorrections).set({ approvalStatus: "rejected", updatedAt: new Date() }).where(eq(ryzeOwnerCorrections.id, correctionId));
  return { correctionId, rejected: true };
}

export async function approveOwnerCorrection(userId: number, correctionId: string, input: { ownerConfirmed: true; memoryType: MemoryType; tags: string[]; expectedReview?: MemoryReviewSnapshot }) {
  const db = await getDb();
  const [correction] = await db.select().from(ryzeOwnerCorrections).where(and(eq(ryzeOwnerCorrections.id, correctionId), eq(ryzeOwnerCorrections.userId, userId), eq(ryzeOwnerCorrections.ownerScope, `owner:${userId}`))).limit(1);
  if (!correction) throw new Error("Correction not found for this owner.");
  if (correction.approvalStatus !== "pending") throw new Error("Only pending corrections can be approved.");
  if (correction.correctionType === "not_a_correction") {
    await db.update(ryzeOwnerCorrections).set({ approvalStatus: "rejected", updatedAt: new Date() }).where(eq(ryzeOwnerCorrections.id, correctionId));
    return { correctionId, rejected: true, reason: "Marked as not a correction." };
  }
  const reviewInput = {
    ownerId: userId, category: "experience" as const, memoryType: input.memoryType,
    content: correction.proposedLesson, tags: input.tags, sensitivity: "normal" as const,
    source: { sourceSystemId: "owner-correction-bridge", sourceRef: correctionSource(correction.id), derivedFrom: [correction.id] },
    createdBy: "system_process" as const, status: "candidate" as const,
  };
  const result = await createReviewedMemory({ ...reviewInput, ownerConfirmed: input.ownerConfirmed, expectedReview: input.expectedReview }, activeMemoryProvider);
  if (!result.entry) throw new Error("The lesson candidate could not be created.");
  await db.update(ryzeMemory).set({ status: "active", updatedAt: new Date() }).where(and(eq(ryzeMemory.id, result.entry.id), eq(ryzeMemory.userId, userId)));
  let capabilityProposalId: string | null = null;
  if (correction.correctionType === "capability_gap") {
    capabilityProposalId = `skillprop_${nanoid(14)}`;
    const skillId = `evolving-${digest(correction.proposedLesson).slice(0, 16)}`;
    const proposal = JSON.stringify({ correctionId, memoryId: result.entry.id, source: correctionSource(correction.id) });
    await db.insert(ryzeSkillRegistryRevisions).values({
      id: capabilityProposalId, userId, ownerScope: `owner:${userId}`, skillId,
      name: `Proposed capability: ${correction.proposedLesson.slice(0, 120)}`, tier: "evolving", revision: "1",
      status: "disabled", description: correction.proposedLesson.slice(0, 2000), permissions: "[]", dependencies: "[]",
      inputContract: JSON.stringify({ proposalOnly: true, correctionId }), outputContract: JSON.stringify({ proposalOnly: true }),
      contentHash: digest(proposal), previousRevision: null, validationStatus: "not-run", validationEvidence: null,
      ownerApprovalId: null, ownerApprovalAt: null,
    });
    await db.update(ryzeOwnerCorrections).set({ capabilityProposalId, updatedAt: new Date() }).where(eq(ryzeOwnerCorrections.id, correctionId));
  }
  const reviewSnapshot = JSON.stringify({ decision: result.review.decision, requiresOwnerReview: result.review.requiresOwnerReview, exactIds: result.review.exact.map(item => item.id).sort(), conflictIds: result.review.conflicts.map(item => item.id).sort() });
  await db.update(ryzeOwnerCorrections).set({ approvalStatus: "approved", candidateMemoryId: result.entry.id, reviewSnapshot, updatedAt: new Date() }).where(eq(ryzeOwnerCorrections.id, correctionId));
  return { correctionId, memory: { ...result.entry, status: "active" as const }, review: result.review, capabilityProposalId };
}

export async function retrieveCorrectionLessons(userId: number, query?: string, limit = 12) {
  return activeMemoryProvider.search({ ownerId: userId, category: "experience", query, limit: Math.min(Math.max(limit, 1), 12) });
}
