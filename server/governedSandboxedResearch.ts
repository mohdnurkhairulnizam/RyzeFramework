import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getVerifiedSandboxProvider, inspectSandboxBoundary } from "./sandboxBoundary";
import { ENV } from "./_core/env";

/**
 * Sandboxed research operations (Stage 3 WS6).
 *
 * Every filesystem research action is executed by a fresh helper process inside
 * the verified OS sandbox (AppContainer + Job Object on Windows; user/net/pid
 * namespace + Landlock on Linux). The helper gets:
 *   - read-only access to the researcher snapshot root only,
 *   - a private writable temp directory (for its request/response files),
 *   - no network (AppContainer without capabilities / empty network namespace),
 *   - bounded time and output, and process-tree termination on cancellation.
 * Provider fetches are served by the Ryze egress broker, never by the helper.
 */

export const RESEARCH_HELPER_PATH = () => path.resolve(process.cwd(), "scripts", "sandbox", "research-helper.mjs");

export type ResearchOp =
  | { op: "read_file"; path: string; maxBytes?: number }
  | { op: "list_dir"; path?: string }
  | { op: "grep"; path?: string; pattern: string; regex?: boolean; maxResults?: number }
  | { op: "stat"; path: string };

export type ResearchOpResult = { ok: true; [key: string]: unknown } | { ok: false; error: string };

export type SandboxedResearchOptions = {
  root: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export function sandboxTmpRoot() {
  return path.resolve(ENV.localDataDir, "governed-workspaces", ".sandbox-tmp");
}

export async function inspectSandboxedResearchReadiness() {
  const boundary = await inspectSandboxBoundary();
  return { boundary, ready: boundary.status === "enforced" };
}

/** Runs one bounded research operation inside the verified OS sandbox. Fails closed without one. */
export async function runSandboxedResearchOperation(request: ResearchOp, options: SandboxedResearchOptions): Promise<ResearchOpResult> {
  const root = path.resolve(options.root);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return { ok: false, error: "research-root-missing" };
  const provider = await getVerifiedSandboxProvider();
  if (!provider) return { ok: false, error: "sandbox-unavailable" };
  // The helper is a Node.js program; Node.js (V8) aborts inside Windows AppContainers (verified on the hosted
  // windows-2022 runner: exit 134 in InitializeOncePerProcess). Fail closed until a non-Node helper exists.
  if (process.platform === "win32") return { ok: false, error: "sandbox-runtime-unsupported" };
  const tmpBase = sandboxTmpRoot();
  fs.mkdirSync(tmpBase, { recursive: true, mode: 0o700 });
  const tmp = fs.mkdtempSync(path.join(tmpBase, "research-"));
  try {
    // Copy the helper into the private writable directory so the sandbox needs no
    // read grant for the repository/install directory itself.
    const helperCopy = path.join(tmp, "research-helper.mjs");
    fs.copyFileSync(RESEARCH_HELPER_PATH(), helperCopy);
    fs.chmodSync(helperCopy, 0o400);
    const requestFile = path.join(tmp, "request.json");
    fs.writeFileSync(requestFile, JSON.stringify(request), { mode: 0o600 });
    const nodeDir = path.dirname(fs.realpathSync(process.execPath));
    const result = await provider.run({
      command: process.execPath,
      args: [helperCopy, requestFile],
      cwd: tmp,
      env: { RYZE_RESEARCH_ROOT: root, HOME: tmp, TEMP: tmp, TMP: tmp, TMPDIR: tmp, LANG: "C.UTF-8" },
      readOnlyPaths: [root, nodeDir],
      writablePaths: [tmp],
      timeoutMs: Math.min(Math.max(options.timeoutMs ?? 20_000, 1000), 60_000),
      maxOutputBytes: 512 * 1024,
      signal: options.signal,
    });
    if (result.status === "cancelled") return { ok: false, error: "cancelled" };
    if (result.status === "timed_out") return { ok: false, error: "timed-out" };
    if (result.status !== "succeeded") return { ok: false, error: `sandbox-${result.status}` };
    const lines = result.stdout.trim().split(/\r?\n/);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index];
      if (!line.startsWith("{")) continue;
      try {
        const parsed = JSON.parse(line) as ResearchOpResult;
        if (typeof parsed.ok === "boolean") return parsed;
      } catch { /* keep scanning */ }
    }
    return { ok: false, error: "no-helper-result" };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Digest of the sandbox implementation used for a research run (for journal evidence). */
export async function sandboxedResearchEvidence() {
  const provider = await getVerifiedSandboxProvider();
  if (!provider) return { available: false as const };
  const helper = fs.readFileSync(RESEARCH_HELPER_PATH());
  return { available: true as const, provider: provider.id, mechanism: provider.mechanism, launcherDigest: provider.launcherDigest(), helperDigest: crypto.createHash("sha256").update(helper).digest("hex") };
}
