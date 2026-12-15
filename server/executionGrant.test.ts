import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-execution-grant-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "grant-owner");
const db = await import("./db");
const schema = await import("../drizzle/schema");
const evolution = await import("./governedSelfEvolution");
const selfModification = await import("./selfModification");
const grants = await import("./executionGrant");
const dispatcher = await import("./governedTaskDispatcher");

let ownerId = 0; let taskId = ""; let proposalId = ""; let approvalId = ""; let binding: import("./executionGrant").ExecutionGrantBinding;

beforeAll(async () => {
  await db.getDb(); const owner = await db.ensureLocalOwner(); ownerId = owner.id;
  const session = await db.createSession(ownerId, "grant test"); const task = await db.createTask(ownerId, session.id, "synthetic governed task", "governed_opencode"); taskId = task.id;
  const proposal = evolution.buildExactSelfEvolutionProposal({ proposalId: "proposal_grant_test", ownerScope: `owner:${ownerId}`, goal: "synthetic governed task", baselineRevision: "sha256:base", workspaceRevision: "sha256:work", allowedPaths: ["src"], methodKey: "opencode.run.fixed-json-v1", providerBoundary: "synthetic", deliveryTarget: "telegram:123", evidence: { jobId: "job_grant_test", proposalId: "proposal_grant_test", ownerScope: `owner:${ownerId}`, baselineRevision: "sha256:base", workspaceRevision: "sha256:work", exactDiff: "+synthetic", changedFiles: [], artifacts: [] }, maxAttempts: 1, timeLimitSeconds: 30, recoveryLimit: 1 });
  const saved = await selfModification.createExactSelfEvolutionProposal(ownerId, taskId, proposal); proposalId = saved!.id;
  approvalId = "approval_grant_test";
  const raw = await db.getDb();
  await raw.insert(schema.ryzeSelfModificationApprovals).values({ id: approvalId, userId: ownerId, proposalId, proposalHash: saved!.proposalHash, goal: proposal.goal, channel: "telegram", deliveryTarget: proposal.deliveryTarget, nonce: "synthetic", codeVerifier: "synthetic", expiresAt: new Date(Date.now() + 60_000), status: "consumed", consumedAt: new Date() });
  await raw.update(schema.ryzeSelfModificationProposals).set({ status: "owner_approved", approvalId }).where(eq(schema.ryzeSelfModificationProposals.id, proposalId));
  binding = { ownerId, ownerScope: `owner:${ownerId}`, taskId, proposalId, proposalHash: saved!.proposalHash, snapshotId: "snapshot_test", snapshotHash: "a".repeat(64), workspaceId: "workspace_test", workspaceManifestHash: "b".repeat(64), profile: "build", capabilityKey: "ryze_governed_opencode", channel: "telegram", deliveryTarget: proposal.deliveryTarget, approvalId };
});

afterAll(async () => { await db.closeDb(); vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

describe("governed execution grants", () => {
  it("consumes one exact grant and rejects replay or wrong secret", async () => {
    const issued = await grants.issueExecutionGrant(binding);
    await expect(grants.consumeExecutionGrant({ grantId: issued.grantId, secret: "wrong", ownerId, binding })).rejects.toThrow(/invalid/);
    const consumed = await grants.consumeExecutionGrant({ grantId: issued.grantId, secret: issued.secret, ownerId, binding });
    expect(consumed.dispatchJobId).toMatch(/^dispatch_/);
    await expect(grants.consumeExecutionGrant({ grantId: issued.grantId, secret: issued.secret, ownerId, binding })).rejects.toThrow(/invalid/);
  });

  it("allows exactly one concurrent consumer", async () => {
    const issued = await grants.issueExecutionGrant(binding);
    const results = await Promise.allSettled([
      grants.consumeExecutionGrant({ grantId: issued.grantId, secret: issued.secret, ownerId, binding }),
      grants.consumeExecutionGrant({ grantId: issued.grantId, secret: issued.secret, ownerId, binding }),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
  });

  it("runs through the sole dispatcher seam and records a durable success", async () => {
    const issued = await grants.issueExecutionGrant(binding);
    const result = await dispatcher.dispatchGovernedTask({
      grantId: issued.grantId, secret: issued.secret, ownerId, binding,
      execute: async job => ({ jobId: job.dispatchJobId, harmless: true }),
    });
    expect(result.harmless).toBe(true);
    const dbHandle = await db.getDb();
    const row = (await dbHandle.select().from(schema.ryzeGovernedDispatchJobs).where(eq(schema.ryzeGovernedDispatchJobs.id, result.jobId))).at(0);
    expect(row?.status).toBe("succeeded");
  });
});
