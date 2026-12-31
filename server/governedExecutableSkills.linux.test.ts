import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getVerifiedSandboxProvider } from "./sandboxBoundary";
import { ExecutableSkillStore } from "./governedExecutableSkillStore";
import { canonicalJson } from "./governedExecutableSkillInspection";
import {
  approveExecutableSkillPermissionSet, activateExecutableSkill, getExecutableSkillStatus,
  rollbackExecutableSkill, runActiveExecutableSkill, stageExecutableSkill,
} from "./governedExecutableSkills";
import { benignEntrySource, benignTestSource, benignManifest, cleanupSkill, fixtureSkill } from "./governedExecutableSkillTestFixtures";

const provider = process.platform === "linux" ? await getVerifiedSandboxProvider() : null;
describe.skipIf(!provider)("verified Linux executable skill lifecycle (real OS sandbox evidence)", () => {
  let sqlite: Database.Database; let root: string; let sourceDirs: string[] = [];
  const options = () => ({ sqlite, dataRoot: root });
  beforeAll(() => { sqlite = new Database(":memory:"); root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-ws2-lifecycle-")); });
  afterEach(() => { for (const dir of sourceDirs.splice(0)) cleanupSkill(dir); });
  afterAll(() => { sqlite.close(); cleanupSkill(root); });
  function skill(version = "1.0.0", source = benignEntrySource) { const dir = fixtureSkill({ manifest: { ...benignManifest(version) }, source }); sourceDirs.push(dir); return dir; }
  async function stage(sourcePath: string) { return stageExecutableSkill({ ownerId: 1, sourcePath, authorizeTestExecution: true, options: options() }); }
  async function activate(id: string, approvalId: string) { return activateExecutableSkill(1, id, approvalId, () => true, options()); }

  it("stages, evaluates, tests, denies network, gates activation, validates output, rejects tamper/replay, retains rollback history and cancels", async () => {
    const store = await ExecutableSkillStore.open(options());
    const first = await stage(skill());
    expect(first.status).toBe("tested");
    expect(first.revisionStatus).toBe("TESTED");
    expect(first.approvalRequirement?.note).toContain("No auto-approval or network grant");
    const revision1 = store.getRevision(1, first.revisionId!)!;
    expect(revision1.status).toBe("TESTED");
    expect(revision1.sandboxProvider).toBe("linux-netns");
    const evidence = JSON.parse(fs.readFileSync(path.join(revision1.stagedDir, "evidence.json"), "utf8"));
    expect(evidence.evidenceKind).toContain("Linux verified sandbox evidence");
    expect(evidence.evidenceKind).toContain("Windows AppContainer launcher validated separately in CI");
    expect(evidence.boundary.status).toBe("enforced");
    expect(evidence.networkAttempt.status).toBe("denied");
    expect(evidence.result.status).toBe("succeeded");
    expect(evidence.result.exitCode).toBe(0);
    expect(evidence.fileChanges.changedPaths).toContain("output.json");
    expect(fs.statSync(path.join(revision1.stagedDir, "index.mjs")).mode & 0o222).toBe(0);
    expect(fs.statSync(path.join(revision1.stagedDir, revision1.manifest.entrypoint)).mode & 0o222).toBe(0);
    const callbacks = vi.fn(() => false);
    await expect(activateExecutableSkill(1, first.revisionId!, "approval_first", callbacks, options())).rejects.toThrow(/Owner approval callback/);
    expect(callbacks).toHaveBeenCalledWith(expect.objectContaining({ ownerId: 1, skillId: "bounded-math", revisionId: first.revisionId, contentDigest: revision1.contentDigest, permissionsDigest: revision1.permissionsDigest, findingsDigest: revision1.findingsDigest, approvalId: "approval_first" }));
    expect(store.getSkill(1, "bounded-math")?.activeRevisionId).toBeNull();
    expect((await activate(first.revisionId!, "approval_first")).status).toBe("ACTIVE");
    await expect(activate(first.revisionId!, "approval_first")).rejects.toThrow(/TESTED/);
    await expect(getExecutableSkillStatus(2, "bounded-math", options())).rejects.toThrow(/owner/);
    await expect(runActiveExecutableSkill(2, "bounded-math", { value: 7 }, options())).rejects.toThrow(/owner/);
    const run1 = await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, { ...options(), idempotencyKey: "owner-run-first-request" });
    expect(run1.status).toBe("completed"); expect(run1.output).toEqual({ sum: 14 }); expect(run1.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7 }, { ...options(), idempotencyKey: "owner-run-first-request" })).rejects.toThrow(/replay/);
    expect(store.listEvents(1, "bounded-math").find(event => event.eventId === run1.journalId)?.action).toBe("RUN_COMPLETED");
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: "not-an-integer" }, options())).rejects.toThrow(/input.*schema/);

    // Tamper detection happens before a sandbox process is started; restore the
    // original bytes to test subsequent valid version/rollback behavior.
    const entryFile = path.join(revision1.stagedDir, "index.mjs");
    const originalEntry = fs.readFileSync(entryFile);
    const { unfreezeTree, freezeTree } = await import("./governedExecutableSkillStore");
    unfreezeTree(revision1.stagedDir); fs.appendFileSync(entryFile, "\n// unauthorized post-approval change\n"); freezeTree(revision1.stagedDir);
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options())).rejects.toThrow(/changed|tamper/);
    unfreezeTree(revision1.stagedDir); fs.writeFileSync(entryFile, originalEntry); freezeTree(revision1.stagedDir);
    const manifestFile = path.join(revision1.stagedDir, "manifest.json"); const originalManifest = fs.readFileSync(manifestFile);
    unfreezeTree(revision1.stagedDir); fs.writeFileSync(manifestFile, `${originalManifest.toString().trim()}\n`); freezeTree(revision1.stagedDir);
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options())).rejects.toThrow(/manifest.*changed|tamper/);
    unfreezeTree(revision1.stagedDir); fs.writeFileSync(manifestFile, originalManifest); freezeTree(revision1.stagedDir);
    const evidenceFile = path.join(revision1.stagedDir, "evidence.json"); const originalEvidence = fs.readFileSync(evidenceFile);
    unfreezeTree(revision1.stagedDir); fs.writeFileSync(evidenceFile, `${JSON.stringify({ ...JSON.parse(originalEvidence.toString()), recordedAt: "tampered-evidence" })}\n`); freezeTree(revision1.stagedDir);
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options())).rejects.toThrow(/evidence.*digest/);
    unfreezeTree(revision1.stagedDir); fs.writeFileSync(evidenceFile, originalEvidence); freezeTree(revision1.stagedDir);

    const secondManifest = { ...benignManifest("2.0.0"), writePaths: ["output.json", "results/output.json"], readPaths: ["input.json", "output.json", "results/output.json"], outputFile: "results/output.json" };
    const secondSource = `${benignEntrySource.replaceAll("output.json", "results/output.json")}\n// version two immutable nested output content\n`;
    const secondDirectory = fixtureSkill({ manifest: secondManifest, source: secondSource, testSource: benignTestSource.replaceAll("output.json", "results/output.json") }); sourceDirs.push(secondDirectory);
    const second = await stage(secondDirectory);
    expect(second.status).toBe("tested");
    await expect(activate(second.revisionId!, "approval_first")).rejects.toThrow(/used/);
    expect((await activate(second.revisionId!, "approval_second")).previousActiveRevisionId).toBe(first.revisionId);
    await expect(activate(second.revisionId!, "approval_second")).rejects.toThrow(/TESTED/);
    const rollback = await rollbackExecutableSkill(1, "bounded-math", undefined, options());
    expect(rollback.activeRevisionId).toBe(first.revisionId); expect(rollback.rolledBackFrom).toBe(second.revisionId);
    expect(store.getRevision(1, first.revisionId!)?.status).toBe("ACTIVE"); expect(store.getRevision(1, second.revisionId!)?.status).toBe("APPROVED");
    expect(store.listRevisions(1, "bounded-math")).toHaveLength(2);
    expect(store.listEvents(1, "bounded-math").some(event => event.action === "ROLLED_BACK" && event.detail.activeRevisionId === first.revisionId)).toBe(true);
    await expect(activate(first.revisionId!, "approval_first")).rejects.toThrow(/TESTED|used/);
    const rolledRun = await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options()); expect(rolledRun.output).toEqual({ sum: 14 });
    await expect(rollbackExecutableSkill(2, "bounded-math", undefined, options())).rejects.toThrow(/owner/);

    // A wider scope cannot execute until a fresh exact owner scope approval is
    // supplied and a new bounded test is run. The active pointer stays v1.
    const current = store.getSkill(1, "bounded-math")!; current.approvedPermissions = ["L2_EXECUTE_SANDBOXED"]; store.updateSkill(current);
    const escalated = await stage(skill("3.0.0", `${benignEntrySource}\n// wider L1 scope revision\n`));
    expect(escalated.status).toBe("blocked"); expect(escalated.revisionStatus).toBe("AWAITING_APPROVAL");
    const scopeVerifier = vi.fn(() => false);
    await expect(approveExecutableSkillPermissionSet(1, escalated.revisionId!, "approval_permission_scope", scopeVerifier, { authorizeTestExecution: true, options: options() })).rejects.toThrow(/scope approval callback/);
    expect(scopeVerifier).toHaveBeenCalledWith(expect.objectContaining({ ownerId: 1, revisionId: escalated.revisionId, permissionsDigest: store.getRevision(1, escalated.revisionId!)!.permissionsDigest, approvalId: "approval_permission_scope" }));
    expect(store.getSkill(1, "bounded-math")?.activeRevisionId).toBe(first.revisionId);
    expect(store.getRevision(1, escalated.revisionId!)?.status).toBe("AWAITING_APPROVAL");
    const retested = await approveExecutableSkillPermissionSet(1, escalated.revisionId!, "approval_permission_scope", () => true, { authorizeTestExecution: true, options: options() });
    expect(retested.status).toBe("tested");
    expect(store.getSkill(1, "bounded-math")?.activeRevisionId).toBe(first.revisionId);
    expect(store.getRevision(1, escalated.revisionId!)?.permissionScopeApprovalId).toBe("approval_permission_scope");
    await expect(approveExecutableSkillPermissionSet(1, escalated.revisionId!, "approval_permission_scope", () => true, { authorizeTestExecution: true, options: options() })).rejects.toThrow(/pending|used/);

    const cancelling = await stage(skill("4.0.0", `${benignEntrySource}\n// cancellation fixture; value 999 loops only inside its sandbox\n`));
    expect(cancelling.status).toBe("tested"); await activate(cancelling.revisionId!, "approval_cancel");
    const controller = new AbortController();
    const running = runActiveExecutableSkill(1, "bounded-math", { value: 999 }, { ...options(), signal: controller.signal, timeoutMs: 5000 });
    await new Promise(resolve => setTimeout(resolve, 600)); controller.abort();
    const cancelled = await running;
    expect(cancelled.status).toBe("cancelled"); expect(cancelled.output).toBeNull();
    expect(store.listEvents(1, "bounded-math").find(event => event.eventId === cancelled.journalId)?.action).toBe("RUN_CANCELLED");
    expect(store.listEvents(1, "bounded-math").some(event => event.action === "RUN_STARTED")).toBe(false);
    expect((await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options())).output).toEqual({ sum: 14 });
    const interrupted = store.event(1, "bounded-math", first.revisionId!, "RUN_STARTED", { contentDigest: revision1.contentDigest });
    let exitedProcessId = 2_147_483_647;
    while (fs.existsSync(`/proc/${exitedProcessId}/stat`)) exitedProcessId -= 1;
    sqlite.prepare("UPDATE ryze_executable_skill_runtimes SET processId = ?, processInstanceDigest = ? WHERE ownerId = ?")
      .run(exitedProcessId, "a".repeat(64), 1);
    expect(store.reconcileRunning(1, { startup: true })).toContain(interrupted.eventId);
    expect(store.listEvents(1, "bounded-math").find(event => event.eventId === interrupted.eventId)?.action).toBe("RUN_INTERRUPTED");
    expect(() => store.reconcileRunning(1, { startup: true })).toThrow(/live or its termination cannot be proven/);
    expect((await getExecutableSkillStatus(1, "bounded-math", options())).boundary.noAutoApproval).toBe(true);
  }, 45_000);
});
