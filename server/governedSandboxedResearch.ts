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
export const WINDOWS_RESEARCH_HELPER_PATH = () => path.resolve(process.cwd(), "scripts", "sandbox", "research-helper.windows.ps1");

function windowsPowerShellPath() {
  return path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function encodeHelperInput(value: string | undefined) {
  return Buffer.from(value ?? "", "utf8").toString("base64");
}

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
  let root: string;
  try {
    // Canonicalize before granting AppContainer access so a junction/symlink
    // in an ancestor path cannot silently widen the read-only snapshot root.
    root = fs.realpathSync(options.root);
    if (!fs.statSync(root).isDirectory()) return { ok: false, error: "research-root-missing" };
  } catch {
    return { ok: false, error: "research-root-missing" };
  }
  const provider = await getVerifiedSandboxProvider();
  if (!provider) return { ok: false, error: "sandbox-unavailable" };
  const tmpBase = sandboxTmpRoot();
  fs.mkdirSync(tmpBase, { recursive: true, mode: 0o700 });
  const tmp = fs.mkdtempSync(path.join(tmpBase, "research-"));
  const helperRoot = process.platform === "win32" ? fs.mkdtempSync(path.join(tmpBase, "research-helper-")) : tmp;
  try {
    const windows = process.platform === "win32";
    const helperCopy = path.join(helperRoot, windows ? "research-helper.ps1" : "research-helper.mjs");
    fs.copyFileSync(windows ? WINDOWS_RESEARCH_HELPER_PATH() : RESEARCH_HELPER_PATH(), helperCopy);
    if (!windows) fs.chmodSync(helperCopy, 0o400);
    let command = process.execPath;
    let args = [helperCopy];
    const env: Record<string, string> = {
      RYZE_RESEARCH_ROOT: root,
      HOME: tmp,
      TEMP: tmp,
      TMP: tmp,
      TMPDIR: tmp,
      LANG: "C.UTF-8",
    };
    let readOnlyPaths = [root, path.dirname(fs.realpathSync(process.execPath))];
    if (windows) {
      command = windowsPowerShellPath();
      args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helperCopy];
      env.RYZE_RESEARCH_OP = request.op;
      env.RYZE_RESEARCH_PATH_B64 = encodeHelperInput(request.path ?? (request.op === "list_dir" || request.op === "grep" ? "." : ""));
      env.RYZE_RESEARCH_PATTERN_B64 = encodeHelperInput(request.op === "grep" ? request.pattern : "");
      env.RYZE_RESEARCH_REGEX = request.op === "grep" && request.regex === true ? "true" : "false";
      env.RYZE_RESEARCH_MAX_BYTES = String(request.op === "read_file" ? request.maxBytes ?? 32768 : 32768);
      env.RYZE_RESEARCH_MAX_RESULTS = String(request.op === "grep" ? request.maxResults ?? 40 : 40);
      readOnlyPaths = [root, helperRoot];
    } else {
      const requestFile = path.join(tmp, "request.json");
      fs.writeFileSync(requestFile, JSON.stringify(request), { mode: 0o600 });
      args = [helperCopy, requestFile];
    }
    const result = await provider.run({
      command,
      args,
      cwd: tmp,
      env,
      readOnlyPaths,
      writablePaths: [tmp],
      timeoutMs: Math.min(Math.max(options.timeoutMs ?? 20_000, 1000), 60_000),
      maxOutputBytes: 512 * 1024,
      signal: options.signal,
    });
    if (result.status === "cancelled") return { ok: false, error: "cancelled" };
    if (result.status === "timed_out") return { ok: false, error: "timed-out" };
    if (result.status !== "succeeded") {
      const diagnostic = result.stderr.split(/\r?\n/).map(line => line.trim()).find(Boolean)?.slice(0, 180);
      return { ok: false, error: diagnostic ? `sandbox-${result.status}: ${diagnostic}` : `sandbox-${result.status}` };
    }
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
    if (helperRoot !== tmp) fs.rmSync(helperRoot, { recursive: true, force: true });
  }
}

/** Digest of the sandbox implementation used for a research run (for journal evidence). */
export async function sandboxedResearchEvidence() {
  const provider = await getVerifiedSandboxProvider();
  if (!provider) return { available: false as const };
  const helperPath = process.platform === "win32" ? WINDOWS_RESEARCH_HELPER_PATH() : RESEARCH_HELPER_PATH();
  const helper = fs.readFileSync(helperPath);
  return { available: true as const, provider: provider.id, mechanism: provider.mechanism, launcherDigest: provider.launcherDigest(), helperDigest: crypto.createHash("sha256").update(helper).digest("hex") };
}
