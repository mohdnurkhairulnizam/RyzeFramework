import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-governed-runner-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "runner-owner");
const db = await import("./db");
const runner = await import("./governedOpenCodeRunner");
const workspace = await import("./governedOpenCodeWorkspace");
const journal = await import("./governedActionJournal");
const evolution = await import("./governedSelfEvolution");
const materializer = await import("./governedOpenCodeArtifactMaterializer");
const revisionStore = await import("./governedRevisionStore");
const sandbox = await import("./sandboxBoundary");

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  pid = 1234;
  killed: string[] = [];
  kill(signal?: NodeJS.Signals) { this.killed.push(signal ?? "SIGTERM"); setImmediate(() => this.emit("close", null, signal ?? "SIGTERM")); return true; }
}

function authorizedDirectFixture(boundary = sandbox.ownerAuthorizedUnsafeBoundary({
  id: "unsafe-host",
  mechanism: "owner-authorized-direct-host-execution-uncontained",
  launcherDigest: () => crypto.createHash("sha256").update("test-only-unsafe-host-fixture").digest("hex"),
  run: async () => { throw new Error("The direct-launch fixture must never invoke provider.run."); },
}, "TEST ONLY — synthetic OpenCode process, not production containment evidence.")) {
  return {
    boundary,
    provider: {
      id: "unsafe-host" as const,
      mechanism: "owner-authorized-direct-host-execution-uncontained",
      launcherDigest: () => crypto.createHash("sha256").update("test-only-unsafe-host-fixture").digest("hex"),
      run: async () => { throw new Error("The direct-launch fixture must never invoke provider.run."); },
    },
  };
}

const directExecution = { resolveExecutionProvider: async () => authorizedDirectFixture() };

beforeAll(async () => { await db.getDb(); await db.ensureLocalOwner(); });
afterAll(async () => { await db.closeDb(); vi.unstubAllEnvs(); rmSync(dataRoot, { recursive: true, force: true }); });

function makeInput(suffix: string, signal?: AbortSignal) {
  const manifest = workspace.createWorkspaceManifest({ workspaceId: `ws_runner_${suffix}`, jobId: `job_runner_${suffix}`, proposalId: `proposal_runner_${suffix}`, ownerScope: "owner:1", profile: "build", sourceSnapshot: "sha256:test", allowedPaths: ["skills/example.ts"] });
  return { jobId: `job_runner_${suffix}`, proposalId: `proposal_runner_${suffix}`, ownerScope: "owner:1", workspace: manifest, prompt: "Inspect the bounded workspace.", signal };
}

