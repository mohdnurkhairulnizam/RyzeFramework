import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-self-evolution-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
const evolution = await import("./governedSelfEvolution");

afterEach(() => { rmSync(path.join(dataRoot, "governed-workspaces"), { recursive: true, force: true }); });

const evidence = {
  jobId: "job_exact_1", proposalId: "proposal_exact_1", ownerScope: "owner:1",
  baselineRevision: "sha256:base", workspaceRevision: "sha256:work",
  exactDiff: "diff --git a/skills/x.ts b/skills/x.ts\n+change",
  changedFiles: [{ path: "skills/x.ts", change: "modified" as const, bytes: 4, digest: "a".repeat(64) }],
};

describe("governed self-evolution coordinator", () => {
  it("creates and binds a checkpoint", () => {
    const result = evolution.createGovernedCheckpoint({ checkpointId: "checkpoint_1234", ownerScope: "owner:1", proposalId: "proposal_1234", activeRevision: "sha256:active", workspaceId: "ws_checkpoint_1" });
    expect(result.checkpoint.source).toBe("ryze");
    expect(evolution.verifyActiveRevision("sha256:active", result.checkpoint.activeRevision)).toBe(true);
    expect(() => evolution.assertCheckpointBinding(result.checkpoint, { ownerScope: "owner:2", proposalId: "proposal_1234", checkpointId: "checkpoint_1234" })).toThrow();
  });

  it("restores only on an exact binding and verifies the result", async () => {
    const { checkpoint } = evolution.createGovernedCheckpoint({ checkpointId: "checkpoint_5678", ownerScope: "owner:1", proposalId: "proposal_5678", activeRevision: "sha256:active", workspaceId: "ws_checkpoint_2" });
    const restore = vi.fn(async () => "sha256:active");
    await expect(evolution.restoreGovernedCheckpoint({ checkpoint, ownerScope: "owner:1", proposalId: "proposal_5678", checkpointId: "checkpoint_5678", currentRevision: "sha256:changed", restore })).resolves.toMatchObject({ restored: true, revision: "sha256:active" });
    expect(restore).toHaveBeenCalledOnce();
  });

  it("rejects a repeated known-bad method and permits a different method within budget", () => {
    const history = [{ methodKey: "opencode.run.fixed-json-v1", status: "failed" as const, failureCategory: "timeout" }];
    expect(evolution.decideBoundedRetry({ budget: { maxAttempts: 2, maxRecoveryAttempts: 2, attempted: 1, recoveries: 1 }, history, proposedMethodKey: "opencode.run.fixed-json-v1", failureCategory: "timeout" }).allowed).toBe(false);
    expect(evolution.decideBoundedRetry({ budget: { maxAttempts: 2, maxRecoveryAttempts: 2, attempted: 1, recoveries: 1 }, history, proposedMethodKey: "opencode.run.fixture-v2", failureCategory: "timeout" }).allowed).toBe(true);
  });

  it("builds a deterministic exact proposal containing the evidence digest", () => {
    const input = { proposalId: "proposal_exact_1", ownerScope: "owner:1", goal: "Bounded change", baselineRevision: "sha256:base", workspaceRevision: "sha256:work", allowedPaths: ["skills/x.ts"], methodKey: "opencode.run.fixed-json-v1", providerBoundary: "provider-free-fixture", deliveryTarget: "owner-file-store", evidence, maxAttempts: 2, timeLimitSeconds: 60, recoveryLimit: 2 };
    const proposal = evolution.buildExactSelfEvolutionProposal(input);
    expect(proposal.proposalHash).toHaveLength(64);
    expect(proposal.evidence.exactDiffDigest).toHaveLength(64);
    expect(evolution.buildExactSelfEvolutionProposal(input).proposalHash).toBe(proposal.proposalHash);
  });

  it("fails closed for malformed retry budgets and tampered evidence", () => {
    expect(evolution.decideBoundedRetry({ budget: { maxAttempts: 0, maxRecoveryAttempts: 2, attempted: 0, recoveries: 0 }, history: [], proposedMethodKey: "method:new" })).toMatchObject({ allowed: false, reason: "invalid_retry_budget" });
    const base = { proposalId: "proposal_exact_2", ownerScope: "owner:1", goal: "Bounded change", baselineRevision: "sha256:base", workspaceRevision: "sha256:work", allowedPaths: ["skills/x.ts"], methodKey: "opencode.run.fixed-json-v1", providerBoundary: "provider-free-fixture", deliveryTarget: "owner-file-store", maxAttempts: 2, timeLimitSeconds: 60, recoveryLimit: 2 };
    const proposal = evolution.buildExactSelfEvolutionProposal({ ...base, evidence });
    const tampered = evolution.buildExactSelfEvolutionProposal({ ...base, evidence: { ...evidence, exactDiff: `${evidence.exactDiff}\n+tampered` } });
    expect(tampered.proposalHash).not.toBe(proposal.proposalHash);
  });
});
