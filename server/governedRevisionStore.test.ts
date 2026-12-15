import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";

const dataRoot = mkdtempSync(path.join("/tmp", "ryze-revision-store-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
const workspace = await import("./governedOpenCodeWorkspace");
const evolution = await import("./governedSelfEvolution");
const revisionStore = await import("./governedRevisionStore");

beforeAll(() => fs.mkdirSync(dataRoot, { recursive: true }));
afterAll(() => { vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

function revisionDirectory(revision: string) {
  return path.join(revisionStore.governedRevisionStoreRoot(), "revisions", crypto.createHash("sha256").update(revision).digest("hex"));
}

describe("governed local revision store", () => {
  it("promotes only evidence-matching declared files and restores the baseline pointer", async () => {
    const base = "sha256:base";
    fs.mkdirSync(revisionDirectory(base), { recursive: true });
    fs.writeFileSync(path.join(revisionDirectory(base), "revision-manifest.json"), "{}\n");
    const content = "export const governed = true;\n";
    const proposal = evolution.buildExactSelfEvolutionProposal({
      proposalId: "proposal_revision_store", ownerScope: "owner:1", goal: "Store a bounded revision",
      baselineRevision: base, workspaceRevision: "sha256:next", allowedPaths: ["skills/example.ts"],
      methodKey: "opencode.run.fixed-json-v1", providerBoundary: "provider-free-fixture", deliveryTarget: "owner-file-store",
      evidence: { jobId: "job_revision_store", proposalId: "proposal_revision_store", ownerScope: "owner:1", baselineRevision: base, workspaceRevision: "sha256:next", exactDiff: "+file", changedFiles: [{ path: "skills/example.ts", change: "added", bytes: Buffer.byteLength(content), digest: crypto.createHash("sha256").update(content).digest("hex") }] },
      maxAttempts: 2, timeLimitSeconds: 60, recoveryLimit: 2,
    });
    const manifest = workspace.createWorkspaceManifest({ workspaceId: "ws_revision_store", jobId: "job_revision_store", proposalId: proposal.proposalId, ownerScope: proposal.ownerScope, profile: "build", sourceSnapshot: base, allowedPaths: proposal.allowedPaths });
    workspace.materializeWorkspace(manifest);
    fs.mkdirSync(path.join(manifest.root, "skills"), { recursive: true });
    fs.writeFileSync(path.join(manifest.root, "skills/example.ts"), content);
    const adapter = revisionStore.createGovernedRevisionStoreAdapter();
    await expect(adapter.promote({ proposal, workspace: manifest, checkpointId: "checkpoint_revision_store" })).resolves.toBe("sha256:next");
    expect(revisionStore.readGovernedActiveRevision()).toBe("sha256:next");
    expect(fs.readFileSync(path.join(revisionDirectory("sha256:next"), "skills/example.ts"), "utf8")).toBe(content);
    await expect(adapter.restore({ proposal, workspace: manifest, checkpointId: "checkpoint_revision_store", activeRevision: base })).resolves.toBe(base);
    expect(revisionStore.readGovernedActiveRevision()).toBe(base);
    workspace.cleanupWorkspace(manifest.workspaceId);
  });

  it("rejects an evidence mismatch without changing the active revision", async () => {
    const proposal = evolution.buildExactSelfEvolutionProposal({
      proposalId: "proposal_revision_bad", ownerScope: "owner:1", goal: "Reject a bad revision",
      baselineRevision: "sha256:base", workspaceRevision: "sha256:bad", allowedPaths: ["skills/example.ts"],
      methodKey: "opencode.run.fixed-json-v1", providerBoundary: "provider-free-fixture", deliveryTarget: "owner-file-store",
      evidence: { jobId: "job_revision_bad", proposalId: "proposal_revision_bad", ownerScope: "owner:1", baselineRevision: "sha256:base", workspaceRevision: "sha256:bad", exactDiff: "+file", changedFiles: [{ path: "skills/example.ts", change: "added", bytes: 1, digest: "a".repeat(64) }] },
      maxAttempts: 2, timeLimitSeconds: 60, recoveryLimit: 2,
    });
    const manifest = workspace.createWorkspaceManifest({ workspaceId: "ws_revision_bad", jobId: "job_revision_bad", proposalId: proposal.proposalId, ownerScope: proposal.ownerScope, profile: "build", sourceSnapshot: proposal.baselineRevision, allowedPaths: proposal.allowedPaths });
    workspace.materializeWorkspace(manifest);
    fs.mkdirSync(path.join(manifest.root, "skills"), { recursive: true });
    fs.writeFileSync(path.join(manifest.root, "skills/example.ts"), "x");
    await expect(revisionStore.createGovernedRevisionStoreAdapter().promote({ proposal, workspace: manifest, checkpointId: "checkpoint_revision_bad" })).rejects.toThrow(/size|digest/);
    expect(revisionStore.readGovernedActiveRevision()).toBe("sha256:base");
    workspace.cleanupWorkspace(manifest.workspaceId);
  });
});
