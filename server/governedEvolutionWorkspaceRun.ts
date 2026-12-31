import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createWorkspaceManifest, cleanupWorkspace, materializeWorkspace, validateWorkspaceRelativePath, type WorkspaceProfile } from "./governedOpenCodeWorkspace";
import { runGovernedOpenCodeProcess, type GovernedProcessResult } from "./governedOpenCodeRunner";
import { inspectConfiguredApprovedGitSnapshot, materializeApprovedGitSnapshot, type ApprovedSourceSnapshot } from "./governedSourceSnapshot";
import { resolveConfiguredGovernedSource } from "./governedSourceConfig";
import { buildExactSelfEvolutionProposal, type ExactSelfEvolutionProposal } from "./governedSelfEvolution";
import { runBoundedGovernedRetry, type GovernedRetryMethod, type GovernedRetryResult } from "./governedRetryCoordinator";
import type { EvidenceFile, EvidenceReport } from "./governedEvidenceCollector";
import type { RetryOutcome } from "./governedSelfEvolution";

/**
 * WP-11: convert a governed OpenCode workspace result into an *exact*
 * self-evolution proposal (diff, evidence, scope, limits, rollback plan, hash).
 *
 * WP-14: bounded repair. If the first OpenCode method fails, a materially
 * different already-approved method (a repair prompt) may be tried while the
 * original attempt/time/recovery budget remains. No scope, provider, path, or
 * delivery target can change during repair.
 */
const MAX_GOAL_CHARS = 1000;
const MAX_PATHS = 3;
const MAX_CHANGED_FILES = 32;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_DIFF_BYTES = 256 * 1024;
const MAX_DIFF_FILE_BYTES = 48 * 1024;
const secretLike = /(api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret|credential|authorization|bearer)\s*[:=]/i;
const internalNames = new Set(["workspace-manifest.json", "source-manifest.json", "checkpoint.json"]);

export const EVOLUTION_METHODS = {
  primary: "opencode.run.fixed-json-v1",
  repair: "opencode.run.repair-v1",
} as const;

export type EvolutionRunDependencies = {
  run?: typeof runGovernedOpenCodeProcess;
  snapshot?: (snapshotId: string) => ApprovedSourceSnapshot;
};

export type EvolutionRunInput = {
  userId: number;
  goal: string;
  allowedPaths: string[];
  deliveryTarget: string;
  taskId?: string;
  profile?: Extract<WorkspaceProfile, "build" | "repair">;
  maxAttempts?: number;
  timeLimitSeconds?: number;
  recoveryLimit?: number;
  signal?: AbortSignal;
};

export type EvolutionRunResult =
  | { status: "proposal_ready"; proposalId: string; proposalHash: string; proposal: ExactSelfEvolutionProposal; attempts: number; history: RetryOutcome[]; changedFiles: string[]; recordId: string }
  | { status: "stopped"; stopReason: string; attempts: number; history: RetryOutcome[]; detail: string };

function sha256(bytes: Buffer | string) { return crypto.createHash("sha256").update(bytes).digest("hex"); }

function stableId(prefix: string, value: string) {
  return `${prefix}_${sha256(value).slice(0, 24)}`;
}

export function validateEvolutionGoal(goal: string) {
  const trimmed = goal.trim();
  if (trimmed.length < 3 || trimmed.length > MAX_GOAL_CHARS) throw new Error("The goal must contain 3-1000 characters.");
  if (secretLike.test(trimmed)) throw new Error("The goal appears to contain a credential or secret.");
  return trimmed;
}

export function validateEvolutionPaths(paths: string[]) {
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > MAX_PATHS) throw new Error(`Declare between 1 and ${MAX_PATHS} allowed paths.`);
  return Array.from(new Set(paths.map(validateWorkspaceRelativePath))).sort();
}

function walk(root: string, relative: string, out: string[]) {
  const absolute = path.resolve(root, relative);
  if (!absolute.startsWith(path.resolve(root) + path.sep)) return;
  let stat: fs.Stats;
  try { stat = fs.lstatSync(absolute); } catch { return; }
  if (stat.isSymbolicLink()) throw new Error("Symbolic links are not accepted in a governed workspace.");
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(absolute).sort()) {
      if (entry === "node_modules" || entry === ".git") continue;
      walk(root, path.join(relative, entry), out);
    }
  } else if (stat.isFile()) {
    out.push(relative.split(path.sep).join("/"));
  }
}

