import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import type { SandboxRunRequest, SandboxRunResult, VerifiedSandboxProvider } from "./sandboxBoundary";

/**
 * Windows verified sandbox provider: AppContainer security capabilities + a
 * Job Object with KILL_ON_JOB_CLOSE, implemented by the PowerShell/C# launcher
 * scripts/sandbox/ryze-sandbox-launcher.ps1. Requires no administrator rights.
 */

const MECHANISM = "windows-appcontainer-security-capabilities+job-object-kill-on-close";
const APP_CONTAINER_PREFIX = "Ryze.Sandbox.Research.";

export function windowsSandboxLauncherPath() {
  return path.resolve(process.cwd(), "scripts", "sandbox", "ryze-sandbox-launcher.ps1");
}

export function windowsSandboxLauncherDigest() {
  const securityFiles = [
    windowsSandboxLauncherPath(),
    path.resolve(process.cwd(), "scripts", "sandbox", "windows-sandbox-probe.ps1"),
    path.resolve(process.cwd(), "scripts", "sandbox", "research-helper.windows.ps1"),
  ];
  const hash = crypto.createHash("sha256").update(MECHANISM).update(APP_CONTAINER_PREFIX);
  const bundlePath = path.resolve(process.cwd(), "dist", "index.js");
  if (fs.existsSync(bundlePath)) {
    // Production Windows builds bundle the provider and boundary modules.
    hash.update(fs.readFileSync(bundlePath));
  } else {
    // Source-mode tests hash each security-sensitive module explicitly.
    hash.update(fs.readFileSync(new URL(import.meta.url)));
    hash.update(fs.readFileSync(new URL("sandboxBoundary.ts", import.meta.url)));
    hash.update(fs.readFileSync(new URL("governedSandboxedResearch.ts", import.meta.url)));
  }
  for (const file of securityFiles) hash.update(fs.readFileSync(file));
  return hash.digest("hex");
}

