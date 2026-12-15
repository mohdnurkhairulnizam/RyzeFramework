import { and, eq, inArray } from "drizzle-orm";
import crypto from "node:crypto";
import { getDb } from "./db";
import { ryzeSpecialistAssignments } from "../drizzle/schema";
import type { SpecialistDelegationPlan } from "./governedSpecialistDelegation";

export const SPECIALIST_ASSIGNMENT_STATES = ["PLANNED", "QUEUED", "RUNNING", "REVIEWING", "ACCEPTED", "CORRECTION_REQUIRED", "REASSIGNED", "BLOCKED", "CANCELLED", "INTERRUPTED"] as const;
export type SpecialistAssignmentState = typeof SPECIALIST_ASSIGNMENT_STATES[number];
const transitions: Record<SpecialistAssignmentState, SpecialistAssignmentState[]> = {
  PLANNED: ["QUEUED", "CANCELLED"],
  QUEUED: ["RUNNING", "CANCELLED", "INTERRUPTED"],
  RUNNING: ["REVIEWING", "BLOCKED", "CANCELLED", "INTERRUPTED"],
  REVIEWING: ["ACCEPTED", "CORRECTION_REQUIRED", "BLOCKED", "REASSIGNED"],
  ACCEPTED: [], CORRECTION_REQUIRED: ["QUEUED", "REASSIGNED", "BLOCKED"],
  REASSIGNED: ["QUEUED", "BLOCKED"], BLOCKED: [], CANCELLED: [], INTERRUPTED: ["BLOCKED", "QUEUED"],
};

