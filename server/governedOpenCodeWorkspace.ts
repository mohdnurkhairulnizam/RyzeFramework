import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ENV } from "./_core/env";

export const WORKSPACE_PROFILES = {
  inspect: { allowWrite: false, allowExecute: false, allowNetwork: false, maxSeconds: 30, maxBytes: 64 * 1024 },
  research: { allowWrite: false, allowExecute: true, allowNetwork: false, maxSeconds: 60, maxBytes: 128 * 1024 },
  build: { allowWrite: true, allowExecute: true, allowNetwork: false, maxSeconds: 120, maxBytes: 256 * 1024 },
  repair: { allowWrite: true, allowExecute: true, allowNetwork: false, maxSeconds: 180, maxBytes: 256 * 1024 },
} as const;

export type WorkspaceProfile = keyof typeof WORKSPACE_PROFILES;
export type WorkspaceManifest = {
  workspaceId: string;
  jobId: string;
  proposalId: string;
  ownerScope: string;
  profile: WorkspaceProfile;
  root: string;
  sourceSnapshot: string;
  sourceCommit?: string;
  sourceTree?: string;
  sourceManifestSha256?: string;
  allowedPaths: string[];
  deniedPaths: string[];
  limits: typeof WORKSPACE_PROFILES[WorkspaceProfile];
  environment: { names: string[]; valuesOmitted: true };
  createdAt: string;
};

const idPattern = /^[A-Za-z0-9_-]{8,100}$/;
const relativePathPattern = /^(?![A-Za-z]:)(?![\\/])(?!.*(?:^|[\\/])\.\.(?:[\\/]|$))[A-Za-z0-9._/-]{1,240}$/;
const forbiddenNames = new Set([".env", ".git", "node_modules", "secrets", "credentials", "data", "files"]);

type WindowsAclDiagnostic = {
  phase: string;
  path: string;
  args: string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error?: string;
};

function invokeIcacls(target: string, args: string[], diagnostics: WindowsAclDiagnostic[], phase: string) {
  const result = spawnSync("icacls.exe", [target, ...args], { encoding: "utf8", windowsHide: true });
  const entry: WindowsAclDiagnostic = {
    phase,
    path: target,
    args: [target, ...args],
    exitCode: result.status,
    stdout: sanitizeEvidence(result.stdout ?? "", 4096),
    stderr: sanitizeEvidence(result.stderr ?? "", 4096),
    ...(result.error ? { error: sanitizeEvidence(result.error.message, 1024) } : {}),
  };
  diagnostics.push(entry);
  const partialFailure = /failed processing\s+[1-9]\d*\s+files?/i.test(entry.stdout);
  if (result.error || result.status !== 0 || partialFailure || entry.stderr.trim()) {
    throw new Error(`icacls failed during ${phase}.`);
  }
  return entry.stdout;
}

function captureEffectiveAcl(target: string, diagnostics: WindowsAclDiagnostic[], phase: string) {
  return invokeIcacls(target, [], diagnostics, phase);
}

export function assertWorkspaceId(value: string, label = "workspace identifier") {
  if (!idPattern.test(value)) throw new Error(`Invalid ${label}.`);
  return value;
}

export function validateWorkspaceRelativePath(value: string) {
  const normalized = value.replaceAll("\\", "/");
  if (!relativePathPattern.test(normalized)) throw new Error("Workspace path is absolute, traverses a parent, or contains invalid characters.");
  if (normalized.split("/").some(segment => forbiddenNames.has(segment.toLowerCase()))) {
    throw new Error("Workspace path targets a protected directory.");
  }
  return normalized;
}

export function workspaceRoot(workspaceId: string) {
  assertWorkspaceId(workspaceId);
  return path.resolve(ENV.localDataDir, "governed-workspaces", workspaceId);
}

export function createWorkspaceManifest(input: {
  workspaceId: string; jobId: string; proposalId: string; ownerScope: string;
  profile: WorkspaceProfile; sourceSnapshot: string; allowedPaths: string[];
  sourceCommit?: string; sourceTree?: string; sourceManifestSha256?: string;
  environmentNames?: string[];
}): WorkspaceManifest {
  assertWorkspaceId(input.workspaceId);
  assertWorkspaceId(input.jobId, "job identifier");
  assertWorkspaceId(input.proposalId, "proposal identifier");
  if (!/^owner:[0-9]+$/.test(input.ownerScope)) throw new Error("Invalid owner scope.");
  const profile = WORKSPACE_PROFILES[input.profile];
  if (!profile) throw new Error("Unknown workspace profile.");
  const allowedPaths = Array.from(new Set(input.allowedPaths.map(validateWorkspaceRelativePath))).sort();
  if (!allowedPaths.length) throw new Error("At least one bounded workspace path is required.");
  const environment = Array.from(new Set(input.environmentNames ?? [])).filter(name => /^[A-Z][A-Z0-9_]{0,63}$/.test(name)).sort();
  return {
    workspaceId: input.workspaceId, jobId: input.jobId, proposalId: input.proposalId, ownerScope: input.ownerScope,
    profile: input.profile, root: workspaceRoot(input.workspaceId), sourceSnapshot: input.sourceSnapshot,
    sourceCommit: input.sourceCommit, sourceTree: input.sourceTree, sourceManifestSha256: input.sourceManifestSha256,
    allowedPaths, deniedPaths: [".env", ".git", "node_modules", "secrets", "credentials", "data", "files"],
    limits: profile, environment: { names: environment, valuesOmitted: true }, createdAt: new Date().toISOString(),
  };
}