function powershell() {
  return path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function launcherAvailable(): boolean {
  if (process.platform !== "win32") return false;
  try {
    if (!fs.existsSync(powershell()) || !fs.existsSync(windowsSandboxLauncherPath())) return false;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-sandbox-check-"));
    try {
      const requestFile = path.join(dir, "request.json");
      fs.writeFileSync(requestFile, JSON.stringify({
        command: powershell(), args: ["-NoProfile", "-NonInteractive", "-Command", "exit 0"], cwd: dir,
        env: {}, readOnlyPaths: [], writablePaths: [dir], timeoutMs: 30_000,
        stdoutFile: path.join(dir, "out.txt"), stderrFile: path.join(dir, "err.txt"), appContainerName: `${APP_CONTAINER_PREFIX}${crypto.randomBytes(16).toString("hex")}`,
      }));
      const result = spawnSync(powershell(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", windowsSandboxLauncherPath(), "-RequestFile", requestFile], { encoding: "utf8", timeout: 60_000, windowsHide: true });
      return /"ok":"true"/.test(result.stdout ?? "");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    return false;
  }
}

export function createWindowsSandboxProvider(): VerifiedSandboxProvider | null {
  if (!launcherAvailable()) return null;
  return {
    id: "windows-appcontainer-job",
    // AppContainer remains valid for helper-boundary operations, but Node.js
    // startup is not verified and therefore it cannot run governed JavaScript.
    capabilities: {
      supportsJavaScriptRuntime: false,
      supportsNetworkDeniedProbe: false,
      supportsReadOnlySource: true,
      supportsDedicatedWritableOutput: true,
      supportsCancellation: true,
    },
    mechanism: MECHANISM,
    launcherDigest: windowsSandboxLauncherDigest,
    run: request => runInWindowsSandbox(request),
  };
}

type LauncherResult = { ok?: string; exitCode?: string; timedOut?: string; pid?: string; appContainerSid?: string; error?: string };

async function runInWindowsSandbox(request: SandboxRunRequest): Promise<SandboxRunResult> {
  const started = Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-sandbox-run-"));
  const stdoutFile = path.join(dir, "stdout.txt");
  const stderrFile = path.join(dir, "stderr.txt");
  const requestFile = path.join(dir, "request.json");
  const cleanupRequestFile = path.join(dir, "cleanup.json");
  const appContainerName = APP_CONTAINER_PREFIX + crypto.randomBytes(16).toString("hex");
  const readOnlyPaths = request.readOnlyPaths.map(p => path.resolve(p));
  const writablePaths = request.writablePaths.map(p => path.resolve(p));
  const cleanupProfile = (): { ok: boolean; sandboxIdentity?: string } => {
    try {
      fs.writeFileSync(cleanupRequestFile, JSON.stringify({ cleanupOnly: true, appContainerName, readOnlyPaths, writablePaths, stdoutFile, stderrFile }), { mode: 0o600 });
      const cleanup = spawnSync(powershell(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", windowsSandboxLauncherPath(), "-RequestFile", cleanupRequestFile], { encoding: "utf8", timeout: 60_000, windowsHide: true });
      const match = (cleanup.stdout ?? "").match(/RYZE_SANDBOX_CLEANUP:(\{.*\})/);
      const payload = match ? JSON.parse(match[1]) as { ok?: string; appContainerSid?: string } : undefined;
      return { ok: cleanup.status === 0 && payload?.ok === "true", sandboxIdentity: payload?.appContainerSid };
    } catch { return { ok: false }; }
  };
  const maxBytes = Math.min(request.maxOutputBytes ?? 1024 * 1024, 4 * 1024 * 1024);
  fs.writeFileSync(requestFile, JSON.stringify({
    command: request.command,
    args: request.args,
    cwd: path.resolve(request.cwd),
    env: withWindowsBaselineEnv(request.env, path.resolve(request.writablePaths[0] ?? path.resolve(request.cwd))),
    readOnlyPaths,
    writablePaths,
    timeoutMs: Math.min(Math.max(1, Math.floor(request.timeoutMs)), 1_800_000),
    stdoutFile,
    stderrFile,
    // A unique AppContainer SID per invocation prevents ACL grants from one
    // workspace/run from accumulating into a shared identity for later runs.
    appContainerName,
    maxProcesses: 64,
  }), { mode: 0o600 });
  const read = (file: string) => {
    try {
      const bytes = fs.readFileSync(file);
      const text = bytes.subarray(0, maxBytes).toString("utf8");
      return bytes.length > maxBytes ? `${text}\n[OUTPUT_LIMIT]` : text;
    } catch { return ""; }
  };
  return await new Promise<SandboxRunResult>(resolve => {
    let child;
    try {
      child = spawn(powershell(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", windowsSandboxLauncherPath(), "-RequestFile", requestFile], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    } catch (error) {
      const cleanup = cleanupProfile();
      fs.rmSync(dir, { recursive: true, force: true });
      const detail = error instanceof Error ? error.message.slice(0, 200) : "launch failed";
      resolve({ status: "launch_failed", exitCode: null, stdout: "", stderr: detail + (cleanup.ok ? "" : " AppContainer cleanup could not be verified."), durationMs: Date.now() - started, processId: null, sandboxIdentity: cleanup.sandboxIdentity });
      return;
    }
    let launcherStdout = "";
    let status: SandboxRunResult["status"] | null = null;
    let settled = false;
    const kill = () => { try { child.kill(); } catch { /* exited */ } };
    // The launcher enforces the timeout itself; this is a safety net. Killing the
    // launcher closes the job handle, so KILL_ON_JOB_CLOSE terminates every child.
    const timer = setTimeout(() => { status = "timed_out"; kill(); }, Math.max(request.timeoutMs, 1) + 90_000);
    const onAbort = () => { status = "cancelled"; kill(); };
    if (request.signal?.aborted) onAbort(); else request.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => { if (launcherStdout.length < 64_000) launcherStdout += chunk.toString("utf8"); });
    child.once("error", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        request.signal?.removeEventListener("abort", onAbort);
        const cleanup = cleanupProfile();
        fs.rmSync(dir, { recursive: true, force: true });
        const detail = cleanup.ok ? "Sandbox launcher could not start." : "Sandbox launcher could not start; AppContainer cleanup could not be verified.";
        resolve({ status: "launch_failed", exitCode: null, stdout: "", stderr: detail, durationMs: Date.now() - started, processId: null, sandboxIdentity: cleanup.sandboxIdentity });
      }
    });
    child.once("close", code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
      const stdout = read(stdoutFile);
      const stderr = read(stderrFile);
      const match = launcherStdout.match(/RYZE_SANDBOX_RESULT:(\{.*\})/);
      let launcher: LauncherResult | undefined;
      try { launcher = match ? JSON.parse(match[1]) as LauncherResult : undefined; } catch { launcher = undefined; }
      if (!launcher || launcher.ok !== "true") {
        const cleanup = cleanupProfile();
        fs.rmSync(dir, { recursive: true, force: true });
        const detail = launcher?.error ?? ("launcher exited " + code);
        const cleanupDetail = cleanup.ok ? "" : "\n[sandbox] AppContainer ACL/profile cleanup could not be verified.";
        resolve({ status: status ?? "launch_failed", exitCode: null, stdout, stderr: (stderr + "\n[sandbox] " + detail + cleanupDetail).slice(0, maxBytes), durationMs: Date.now() - started, processId: null, sandboxIdentity: cleanup.sandboxIdentity });
        return;
      }
      fs.rmSync(dir, { recursive: true, force: true });
      const childExit = Number.parseInt(launcher.exitCode ?? "-1", 10);
      const finalStatus: SandboxRunResult["status"] = status === "cancelled" ? "cancelled" : launcher.timedOut === "true" ? "timed_out" : childExit === 0 ? "succeeded" : "failed";
      resolve({ status: finalStatus, exitCode: Number.isFinite(childExit) ? childExit : null, stdout, stderr, durationMs: Date.now() - started, processId: launcher.pid ? Number.parseInt(launcher.pid, 10) : null, sandboxIdentity: launcher.appContainerSid });
    });
  });
}

/** AppContainer launches require non-secret Windows profile variables; point them at the sandbox-private root. */
export function withWindowsBaselineEnv(env: Record<string, string | undefined>, sandboxRoot: string): Record<string, string> {
  const systemRoot = env.SystemRoot ?? process.env.SystemRoot ?? "C:\\Windows";
  const base: Record<string, string> = {
    SystemRoot: systemRoot,
    SystemDrive: env.SystemDrive ?? process.env.SystemDrive ?? "C:",
    ComSpec: env.ComSpec ?? `${systemRoot}\\System32\\cmd.exe`,
    PATH: env.PATH ?? `${systemRoot}\\System32;${systemRoot}`,
    TEMP: sandboxRoot, TMP: sandboxRoot, LOCALAPPDATA: sandboxRoot, USERPROFILE: sandboxRoot, APPDATA: sandboxRoot,
    ProgramData: env.ProgramData ?? process.env.ProgramData ?? "C:\\ProgramData",
  };
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) if (value !== undefined) merged[key] = value;
  for (const [key, value] of Object.entries(env)) if (value !== undefined) merged[key] = value;
  return merged;
}