export function computeWorkspaceChanges(root: string, allowedPaths: string[], baselineFiles: Array<{ path: string; sha256: string }>) {
  const files: string[] = [];
  for (const allowed of allowedPaths) walk(root, allowed, files);
  const baseline = new Map(baselineFiles.map(file => [file.path, file.sha256]));
  const changed: EvidenceFile[] = [];
  const deletions: string[] = [];
  for (const relative of files) {
    const name = relative.split("/").pop() ?? relative;
    if (internalNames.has(name)) continue;
    const bytes = fs.readFileSync(path.resolve(root, relative));
    if (bytes.length > MAX_FILE_BYTES) throw new Error("A candidate file exceeds the governed size limit.");
    const digest = sha256(bytes);
    const prior = baseline.get(relative);
    if (prior === digest) continue;
    changed.push({ path: relative, change: prior ? "modified" : "added", bytes: bytes.length, digest });
  }
  for (const allowed of allowedPaths) {
    for (const relative of Array.from(baseline.keys())) {
      if (relative === allowed || relative.startsWith(`${allowed}/`)) {
        if (!files.includes(relative)) deletions.push(relative);
      }
    }
  }
  return { changed: changed.sort((a, b) => a.path.localeCompare(b.path)), deletions: deletions.sort() };
}

/** Bounded, human-reviewable line diff (common prefix/suffix trim + changed middle). */
export function buildExactDiff(snapshot: ApprovedSourceSnapshot, root: string, changed: EvidenceFile[]) {
  const parts: string[] = [];
  let total = 0;
  for (const file of changed) {
    const next = fs.readFileSync(path.resolve(root, file.path));
    let previous: Buffer = Buffer.alloc(0);
    try { previous = execFileSync("git", ["-C", snapshot.repositoryRoot, "show", `${snapshot.commit}:${file.path}`], { stdio: ["ignore", "pipe", "pipe"] }); } catch { previous = Buffer.alloc(0); }
    const chunk = renderFileDiff(file.path, file.change, previous, next);
    if (total + chunk.length > MAX_DIFF_BYTES) { parts.push("[TRUNCATED: diff size limit reached]"); break; }
    total += chunk.length;
    parts.push(chunk);
  }
  return parts.join("\n");
}

function renderFileDiff(relative: string, change: EvidenceFile["change"], previous: Buffer, next: Buffer) {
  const header = `--- ${change === "added" ? "/dev/null" : `a/${relative}`}\n+++ b/${relative}\n`;
  const before = previous.toString("utf8");
  const after = next.toString("utf8");
  if (previous.length + next.length > MAX_DIFF_FILE_BYTES || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(after.slice(0, 4096))) {
    return `${header}[binary or large file: ${previous.length} bytes -> ${next.length} bytes, sha256 ${sha256(previous).slice(0, 12)} -> ${sha256(next).slice(0, 12)}]`;
  }
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }
  const removed = a.slice(start, endA + 1).slice(0, 200).map(line => `-${line}`);
  const added = b.slice(start, endB + 1).slice(0, 200).map(line => `+${line}`);
  return `${header}@@ -${start + 1},${endA - start + 1} +${start + 1},${endB - start + 1} @@\n${[...removed, ...added].join("\n")}`;
}

function failureCategoryFor(result: GovernedProcessResult): RetryOutcome["failureCategory"] {
  if (result.status === "timed_out") return "timeout";
  if (result.status === "output_limit") return "policy";
  if (result.status === "cancelled") return "process";
  return "process";
}

/**
 * Full WP-11 entry point: runs the governed workspace, then persists the exact
 * proposal as a `tested` self-modification proposal that can be approved with
 * the Settings master code.
 */
