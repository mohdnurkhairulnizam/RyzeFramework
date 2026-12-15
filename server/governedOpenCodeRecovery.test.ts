import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-governed-recovery-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "recovery-owner");
const db = await import("./db");
const selfModification = await import("./selfModification");
const evolution = await import("./governedSelfEvolution");
const journal = await import("./governedActionJournal");
const recovery = await import("./governedOpenCodeRecovery");
const workspace = await import("./governedOpenCodeWorkspace");
const schema = await import("../drizzle/schema");

beforeAll(async () => { await db.getDb(); await db.ensureLocalOwner(); });
afterAll(async () => { await db.closeDb(); vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

async function ownerAndProposal(prompt: string) {
  const owner = await db.getUserByOpenId("recovery-owner");
  const proposal = await selfModification.createImageProposal(owner!.id, undefined, { prompt });
  return { owner: owner!, proposal: proposal! };
}

async function ownerAndExactProposal(id: string) {
  const owner = await db.getUserByOpenId("recovery-owner");
  const proposal = evolution.buildExactSelfEvolutionProposal({
    proposalId: id, ownerScope: `owner:${owner!.id}`, goal: "Recover an exact governed proposal",
    baselineRevision: "sha256:base", workspaceRevision: "sha256:work", allowedPaths: ["skills/example.ts"],
    methodKey: "opencode.run.fixed-json-v1", providerBoundary: "provider-free-fixture", deliveryTarget: "owner-file-store",
    evidence: { jobId: `job_${id}`, proposalId: id, ownerScope: `owner:${owner!.id}`, baselineRevision: "sha256:base", workspaceRevision: "sha256:work", exactDiff: "+safe", changedFiles: [{ path: "skills/example.ts", change: "modified", bytes: 4, digest: "b".repeat(64) }] },
    maxAttempts: 2, timeLimitSeconds: 60, recoveryLimit: 2,
  });
  const saved = await selfModification.createExactSelfEvolutionProposal(owner!.id, undefined, proposal);
  return { owner: owner!, proposal: saved! };
}

describe("governed OpenCode watchdog startup recovery", () => {
  it("recognizes an exact governed proposal persisted by the promotion coordinator", async () => {
    const { owner, proposal } = await ownerAndExactProposal("proposal_recovery_exact");
    const dbHandle = await db.getDb();
    await dbHandle.update(schema.ryzeSelfModificationProposals).set({ status: "owner_approved", checkpointId: "checkpoint_recovery_exact", approvalId: "approval_recovery_exact" }).where(eq(schema.ryzeSelfModificationProposals.id, proposal.id));
    const action = await journal.journalPreAction({ jobId: `job_${proposal.id}`, proposalId: proposal.id, ownerScope: `owner:${owner.id}`, workspaceId: `ws_${proposal.id}`, sequence: 0, actionType: "governed_promotion", methodKey: proposal.proposal.methodKey, input: { proposalHash: proposal.proposalHash }, allowedScope: proposal.proposal.allowedPaths, checkpointId: "checkpoint_recovery_exact" });
    await journal.startJournalAction(`owner:${owner.id}`, action.jobId, action.id);
    const result = await recovery.recoverGovernedOpenCodeStartup(owner.id);
    expect(result.decisions).toContainEqual(expect.objectContaining({ proposalId: proposal.id, decision: "retry_allowed", execution: "not_run" }));
  });

  it("marks an interrupted action retry-eligible only with the original checkpoint and scope", async () => {
    const { owner, proposal } = await ownerAndProposal("recovery retry");
    const dbHandle = await db.getDb();
    await dbHandle.update(schema.ryzeSelfModificationProposals).set({ status: "owner_approved", checkpointId: "checkpoint_recovery_1" }).where(eq(schema.ryzeSelfModificationProposals.id, proposal.id));
    const action = await journal.journalPreAction({ jobId: "job_recovery_1", proposalId: proposal.id, ownerScope: `owner:${owner.id}`, workspaceId: "ws_recovery_1", sequence: 0, actionType: "opencode_process", methodKey: "opencode.run.fixed-json-v1", input: { prompt: "recovery retry" }, allowedScope: proposal.proposal.allowedPaths });
    await journal.startJournalAction(`owner:${owner.id}`, action.jobId, action.id);
    const result = await recovery.recoverGovernedOpenCodeStartup(owner.id);
    expect(result.interrupted).toBe(1);
    expect(result.decisions[0]).toMatchObject({ decision: "retry_allowed", proposalId: proposal.id });
    const journalRows = await journal.listActionJournal(`owner:${owner.id}`, action.jobId);
    expect(journalRows[0]).toMatchObject({ status: "interrupted", recoveryDecision: "retry_allowed" });
    expect((await recovery.recoverGovernedOpenCodeStartup(owner.id)).decisions).toEqual([]);
    expect((await selfModification.getSelfModificationProposal(owner.id, proposal.id))?.status).toBe("owner_approved");
  });

  it.each(["checkpointed", "promoted", "executed", "delivered"] as const)("requires rollback before retry after %s promotion state", async status => {
    const { owner, proposal } = await ownerAndProposal(`recovery rollback ${status}`);
    const dbHandle = await db.getDb();
    await dbHandle.update(schema.ryzeSelfModificationProposals).set({ status, checkpointId: `checkpoint_recovery_${status}` }).where(eq(schema.ryzeSelfModificationProposals.id, proposal.id));
    const action = await journal.journalPreAction({ jobId: `job_recovery_${status}`, proposalId: proposal.id, ownerScope: `owner:${owner.id}`, workspaceId: `ws_recovery_${status}`, sequence: 0, actionType: "opencode_process", methodKey: "opencode.run.fixed-json-v1", input: { prompt: `recovery rollback ${status}` }, allowedScope: proposal.proposal.allowedPaths, checkpointId: `checkpoint_recovery_${status}` });
    await journal.startJournalAction(`owner:${owner.id}`, action.jobId, action.id);
    const result = await recovery.recoverGovernedOpenCodeStartup(owner.id);
    expect(result.decisions.some(item => item.decision === "rollback_required" && item.proposalId === proposal.id)).toBe(true);
    expect(result.decisions.find(item => item.proposalId === proposal.id)?.execution).toBe("completed");
    expect((await journal.listActionJournal(`owner:${owner.id}`, action.jobId))[0]).toMatchObject({ status: "rolled_back", recoveryDecision: "rollback_required" });
    expect((await selfModification.getSelfModificationProposal(owner.id, proposal.id))?.status).toBe("rolled_back");
  });

  it("requires a new proposal when the approved scope changes", async () => {
    const { owner, proposal } = await ownerAndProposal("recovery scope change");
    const dbHandle = await db.getDb();
    await dbHandle.update(schema.ryzeSelfModificationProposals).set({ status: "owner_approved", checkpointId: "checkpoint_recovery_scope" , proposal: JSON.stringify({ ...proposal.proposal, allowedPaths: ["different/scope.ts"] }) }).where(eq(schema.ryzeSelfModificationProposals.id, proposal.id));
    const action = await journal.journalPreAction({ jobId: "job_recovery_scope", proposalId: proposal.id, ownerScope: `owner:${owner.id}`, workspaceId: "ws_recovery_scope", sequence: 0, actionType: "opencode_process", methodKey: "opencode.run.fixed-json-v1", input: { prompt: "recovery scope change" }, allowedScope: proposal.proposal.allowedPaths });
    await journal.startJournalAction(`owner:${owner.id}`, action.jobId, action.id);
    const result = await recovery.recoverGovernedOpenCodeStartup(owner.id);
    expect(result.decisions).toContainEqual(expect.objectContaining({ decision: "new_proposal_required", proposalId: proposal.id }));
  });

  it("reports rollback execution failure without marking the action recovered", async () => {
    const { owner, proposal } = await ownerAndProposal("recovery rollback failure");
    const dbHandle = await db.getDb();
    await dbHandle.update(schema.ryzeSelfModificationProposals).set({ status: "promoted", checkpointId: "checkpoint_recovery_failure" }).where(eq(schema.ryzeSelfModificationProposals.id, proposal.id));
    const action = await journal.journalPreAction({ jobId: "job_recovery_failure", proposalId: proposal.id, ownerScope: `owner:${owner.id}`, workspaceId: "ws_recovery_failure", sequence: 0, actionType: "opencode_process", methodKey: "opencode.run.fixed-json-v1", input: { prompt: "rollback failure" }, allowedScope: proposal.proposal.allowedPaths, checkpointId: "checkpoint_recovery_failure" });
    await journal.startJournalAction(`owner:${owner.id}`, action.jobId, action.id);
    const cleanupSpy = vi.spyOn(workspace, "cleanupWorkspace").mockImplementationOnce(() => { throw new Error("simulated cleanup failure"); });
    const result = await recovery.recoverGovernedOpenCodeStartup(owner.id);
    cleanupSpy.mockRestore();
    expect(result.decisions).toContainEqual(expect.objectContaining({ decision: "rollback_required", execution: "failed" }));
    expect((await journal.listActionJournal(`owner:${owner.id}`, action.jobId))[0]).toMatchObject({ status: "interrupted", recoveryDecision: "rollback_required" });
    expect((await selfModification.getSelfModificationProposal(owner.id, proposal.id))?.status).toBe("promoted");
  });

  it("fails closed when the interrupted proposal is absent", async () => {
    const action = await journal.journalPreAction({ jobId: "job_recovery_3", proposalId: "proposal_missing_1234", ownerScope: "owner:1", workspaceId: "ws_recovery_3", sequence: 0, actionType: "opencode_process", methodKey: "opencode.run.fixed-json-v1", input: { prompt: "missing" }, allowedScope: ["skills/example.ts"] });
    await journal.startJournalAction("owner:1", action.jobId, action.id);
    const result = await recovery.recoverGovernedOpenCodeStartup(1);
    expect(result.decisions).toContainEqual(expect.objectContaining({ decision: "new_proposal_required", proposalId: "proposal_missing_1234" }));
  });
});
