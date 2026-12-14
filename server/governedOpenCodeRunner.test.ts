import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-governed-runner-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "runner-owner");
const db = await import("./db");
const runner = await import("./governedOpenCodeRunner");
const workspace = await import("./governedOpenCodeWorkspace");
const journal = await import("./governedActionJournal");

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  pid = 1234;
  killed: string[] = [];
  kill(signal?: NodeJS.Signals) { this.killed.push(signal ?? "SIGTERM"); setImmediate(() => this.emit("close", null, signal ?? "SIGTERM")); return true; }
}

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
    const promise = runner.runGovernedOpenCodeProcess(makeInput("success"), { command: "fake-opencode", spawn: (command, args) => { calls.push([command, ...args]); return child as never; } });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.stdout.emit("data", "safe-result");
    child.emit("close", 0, null);
    const result = await promise;
    expect(result.status).toBe("succeeded");
    expect(calls[0]).toEqual(["fake-opencode", "run", "--format", "json", "Inspect the bounded workspace."]);
    expect(result.stderr).toBe("");
  });

  it("cancels and kills a running process", async () => {
    const child = new FakeChild();
    const controller = new AbortController();
    const promise = runner.runGovernedOpenCodeProcess(makeInput("cancel", controller.signal), { spawn: () => child as never });
    await new Promise(resolve => setTimeout(resolve, 20));
    controller.abort();
    const result = await promise;
    expect(result.status).toBe("cancelled");
    expect(child.killed.length).toBeGreaterThan(0);
  });

  it("stops output beyond the profile limit", async () => {
    const child = new FakeChild();
    const input = makeInput("output");
    (input.workspace as { limits: typeof input.workspace.limits }).limits = { ...input.workspace.limits, maxBytes: 16 };
    const promise = runner.runGovernedOpenCodeProcess(input, { spawn: () => child as never });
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
    const result = await runner.runGovernedOpenCodeProcess(input, { spawn: () => child as never });
    expect(result.status).toBe("timed_out");
    expect(child.killed.length).toBeGreaterThan(0);
  });

  it("records unexpected OpenCode termination as a bounded failed execution", async () => {
    const child = new FakeChild();
    const input = makeInput("signal");
    const promise = runner.runGovernedOpenCodeProcess(input, { spawn: () => child as never });
    await new Promise(resolve => setTimeout(resolve, 20));
    child.emit("close", null, "SIGKILL");
    const result = await promise;
    expect(result).toMatchObject({ status: "failed", exitCode: null, signal: "SIGKILL" });
    const rows = await journal.listActionJournal("owner:1", input.jobId);
    expect(rows[0]).toMatchObject({ status: "failed", failureCategory: "process" });
    expect(rows[0].evidence).not.toContain("SIGKILL");
  });
});
