import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "./db";
import { ryzeSelfModificationProposals } from "../drizzle/schema";
import { bindJournalCheckpoint, finishJournalAction, journalPreAction, startJournalAction } from "./governedActionJournal";
import { cleanupWorkspace, createWorkspaceManifest, materializeWorkspace, type WorkspaceManifest } from "./governedOpenCodeWorkspace";
import { createGovernedCheckpoint, verifyActiveRevision, type ExactSelfEvolutionProposal } from "./governedSelfEvolution";
import { getSelfModificationProposal } from "./selfModification";

export type GovernedPromotionAdapter = {
  promote: (input: { proposal: ExactSelfEvolutionProposal; workspace: WorkspaceManifest; checkpointId: string }) => Promise<string>;
  restore: (input: { proposal: ExactSelfEvolutionProposal; workspace: WorkspaceManifest; checkpointId: string; activeRevision: string }) => Promise<string>;
};

export async function promoteApprovedGovernedProposal(input: {
  ownerId: number;
  proposalId: string;
  approvalId: string;
  currentRevision: string;
  adapter: GovernedPromotionAdapter;
}) {
  if (!Number.isSafeInteger(input.ownerId) || input.ownerId < 1) throw new Error("Invalid promotion owner.");
  const ownerScope = `owner:${input.ownerId}`;
  const stored = await getSelfModificationProposal(input.ownerId, input.proposalId);
  if (!stored || stored.capabilityKey !== "ryze_governed_opencode" || stored.status !== "owner_approved" || stored.approvalId !== input.approvalId) throw new Error("The exact governed proposal is not approved for promotion.");
  const proposal = stored.proposal as unknown as ExactSelfEvolutionProposal;
  if (proposal.ownerScope !== ownerScope || proposal.baselineRevision !== input.currentRevision) throw new Error("The approved proposal is stale or outside the current revision boundary.");

  const jobId = `job_${stored.id}`;
  const workspaceId = `ws_${stored.id}`;
  const workspace = createWorkspaceManifest({ workspaceId, jobId, proposalId: stored.id, ownerScope, profile: "build", sourceSnapshot: proposal.baselineRevision, allowedPaths: proposal.allowedPaths });
  materializeWorkspace(workspace);
  const action = await journalPreAction({ jobId, proposalId: stored.id, ownerScope, workspaceId, sequence: 0, actionType: "governed_promotion", methodKey: proposal.methodKey, input: { proposalHash: stored.proposalHash, approvalId: input.approvalId }, allowedScope: proposal.allowedPaths });
  if (!await startJournalAction(ownerScope, jobId, action.id)) throw new Error("Governed promotion action could not be started.");

  const checkpointId = `checkpoint_${nanoid(12)}`;
  createGovernedCheckpoint({ checkpointId, ownerScope, proposalId: stored.id, activeRevision: input.currentRevision, workspaceId });
  if (!await bindJournalCheckpoint({ ownerScope, jobId, id: action.id, checkpointId })) throw new Error("Governed promotion checkpoint could not be bound.");
  const db = await getDb();
  await db.update(ryzeSelfModificationProposals).set({ status: "checkpointed", checkpointId, updatedAt: new Date() }).where(and(eq(ryzeSelfModificationProposals.id, stored.id), eq(ryzeSelfModificationProposals.userId, input.ownerId), eq(ryzeSelfModificationProposals.status, "owner_approved")));

  try {
    const promotedRevision = await input.adapter.promote({ proposal, workspace, checkpointId });
    if (!verifyActiveRevision(proposal.workspaceRevision, promotedRevision)) throw new Error("Promotion returned an unexpected active revision.");
    await db.update(ryzeSelfModificationProposals).set({ status: "promoted", updatedAt: new Date() }).where(and(eq(ryzeSelfModificationProposals.id, stored.id), eq(ryzeSelfModificationProposals.checkpointId, checkpointId), eq(ryzeSelfModificationProposals.status, "checkpointed")));
    await finishJournalAction({ ownerScope, jobId, id: action.id, status: "succeeded", result: { proposalHash: stored.proposalHash, checkpointId, activeRevision: promotedRevision }, evidence: { checkpointId, promotedRevision, proposalHash: stored.proposalHash } });
    cleanupWorkspace(workspaceId);
    return { proposalId: proposal.proposalId, checkpointId, activeRevision: promotedRevision, status: "promoted" as const };
  } catch (error) {
    let restored = false;
    let restoreError: string | undefined;
    try {
      const restoredRevision = await input.adapter.restore({ proposal, workspace, checkpointId, activeRevision: input.currentRevision });
      restored = verifyActiveRevision(input.currentRevision, restoredRevision);
      if (!restored) restoreError = "Restore adapter returned an unexpected active revision.";
    } catch (restoreFailure) {
      restoreError = restoreFailure instanceof Error ? restoreFailure.message : "Restore adapter failed.";
    }
    await db.update(ryzeSelfModificationProposals).set({ status: restored ? "rolled_back" : "promotion_failed", updatedAt: new Date() }).where(and(eq(ryzeSelfModificationProposals.id, stored.id), eq(ryzeSelfModificationProposals.checkpointId, checkpointId)));
    await finishJournalAction({ ownerScope, jobId, id: action.id, status: "failed", failureCategory: "process", evidence: { checkpointId, restored, restoreError, error: error instanceof Error ? error.message : "Governed promotion failed." } });
    cleanupWorkspace(workspaceId);
    throw new Error(restored ? "Governed promotion failed and the checkpoint was restored." : `Governed promotion failed; restore requires operator review. ${restoreError ?? ""}`.trim());
  }
}
