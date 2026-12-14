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

describe("governed OpenCode watchdog startup recovery", () => {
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