export function materializeWorkspace(manifest: WorkspaceManifest) {
  const root = workspaceRoot(manifest.workspaceId);
  if (path.resolve(manifest.root) !== root) throw new Error("Workspace manifest root does not match the governed workspace root.");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const manifestPath = path.join(root, "workspace-manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, root }, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  if (manifest.profile === "research" && process.platform !== "win32") {
    fs.chmodSync(manifestPath, 0o444);
    fs.chmodSync(root, 0o555);
  }
  return { root, manifestPath };
}

export function cleanupWorkspace(workspaceId: string) {
  const root = workspaceRoot(workspaceId);
  if (root === path.parse(root).root || !root.includes(`${path.sep}governed-workspaces${path.sep}`)) throw new Error("Refusing unsafe workspace cleanup.");
  if (fs.existsSync(root) && process.platform === "win32") {
    try { invokeIcacls(root, ["/reset", "/T", "/C"], [], "cleanup-reset"); } catch { /* best effort before guarded removal */ }
  }
  if (fs.existsSync(root) && process.platform !== "win32") {
    const restorePermissions = (current: string) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const child = path.join(current, entry.name);
        if (entry.isDirectory()) restorePermissions(child);
        else if (entry.isFile()) fs.chmodSync(child, 0o600);
      }
      fs.chmodSync(current, 0o700);
    };
    restorePermissions(root);
    fs.chmodSync(root, 0o700);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

export function applyResearchSecurityBoundary(root: string) {
  const resolved = path.resolve(root);
  if (resolved === path.parse(resolved).root || !resolved.includes(`${path.sep}governed-workspaces${path.sep}`)) throw new Error("Refusing an unsafe researcher workspace security boundary.");
  if (process.platform !== "win32") return { platform: process.platform, enforced: true, mechanism: "filesystem-read-only-mode" } as const;
  let userSid: string;
  try {
    const identity = execFileSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], { encoding: "utf8" });
    const sid = identity.match(/S-\d-\d+(?:-\d+)+/i)?.[0];
    if (!sid) throw new Error("Windows user SID was not returned.");
    userSid = `*${sid}`;
  } catch {
    throw new Error("Windows researcher security boundary requires the current user identity.");
  }
  const diagnostics: WindowsAclDiagnostic[] = [];
  try {
    captureEffectiveAcl(resolved, diagnostics, "before-root-policy");
    invokeIcacls(resolved, ["/inheritance:r", "/grant:r", `${userSid}:(OI)(CI)(RX)`, "/T", "/C"], diagnostics, "root-read-policy");
    captureEffectiveAcl(resolved, diagnostics, "after-root-policy");
    const applyExistingFilePolicies = (current: string) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const child = path.join(current, entry.name);
        if (entry.isDirectory()) applyExistingFilePolicies(child);
        else if (entry.isFile()) {
          captureEffectiveAcl(child, diagnostics, "before-file-policy");
          invokeIcacls(child, ["/grant:r", `${userSid}:(R)`, "/deny", `${userSid}:(WD,AD,WA,WEA,DC,DE)`, "/C"], diagnostics, "file-policy");
          captureEffectiveAcl(child, diagnostics, "after-file-policy");
        }
      }
    };
    applyExistingFilePolicies(resolved);
    const denyDirectoryMutations = (current: string) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (entry.isDirectory()) denyDirectoryMutations(path.join(current, entry.name));
      }
      captureEffectiveAcl(current, diagnostics, "before-directory-policy");
      invokeIcacls(current, ["/deny", `${userSid}:(WD,AD,WA,WEA,DC,DE)`, "/C"], diagnostics, "directory-mutation-policy");
      captureEffectiveAcl(current, diagnostics, "after-directory-policy");
    };
    denyDirectoryMutations(resolved);
    for (const protectedName of [".env"]) {
      const protectedPath = path.join(resolved, protectedName);
      if (fs.existsSync(protectedPath)) {
        captureEffectiveAcl(protectedPath, diagnostics, "before-protected-file-policy");
        invokeIcacls(protectedPath, ["/deny", `${userSid}:(R)`, "/C"], diagnostics, "protected-file-policy");
        captureEffectiveAcl(protectedPath, diagnostics, "after-protected-file-policy");
      }
    }
  } catch {
    throw new Error(`Windows researcher workspace ACL could not be enforced. Diagnostic evidence: ${sanitizeEvidence(JSON.stringify(diagnostics), 32 * 1024)}`);
  }
  return { platform: "win32", enforced: true, mechanism: "windows-icacls-read-execute-deny-write-delete-filesystem-only", diagnostics } as const;
}

const secretPattern = /((?:authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret|credential|confirmation(code)?)\s*[:=]\s*(?:bearer\s+)?|bearer\s+)[^\s,;]+/gi;
export function sanitizeEvidence(value: unknown, maxBytes = 256 * 1024): string {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? null);
  const redacted = text.replace(secretPattern, "$1=[REDACTED]").replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, "[REDACTED_KEY]");
  const bounded = Buffer.byteLength(redacted, "utf8") > maxBytes ? `${redacted.slice(0, Math.max(0, maxBytes - 24))}\n[TRUNCATED]` : redacted;
  return bounded;
}

export function digestEvidence(value: unknown) {
  return crypto.createHash("sha256").update(sanitizeEvidence(value)).digest("hex");
}