function id(prefix: string) { return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`; }
function digest(value: unknown) { return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

export async function createSpecialistAssignment(input: {
  ownerId: number; parentTaskId: string; channel: "telegram" | "dashboard"; deliveryTarget: string;
  plan: SpecialistDelegationPlan; sourceSnapshot: string; workspaceManifestHash: string; budgetRemaining: number; dispatchJobId?: string; round?: number; nextAction?: string | null;
}) {
  const db = await getDb();
  const assignmentId = id("assignment");
  const executionIdentity = id("execution");
  const row = {
    id: assignmentId, ownerId: input.ownerId, parentTaskId: input.parentTaskId, channel: input.channel,
    deliveryTarget: input.deliveryTarget, delegationId: input.plan.delegationId, specialistRole: input.plan.specialist,
    executionIdentity, workspaceId: input.plan.workspaceId, workspaceManifestHash: input.workspaceManifestHash,
    sourceSnapshot: input.sourceSnapshot, executionProfile: input.plan.workspaceProfile, dispatchJobId: input.dispatchJobId ?? null,
    permittedCapabilities: JSON.stringify(input.plan.permissions), round: Math.max(1, Math.floor(input.round ?? 1)), budgetRemaining: Math.max(0, Math.floor(input.budgetRemaining)), nextAction: input.nextAction ?? null,
    status: "PLANNED" as const, cancellationRequested: false, createdAt: new Date(), updatedAt: new Date(),
  };
  await db.insert(ryzeSpecialistAssignments).values(row);
  return row;
}

export async function transitionSpecialistAssignment(input: {
  assignmentId: string; ownerId: number; from: SpecialistAssignmentState; to: SpecialistAssignmentState;
  evidence?: unknown; resultDigest?: string; failureDetails?: string; nextAction?: string | null;
}) {
  if (!transitions[input.from].includes(input.to)) throw new Error(`Invalid specialist assignment transition ${input.from} -> ${input.to}.`);
  const db = await getDb();
  const now = new Date();
  const update: Partial<typeof ryzeSpecialistAssignments.$inferInsert> = { status: input.to, updatedAt: now };
  if (input.to === "RUNNING") update.startedAt = now;
  if (["ACCEPTED", "BLOCKED", "CANCELLED", "INTERRUPTED", "REASSIGNED"].includes(input.to)) update.completedAt = now;
  if (input.evidence !== undefined) update.executionEvidence = JSON.stringify(input.evidence).slice(0, 20000);
  if (input.resultDigest) update.resultDigest = input.resultDigest;
  if (input.failureDetails) update.failureDetails = input.failureDetails.slice(0, 2000);
  if (input.nextAction !== undefined) update.nextAction = input.nextAction?.slice(0, 1000) ?? null;
  const changed = await db.update(ryzeSpecialistAssignments).set(update).where(and(eq(ryzeSpecialistAssignments.id, input.assignmentId), eq(ryzeSpecialistAssignments.ownerId, input.ownerId), eq(ryzeSpecialistAssignments.status, input.from))).returning();
  if (!changed.length) throw new Error("Specialist assignment was not in the expected owner-bound state.");
  return changed[0];
}

export async function requestSpecialistAssignmentCancellation(ownerId: number, assignmentId: string) {
  const db = await getDb();
  const changed = await db.update(ryzeSpecialistAssignments).set({ cancellationRequested: true, updatedAt: new Date(), nextAction: "Stop before launch or propagate cancellation to the governed child process." }).where(and(eq(ryzeSpecialistAssignments.id, assignmentId), eq(ryzeSpecialistAssignments.ownerId, ownerId), eq(ryzeSpecialistAssignments.cancellationRequested, false), inArray(ryzeSpecialistAssignments.status, ["PLANNED", "QUEUED", "RUNNING", "REVIEWING"]))).returning();
  if (!changed.length) throw new Error("Specialist assignment cannot be cancelled from its current state.");
  return changed[0];
}

export async function requestParentSpecialistCancellation(ownerId: number, parentTaskId: string) {
  const db = await getDb();
  const changed = await db.update(ryzeSpecialistAssignments).set({ cancellationRequested: true, updatedAt: new Date(), nextAction: "Parent cancellation requested; stop before launch or propagate the governed process signal." }).where(and(
    eq(ryzeSpecialistAssignments.ownerId, ownerId),
    eq(ryzeSpecialistAssignments.parentTaskId, parentTaskId),
    eq(ryzeSpecialistAssignments.cancellationRequested, false),
    inArray(ryzeSpecialistAssignments.status, ["PLANNED", "QUEUED", "RUNNING", "REVIEWING"]),
  )).returning();
  return changed;
}

export async function isParentSpecialistCancellationRequested(ownerId: number, parentTaskId: string) {
  const db = await getDb();
  const rows = await db.select({ cancellationRequested: ryzeSpecialistAssignments.cancellationRequested })
    .from(ryzeSpecialistAssignments)
    .where(and(eq(ryzeSpecialistAssignments.ownerId, ownerId), eq(ryzeSpecialistAssignments.parentTaskId, parentTaskId), eq(ryzeSpecialistAssignments.cancellationRequested, true)))
    .limit(1);
  return rows.length > 0;
}

export async function reconcileSpecialistAssignments(ownerId: number) {
  const db = await getDb();
  const running = await db.select().from(ryzeSpecialistAssignments).where(and(eq(ryzeSpecialistAssignments.ownerId, ownerId), inArray(ryzeSpecialistAssignments.status, ["RUNNING", "REVIEWING"])));
  for (const row of running) {
    await db.update(ryzeSpecialistAssignments).set({ status: "INTERRUPTED", failureDetails: "Application restart occurred after specialist execution may have started; blind relaunch is prohibited.", nextAction: "Reconcile journal/process evidence before any new execution.", completedAt: new Date(), updatedAt: new Date() }).where(and(eq(ryzeSpecialistAssignments.id, row.id), eq(ryzeSpecialistAssignments.status, row.status)));
  }
  return { interrupted: running.map(row => row.id) };
}

export function assignmentEvidenceDigest(input: { assignmentId: string; executionIdentity: string; evidence: unknown }) {
  return digest(input);
}
