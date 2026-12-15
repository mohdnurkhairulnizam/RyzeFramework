import crypto from "node:crypto";
import { addTaskLog, updateTask } from "./db";
import { createSpecialistDelegationPlan, type SpecialistExecutionReport } from "./governedSpecialistDelegation";
import { executeSpecialistThroughGovernedOpenCode } from "./governedSpecialistRuntime";

export type TwoSpecialistOwnerTaskResult = {
  parentTaskId: string;
  status: "completed" | "blocked";
  researcher: SpecialistExecutionReport;
  implementer?: SpecialistExecutionReport;
  consolidationDigest: string;
};

export async function runTwoSpecialistOwnerTask(input: {
  ownerId: number;
  ownerScope: string;
  parentTaskId: string;
  channel: "telegram" | "dashboard";
  deliveryTarget: string;
  workspaceResearchId: string;
  workspaceImplementerId: string;
  allowedPaths: string[];
  sourceSnapshot: string;
  researchGoal: string;
  implementationGoal: string;
  run?: typeof executeSpecialistThroughGovernedOpenCode;
  signal?: AbortSignal;
}): Promise<TwoSpecialistOwnerTaskResult> {
  const run = input.run ?? executeSpecialistThroughGovernedOpenCode;
  if (input.signal?.aborted) {
    await updateTask(input.ownerId, input.parentTaskId, { status: "FAILED", lifecycleState: "CANCELLED", summary: "The owner cancelled the specialist workflow before launch.", stopReason: "Owner cancellation propagated before specialist launch.", nextAction: null, completedAt: new Date() });
    const cancellationDigest = crypto.createHash("sha256").update(`${input.parentTaskId}:cancelled-before-launch`).digest("hex");
    return { parentTaskId: input.parentTaskId, status: "blocked", researcher: { delegationId: "cancelled", ownerScope: input.ownerScope, parentTaskId: input.parentTaskId, workspaceId: input.workspaceResearchId, status: "blocked", summary: "Cancelled before launch.", evidenceDigest: cancellationDigest }, consolidationDigest: cancellationDigest };
  }
  await updateTask(input.ownerId, input.parentTaskId, { lifecycleState: "EXECUTING", nextAction: "Run the bounded read-only researcher before implementation." });
  const researcherPlan = createSpecialistDelegationPlan({ delegationId: `delegation_research_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`, ownerScope: input.ownerScope, parentTaskId: input.parentTaskId, specialist: "researcher", goal: input.researchGoal, workspaceId: input.workspaceResearchId, workspaceProfile: "research", allowedPaths: input.allowedPaths, permissions: ["L0_READ"], requiresOwnerApproval: false });
  let researcher: SpecialistExecutionReport;
  try {
    researcher = await run({ plan: researcherPlan, ownerScope: input.ownerScope, ownerId: input.ownerId, parentTaskId: input.parentTaskId, channel: input.channel, deliveryTarget: input.deliveryTarget, workspaceId: input.workspaceResearchId, sourceSnapshot: input.sourceSnapshot, signal: input.signal });
    await addTaskLog(input.ownerId, input.parentTaskId, "ryze", "info", `Research specialist completed with evidence ${researcher.evidenceDigest}.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Research specialist failed safely.";
    await addTaskLog(input.ownerId, input.parentTaskId, "system", "error", message);
    await updateTask(input.ownerId, input.parentTaskId, { status: "FAILED", lifecycleState: "BLOCKED", summary: "The required research specialist did not produce a verified result.", stopReason: message, nextAction: "Review the research failure before retrying or reassigning." });
    throw error;
  }
  await updateTask(input.ownerId, input.parentTaskId, { lifecycleState: "CONTINUING", nextAction: "Run the workspace-limited implementer using the accepted research evidence." });
  let implementer: SpecialistExecutionReport | undefined;
  let previousFailure = "";
  for (let round = 1; round <= 3; round += 1) {
    if (input.signal?.aborted) {
      await updateTask(input.ownerId, input.parentTaskId, { status: "FAILED", lifecycleState: "CANCELLED", summary: "The owner cancelled the specialist workflow; no further correction round was launched.", stopReason: "Owner cancellation propagated to the specialist process.", nextAction: null, completedAt: new Date() });
      const cancellationDigest = crypto.createHash("sha256").update(JSON.stringify({ researcher, round, cancelled: true })).digest("hex");
      return { parentTaskId: input.parentTaskId, status: "blocked", researcher, consolidationDigest: cancellationDigest };
    }
    const correctionReason = round === 1 ? undefined : `Correction round ${round}: prior failure was ${previousFailure.slice(0, 500)}. Produce materially different verified evidence.`;
    const implementerPlan = createSpecialistDelegationPlan({ delegationId: `delegation_implement_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`, ownerScope: input.ownerScope, parentTaskId: input.parentTaskId, specialist: "implementer", goal: `${input.implementationGoal} Research evidence digest: ${researcher.evidenceDigest}.${correctionReason ? ` ${correctionReason}` : ""}`, workspaceId: input.workspaceImplementerId, workspaceProfile: "build", allowedPaths: input.allowedPaths, permissions: ["L0_READ", "L1_WRITE_GOVERNED_WORKSPACE", "L2_EXECUTE_GOVERNED_TESTS"], requiresOwnerApproval: false });
    try {
      implementer = await run({ plan: implementerPlan, ownerScope: input.ownerScope, ownerId: input.ownerId, parentTaskId: input.parentTaskId, channel: input.channel, deliveryTarget: input.deliveryTarget, workspaceId: input.workspaceImplementerId, sourceSnapshot: input.sourceSnapshot, signal: input.signal, round, reassignmentReason: correctionReason });
      await addTaskLog(input.ownerId, input.parentTaskId, "ryze", "info", `Implementer specialist round ${round} completed with evidence ${implementer.evidenceDigest}.`);
      break;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Implementer specialist failed safely.";
      await addTaskLog(input.ownerId, input.parentTaskId, "system", "error", `Implementer round ${round} blocked: ${message}`);
      if (message === previousFailure || round === 3) {
        await updateTask(input.ownerId, input.parentTaskId, { status: "FAILED", lifecycleState: "BLOCKED", summary: "The implementer did not produce verified evidence within three bounded rounds.", stopReason: message, nextAction: "Review implementation evidence before a separately authorized retry." });
        return { parentTaskId: input.parentTaskId, status: "blocked", researcher, consolidationDigest: crypto.createHash("sha256").update(JSON.stringify({ researcher, failure: message, round })).digest("hex") };
      }
      previousFailure = message;
      await updateTask(input.ownerId, input.parentTaskId, { lifecycleState: "CONTINUING", nextAction: `Reassign the implementer with a new execution identity for correction round ${round + 1}.` });
    }
  }
  if (!implementer) throw new Error("Implementer workflow ended without a bounded result.");
  const consolidationDigest = crypto.createHash("sha256").update(JSON.stringify({ parentTaskId: input.parentTaskId, researcher, implementer })).digest("hex");
  await updateTask(input.ownerId, input.parentTaskId, { status: "COMPLETED", lifecycleState: "COMPLETED", summary: "Research and implementation specialists returned verified governed results.", executionEvidence: JSON.stringify({ kind: "task", source: "governed-specialist-workflow", verified: true, researcher, implementer, consolidationDigest }), nextAction: null, stopReason: "Two specialist results were collected and consolidated.", completedSteps: 2, totalSteps: 2, completedAt: new Date() });
  return { parentTaskId: input.parentTaskId, status: "completed", researcher, implementer, consolidationDigest };
}
