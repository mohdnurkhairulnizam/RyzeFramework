import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activateExecutableSkill, configureExecutableSkillSandboxResolverForTests, getExecutableSkillStatus,
  rollbackExecutableSkill, runActiveExecutableSkill, stageExecutableSkill,
} from "./governedExecutableSkills";
import { ExecutableSkillStore } from "./governedExecutableSkillStore";
import { getVerifiedSandboxProvider, inspectSandboxBoundary } from "./sandboxBoundary";
import { benignManifest, cleanupSkill, fixtureSkill } from "./governedExecutableSkillTestFixtures";

/**
 * OWNER-DEVICE ONLY: real Windows Hyper-V VM worker lifecycle acceptance.
 *
 * Requirements (see docs/ws2-owner-runbook-hyperv-vm-worker.md):
 * - Windows 10/11 Pro/Enterprise host with Hyper-V enabled and the dedicated
 *   worker VM created from the owner-pinned image (gen 2, Microsoft secure
 *   boot, no network adapters, non-admin worker account, Node runtime installed).
 * - RYZE_HYPERV_WORKER_ENABLED=1 and the other RYZE_HYPERV_WORKER_* variables
 *   set to complete, verified values.
 *
 * Hosted GitHub windows-2022 runners cannot create Hyper-V VMs
 * (VirtualizationFirmwareEnabled=false, run 50063533366), so this file is
 * skipped there and on every non-Windows host. A skipped run is NOT evidence.
 * Command: pnpm exec vitest run server/governedExecutableSkills.hypervVm.windows.test.ts
 */

const enabled = process.platform === "win32" && process.env.RYZE_HYPERV_WORKER_ENABLED === "1";

describe.skipIf(!enabled)("real Hyper-V VM worker lifecycle (owner device)", () => {
  let sqlite: Database.Database; let root: string; const sourceDirs: string[] = [];
  const options = () => ({ sqlite, dataRoot: root });
  let boundaryStatus = "unknown";
  let failure = "";

  beforeAll(async () => {
    const provider = await getVerifiedSandboxProvider();
    if (!provider || provider.id !== "windows-hyperv-vm") { failure = "provider-not-verified"; return; }
    const boundary = await inspectSandboxBoundary({ force: true });
    boundaryStatus = boundary.status;
    if (boundary.status !== "enforced") { failure = `boundary-${boundary.status}: ${boundary.diagnostics ?? ""}`.slice(0, 400); return; }
    configureExecutableSkillSandboxResolverForTests(async () => ({ provider, boundary }));
  });
  afterAll(() => configureExecutableSkillSandboxResolverForTests(null));
  beforeEach(() => { sqlite = new Database(":memory:"); root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-hyperv-vm-")); });
  afterEach(() => { for (const dir of sourceDirs.splice(0)) cleanupSkill(dir); sqlite.close(); cleanupSkill(root); });
  function skill(version = "1.0.0") { const dir = fixtureSkill({ manifest: { ...benignManifest(version) } }); sourceDirs.push(dir); return dir; }
  const stage = (sourcePath: string) => stageExecutableSkill({ ownerId: 1, sourcePath, authorizeTestExecution: true, options: options() });
  const activate = (id: string, approvalId: string) => activateExecutableSkill(1, id, approvalId, () => true, options());
  const readEvidence = (stagedDir: string) => JSON.parse(fs.readFileSync(path.join(stagedDir, "evidence.json"), "utf8"));

  it("verifies the real provider and the independent worker probe before any skill runs", () => {
    expect(failure, `Hyper-V VM worker not verified: ${failure}. Stage 3 Windows gate remains open.`).toBe("");
    expect(boundaryStatus).toBe("enforced");
  });

  it("stages and tests only through the VM run bundle, binds worker identity and returns exact {sum:14}", async () => {
    expect(failure, failure).toBe("");
    const store = await ExecutableSkillStore.open(options());
    const first = await stage(skill());
    expect(first.status, first.reason).toBe("tested");
    const revision = store.getRevision(1, first.revisionId!)!;
    const evidence = readEvidence(revision.stagedDir);
    expect(evidence.worker.vmIdentityDigest).toBeTruthy();
    expect(evidence.worker.probePassed).toBe(true);
    expect(evidence.worker.probeDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(evidence.worker.guestTransferCleanup).toBe("verified");
    expect(evidence.worker.hostTransferCleaned).toBe(true);
    expect(evidence.worker.identityDigest).toBe(revision.sandboxWorkerIdentityDigest);
    await activate(first.revisionId!, "hyperv-vm-approval-1");
    const run = await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options());
    expect(run.status).toBe("completed");
    expect(run.output).toEqual({ sum: 14 });
    const replay = await activateExecutableSkill(1, first.revisionId!, "hyperv-vm-approval-1", () => true, options());
    expect(replay.status).not.toBe("ACTIVE");
  }, 300_000);

  it("rolls back, retains worker evidence for every revision and keeps the active run working", async () => {
    expect(failure, failure).toBe("");
    const store = await ExecutableSkillStore.open(options());
    const first = await stage(skill("2.0.0")); expect(first.status, first.reason).toBe("tested");
    await activate(first.revisionId!, "hyperv-vm-approval-2");
    const second = await stage(skill("2.1.0")); expect(second.status, second.reason).toBe("tested");
    await activate(second.revisionId!, "hyperv-vm-approval-3");
    const rolled = await rollbackExecutableSkill(1, "bounded-math", undefined, options());
    expect(rolled.activeRevisionId).toBe(first.revisionId);
    for (const id of [first.revisionId!, second.revisionId!]) {
      const revision = store.getRevision(1, id)!;
      expect(readEvidence(revision.stagedDir).worker.identityDigest).toBe(revision.sandboxWorkerIdentityDigest);
    }
    const run = await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options());
    expect(run.status).toBe("completed"); expect(run.revisionId).toBe(first.revisionId);
    expect((await getExecutableSkillStatus(1, "bounded-math", options())).skills[0].revisions.length).toBe(2);
  }, 300_000);
});
