import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";

const dataRoot = mkdtempSync(path.join("/tmp", "ryze-materializer-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
const workspace = await import("./governedOpenCodeWorkspace");
const evolution = await import("./governedSelfEvolution");
const materializer = await import("./governedOpenCodeArtifactMaterializer");
const revisionStore = await import("./governedRevisionStore");

beforeAll(() => fs.mkdirSync(dataRoot, { recursive: true }));
afterAll(() => { vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

function digest(value: string) { return crypto.createHash("sha256").update(value).digest("hex"); }
function result(overrides: Record<string, unknown> = {}) {
  return { status: "succeeded" as const, exitCode: 0, signal: null, stdout: "{}", stderr: "", outputDigest: digest("{}"), durationMs: 1, journalId: "journal-materializer", workspaceRetained: true, evidenceSummary: { exactDiffDigest: null, changedFiles: [], reports: [], artifacts: [], watchdogIncidentRefs: [] }, ...overrides };
}
function fixture(suffix: string, content = "artifact\n") {
  const base = `sha256:base-${suffix}`;
  const target = `sha256:target-${suffix}`;
  const file = { path: "artifacts/result.json", bytes: Buffer.byteLength(content), digest: digest(content), mediaType: "application/json" };
  const proposal = evolution.buildExactSelfEvolutionProposal({
    proposalId: `proposal-${suffix}`, ownerScope: "owner:1", goal: "Materialize an exact artifact", baselineRevision: base, workspaceRevision: target,
    allowedPaths: [file.path], methodKey: "opencode.run.fixed-json-v1", providerBoundary: "provider-free-fixture", deliveryTarget: "owner-file-store",
    evidence: { jobId: `job-${suffix}`, proposalId: `proposal-${suffix}`, ownerScope: "owner:1", baselineRevision: base, workspaceRevision: target, exactDiff: "+artifact", changedFiles: [], artifacts: [file] },
    maxAttempts: 2, timeLimitSeconds: 60, recoveryLimit: 2,
  });
  const manifest = workspace.createWorkspaceManifest({ workspaceId: `ws-${suffix}`, jobId: `job-${suffix}`, proposalId: proposal.proposalId, ownerScope: proposal.ownerScope, profile: "build", sourceSnapshot: base, allowedPaths: proposal.allowedPaths });
  return { base, file, proposal, manifest, content };
}

describe("governed OpenCode artifact materializer", () => {
  it("promotes a retained successful result with exact artifact evidence", async () => {
    const f = fixture("success");
    workspace.materializeWorkspace(f.manifest);
    fs.mkdirSync(path.join(f.manifest.root, "artifacts"), { recursive: true });
    fs.writeFileSync(path.join(f.manifest.root, f.file.path), f.content);
    const promoted = await materializer.materializeSuccessfulOpenCodeWorkspace({ proposal: f.proposal, workspace: f.manifest, result: result({ evidenceSummary: { exactDiffDigest: null, changedFiles: [], reports: [], artifacts: [f.file], watchdogIncidentRefs: [] } }), checkpointId: "checkpoint-success" });
    expect(promoted).toBe(f.proposal.workspaceRevision);
    const manifest = JSON.parse(fs.readFileSync(path.join(revisionStore.governedRevisionStoreRoot(), "revisions", crypto.createHash("sha256").update(f.proposal.workspaceRevision).digest("hex"), "revision-manifest.json"), "utf8"));
    expect(manifest.files).toEqual([{ ...f.file, kind: "artifact" }]);
    workspace.cleanupWorkspace(f.manifest.workspaceId);
  });

  it("rejects non-success results", async () => {
    const f = fixture("status");
    await expect(materializer.materializeSuccessfulOpenCodeWorkspace({ proposal: f.proposal, workspace: f.manifest, result: result({ status: "failed", workspaceRetained: false }), checkpointId: "checkpoint-status" })).rejects.toThrow(/successful retained/);
  });

  it("rejects a successful result whose workspace was not retained", async () => {
    const f = fixture("retention");
    await expect(materializer.materializeSuccessfulOpenCodeWorkspace({ proposal: f.proposal, workspace: f.manifest, result: result({ workspaceRetained: false }), checkpointId: "checkpoint-retention" })).rejects.toThrow(/successful retained/);
  });

  it("rejects evidence path mismatches before promotion", async () => {
    const f = fixture("paths");
    await expect(materializer.materializeSuccessfulOpenCodeWorkspace({ proposal: f.proposal, workspace: f.manifest, result: result({ evidenceSummary: { exactDiffDigest: null, changedFiles: [], reports: [], artifacts: [{ ...f.file, path: "artifacts/other.json" }], watchdogIncidentRefs: [] } }), checkpointId: "checkpoint-paths" })).rejects.toThrow(/paths do not match/);
  });

  it("rejects exact bytes or digest mismatches during promotion", async () => {
    const f = fixture("digest");
    workspace.materializeWorkspace(f.manifest);
    fs.mkdirSync(path.join(f.manifest.root, "artifacts"), { recursive: true });
    fs.writeFileSync(path.join(f.manifest.root, f.file.path), "tampered\n");
    await expect(materializer.materializeSuccessfulOpenCodeWorkspace({ proposal: f.proposal, workspace: f.manifest, result: result({ evidenceSummary: { exactDiffDigest: null, changedFiles: [], reports: [], artifacts: [f.file], watchdogIncidentRefs: [] } }), checkpointId: "checkpoint-digest" })).rejects.toThrow(/size|digest/);
    workspace.cleanupWorkspace(f.manifest.workspaceId);
  });
});
