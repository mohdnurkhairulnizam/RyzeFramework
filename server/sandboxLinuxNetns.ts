import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import type { SandboxRunRequest, SandboxRunResult, VerifiedSandboxProvider } from "./sandboxBoundary";

/**
 * Linux verified sandbox provider.
 *
 * Layer 1 - network: unprivileged user + network + PID namespaces
 * (`unshare --user --map-root-user --net --pid --fork --kill-child`). The
 * network namespace has no interfaces configured, so every TCP/UDP/DNS
 * operation, including those of descendant processes (which share the
 * namespace), fails. `--kill-child` terminates the entire tree on cancellation.
 *
 * Layer 2 - filesystem: a Landlock ruleset applied by
 * scripts/sandbox/linux-landlock-exec.py before exec. Only explicitly granted
 * read-only roots (read+execute) and writable roots (read/write) plus a minimal
 * runtime surface are accessible; everything else, including home directories,
 * SSH keys and /tmp outside the granted roots, is denied by the kernel for the
 * process and all descendants.
 *
 * This is the Linux evidence/development boundary. The Windows target uses the
 * AppContainer + Job Object launcher.
 */

const MECHANISM = "linux-userns-netns-pidns-kill-child+landlock-fs-v2";

function helperPath() {
  return path.resolve(process.cwd(), "scripts", "sandbox", "linux-landlock-exec.py");
}

export function linuxSandboxLauncherDigest() {
  const helper = fs.readFileSync(helperPath());
  return crypto.createHash("sha256").update(MECHANISM).update(helper).digest("hex");
}

function available(): boolean {
  if (process.platform !== "linux") return false;
  try {
    execFileSync("unshare", ["--user", "--map-root-user", "--net", "--pid", "--fork", "--kill-child", "--", "true"], { timeout: 10_000, stdio: "ignore" });
    execFileSync(process.env.RYZE_SANDBOX_PYTHON ?? "python3", [helperPath(), "--", "true"], { timeout: 10_000, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function createLinuxNetnsSandboxProvider(): VerifiedSandboxProvider | null {
  if (!available()) return null;
  return {
    id: "linux-netns",
    capabilities: {
      supportsJavaScriptRuntime: true,
      supportsNetworkDeniedProbe: true,
      supportsReadOnlySource: true,
      supportsDedicatedWritableOutput: true,
      supportsCancellation: true,
    },
    mechanism: MECHANISM,
    launcherDigest: linuxSandboxLauncherDigest,
    run: request => runInNetns(request),
  };
}

function bounded(current: string, chunk: Buffer, max: number) {
  if (Buffer.byteLength(current, "utf8") + chunk.length > max) return null;
  return current + chunk.toString("utf8");
}

async function runInNetns(request: SandboxRunRequest): Promise<SandboxRunResult> {
  const writable = request.writablePaths.map(p => path.resolve(p));
  const readOnly = Array.from(new Set(request.readOnlyPaths.map(p => path.resolve(p)).filter(p => !writable.some(w => w === p || w.startsWith(`${p}${path.sep}`)))));
  const maxBytes = Math.min(request.maxOutputBytes ?? 1024 * 1024, 4 * 1024 * 1024);
  const home = writable[0] ?? "/";
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    HOME: home,
    TMPDIR: home,
    RYZE_SANDBOX_RUNTIME_NODE: process.execPath,
    ...request.env,
  };
  const python = process.env.RYZE_SANDBOX_PYTHON ?? "python3";
  const args = ["--user", "--map-root-user", "--net", "--pid", "--fork", "--kill-child", "--", python, helperPath()];
  for (const p of readOnly) args.push("--ro", p);
  for (const p of writable) args.push("--rw", p);
  args.push("--", request.command, ...request.args);
  const started = Date.now();
  return await new Promise<SandboxRunResult>(resolve => {
    let child;
    try {
      child = spawn("unshare", args, { cwd: request.cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    } catch (error) {
      resolve({ status: "launch_failed", exitCode: null, stdout: "", stderr: error instanceof Error ? error.message.slice(0, 200) : "launch failed", durationMs: Date.now() - started, processId: null });
      return;
    }
    let stdout = "";
    let stderr = "";
    let status: SandboxRunResult["status"] | null = null;
    let settled = false;
    const killTree = () => { try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { /* exited */ } };
    const timer = setTimeout(() => { status = "timed_out"; killTree(); }, request.timeoutMs);
    const onAbort = () => { status = "cancelled"; killTree(); };
    if (request.signal?.aborted) onAbort(); else request.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => { const next = bounded(stdout, chunk, maxBytes); if (next === null) { status = "output_limit"; killTree(); } else stdout = next; });
    child.stderr.on("data", (chunk: Buffer) => { const next = bounded(stderr, chunk, maxBytes); if (next === null) { status = "output_limit"; killTree(); } else stderr = next; });
    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
      const finalStatus: SandboxRunResult["status"] = status ?? (code === 0 ? "succeeded" : "failed");
      resolve({ status: finalStatus, exitCode: code, stdout, stderr: signal ? `${stderr}\n[signal ${signal}]` : stderr, durationMs: Date.now() - started, processId: child.pid ?? null });
    });
  });
}
