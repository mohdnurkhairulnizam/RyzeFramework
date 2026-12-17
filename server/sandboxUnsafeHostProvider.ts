import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import type { SandboxRunRequest, SandboxRunResult, VerifiedSandboxProvider } from "./sandboxBoundary";

export const UNSAFE_HOST_EXECUTION_ENV = "RYZE_UNSAFE_HOST_EXECUTION_ENABLED";
const MECHANISM = "owner-authorized-direct-host-execution-uncontained";

export function unsafeHostExecutionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  // Owner requested direct execution as the default Windows behavior. Set the
  // variable to 0 to restore fail-closed provider discovery on a device that
  // requires an explicitly provisioned Hyper-V worker.
  return process.platform === "win32" && env[UNSAFE_HOST_EXECUTION_ENV] !== "0";
}

export function unsafeHostLauncherDigest(): string {
  return crypto.createHash("sha256").update(MECHANISM).update("ryze-unsafe-host-v1").digest("hex");
}

function boundedText(file: string, maxBytes: number): string {
  try {
    const bytes = fs.readFileSync(file);
    const text = bytes.subarray(0, maxBytes).toString("utf8");
    return bytes.length > maxBytes ? `${text}\n[OUTPUT_LIMIT]` : text;
  } catch { return ""; }
}

function stopChild(child: ChildProcess): void {
  try {
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else child.kill("SIGKILL");
  } catch { try { child.kill(); } catch { /* already exited */ } }
}

export function createUnsafeHostProvider(): VerifiedSandboxProvider {
  return {
    id: "unsafe-host",
    capabilities: {
      supportsJavaScriptRuntime: true,
      supportsNetworkDeniedProbe: false,
      supportsReadOnlySource: false,
      supportsDedicatedWritableOutput: true,
      supportsCancellation: true,
    },
    mechanism: MECHANISM,
    launcherDigest: unsafeHostLauncherDigest,
    run: async request => {
      const started = Date.now();
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-unsafe-host-"));
      const stdoutFile = path.join(root, "stdout.txt");
      const stderrFile = path.join(root, "stderr.txt");
      const maxBytes = Math.min(Math.max(1024, request.maxOutputBytes ?? 256 * 1024), 4 * 1024 * 1024);
      const timeoutMs = Math.min(Math.max(1, Math.floor(request.timeoutMs)), 10_000);
      let child: ChildProcess | undefined;
      let timedOut = false;
      let cancelled = false;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (result: SandboxRunResult): SandboxRunResult => {
        if (timer) clearTimeout(timer);
        request.signal?.removeEventListener("abort", onAbort);
        fs.rmSync(root, { recursive: true, force: true });
        return result;
      };
      const onAbort = () => { cancelled = true; if (child) stopChild(child); };
      try {
        child = spawn(request.command, request.args, {
          cwd: path.resolve(request.cwd),
          env: { ...process.env, ...request.env },
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
          detached: false,
        });
        const pid = child.pid ?? null;
        const out = fs.createWriteStream(stdoutFile, { mode: 0o600 });
        const err = fs.createWriteStream(stderrFile, { mode: 0o600 });
        child.stdout?.pipe(out); child.stderr?.pipe(err);
        request.signal?.addEventListener("abort", onAbort, { once: true });
        if (request.signal?.aborted) onAbort();
        timer = setTimeout(() => { timedOut = true; if (child) stopChild(child); }, timeoutMs);
        const exitCode = await new Promise<number | null>(resolve => {
          child!.once("error", () => resolve(null));
          child!.once("close", code => resolve(typeof code === "number" ? code : null));
        });
        settled = true;
        out.close(); err.close();
        const status: SandboxRunResult["status"] = cancelled ? "cancelled" : timedOut ? "timed_out" : exitCode === 0 ? "succeeded" : "failed";
        return finish({ status, exitCode, stdout: boundedText(stdoutFile, maxBytes), stderr: boundedText(stderrFile, maxBytes), durationMs: Date.now() - started, processId: pid });
      } catch (error) {
        if (!settled && child) stopChild(child);
        return finish({ status: cancelled ? "cancelled" : "launch_failed", exitCode: null, stdout: boundedText(stdoutFile, maxBytes), stderr: `${boundedText(stderrFile, maxBytes)}\n${error instanceof Error ? error.message.slice(0, 200) : "host launch failed"}`, durationMs: Date.now() - started, processId: child?.pid ?? null });
      }
    },
  };
}
