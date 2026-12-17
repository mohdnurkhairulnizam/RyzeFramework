import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import type { SandboxRunRequest, SandboxRunResult } from "./sandboxBoundary";
import { sha256 } from "./governedExecutableSkillInspection";
import type { HypervVmWorkerProvider, SandboxWorkerIdentity, WorkerTransportRequest, WorkerTransportResult } from "./sandboxWorkerHost";

/**
 * TEST-ONLY fake Hyper-V VM worker provider.
 *
 * It runs the real worker runtime (scripts/sandbox/worker/worker.mjs) as an
 * ordinary local child process against a staged transfer directory, so the
 * worker's own verification and result contract are exercised for real, but
 * NO OS boundary is claimed. This module must never be imported by production
 * discovery (`loadSandboxProvider`) or lifecycle code; a regression test
 * asserts that.
 */
export const FAKE_WORKER_MECHANISM = "test-only-fake-hyperv-vm-worker-transport-unconfined";

export function fakeWorkerIdentity(overrides: Partial<SandboxWorkerIdentity> = {}): SandboxWorkerIdentity {
  const h = (label: string) => crypto.createHash("sha256").update(`fake:${label}`).digest("hex");
  return {
    provider: "windows-hyperv-vm",
    mechanism: FAKE_WORKER_MECHANISM,
    isolationMode: "hyperv-vm",
    vmIdentityDigest: h("vm"),
    imageDigest: h("image"),
    runtimeVersion: process.version.replace(/^v?/, "v"),
    runtimeExecutableDigest: sha256(fs.readFileSync(process.execPath)),
    workerRuntimeDigest: workerRuntimeDigest(),
    launcherDigest: h("launcher"),
    hostCompatibilityMarker: `fake-local-${process.platform}-${process.arch}`,
    networkConfigurationDigest: h("network"),
    ...overrides,
  };
}

export function workerRuntimePath() { return path.resolve(process.cwd(), "scripts", "sandbox", "worker", "worker.mjs"); }
export function workerRuntimeDigest() { return sha256(fs.readFileSync(workerRuntimePath())); }

export function createFakeWorkerProvider(options: { identity?: Partial<SandboxWorkerIdentity> } = {}): HypervVmWorkerProvider {
  const identity = fakeWorkerIdentity(options.identity);
  return {
    id: "windows-hyperv-vm",
    capabilities: { supportsJavaScriptRuntime: true, supportsNetworkDeniedProbe: true, supportsReadOnlySource: true, supportsDedicatedWritableOutput: true, supportsCancellation: true },
    mechanism: identity.mechanism,
    launcherDigest: () => identity.launcherDigest,
    workerIdentity: identity,
    run: (request: SandboxRunRequest) => Promise.resolve(runLocal(request)),
    runWorker: request => runLocalWorker(request),
    // Stubs required by the lifecycle's worker-provider shape. The fake provider never runs the
    // independent boundary probe; tests that need probe evidence synthesize it explicitly.
    prepareProtected: async () => undefined,
    probeTargets: { hostAddress: "192.0.2.1", guestGrantedInputPath: (transferDir: string) => `${transferDir}/bundle/input.json`, guestProtectedPath: "/nonexistent/protected.env", guestOutsidePath: "/nonexistent/outside.txt" },
  };
}

function runLocal(request: SandboxRunRequest): SandboxRunResult {
  const started = Date.now();
  const result = spawnSync(request.command, request.args, { cwd: request.cwd, env: { ...process.env, ...request.env }, encoding: "utf8", timeout: request.timeoutMs, maxBuffer: request.maxOutputBytes ?? 1024 * 1024 });
  return { status: result.status === 0 ? "succeeded" : result.error ? "failed" : "failed", exitCode: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", durationMs: Date.now() - started, processId: null };
}

function runLocalWorker(request: WorkerTransportRequest): Promise<WorkerTransportResult> {
  const started = Date.now();
  return new Promise(resolve => {
    let child;
    try { child = spawn(process.execPath, [workerRuntimePath(), request.transferDir], { stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" }); }
    catch (error) { resolve({ status: "launch_failed", exitCode: null, durationMs: Date.now() - started, guestTransferCleanup: "not-verified", reason: error instanceof Error ? error.message.slice(0, 200) : "launch failed" }); return; }
    let stderr = ""; let forced: "timed_out" | "cancelled" | null = null; let settled = false;
    const kill = () => {
      try { if (request.cancelFile) fs.writeFileSync(request.cancelFile, "cancel\n", { flag: "wx" }); } catch { /* already present */ }
      try { if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); else if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { /* exited */ }
    };
    const timer = setTimeout(() => { forced = "timed_out"; kill(); }, request.timeoutMs + 2000);
    const onAbort = () => { forced = "cancelled"; kill(); };
    if (request.signal?.aborted) onAbort(); else request.signal?.addEventListener("abort", onAbort, { once: true });
    child.stderr?.on("data", (chunk: Buffer) => { if (stderr.length < 4000) stderr += chunk.toString("utf8"); });
    child.once("error", () => { if (!settled) { settled = true; clearTimeout(timer); request.signal?.removeEventListener("abort", onAbort); resolve({ status: "launch_failed", exitCode: null, durationMs: Date.now() - started, guestTransferCleanup: "not-verified", reason: "worker could not start" }); } });
    child.once("close", code => {
      if (settled) return; settled = true; clearTimeout(timer); request.signal?.removeEventListener("abort", onAbort);
      resolve({ status: forced ?? (code === 0 ? "completed" : "blocked"), exitCode: code, durationMs: Date.now() - started, guestTransferCleanup: "verified", ...(code === 0 ? {} : { reason: `worker exited ${code}: ${stderr.slice(0, 200)}` }) });
    });
  });
}
