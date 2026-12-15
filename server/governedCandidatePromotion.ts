import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "./db";
import { ryzeSelfModificationProposals } from "../drizzle/schema";
import { bindJournalCheckpoint, finishJournalAction, journalPreAction, startJournalAction } from "./governedActionJournal";
import { createGovernedCheckpoint, verifyActiveRevision, verifyExactSelfEvolutionProposal, type ExactSelfEvolutionProposal } from "./governedSelfEvolution";
import { readGovernedActiveRevision, readCandidateRevisionManifest, promoteVerifiedCandidateRevision, verifyManagedRevision, switchActiveRevision, removeManagedRevision } from "./governedRevisionStore";
import { getSelfModificationProposal } from "./selfModification";
import { createWorkspaceManifest, cleanupWorkspace } from "./governedOpenCodeWorkspace";

const PROMOTION_SEQUENCE = 1000;

/**
 * WP-10/WP-12: promote a verified candidate revision to the active governed revision.
 * Owner-command only. The candidate must trace back to an owner-approved exact proposal whose
 * hash, approval, snapshot, workspace and file digests all still match; the previous active
 * revision is checkpointed first and restored automatically if any post-promotion verification fails.
 */
export async function promoteGovernedCandidate(input: { userId: number; candidateId: string; approvalId: string }) {
  if (!Number.isSafeInteger(input.userId) || input.userId < 1) throw new Error("Invalid promotion owner.");
  const ownerScope = `owner:${input.userId}`;
  // 1. Verify the candidate manifest and every candidate file on disk.
  const { manifest, directory } = readCandidateRevisionManifest(input.candidateId);
  const stored = await getSelfModificationProposal(input.userId, manifest.proposalRecordId);
  if (!stored || stored.capabilityKey !== "ryze_governed_opencode") throw new Error("The exact governed proposal is unavailable.");
  const proposal = stored.proposal as ExactSelfEvolutionProposal;
  if (!verifyExactSelfEvolutionProposal(proposal)) throw new Error("Exact proposal hash verification failed.");
  if (proposal.ownerScope !== ownerScope) throw new Error("The approved proposal is outside the owner scope.");
  if (proposal.proposalId !== manifest.proposalId || proposal.proposalHash !== manifest.proposalHash) throw new Error("The candidate does not match the stored exact proposal.");
  if (manifest.approvalId !== input.approvalId || stored.approvalId !== input.approvalId) throw new Error("The candidate approval does not match the stored approval.");
  if (manifest.taskId !== stored.taskId) throw new Error("The candidate task binding does not match the proposal.");
  if (stored.status !== "owner_approved") throw new Error("The exact governed proposal is not approved for promotion.");
  if (stored.proposalHash !== proposal.proposalHash) throw new Error("Stored proposal hash does not match.");
  const expected = [...proposal.evidence.changedFiles.map(file => [file.path, file.digest]), ...proposal.evidence.artifacts.map(file => [file.path, file.digest])].sort();
  const actual = manifest.files.map(file => [file.path, file.digest]).sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error("Candidate files differ from the approved evidence; a new proposal is required.");
  const previousActive = readGovernedActiveRevision();
  if (previousActive !== null && previousActive !== proposal.baselineRevision) throw new Error("The active revision changed after the proposal baseline; a new proposal is required.");

  // 2. Journal the pre-action and checkpoint the previous active revision.
  const jobId = proposal.evidence.jobId;
  const workspace = createWorkspaceManifest({ workspaceId: `ws_promote_${stored.id.slice(0, 12)}`, jobId, proposalId: stored.id, ownerScope, profile: "build", sourceSnapshot: proposal.baselineRevision, allowedPaths: proposal.allowedPaths });
  const action = await journalPreAction({ jobId, proposalId: stored.id, ownerScope, workspaceId: workspace.workspaceId, sequence: PROMOTION_SEQUENCE, actionType: "governed_candidate_promotion", methodKey: proposal.methodKey, input: { candidateId: manifest.candidateId, proposalHash: proposal.proposalHash, approvalId: input.approvalId }, allowedScope: proposal.allowedPaths });
  if (!await startJournalAction(ownerScope, jobId, action.id)) throw new Error("Governed promotion action could not be started.");
  const checkpointId = `checkpoint_${nanoid(16)}`;
  createGovernedCheckpoint({ checkpointId, ownerScope, proposalId: stored.id, activeRevision: previousActive ?? proposal.baselineRevision, workspaceId: workspace.workspaceId });
  if (!await bindJournalCheckpoint({ ownerScope, jobId, id: action.id, checkpointId })) throw new Error("Governed promotion checkpoint could not be bound.");
  const db = await getDb();
  const bound = await db.update(ryzeSelfModificationProposals).set({ status: "checkpointed", checkpointId, updatedAt: new Date() }).where(and(eq(ryzeSelfModificationProposals.id, stored.id), eq(ryzeSelfModificationProposals.userId, input.userId), eq(ryzeSelfModificationProposals.status, "owner_approved")));
  if ((bound.changes ?? 0) < 1) { cleanupWorkspace(workspace.workspaceId); throw new Error("The proposal could not be transitioned to checkpointed."); }

  let promotedRevision: string | null = null;
  try {
    // 3. Copy verified candidate files into the managed revision store and switch the pointer.
    const promoted = promoteVerifiedCandidateRevision(manifest, directory);
    promotedRevision = promoted.revision;
    const verified = verifyManagedRevision(promoted.revision);
    if (verified.files.length !== manifest.files.length) throw new Error("Post-promotion verification found a file count mismatch.");
    const active = switchActiveRevision(promoted.revision, { proposalId: stored.id, candidateId: manifest.candidateId, checkpointId, approvalId: input.approvalId });
    if (!verifyActiveRevision(promoted.revision, active ?? "")) throw new Error("Promotion returned an unexpected active revision.");
    if (readGovernedActiveRevision() !== promoted.revision) throw new Error("The active revision pointer did not verify.");
    const promotedUpdate = await db.update(ryzeSelfModificationProposals).set({ status: "promoted", updatedAt: new Date() }).where(and(eq(ryzeSelfModificationProposals.id, stored.id), eq(ryzeSelfModificationProposals.checkpointId, checkpointId), eq(ryzeSelfModificationProposals.status, "checkpointed")));
    if ((promotedUpdate.changes ?? 0) < 1) throw new Error("The proposal could not be marked promoted.");
    await finishJournalAction({ ownerScope, jobId, id: action.id, status: "succeeded", result: { proposalHash: proposal.proposalHash, checkpointId, candidateId: manifest.candidateId, activeRevision: promoted.revision }, evidence: { checkpointId, candidateId: manifest.candidateId, activeRevision: promoted.revision } });
    return { proposalId: stored.id, candidateId: manifest.candidateId, checkpointId, previousActive, activeRevision: promoted.revision, status: "promoted" as const };
  } catch (error) {
    // 4. Fail closed: restore the previous active pointer and record the failure.
    let restored = false;
    let restoreError: string | undefined;
    try {
      const pointer = switchActiveRevision(previousActive, { restored: true, checkpointId, reason: "promotion_failed" });
      restored = (pointer ?? null) === previousActive;
      if (!restored) restoreError = "Restore returned an unexpected active revision.";
    } catch (restoreFailure) {
      restoreError = restoreFailure instanceof Error ? restoreFailure.message : "Restore failed.";
    }
    if (promotedRevision) {
      try { removeManagedRevision(promotedRevision); } catch { /* the managed revision copy is harmless and left for review */ }
    }
    await db.update(ryzeSelfModificationProposals).set({ status: restored ? "rolled_back" : "promotion_failed", updatedAt: new Date() }).where(and(eq(ryzeSelfModificationProposals.id, stored.id), eq(ryzeSelfModificationProposals.checkpointId, checkpointId)));
    await finishJournalAction({ ownerScope, jobId, id: action.id, status: "failed", failureCategory: "process", evidence: { checkpointId, candidateId: manifest.candidateId, restored, restoreError, error: error instanceof Error ? error.message : "Governed promotion failed." } });
    cleanupWorkspace(workspace.workspaceId);
    throw new Error(restored ? "Governed promotion failed and the previous active revision was restored." : `Governed promotion failed; restore requires operator review. ${restoreError ?? ""}`.trim());
  }
}
