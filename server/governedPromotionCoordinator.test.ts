import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-promotion-coordinator-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "promotion-owner");
const db = await import("./db");
const evolution = await import("./governedSelfEvolution");
const selfModification = await import("./selfModification");
const coordinator = await import("./governedPromotionCoordinator");

beforeAll(async () => { await db.getDb(); await db.ensureLocalOwner(); });
afterAll(async () => { await db.closeDb(); vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

async function makeProposal(id: string) {
  const owner = await db.getUserByOpenId("promotion-owner");
  const proposal = evolution.buildExactSelfEvolutionProposal({
    proposalId: id, ownerScope: `owner:${owner!.id}`, goal: "Promote a bounded local capability",
    baselineRevision: "sha256:base", workspaceRevision: "sha256:work", allowedPaths: ["skills/example.ts"],
    methodKey: "opencode.run.fixed-json-v1", providerBoundary: "provider-free-fixture", deliveryTarget: "owner-file-store",
    evidence: { jobId: `job_${id}`, proposalId: id, ownerScope: `owner:${owner!.id}`, baselineRevision: "sha256:base", workspaceRevision: "sha256:work", exactDiff: "+safe", changedFiles: [{ path: "skills/example.ts", change: "modified", bytes: 4, digest: "a".repeat(64) }] },
    maxAttempts: 2, timeLimitSeconds: 60, recoveryLimit: 2,
  });
  const saved = await selfModification.createExactSelfEvolutionProposal(owner!.id, undefined, proposal);
  await db.setSelfModificationApprovalCode(owner!.id, "promotion-test-code");
  const approval = await selfModification.createSelfModificationMasterApproval(owner!.id, {
    proposalId: saved!.id, proposalHash: saved!.proposalHash, channel: "dashboard", deliveryTarget: proposal.deliveryTarget,
  });
  await selfModification.consumeSelfModificationMasterApproval(owner!.id, {
    approvalId: approval.id, proposalId: saved!.id, proposalHash: saved!.proposalHash, goal: proposal.goal,
    channel: "dashboard", deliveryTarget: proposal.deliveryTarget,
  });
  return { owner: owner!, proposal: saved!, approvalId: approval.id };
}

describe("governed exact self-evolution promotion coordinator", () => {
  it("rejects an approved proposal when the active baseline has changed", async () => {
    const { owner, proposal, approvalId } = await makeProposal("proposal_promote_stale");
    await expect(coordinator.promoteApprovedGovernedProposal({ ownerId: owner.id, proposalId: proposal.id, approvalId, currentRevision: "sha256:other", adapter: { promote: vi.fn(), restore: vi.fn() } })).rejects.toThrow(/stale/);
  });

  it("requires the exact approved proposal and verifies the promoted revision", async () => {
    const { owner, proposal, approvalId } = await makeProposal("proposal_promote_1");
    const promote = vi.fn(async () => "sha256:work");
    const restore = vi.fn(async () => "sha256:base");
    const result = await coordinator.promoteApprovedGovernedProposal({ ownerId: owner.id, proposalId: proposal.id, approvalId, currentRevision: "sha256:base", adapter: { promote, restore } });
    expect(result).toMatchObject({ proposalId: "proposal_promote_1", activeRevision: "sha256:work", status: "promoted" });
    expect(promote).toHaveBeenCalledOnce();
    expect(restore).not.toHaveBeenCalled();
    expect((await selfModification.getSelfModificationProposal(owner.id, proposal.id))?.status).toBe("promoted");
  });

  it("restores the checkpoint and records a rolled-back proposal when promotion fails", async () => {
    const { owner, proposal, approvalId } = await makeProposal("proposal_promote_2");
    const restore = vi.fn(async () => "sha256:base");
    await expect(coordinator.promoteApprovedGovernedProposal({ ownerId: owner.id, proposalId: proposal.id, approvalId, currentRevision: "sha256:base", adapter: { promote: async () => { throw new Error("candidate rejected"); }, restore } })).rejects.toThrow(/checkpoint was restored/);
    expect(restore).toHaveBeenCalledOnce();
    expect((await selfModification.getSelfModificationProposal(owner.id, proposal.id))?.status).toBe("rolled_back");
  });

  it("marks promotion_failed when the restore adapter cannot prove the checkpoint revision", async () => {
    const { owner, proposal, approvalId } = await makeProposal("proposal_promote_restore_failed");
    const restore = vi.fn(async () => "sha256:unexpected");
    await expect(coordinator.promoteApprovedGovernedProposal({ ownerId: owner.id, proposalId: proposal.id, approvalId, currentRevision: "sha256:base", adapter: { promote: async () => { throw new Error("candidate rejected"); }, restore } })).rejects.toThrow(/operator review/);
    expect((await selfModification.getSelfModificationProposal(owner.id, proposal.id))?.status).toBe("promotion_failed");
  });
});
