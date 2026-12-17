import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SandboxBoundary, VerifiedSandboxProvider } from "./sandboxBoundary";
import { ExecutableSkillStore, freezeTree, unfreezeTree } from "./governedExecutableSkillStore";
import {
  activateExecutableSkill, configureExecutableSkillSandboxResolverForTests, getExecutableSkillStatus,
  rollbackExecutableSkill, runActiveExecutableSkill, stageExecutableSkill,
} from "./governedExecutableSkills";
import { workerIdentityDigest, type HypervVmWorkerProvider, type SandboxWorkerIdentity } from "./sandboxWorkerHost";
import { WORKER_PROBE_CHECK_IDS, WORKER_PROBE_EXPECTED, type WorkerProbeCheckId, type WorkerObserved } from "./workerProtocol";
import type { WorkerBoundaryProbeEvidence } from "./sandboxWorkerBoundaryProbe";
import { createFakeWorkerProvider } from "./sandboxFakeWorkerProvider";
import { benignEntrySource, benignManifest, benignTestSource, cleanupSkill, fixtureSkill } from "./governedExecutableSkillTestFixtures";

/**
 * Run-bundle worker lifecycle regression tests (platform-independent).
 *
 * The worker runtime (scripts/sandbox/worker/worker.mjs) runs for real against
 * staged transfer directories, but the transport is the explicit TEST-ONLY
 * fake provider (local process, no OS boundary). These tests prove the
 * lifecycle contract, bundle identity binding, tamper/replay/stale rejection,
 * output validation and cancellation cleanup. They are NOT Windows VM
 * acceptance evidence.
 */

function syntheticProbe(identity: SandboxWorkerIdentity): WorkerBoundaryProbeEvidence {
  const check = (id: WorkerProbeCheckId) => ({ id, expected: WORKER_PROBE_EXPECTED[id], observed: WORKER_PROBE_EXPECTED[id] as WorkerObserved, passed: true });
  return {
    version: "ryze-worker-boundary-probe-v1", provider: "windows-hyperv-vm", identity, identityDigest: workerIdentityDigest(identity),
    checks: WORKER_PROBE_CHECK_IDS.filter(id => !["cancel_marker", "cancellation_tree_terminated"].includes(id)).map(check),
    cancellation: { workerStatus: "cancelled", transportStatus: "cancelled", guestTransferCleanup: "verified", hostTransferCleaned: true, checks: [check("cancel_marker"), check("cancellation_tree_terminated")] },
    sourceUnchanged: true, probedAt: new Date().toISOString(), durationMs: 1, passed: true, diagnostics: "synthetic-test-probe-not-boundary-evidence",
  };
}

function boundaryFor(provider: HypervVmWorkerProvider, probe = syntheticProbe(provider.workerIdentity)): SandboxBoundary {
  const identity = provider.workerIdentity;
  return {
    status: "enforced", provider: "windows-hyperv-vm", mechanism: identity.mechanism, providerEgress: "broker-required", childProcessCoverage: "verified", filesystemIsolation: "verified",
    evidence: {
      provider: "windows-hyperv-vm", mechanism: identity.mechanism, launcherDigest: identity.launcherDigest, platform: process.platform, probedAt: probe.probedAt, probeDurationMs: 1, exitCode: 0,
      checks: probe.checks.map(item => ({ id: item.id, expected: item.expected, observed: item.observed, passed: item.passed })) as unknown as SandboxBoundary["evidence"]["checks"],
      passed: true, diagnostics: "synthetic", workerIdentity: identity, workerIdentityDigest: workerIdentityDigest(identity), workerProbe: probe,
    },
  };
}

function useProvider(provider: VerifiedSandboxProvider) {
  configureExecutableSkillSandboxResolverForTests(async () => ({ provider, boundary: boundaryFor(provider as HypervVmWorkerProvider) }));
}

const provider = createFakeWorkerProvider();
useProvider(provider);

