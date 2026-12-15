import { and, eq } from "drizzle-orm";
import { getDb } from "./db";
import { ryzeGovernedActionJournal, ryzeSelfModificationProposals } from "../drizzle/schema";
import { cleanupWorkspace, digestEvidence, sanitizeEvidence } from "./governedOpenCodeWorkspace";
import { listActionJournal, recoverInterruptedActions, recordRecoveryDecision, type RecoveryDecision } from "./governedActionJournal";
import { exactSelfEvolutionProposalHash, type ExactSelfEvolutionProposal } from "./governedSelfEvolution";

const proposalIdPattern = /^[A-Za-z0-9_-]{8,120}$/;
const secretLike = /(api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret|credential|authorization|bearer)/i;
const partialPromotionStatuses = new Set(["checkpointed", "promoted", "executed", "delivered"]);

export type RecoveryDecisionRecord = {
  journalId: string;
  proposalId: string;
  decision: RecoveryDecision;
  reason: string;
  execution: "not_run" | "completed" | "failed";
};

function safeProposalPayload(raw: string, storedHash: string) {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const value = parsed as Record<string, unknown>;
    if (JSON.stringify(value).match(secretLike)) return null;
    if (value.version === "governed-self-evolution-proposal-v1") {
      const exact = value as unknown as ExactSelfEvolutionProposal;
      if (typeof exact.proposalHash !== "string" || exactSelfEvolutionProposalHash(exact) !== exact.proposalHash || exact.proposalHash !== storedHash) return null;
      if (typeof exact.providerBoundary !== "string" || typeof exact.methodKey !== "string" || typeof exact.deliveryTarget !== "string") return null;
    } else if (typeof value.providerRecipe !== "string" || typeof value.deliveryTarget !== "string") return null;
    if (!Array.isArray(value.allowedPaths) || value.allowedPaths.some(path => typeof path !== "string")) return null;
    return value;
  } catch {
    return null;
  }
}

async function decide(ownerScope: string, journal: Awaited<ReturnType<typeof listActionJournal>>[number]): Promise<RecoveryDecisionRecord> {
  const db = await getDb();
  const [proposal] = await db.select().from(ryzeSelfModificationProposals).where(and(eq(ryzeSelfModificationProposals.id, journal.proposalId), eq(ryzeSelfModificationProposals.ownerScope, ownerScope))).limit(1);
  const proposalPayload = proposal ? safeProposalPayload(proposal.proposal, proposal.proposalHash) : null;
  if (!proposal || !proposalPayload || !proposalIdPattern.test(proposal.id)) {
    return { journalId: journal.id, proposalId: journal.proposalId, decision: "new_proposal_required", reason: "The original governed proposal is missing, malformed, or contains a prohibited credential field.", execution: "not_run" };
  }
  if (partialPromotionStatuses.has(proposal.status)) {
    return { journalId: journal.id, proposalId: journal.proposalId, decision: "rollback_required", reason: `The proposal was in ${proposal.status} during interruption; promotion may be partial or uncertain.`, execution: "not_run" };
  }
  if (proposal.status !== "owner_approved" || !proposal.checkpointId) {
    return { journalId: journal.id, proposalId: journal.proposalId, decision: "new_proposal_required", reason: "The original approval or rollback checkpoint is not still present.", execution: "not_run" };
  }
  const currentScopeDigest = digestEvidence(proposalPayload.allowedPaths);
  if (currentScopeDigest !== journal.allowedScopeDigest) {
    return { journalId: journal.id, proposalId: journal.proposalId, decision: "new_proposal_required", reason: "The approved file scope no longer matches the journaled scope.", execution: "not_run" };
  }
  return { journalId: journal.id, proposalId: journal.proposalId, decision: "retry_allowed", reason: "The owner-approved proposal, exact bounded scope, provider recipe, delivery target, and rollback checkpoint remain present; no automatic retry is performed.", execution: "not_run" };
}