describe("governed OpenCode process runner", () => {
  it("does not execute from the read-only inspect profile", async () => {
    const input = makeInput("inspect");
    input.workspace = workspace.createWorkspaceManifest({ workspaceId: "ws_runner_inspect", jobId: "job_runner_inspect", proposalId: "proposal_runner_inspect", ownerScope: "owner:1", profile: "inspect", sourceSnapshot: "sha256:test", allowedPaths: ["skills/example.ts"] });
    await expect(runner.runGovernedOpenCodeProcess(input)).rejects.toThrow(/does not permit process execution/);
  });

  it("uses the fixed command and records bounded successful output", async () => {
    const child = new FakeChild();
    const calls: string[][] = [];
    const promise = runner.runGovernedOpenCodeProcess(makeInput("success"), { ...directExecution, command: "fake-opencode", spawn: (command, args) => { calls.push([command, ...args]); return child as never; } });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.stdout.emit("data", "safe-result");
    child.emit("close", 0, null);
    const result = await promise;
    expect(result.status).toBe("succeeded");
    expect(result.processId).toBe(1234);
    expect(result.startedAt).toMatch(/T/);
    expect(result.completedAt).toMatch(/T/);
    expect(calls[0]).toEqual(["fake-opencode", "run", "--format", "json", "Inspect the bounded workspace."]);
    expect(result.stderr).toBe("");
  });

  it("cancels and kills a running process", async () => {
    const child = new FakeChild();
    const controller = new AbortController();
    const promise = runner.runGovernedOpenCodeProcess(makeInput("cancel", controller.signal), { ...directExecution, spawn: () => child as never });
    await new Promise(resolve => setTimeout(resolve, 20));
    controller.abort();
    const result = await promise;
    expect(result.status).toBe("cancelled");
    expect(child.killed.length).toBeGreaterThan(0);
  });

  it("removes cancellation after successful settlement and ignores a later abort", async () => {
    const child = new FakeChild();
    const controller = new AbortController();
    const removeListener = vi.spyOn(controller.signal, "removeEventListener");
    const input = makeInput("late-cancel", controller.signal);
    const promise = runner.runGovernedOpenCodeProcess(input, { ...directExecution, spawn: () => child as never });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.emit("close", 0, null);
    const result = await promise;

    expect(result.status).toBe("succeeded");
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
    controller.abort();
    await new Promise(resolve => setImmediate(resolve));

    expect(result.status).toBe("succeeded");
    expect(child.killed).toEqual([]);
    const rows = await journal.listActionJournal("owner:1", input.jobId);
    expect(rows[0]).toMatchObject({ status: "succeeded" });
  });

  it("stops output beyond the profile limit", async () => {
    const child = new FakeChild();
    const input = makeInput("output");
    (input.workspace as { limits: typeof input.workspace.limits }).limits = { ...input.workspace.limits, maxBytes: 16 };
    const promise = runner.runGovernedOpenCodeProcess(input, { ...directExecution, spawn: () => child as never });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.stdout.emit("data", "12345678901234567890");
    const result = await promise;
    expect(result.status).toBe("output_limit");
    expect(result.stdout).toContain("TRUNCATED");
  });

  it("terminates a process that exceeds the profile time limit", async () => {
    const child = new FakeChild();
    const input = makeInput("timeout");
    (input.workspace as { limits: typeof input.workspace.limits }).limits = { ...input.workspace.limits, maxSeconds: 0.01 };
    const result = await runner.runGovernedOpenCodeProcess(input, { ...directExecution, spawn: () => child as never });
    expect(result.status).toBe("timed_out");
    expect(child.killed.length).toBeGreaterThan(0);
  });

  it("records unexpected OpenCode termination as a bounded failed execution", async () => {
    const child = new FakeChild();
    const input = makeInput("signal");
    const promise = runner.runGovernedOpenCodeProcess(input, { ...directExecution, spawn: () => child as never });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.emit("close", null, "SIGKILL");
    const result = await promise;
    expect(result).toMatchObject({ status: "failed", exitCode: null, signal: "SIGKILL" });
    const rows = await journal.listActionJournal("owner:1", input.jobId);
    expect(rows[0]).toMatchObject({ status: "failed", failureCategory: "process" });
    expect(rows[0].evidence).not.toContain("SIGKILL");
  });

  it("attaches bounded diff, report, artifact, and watchdog evidence to the terminal journal", async () => {
    const child = new FakeChild();
    const input = makeInput("evidence");
    const resultPromise = runner.runGovernedOpenCodeProcess({
      ...input,
      evidence: {
        exactDiff: "diff --git a/skills/example.ts b/skills/example.ts\n+safe change",
        changedFiles: [{ path: "skills/example.ts", change: "modified", bytes: 12, digest: "a".repeat(64) }],
        reports: [{ kind: "test_report", name: "focused", status: "passed", command: "pnpm test", summary: "Focused tests passed.", durationMs: 12 }],
        artifacts: [{ path: "artifacts/result.json", bytes: 20, digest: "b".repeat(64), mediaType: "application/json" }],
        watchdogIncidentRefs: ["incident-runner-evidence.json"],
      },
    }, { ...directExecution, spawn: () => child as never });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.stdout.emit("data", "safe-result");
    child.emit("close", 0, null);
    const result = await resultPromise;
    expect(result.evidenceSummary).toMatchObject({
      exactDiffDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      changedFiles: [{ path: "skills/example.ts" }],
      reports: [{ kind: "test_report", status: "passed" }],
      artifacts: [{ path: "artifacts/result.json" }],
      watchdogIncidentRefs: ["incident-runner-evidence.json"],
    });
    const rows = await journal.listActionJournal("owner:1", input.jobId);
    expect(rows[0].evidence).toContain(result.evidenceDigest);
    expect(rows[0].evidence).toContain("incident-runner-evidence.json");
  });

  it("retains a successful workspace only when explicitly requested and materializes its exact artifact evidence", async () => {
    const child = new FakeChild();
    const input = makeInput("materialize");
    const content = "export const artifact = true;\n";
    const digest = crypto.createHash("sha256").update(content).digest("hex");
    const proposal = evolution.buildExactSelfEvolutionProposal({
      proposalId: input.proposalId, ownerScope: input.ownerScope, goal: "Materialize a bounded OpenCode artifact",
      baselineRevision: input.workspace.sourceSnapshot, workspaceRevision: "sha256:materialized", allowedPaths: ["skills/example.ts"],
      methodKey: "opencode.run.fixed-json-v1", providerBoundary: "provider-free-fixture", deliveryTarget: "owner-file-store",
      evidence: { jobId: input.jobId, proposalId: input.proposalId, ownerScope: input.ownerScope, baselineRevision: input.workspace.sourceSnapshot, workspaceRevision: "sha256:materialized", exactDiff: "+artifact", changedFiles: [{ path: "skills/example.ts", change: "added", bytes: Buffer.byteLength(content), digest }] },
      maxAttempts: 2, timeLimitSeconds: 60, recoveryLimit: 2,
    });
    fs.mkdirSync(path.join(revisionStore.governedRevisionStoreRoot(), "revisions", crypto.createHash("sha256").update(input.workspace.sourceSnapshot).digest("hex")), { recursive: true });
    fs.writeFileSync(path.join(revisionStore.governedRevisionStoreRoot(), "revisions", crypto.createHash("sha256").update(input.workspace.sourceSnapshot).digest("hex"), "revision-manifest.json"), "{}\n");
    const resultPromise = runner.runGovernedOpenCodeProcess({ ...input, retainWorkspaceOnSuccess: true, evidence: { changedFiles: [{ path: "skills/example.ts", change: "added", bytes: Buffer.byteLength(content), digest }], artifacts: [] } }, { ...directExecution, spawn: (_command, _args, options) => { fs.mkdirSync(path.join(options.cwd, "skills"), { recursive: true }); fs.writeFileSync(path.join(options.cwd, "skills/example.ts"), content); return child as never; } });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.emit("close", 0, null);
    const result = await resultPromise;
    expect(result.workspaceRetained).toBe(true);
    await expect(materializer.materializeSuccessfulOpenCodeWorkspace({ proposal, workspace: input.workspace, result, checkpointId: "checkpoint_materialize" })).resolves.toBe("sha256:materialized");
    expect(revisionStore.readGovernedActiveRevision()).toBe("sha256:materialized");
    workspace.cleanupWorkspace(input.workspace.workspaceId);
  });

  it("rejects an unauthorized direct launch before journal creation or spawn", async () => {
    const input = makeInput("unauthorized");
    const spawn = vi.fn(() => { throw new Error("Direct spawn must not be reached."); });
    await expect(runner.runGovernedOpenCodeProcess(input, { spawn })).rejects.toThrow(/Owner-provider gateway BLOCKED/);
    expect(spawn).not.toHaveBeenCalled();
    expect(await journal.listActionJournal("owner:1", input.jobId)).toEqual([]);
    expect(fs.existsSync(input.workspace.root)).toBe(false);
  });

  it("fails a safe-boundary request closed before journal, materialization or direct spawn", async () => {
    const input = { ...makeInput("safe-request"), requireContainment: true };
    const spawn = vi.fn(() => { throw new Error("Direct spawn must not be reached."); });
    await expect(runner.runGovernedOpenCodeProcess(input, { ...directExecution, spawn })).rejects.toThrow(/Owner-provider gateway BLOCKED/);
    expect(spawn).not.toHaveBeenCalled();
    expect(await journal.listActionJournal("owner:1", input.jobId)).toEqual([]);
    expect(fs.existsSync(input.workspace.root)).toBe(false);
  });

  it("does not mistake an enforced provider probe for an actually contained direct spawn", async () => {
    const input = { ...makeInput("probe-only"), requireContainment: true };
    const spawn = vi.fn(() => { throw new Error("Direct spawn must not be reached."); });
    await expect(runner.runGovernedOpenCodeProcess(input, {
      spawn,
      resolveExecutionProvider: async () => ({ ...authorizedDirectFixture(), boundary: {
        status: "enforced", provider: "windows-appcontainer-job", mechanism: "synthetic-verified-probe",
        providerEgress: "broker-required", childProcessCoverage: "verified", filesystemIsolation: "verified",
      } }),
    })).rejects.toThrow(/no actual provider-backed OpenCode gateway\/launch/);
    expect(spawn).not.toHaveBeenCalled();
    expect(await journal.listActionJournal("owner:1", input.jobId)).toEqual([]);
    expect(fs.existsSync(input.workspace.root)).toBe(false);
  });

  it("preserves owner-authorized direct convenience mode only as explicit uncontained evidence", async () => {
    const child = new FakeChild();
    const input = makeInput("uncontained-evidence");
    const promise = runner.runGovernedOpenCodeProcess(input, { ...directExecution, spawn: () => child as never });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.emit("close", 0, null);
    const result = await promise;
    expect(result.status).toBe("succeeded");
    expect(result.executionBoundary).toMatchObject({
      status: "authorized-unsafe", provider: "unsafe-host", childProcessCoverage: "not-verified", filesystemIsolation: "not-verified",
      reason: expect.stringContaining("UNCONTAINED HOST MODE"),
    });
    const rows = await journal.listActionJournal("owner:1", input.jobId);
    expect(rows[0].status).toBe("succeeded");
    expect(rows[0].evidence).toContain('"containmentAccepted":false');
    expect(rows[0].evidence).toContain("UNCONTAINED HOST MODE");
    expect(rows[0].evidence).not.toContain("containmentAccepted\":true");
  });
});