describe("run-bundle worker lifecycle (fake provider; NOT Windows acceptance)", () => {
  let sqlite: Database.Database; let root: string; let sourceDirs: string[] = [];
  const options = () => ({ sqlite, dataRoot: root });
  beforeEach(() => { sqlite = new Database(":memory:"); root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-ws2-worker-")); });
  afterEach(() => { configureExecutableSkillSandboxResolverForTests(null); useProvider(provider); for (const dir of sourceDirs.splice(0)) cleanupSkill(dir); sqlite.close(); cleanupSkill(root); });
  afterAll(() => { configureExecutableSkillSandboxResolverForTests(null); });
  function skill(options: { version?: string; source?: string; testSource?: string; manifest?: Record<string, unknown>; extra?: Record<string, string> } = {}) {
    const dir = fixtureSkill({ manifest: { ...benignManifest(options.version ?? "1.0.0"), ...(options.manifest ?? {}) }, source: options.source, testSource: options.testSource, extraFiles: options.extra }); sourceDirs.push(dir); return dir;
  }
  const stage = (sourcePath: string) => stageExecutableSkill({ ownerId: 1, sourcePath, authorizeTestExecution: true, options: options() });
  const activate = (id: string, approvalId: string) => activateExecutableSkill(1, id, approvalId, () => true, options());
  const readEvidence = (stagedDir: string) => JSON.parse(fs.readFileSync(path.join(stagedDir, "evidence.json"), "utf8"));

  it("stages and tests only through the run bundle, binds worker identity, requires exact owner approval and returns {sum:14}", async () => {
    const store = await ExecutableSkillStore.open(options());
    const first = await stage(skill());
    expect(first.status, first.reason).toBe("tested"); expect(first.revisionStatus).toBe("TESTED");
    const revision = store.getRevision(1, first.revisionId!)!;
    expect(revision.sandboxProvider).toBe("windows-hyperv-vm");
    expect(revision.sandboxWorkerIdentityDigest).toBe(workerIdentityDigest(provider.workerIdentity));
    expect(revision.sandboxBundleDigest).toMatch(/^[a-f0-9]{64}$/);
    const evidence = readEvidence(revision.stagedDir);
    expect(evidence.evidenceKind).toBe("Windows Hyper-V VM worker run-bundle evidence");
    expect(evidence.boundary.provider).toBe("windows-hyperv-vm");
    expect(evidence.networkAttempt.scope).toBe("independent-worker-vm-probe");
    expect(evidence.networkAttempt.status).toBe("denied");
    expect(evidence.worker.isolationMode).toBe("hyperv-vm");
    expect(evidence.worker.probePassed).toBe(true);
    expect(evidence.worker.sourceUnchanged).toBe(true);
    expect(evidence.worker.guestTransferCleanup).toBe("verified");
    expect(evidence.worker.bundleDigest).toBe(revision.sandboxBundleDigest);
    expect(evidence.worker.runtimeVersion).toBe(process.version);
    expect(evidence.result.stdoutBytes).toBeGreaterThanOrEqual(0);
    expect(evidence.result.stdoutDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(fs.statSync(path.join(revision.stagedDir, "index.mjs")).mode & 0o222).toBe(0);
    expect(fs.existsSync(path.join(root, "governed-workspaces", "skills", ".runs")) ? fs.readdirSync(path.join(root, "governed-workspaces", "skills", ".runs")) : []).toEqual([]);

    const denied = vi.fn(() => false);
    await expect(activateExecutableSkill(1, first.revisionId!, "worker-approval-1", denied, options())).rejects.toThrow(/approval callback/);
    expect(store.getSkill(1, "bounded-math")?.activeRevisionId).toBeNull();
    expect((await activate(first.revisionId!, "worker-approval-1")).status).toBe("ACTIVE");
    await expect(activate(first.revisionId!, "worker-approval-1")).rejects.toThrow(/TESTED/);

    const run = await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, { ...options(), idempotencyKey: "worker-run-first-request" });
    expect(run.status).toBe("completed"); expect(run.output).toEqual({ sum: 14 }); expect(run.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
    const runEvents = store.listEvents(1, "bounded-math", 50).filter(event => event.action === "RUN_COMPLETED");
    expect(runEvents).toHaveLength(1);
    expect(runEvents[0].detail.fileChanges).toMatchObject({ changedPaths: ["output.json"], added: 1, removed: 0 });
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7 }, { ...options(), idempotencyKey: "worker-run-first-request" })).rejects.toThrow(/replay/);
  }, 60_000);

  it("rejects invalid input before any worker launch", async () => {
    const first = await stage(skill({ version: "1.1.0" })); expect(first.status, first.reason).toBe("tested");
    await activate(first.revisionId!, "worker-approval-2");
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: "not-an-integer" }, options())).rejects.toThrow(/input.*schema/);
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7, extra: true }, options())).rejects.toThrow(/input.*schema/);
  }, 60_000);

  it("rejects malformed declared output", async () => {
    const malformed = skill({ version: "1.2.0", source: `${benignEntrySource.replace('JSON.stringify(output)', '"{not json"')}` });
    const first = await stage(malformed); expect(first.status, first.reason).toBe("tested");
    await activate(first.revisionId!, "worker-approval-3");
    const run = await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options());
    expect(run.status).toBe("failed"); expect(run.output).toBeNull(); expect(run.reason).toMatch(/validation|schema/i);
  }, 60_000);

  it("rejects a tampered tested bundle/source and stale or replayed evidence before execution", async () => {
    const first = await stage(skill({ version: "1.4.0" })); expect(first.status, first.reason).toBe("tested");
    const store = await ExecutableSkillStore.open(options());
    const revision = store.getRevision(1, first.revisionId!)!;
    await activate(first.revisionId!, "worker-approval-5");
    // Tampered staged source after approval.
    unfreezeTree(revision.stagedDir); fs.appendFileSync(path.join(revision.stagedDir, "index.mjs"), "\n// tamper\n"); freezeTree(revision.stagedDir);
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options())).rejects.toThrow(/changed|tamper/);
    unfreezeTree(revision.stagedDir); fs.writeFileSync(path.join(revision.stagedDir, "index.mjs"), benignEntrySource); freezeTree(revision.stagedDir);
    // Tampered evidence.
    const evidenceFile = path.join(revision.stagedDir, "evidence.json"); const originalEvidence = fs.readFileSync(evidenceFile);
    unfreezeTree(revision.stagedDir); fs.writeFileSync(evidenceFile, `${JSON.stringify({ ...JSON.parse(originalEvidence.toString()), recordedAt: "tampered" })}\n`); freezeTree(revision.stagedDir);
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options())).rejects.toThrow(/evidence.*digest/);
    unfreezeTree(revision.stagedDir); fs.writeFileSync(evidenceFile, originalEvidence); freezeTree(revision.stagedDir);
    // Stale VM/runtime identity: a replaced VM changes the worker identity digest.
    const replaced = createFakeWorkerProvider({ identity: { imageDigest: "b".repeat(64), vmIdentityDigest: "c".repeat(64) } });
    useProvider(replaced);
    await expect(runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options())).rejects.toThrow(/changed|stale/);
    useProvider(provider);
    expect((await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options())).status).toBe("completed");
    await expect(activate(first.revisionId!, "worker-approval-5")).rejects.toThrow(/TESTED/);
    const second = await stage(skill({ version: "1.5.0" })); expect(second.status, second.reason).toBe("tested");
    await expect(activate(second.revisionId!, "worker-approval-5")).rejects.toThrow(/replay/);
    expect(store.getRevision(1, second.revisionId!)!.status).toBe("TESTED");
  }, 90_000);

  it("cancels the run and terminates the worker process tree without accepting output", async () => {
    // A governed skill cannot spawn descendants at all (static inspection rejects child_process),
    // so cancellation is proven on the infinite-loop fixture: the worker tree must die completely.
    const first = await stage(skill({ version: "1.6.0" })); expect(first.status, first.reason).toBe("tested");
    await activate(first.revisionId!, "worker-approval-6");
    const controller = new AbortController();
    const running = runActiveExecutableSkill(1, "bounded-math", { value: 999 }, { ...options(), signal: controller.signal });
    setTimeout(() => controller.abort(), 700);
    const result = await running;
    expect(result.status).toBe("cancelled"); expect(result.output).toBeNull();
    await new Promise(resolve => setTimeout(resolve, 1500));
    const leftovers = fs.readdirSync(path.join(root, "governed-workspaces", "skills", ".runs"));
    expect(leftovers).toEqual([]);
    const survivors = process.platform === "linux"
      ? fs.readdirSync("/proc").filter(name => /^[0-9]+$/.test(name)).filter(pid => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("worker.mjs"); } catch { return false; } })
      : [];
    expect(survivors).toEqual([]);
  }, 60_000);

  it("rolls back to a retained approved revision and keeps worker evidence for both", async () => {
    const store = await ExecutableSkillStore.open(options());
    const first = await stage(skill({ version: "2.0.0" })); expect(first.status, first.reason).toBe("tested");
    await activate(first.revisionId!, "worker-approval-7");
    const second = await stage(skill({ version: "2.1.0" })); expect(second.status, second.reason).toBe("tested");
    await activate(second.revisionId!, "worker-approval-8");
    const rolled = await rollbackExecutableSkill(1, "bounded-math", undefined, options());
    expect(rolled.activeRevisionId).toBe(first.revisionId);
    expect(rolled.retainedRevisions.sort()).toEqual([first.revisionId!, second.revisionId!].sort());
    const rollbackEvent = store.listEvents(1, "bounded-math", 50).find(event => event.action === "ROLLED_BACK");
    expect(rollbackEvent).toBeDefined();
    expect(rollbackEvent!.detail.retainedRevisions).toEqual(expect.arrayContaining([first.revisionId, second.revisionId]));
    for (const id of [first.revisionId!, second.revisionId!]) {
      const revision = store.getRevision(1, id)!;
      const evidence = readEvidence(revision.stagedDir);
      expect(evidence.worker.identityDigest).toBe(revision.sandboxWorkerIdentityDigest);
      expect(fs.existsSync(path.join(revision.stagedDir, "evidence.json"))).toBe(true);
    }
    const run = await runActiveExecutableSkill(1, "bounded-math", { value: 7 }, options());
    expect(run.status).toBe("completed"); expect(run.revisionId).toBe(first.revisionId);
    const status = await getExecutableSkillStatus(1, "bounded-math", options());
    expect(status.skills[0].revisions.map(revision => revision.status).sort()).toEqual(["ACTIVE", "APPROVED"]);
  }, 90_000);
});

describe("fake worker provider is never part of production discovery", () => {
  it("no production module imports the fake provider", () => {
    const dir = path.resolve(process.cwd(), "server");
    const offenders: string[] = [];
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".ts") || name.endsWith(".test.ts") || name === "sandboxFakeWorkerProvider.ts") continue;
      if (/sandboxFakeWorkerProvider/.test(fs.readFileSync(path.join(dir, name), "utf8"))) offenders.push(name);
    }
    expect(offenders).toEqual([]);
  });
});