export async function runGovernedEvolutionProposal(input: EvolutionRunInput & { taskId?: string }, dependencies: EvolutionRunDependencies = {}) {
  const { createExactSelfEvolutionProposal } = await import("./selfModification");
  const { resolveConfiguredGovernedSource: resolve } = await import("./governedSourceConfig");
  const goal = validateEvolutionGoal(input.goal);
  const allowedPaths = validateEvolutionPaths(input.allowedPaths);
  resolve({});
  const configured = resolve({});
  const ownerScope = `owner:${input.userId}`;
  const profile = input.profile ?? "build";
  const key = sha256(JSON.stringify({ ownerScope, goal, allowedPaths, configured: configured.commit, profile }));
  const jobId = stableId("job", key);
  const proposalId = stableId("evo", key);
  const workspaceId = stableId("ws", key);
  const budget = { maxAttempts: Math.min(Math.max(input.maxAttempts ?? 2, 1), 3), maxRecoveryAttempts: Math.min(Math.max(input.recoveryLimit ?? 1, 1), 2), attempted: 0, recoveries: 0 };
  const timeLimitSeconds = Math.min(Math.max(input.timeLimitSeconds ?? 180, 10), 600);
  const snapshot = (dependencies.snapshot ?? (id => inspectConfiguredApprovedGitSnapshot({ snapshotId: id })))(stableId("snapshot", proposalId));
  const baselineFiles = snapshot.files.map(file => ({ path: file.path, sha256: file.sha256 }));
  let lastDetail = "no_attempt";
  let exact: ExactSelfEvolutionProposal | null = null;
  const totalDeadline = Date.now() + timeLimitSeconds * 1000;

  const makeMethod = (methodKey: string, prompt: string): GovernedRetryMethod => ({
    methodKey,
    execute: async ({ attempt, signal }) => {
      const remainingMs = Math.max(0, totalDeadline - Date.now());
      if (input.signal?.aborted || signal?.aborted || remainingMs <= 0) return { status: "interrupted" as const, failureCategory: input.signal?.aborted || signal?.aborted ? "process" as const : "timeout" as const };
      const manifest = createWorkspaceManifest({ workspaceId, jobId, proposalId, ownerScope, profile, sourceSnapshot: snapshot.commit, allowedPaths });
      const workspace = { ...manifest, limits: { ...manifest.limits, maxSeconds: Math.max(1, Math.min(manifest.limits.maxSeconds, Math.ceil(remainingMs / 1000))) } } as typeof manifest;
      cleanupWorkspace(workspaceId);
      materializeWorkspace(workspace);
      materializeApprovedGitSnapshot({ snapshot, workspaceRoot: workspace.root, allowedPaths });
      try {
        const result = await (dependencies.run ?? runGovernedOpenCodeProcess)({ jobId, proposalId, ownerScope, workspace, prompt, sequence: attempt, retryOrdinal: attempt - 1, retainWorkspaceOnSuccess: true, signal });
        if (result.status !== "succeeded" || result.workspaceRetained !== true) {
          lastDetail = `OpenCode ${result.status}`;
          return { status: result.status === "cancelled" || result.status === "timed_out" ? "interrupted" as const : "failed" as const, failureCategory: failureCategoryFor(result) };
        }
        const changes = computeWorkspaceChanges(workspace.root, allowedPaths, baselineFiles);
        if (changes.deletions.length) { lastDetail = "The candidate deletes governed files; deletion requires a separate proposal."; return { status: "failed" as const, failureCategory: "policy" as const }; }
        if (!changes.changed.length) { lastDetail = "OpenCode completed but produced no changed file inside the approved paths."; return { status: "failed" as const, failureCategory: "test" as const }; }
        if (changes.changed.length > MAX_CHANGED_FILES) { lastDetail = "The candidate changes too many files."; return { status: "failed" as const, failureCategory: "policy" as const }; }
        const failedReports = (result.evidenceSummary?.reports ?? []).filter(report => report.status === "failed");
        if (failedReports.length) { lastDetail = `OpenCode reported a failed ${failedReports[0]!.kind}.`; return { status: "failed" as const, failureCategory: "test" as const }; }
        const exactDiff = buildExactDiff(snapshot, workspace.root, changes.changed);
        const workspaceRevision = `candidate-${sha256(JSON.stringify(changes.changed)).slice(0, 24)}`;
        const reports: EvidenceReport[] = (result.evidenceSummary?.reports ?? []).map(report => ({ kind: report.kind, name: report.name, status: report.status, command: report.command.slice(0, 200), summary: report.summary.slice(0, 300), durationMs: report.durationMs }));
        exact = buildExactSelfEvolutionProposal({
          proposalId, ownerScope, goal, baselineRevision: snapshot.commit, workspaceRevision, allowedPaths, methodKey,
          providerBoundary: "local-fixed-opencode-gateway", deliveryTarget: input.deliveryTarget,
          evidence: { jobId, proposalId, ownerScope, baselineRevision: snapshot.commit, workspaceRevision, exactDiff, changedFiles: changes.changed, reports, artifacts: [] },
          maxAttempts: budget.maxAttempts, timeLimitSeconds, recoveryLimit: budget.maxRecoveryAttempts,
        });
        return { status: "succeeded" as const, resultDigest: exact.proposalHash };
      } catch (error) {
        lastDetail = error instanceof Error ? error.message : "OpenCode could not start";
        return { status: "failed" as const, failureCategory: "process" as const };
      } finally {
        cleanupWorkspace(workspaceId);
      }
    },
  });

  const retry = await runBoundedGovernedRetry({
    budget,
    timeLimitSeconds,
    signal: input.signal,
    methods: [
      makeMethod(EVOLUTION_METHODS.primary, goal),
      makeMethod(EVOLUTION_METHODS.repair, `The previous governed OpenCode attempt did not produce a valid, testable candidate. Repair only the following objective inside the approved paths, then report a concise result: ${goal}`),
    ],
  });
  const proposal = exact as ExactSelfEvolutionProposal | null;
  if (retry.status !== "succeeded" || !proposal || proposal.proposalHash !== retry.resultDigest) {
    return { status: "stopped" as const, stopReason: retry.stopReason, attempts: retry.attempts, history: retry.history, detail: lastDetail.slice(0, 200) };
  }
  const stored = await createExactSelfEvolutionProposal(input.userId, input.taskId, proposal);
  if (!stored) throw new Error("The governed proposal could not be persisted.");
  return { status: "proposal_ready" as const, proposalId: stored.id, proposalHash: proposal.proposalHash, proposal, attempts: retry.attempts, history: retry.history, changedFiles: proposal.evidence.changedFiles.map(file => file.path), recordId: stored.id };
}