export async function executeRecoveryRollback(ownerId: number, record: RecoveryDecisionRecord) {
  if (!Number.isInteger(ownerId) || ownerId < 1) throw new Error("Invalid recovery owner.");
  if (record.decision !== "rollback_required") throw new Error("Only rollback-required recovery decisions can be executed.");
  const ownerScope = `owner:${ownerId}`;
  const db = await getDb();
  const [journal] = await db.select().from(ryzeGovernedActionJournal).where(and(
    eq(ryzeGovernedActionJournal.id, record.journalId),
    eq(ryzeGovernedActionJournal.ownerScope, ownerScope),
    eq(ryzeGovernedActionJournal.status, "interrupted"),
    eq(ryzeGovernedActionJournal.recoveryDecision, "rollback_required"),
  )).limit(1);
  if (!journal || journal.proposalId !== record.proposalId || !journal.checkpointId) throw new Error("Rollback binding is missing or changed.");
  const checkpointId = journal.checkpointId;
  const [proposal] = await db.select().from(ryzeSelfModificationProposals).where(and(
    eq(ryzeSelfModificationProposals.id, record.proposalId),
    eq(ryzeSelfModificationProposals.ownerScope, ownerScope),
    eq(ryzeSelfModificationProposals.checkpointId, checkpointId),
  )).limit(1);
  if (!proposal || !partialPromotionStatuses.has(proposal.status)) throw new Error("The partial promotion checkpoint is no longer rollback-eligible.");

  // The first governed promotion slice has no live-installation mutation. Cleanup is
  // therefore limited to the durable governed workspace, never the Ryze installation.
  cleanupWorkspace(journal.workspaceId);
  const now = new Date();
  db.transaction(tx => {
    const journalUpdate = tx.update(ryzeGovernedActionJournal).set({
      status: "rolled_back", finishedAt: now, failureCategory: "crash",
      evidence: sanitizeEvidence({ recoveryDecision: "rollback_required", rollback: "executed", checkpointId }, 8 * 1024),
    }).where(and(
      eq(ryzeGovernedActionJournal.id, journal.id),
      eq(ryzeGovernedActionJournal.ownerScope, ownerScope),
      eq(ryzeGovernedActionJournal.status, "interrupted"),
      eq(ryzeGovernedActionJournal.recoveryDecision, "rollback_required"),
    )).run();
    if (journalUpdate.changes !== 1) throw new Error("Rollback journal state changed concurrently.");
    const proposalUpdate = tx.update(ryzeSelfModificationProposals).set({ status: "rolled_back", updatedAt: now }).where(and(
      eq(ryzeSelfModificationProposals.id, proposal.id),
      eq(ryzeSelfModificationProposals.ownerScope, ownerScope),
      eq(ryzeSelfModificationProposals.checkpointId, checkpointId),
      eq(ryzeSelfModificationProposals.status, proposal.status),
    )).run();
    if (proposalUpdate.changes !== 1) throw new Error("Rollback proposal state changed concurrently.");
  });
  return { journalId: journal.id, proposalId: proposal.id, status: "rolled_back" as const };
}

export async function recoverGovernedOpenCodeStartup(ownerId: number): Promise<{ interrupted: number; decisions: RecoveryDecisionRecord[] }> {
  if (!Number.isInteger(ownerId) || ownerId < 1) throw new Error("Invalid recovery owner.");
  const ownerScope = `owner:${ownerId}`;
  const interrupted = await recoverInterruptedActions(ownerScope, "Ryze startup recovery after watchdog restart");
  const journal = await listActionJournal(ownerScope);
  const candidates = journal.filter(row => row.status === "interrupted" && !row.recoveryDecision);
  const decisions: RecoveryDecisionRecord[] = [];
  for (const row of candidates) {
    const decision = await decide(ownerScope, row);
    await recordRecoveryDecision({ ownerScope, id: row.id, decision: decision.decision, evidence: sanitizeEvidence({ reason: decision.reason, watchdogRecovery: true }, 8 * 1024) });
    if (decision.decision === "rollback_required") {
      try {
        await executeRecoveryRollback(ownerId, decision);
        decision.execution = "completed";
      } catch (error) {
        decision.execution = "failed";
        decision.reason = `${decision.reason} Rollback was not completed: ${error instanceof Error ? error.message : "unknown rollback error"}`;
      }
    }
    decisions.push(decision);
  }
  return { interrupted, decisions };
}
