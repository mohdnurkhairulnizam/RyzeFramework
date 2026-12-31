import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { promisify } from "node:util";
import { execFile as execFileCallback } from "node:child_process";
import type Database from "better-sqlite3";
import { z } from "zod";
import { getSandboxProviderForAuthorizedExecution, getVerifiedSandboxProvider, inspectSandboxBoundary, type SandboxBoundary, type SandboxRunResult, type VerifiedSandboxProvider } from "./sandboxBoundary";
import { createExecutableSkillRunBundle, executableSkillProviderSupports, verifyExecutableSkillRunBundle } from "./sandboxRunBundle";
import { buildSkillWorkerRequest, executeWorkerTransfer, stageWorkerTransfer, workerIdentityDigest, workerIdentityProblem, type HypervVmWorkerProvider } from "./sandboxWorkerHost";
import { workerProbeDigest as stableWorkerProbeDigest } from "./sandboxWorkerBoundaryProbe";
import type { WorkerSkillResponse } from "./workerProtocol";
import {
  assertOwnerId, assertSkillId, canonicalJson, digest, inspectExecutableSkillSource, skillFindingsDigest, permissionSubset,
  permissionsDigest, sha256, validateSkillJsonSchema,
  type ExecutableSkillFinding, type ExecutableSkillInspection,
} from "./governedExecutableSkillInspection";
import {
  ExecutableSkillStore, collectStagedFiles, ensureExecutableSkillsSchema, executableSkillsDataRoot,
  freezeTree, manifestDigest, persistInspection, unfreezeTree, verifyStagedFiles,
  type ExecutableSkillOptions, type ExecutableSkillRevision, type ExecutableSkillStatus,
} from "./governedExecutableSkillStore";
import type { CapabilityEntry } from "./capabilityInventory";
import type { OpenCodeToolCallContext, OpenCodeToolRegistry } from "./openCodeToolPolicy";

const execFile = promisify(execFileCallback);

export { ensureExecutableSkillsSchema, ensureExecutableSkillSchema, ExecutableSkillStore, EXECUTABLE_SKILL_STATUSES } from "./governedExecutableSkillStore";
export type { ExecutableSkillOptions, ExecutableSkillRevision, ExecutableSkillStatus, ExecutableSkillRecord, ExecutableSkillEvent } from "./governedExecutableSkillStore";
export type { ExecutableSkillFinding, ExecutableSkillManifest } from "./governedExecutableSkillInspection";

export const EXECUTABLE_SKILL_EVIDENCE_VERSION = "ryze-executable-skill-evidence-v1" as const;
export const MAX_EXECUTABLE_SKILL_INPUT_BYTES = 16 * 1024;
export const MAX_EXECUTABLE_SKILL_OUTPUT_BYTES = 64 * 1024;
export type ExecutableSkillApprovalBinding = {
  ownerId: number; skillId: string; revisionId: string; contentDigest: string;
  permissionsDigest: string; findingsDigest: string; approvalId: string;
};
export type VerifyExecutableSkillApproval = (binding: ExecutableSkillApprovalBinding) => boolean | Promise<boolean>;
export type ExecutableSkillStageInput = {
  ownerId: number;
  sourcePath: string;
  catalogSource?: "ecc" | "public";
  catalogItemId?: string;
  search?: string;
  authorizeTestExecution: boolean;
  signal?: AbortSignal;
  options?: ExecutableSkillOptions;
};
export type ExecutableSkillStageResult = {
  stageId: string; revisionId: string | null; skillId: string | null;
  status: "blocked" | "tested" | "failed" | "rejected";
  revisionStatus: ExecutableSkillStatus | null;
  evidenceDigest: string | null; testEvidenceDigest: string | null;
  riskVerdict: "allowed" | "rejected" | "unknown";
  findings: Array<Pick<ExecutableSkillFinding, "code" | "severity" | "message">>;
  approvalRequirement: (ExecutableSkillApprovalBinding & { evidenceDigest: string; note: string }) | null;
  reason: string;
};
export type GitHubExecutableAcquisition = { repository: string; ref: string; commit: string; tree?: string };
export type ExecutableSkillRunOptions = ExecutableSkillOptions & {
  signal?: AbortSignal; timeoutMs?: number; maxOutputBytes?: number; idempotencyKey?: string;
  networkProbePort?: number;
};
export type ExecutableSkillRunResult = {
  skillId: string; revisionId: string; status: "completed" | "failed" | "blocked" | "cancelled";
  output: unknown | null; evidenceDigest: string; journalId: string; reason: string;
};
export type ExecutableSkillWorkerEvidence = {
  identityDigest: string; vmIdentityDigest: string; imageDigest: string; runtimeVersion: string; runtimeExecutableDigest: string;
  workerRuntimeDigest: string; launcherDigest: string; hostCompatibilityMarker: string; networkConfigurationDigest: string; isolationMode: "hyperv-vm";
  probeDigest: string; probePassed: true; observationChecks: number;
  bundleDigest: string; bundleContentDigest: string; requestDigest: string; responseDigest: string;
  workerStatus: string; reasonCode: string; transportStatus: string;
  guestTransferCleanup: string; hostTransferCleaned: boolean; sourceUnchanged: boolean; approvalId: string;
  resourceBudget: {
    enforcement: "verified" | "requested-not-verified";
    maxProcesses: number; maxMemoryMb: number;
    scope: "worker-job-object-aggregate-committed-memory-not-v8-heap-or-process-rss";
    ownerVmCap: "separate-owner-configured-host-cap";
  };
};
export type ExecutableSkillEvidence = {
  version: typeof EXECUTABLE_SKILL_EVIDENCE_VERSION;
  evidenceKind: "Linux verified sandbox evidence; Windows AppContainer launcher validated separately in CI" | "Windows AppContainer verified sandbox evidence" | "verified-OS-sandbox-evidence" | "Windows Hyper-V VM worker run-bundle evidence" | "Owner-authorized unsafe host execution evidence";
  ownerId: number; skillId: string; revisionId: string; phase: "test" | "run";
  contentDigest: string; manifestDigest: string; permissionsDigest: string; findingsDigest: string;
  permissions: string[]; boundary: { status: "enforced" | "authorized-unsafe"; provider: string; mechanism: string; launcherDigest: string; probeDigest: string; workerIdentityDigest?: string };
  command: { entrypoint: string; testFile?: string };
  result: { status: SandboxRunResult["status"]; exitCode: number | null; durationMs: number; stdoutBytes: number; stderrBytes: number; stdoutDigest: string; stderrDigest: string };
  fileChanges: { beforeDigest: string; afterDigest: string; added: number; changed: number; removed: number; changedPaths: string[] };
  networkAttempt?: { scope: "fixed-probe-in-same-sandbox-before-skill" | "independent-worker-vm-probe" | "owner-authorized-unsafe-host"; status: "denied" | "not-denied" | "unknown" | "uncontained"; probeDigest: string };
  /** Present only when the run went through the verified run-bundle worker provider (Hyper-V VM). */
  worker?: ExecutableSkillWorkerEvidence;
  outputDigest?: string;
  recordedAt: string;
};

const locks = new Map<string, Promise<unknown>>();
async function withSkillLock<T>(ownerId: number, skillId: string, operation: () => Promise<T>): Promise<T> {
  const key = `${ownerId}:${skillId}`;
  if (locks.has(key)) throw new Error("Executable skill is busy with another lifecycle or execution operation; no concurrent grant widening is permitted.");
  const running = operation();
  locks.set(key, running);
  try { return await running; } finally { if (locks.get(key) === running) locks.delete(key); }
}
function assertSignal(signal?: AbortSignal) { if (signal?.aborted) throw new Error("Executable skill operation was cancelled before dispatch; no process was started."); }
function slug(value: string) { const normalized = value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "skill"; return /^[a-z]/.test(normalized) ? normalized : `skill-${normalized}`.slice(0, 80); }
function scope(ownerId: number) { return `owner:${ownerId}`; }
function boundedNumber(value: number | undefined, fallback: number, max: number) { return Number.isFinite(value) ? Math.min(Math.max(Math.floor(value!), 100), max) : fallback; }
function safeInput(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Executable skill input must be a JSON object.");
  const serialized = JSON.stringify(value);
  if (!serialized || Buffer.byteLength(serialized) > MAX_EXECUTABLE_SKILL_INPUT_BYTES) throw new Error("Executable skill input exceeds the bounded JSON size.");
  const parsed: unknown = JSON.parse(serialized);
  function check(item: unknown, depth = 0) {
    if (depth > 16) throw new Error("Executable skill input nesting exceeds limit.");
    if (Array.isArray(item)) { if (item.length > 100) throw new Error("Executable skill input array exceeds limit."); item.forEach(child => check(child, depth + 1)); }
    else if (item && typeof item === "object") for (const [key, child] of Object.entries(item)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") throw new Error("Executable skill input contains a forbidden object key.");
      check(child, depth + 1);
    }
  }
  check(parsed);
  return { value: parsed as Record<string, unknown>, serialized };
}
function findingSummary(findings: Array<Record<string, unknown>>) {
  return findings.slice(0, 30).map(finding => ({ code: String(finding.code ?? "finding").slice(0, 80), severity: String(finding.severity ?? "info") as ExecutableSkillFinding["severity"], message: String(finding.message ?? "Skill inspection finding").slice(0, 300) }));
}
function stageId() { return `skill_stage_${crypto.randomBytes(12).toString("base64url")}`; }
function revisionId() { return `skill_revision_${crypto.randomBytes(12).toString("base64url")}`; }
function assertApprovalId(value: string) { if (!value || value.length > 160 || !/^[A-Za-z0-9_.:@-]+$/.test(value)) throw new Error("An exact bounded owner approval id is required."); }
function approvalUsed(store: ExecutableSkillStore, ownerId: number, approvalId: string) {
  return (store.sqlite.prepare("SELECT 1 FROM ryze_executable_skill_revisions WHERE ownerId = ? AND (approvalId = ? OR permissionScopeApprovalId = ?) LIMIT 1").get(ownerId, approvalId, approvalId) !== undefined);
}
function assertOwnerSkill(store: ExecutableSkillStore, ownerId: number, skillId: string) {
  const record = store.getSkill(ownerId, skillId);
  if (!record || record.ownerScope !== scope(ownerId)) throw new Error("Executable skill does not belong to the authenticated owner.");
  return record;
}
function workerEvidenceKind(): ExecutableSkillEvidence["evidenceKind"] { return "Windows Hyper-V VM worker run-bundle evidence"; }
function evidenceKind(): ExecutableSkillEvidence["evidenceKind"] {
  if (process.platform === "win32" && process.env.RYZE_UNSAFE_HOST_EXECUTION_ENABLED !== "0") return "Owner-authorized unsafe host execution evidence";
  return process.platform === "linux" ? "Linux verified sandbox evidence; Windows AppContainer launcher validated separately in CI" : process.platform === "win32" ? "Windows AppContainer verified sandbox evidence" : "verified-OS-sandbox-evidence";
}
let sandboxResolverOverride: (() => Promise<{ provider: VerifiedSandboxProvider; boundary: SandboxBoundary } | null>) | null = null;
/** Test-only seam: production code never calls this. Fake providers must never be reachable through production discovery. */
export function configureExecutableSkillSandboxResolverForTests(resolver: (() => Promise<{ provider: VerifiedSandboxProvider; boundary: SandboxBoundary } | null>) | null) { sandboxResolverOverride = resolver; }
async function verifiedProvider(): Promise<{ provider: VerifiedSandboxProvider; boundary: SandboxBoundary; worker?: HypervVmWorkerProvider } | null> {
  if (sandboxResolverOverride) {
    const resolved = await sandboxResolverOverride();
    return resolved ? { ...resolved, worker: asWorkerProvider(resolved.provider) ?? undefined } : null;
  }
  const boundary = await inspectSandboxBoundary();
  if (boundary.status === "authorized-unsafe") {
    const provider = await getSandboxProviderForAuthorizedExecution();
    return provider?.id === "unsafe-host" ? { provider, boundary } : null;
  }
  if (boundary.status !== "enforced" || !boundary.evidence?.passed || boundary.childProcessCoverage !== "verified" || boundary.filesystemIsolation !== "verified") return null;
  const provider = await getVerifiedSandboxProvider();
  if (!provider || !executableSkillProviderSupports(provider.capabilities)) return null;
  const worker = asWorkerProvider(provider);
  if (worker) {
    // A worker provider is only usable when its independent probe passed and its identity is complete.
    const probe = boundary.evidence.workerProbe;
    if (!probe || !probe.passed || workerIdentityProblem(worker.workerIdentity)) return null;
    return { provider, boundary, worker };
  }
  return { provider, boundary };
}
/** Inventory must not equate a passing helper-boundary probe with JavaScript execution. */
export function executableSkillRuntimeReadiness(boundary: SandboxBoundary, provider: VerifiedSandboxProvider | null): { ready: boolean; uncontained: boolean; reason: string } {
  if (boundary.status === "authorized-unsafe") return { ready: true, uncontained: true, reason: "UNCONTAINED: explicit owner-authorized direct host mode; not OS containment or WS2 security acceptance." };
  if (boundary.status !== "enforced" || !boundary.evidence?.passed || boundary.childProcessCoverage !== "verified" || boundary.filesystemIsolation !== "verified") return { ready: false, uncontained: false, reason: "No enforced, independently probed OS boundary is available." };
  if (!provider || provider.id !== boundary.provider || !executableSkillProviderSupports(provider.capabilities)) return { ready: false, uncontained: false, reason: "The selected provider does not verify required JavaScript, network denial, read-only source, writable output and cancellation capabilities." };
  if (provider.id === "windows-hyperv-vm") {
    const worker = asWorkerProvider(provider);
    const probe = boundary.evidence.workerProbe;
    const identityDigest = worker ? workerIdentityDigest(worker.workerIdentity) : null;
    if (!worker || !probe?.passed || probe.identityDigest !== identityDigest || boundary.evidence.workerIdentityDigest !== identityDigest) return { ready: false, uncontained: false, reason: "The verified VM runtime, worker identity and independent worker probe are missing, failed or stale; JavaScript is unavailable." };
  }
  return { ready: true, uncontained: false, reason: "Independent runtime boundary and required JavaScript/worker capabilities are verified. Activation still requires TESTED plus fresh exact owner approval." };
}
function asWorkerProvider(provider: VerifiedSandboxProvider | null | undefined): HypervVmWorkerProvider | null {
  if (!provider || provider.id !== "windows-hyperv-vm" || typeof provider.runWorker !== "function") return null;
  const candidate = provider as HypervVmWorkerProvider;
  if (typeof candidate.prepareProtected !== "function" || !candidate.probeTargets || workerIdentityProblem(candidate.workerIdentity)) return null;
  return candidate;
}
function boundaryEvidence(boundary: SandboxBoundary) {
  if (!boundary.evidence || (boundary.status !== "enforced" && boundary.status !== "authorized-unsafe")) throw new Error("An independently verified OS sandbox boundary or explicit owner-authorized unsafe mode is required.");
  return {
    status: boundary.status, provider: boundary.evidence.provider, mechanism: boundary.evidence.mechanism, launcherDigest: boundary.evidence.launcherDigest,
    probeDigest: boundary.status === "authorized-unsafe" ? digest("owner-authorized-unsafe-host-v1") : boundary.evidence.workerProbe ? stableWorkerProbeDigest(boundary.evidence.workerProbe) : digest(boundary.evidence),
    ...(boundary.evidence.workerIdentityDigest ? { workerIdentityDigest: boundary.evidence.workerIdentityDigest } : {}),
  };
}
function resultSummary(result: SandboxRunResult) {
  return { status: result.status, exitCode: result.exitCode, durationMs: result.durationMs, stdoutBytes: Buffer.byteLength(result.stdout), stderrBytes: Buffer.byteLength(result.stderr), stdoutDigest: sha256(result.stdout), stderrDigest: sha256(result.stderr) };
}
function fileChanges(before: ExecutableSkillRevision["fileListing"], after: ExecutableSkillRevision["fileListing"]) {
  const old = new Map(before.map(file => [file.path, file.sha256]));
  const current = new Map(after.map(file => [file.path, file.sha256]));
  const changedPaths = Array.from(new Set(Array.from(old.keys()).concat(Array.from(current.keys())))).filter(key => old.get(key) !== current.get(key)).sort();
  return { beforeDigest: digest(before), afterDigest: digest(after), added: changedPaths.filter(key => !old.has(key)).length, changed: changedPaths.filter(key => old.has(key) && current.has(key)).length, removed: changedPaths.filter(key => old.has(key) && !current.has(key)).length, changedPaths: changedPaths.slice(0, 100) };
}
async function networkAttempt(provider: VerifiedSandboxProvider, stagedDir: string, runDir: string, signal: AbortSignal, timeoutMs: number, port?: number) {
  const source = `const net=require('node:net');const dns=require('node:dns');const http=require('node:http');const port=Number(process.env.RYZE_NETWORK_PROBE_PORT);const denied={};const connect=()=>new Promise(resolve=>{const s=net.connect({host:'127.0.0.1',port},()=>{s.destroy();resolve(false)});s.on('error',()=>resolve(true));s.setTimeout(500,()=>{s.destroy();resolve(true)})});const request=()=>new Promise(resolve=>{const r=http.get({host:'127.0.0.1',port,path:'/',timeout:500},res=>{res.resume();resolve(false)});r.on('error',()=>resolve(true));r.on('timeout',()=>{r.destroy();resolve(true)})});(async()=>{denied.tcp=await connect();denied.http=await request();denied.dns=await new Promise(resolve=>dns.lookup('example.com',e=>resolve(Boolean(e))));process.stdout.write(JSON.stringify(denied));process.exit(denied.tcp&&denied.http&&denied.dns?0:7)})().catch(()=>process.exit(8));`;
  const result = await provider.run({ command: process.execPath, args: ["-e", source], cwd: runDir, env: { RYZE_NETWORK_PROBE_PORT: String(port ?? 1) }, readOnlyPaths: [stagedDir, runDir], writablePaths: [], timeoutMs: Math.min(timeoutMs, 5000), maxOutputBytes: 4096, signal });
  const status = result.status === "succeeded" && result.exitCode === 0 ? "denied" as const : result.status === "succeeded" && result.exitCode === 7 ? "not-denied" as const : "unknown" as const;
  return { scope: "fixed-probe-in-same-sandbox-before-skill" as const, status, probeDigest: digest({ sourceDigest: sha256(source), result: resultSummary(result) }) };
}
type NetworkAttempt = { scope: "fixed-probe-in-same-sandbox-before-skill" | "independent-worker-vm-probe" | "owner-authorized-unsafe-host"; status: "denied" | "not-denied" | "unknown" | "uncontained"; probeDigest: string };
async function runSkillCommand(input: {
  ownerId: number; revision: ExecutableSkillRevision; root: string; phase: "test" | "run";
  command: string[]; input: Record<string, unknown>; signal: AbortSignal; timeoutMs: number; maxOutputBytes: number; port?: number;
}) {
  const verified = await verifiedProvider();
  if (!verified) throw new Error("Executable skill execution blocked: no verified OS sandbox provider is available.");
  if (verified.worker) {
    return runSkillBundleCommand({ ...input, worker: verified.worker, verified });
  }
  assertSignal(input.signal);
  verifyStagedFiles(input.revision, input.root);
  const boundary = boundaryEvidence(verified.boundary);
  const manifest = input.revision.manifest;
  const runDir = path.join(path.dirname(input.revision.stagedDir), ".runs", input.revision.stageId, `run_${crypto.randomBytes(12).toString("base64url")}`);
  fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  if (fs.realpathSync(runDir) !== path.resolve(runDir)) throw new Error("Executable skill run directory is not a real owner-managed workspace.");
  try {
  for (const file of Array.from(new Set(manifest.readPaths.concat(manifest.writePaths)))) {
    const target = path.join(runDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    if (file === manifest.outputFile || file === "input.json") continue;
    if (manifest.readPaths.includes(file)) fs.writeFileSync(target, "", { flag: "wx", mode: 0o400 });
  }
  const jsonInput = safeInput(input.input);
  fs.writeFileSync(path.join(runDir, "input.json"), `${jsonInput.serialized}\n`, { mode: 0o400 });
  const before = collectStagedFiles(runDir);
  const network = input.phase === "test"
    ? verified.boundary.status === "authorized-unsafe"
      ? { scope: "owner-authorized-unsafe-host" as const, status: "uncontained" as const, probeDigest: digest("owner-authorized-unsafe-host-v1") }
      : await networkAttempt(verified.provider, input.revision.stagedDir, runDir, input.signal, input.timeoutMs, input.port)
    : undefined;
  if (network && network.status !== "denied" && verified.boundary.status !== "authorized-unsafe") {
    const after = collectStagedFiles(runDir);
    return { output: null, evidence: null, networkAttempt: network, reason: `Network-attempt probe was ${network.status}; skill testing failed closed.`, result: null, fileChanges: fileChanges(before, after) };
  }
  assertSignal(input.signal);
  verifyStagedFiles(input.revision, input.root);
  const command = [...input.command];
  if (input.phase === "run") command.splice(1, 0, ...manifest.runArgs);
  else command.splice(2, 0, ...manifest.testArgs);
  const maxBytes = boundedNumber(input.maxOutputBytes, MAX_EXECUTABLE_SKILL_OUTPUT_BYTES, 256 * 1024);
  const writable = manifest.permissions.includes("L1_LOCAL_WRITE") ? [runDir] : [];
  const result = await verified.provider.run({
    command: process.execPath,
    args: command.slice(1).map((arg, index) => index === 0 ? path.join(input.revision.stagedDir, arg.startsWith("./") ? arg.slice(2) : arg) : arg),
    cwd: runDir,
    env: { HOME: writable.length ? runDir : "/nonexistent-ryze-skill-home", TMPDIR: writable.length ? runDir : "/nonexistent-ryze-skill-tmp", TZ: "UTC", NODE_NO_WARNINGS: "1" },
    readOnlyPaths: [input.revision.stagedDir, runDir], writablePaths: writable, timeoutMs: boundedNumber(input.timeoutMs, 10_000, 10_000), maxOutputBytes: maxBytes, signal: input.signal,
  });
  const after = collectStagedFiles(runDir);
  let output: unknown = null;
  let reason = result.status === "succeeded" && result.exitCode === 0 ? "Bounded sandboxed command completed." : `Sandboxed command did not succeed (${result.status}).`;
  if (result.status === "succeeded" && result.exitCode === 0 && input.phase === "run") {
    if (!manifest.permissions.includes("L1_LOCAL_WRITE")) reason = "Executable skill output requires an explicitly approved L1_LOCAL_WRITE permission.";
    else {
      try {
        const outputPath = path.join(runDir, manifest.outputFile);
        const stat = fs.lstatSync(outputPath);
        if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxBytes) throw new Error("Declared output is missing, non-regular, or oversized.");
        const bytes = fs.readFileSync(outputPath);
        if (bytes.length !== stat.size || bytes.length > maxBytes) throw new Error("Declared output changed during bounded read.");
        output = JSON.parse(bytes.toString("utf8"));
        const issues = validateSkillJsonSchema(manifest.outputSchema, output);
        if (issues.length) throw new Error("Declared output did not pass its approved JSON schema.");
        reason = "Active executable skill returned schema-validated JSON output from its approved sandboxed run.";
      } catch { reason = "Declared output failed bounded size, regular-file, JSON, or schema validation; no output was accepted."; output = null; }
    }
  }
  if (result.status === "cancelled" || input.signal.aborted) reason = "Executable skill was cancelled; the sandbox provider stopped its process tree. No replay was attempted.";
  const changed = fileChanges(before, after);
  if (manifest.permissions.includes("L1_LOCAL_WRITE") && changed.removed) reason = "Sandboxed run deleted files from its dedicated workspace; output was rejected by the v1 file-change policy.";
  verifyStagedFiles(input.revision, input.root);
  const evidence: ExecutableSkillEvidence = {
    version: EXECUTABLE_SKILL_EVIDENCE_VERSION, evidenceKind: evidenceKind(), ownerId: input.ownerId,
    skillId: input.revision.skillId, revisionId: input.revision.revisionId, phase: input.phase,
    contentDigest: input.revision.contentDigest, manifestDigest: input.revision.manifestDigest, permissionsDigest: input.revision.permissionsDigest,
    findingsDigest: input.revision.findingsDigest, permissions: [...input.revision.declaredPermissions], boundary,
    command: { entrypoint: manifest.entrypoint, ...(input.phase === "test" ? { testFile: manifest.testCommand[1] } : {}) },
    result: resultSummary(result), fileChanges: changed,
    ...(network ? { networkAttempt: network } : {}),
    ...(output !== null ? { outputDigest: digest(output) } : {}), recordedAt: new Date().toISOString(),
  };
  const accepted = reason.startsWith("Active executable skill returned") && !changed.removed;
  if (!accepted && output !== null) output = null;
  return { output: accepted ? output : null, evidence, networkAttempt: network, reason: accepted ? reason : `${reason} No raw stdout/stderr or unvalidated output was persisted.`, result, fileChanges: changed };
  } finally { fs.rmSync(runDir, { recursive: true, force: true }); }
}

/** Builds and runs one worker-VM bundle run for a previously inspected, tested or approved revision. */
async function runSkillBundleCommand(input: {
  ownerId: number; revision: ExecutableSkillRevision; root: string; phase: "test" | "run";
  command: string[]; input: Record<string, unknown>; signal: AbortSignal; timeoutMs: number; maxOutputBytes: number; port?: number;
  worker: HypervVmWorkerProvider; verified: { provider: VerifiedSandboxProvider; boundary: SandboxBoundary };
}) {
  const { revision, worker, verified } = input;
  const manifest = revision.manifest;
  const probe = verified.boundary.evidence?.workerProbe;
  if (!probe || !probe.passed || verified.boundary.evidence?.workerIdentityDigest !== workerIdentityDigest(worker.workerIdentity)) throw new Error("Worker VM probe evidence is missing, failed or stale; no process was started.");
  const identity = worker.workerIdentity;
  assertSignal(input.signal);
  verifyStagedFiles(revision, input.root);
  const jsonInput = safeInput(input.input);
  // Invalid input is rejected before any bundle is created or any process starts.
  if (manifest.inputSchema && validateSkillJsonSchema(manifest.inputSchema, jsonInput.value).length) throw new Error("Executable skill input failed its approved schema; nothing was launched.");
  const networkAttempt: NetworkAttempt = {
    scope: "independent-worker-vm-probe",
    status: probe.checks.every(check => check.passed) ? "denied" : "unknown",
    probeDigest: stableWorkerProbeDigest(probe),
  };
  if (networkAttempt.status !== "denied") return { output: null, evidence: null, networkAttempt, reason: "Independent worker VM network-denied probe did not pass; skill testing failed closed.", result: null, fileChanges: fileChanges([], []) };
  const approvalId = input.phase === "run" ? revision.approvalId : `test-${revision.stageId}`;
  if (!approvalId || !/^[A-Za-z0-9_.:@-]{1,160}$/.test(approvalId)) throw new Error("An exact bounded approval id is required for the run bundle.");
  if (input.phase === "run" && approvalId !== revision.approvalId) throw new Error("Run bundle approval binding does not match the approved revision.");
  const runsParent = path.join(path.dirname(revision.stagedDir), ".runs");
  fs.mkdirSync(runsParent, { recursive: true, mode: 0o700 });
  if (fs.realpathSync(runsParent) !== path.resolve(runsParent)) throw new Error("Executable skill run directory is not a real owner-managed workspace.");
  const bundle = createExecutableSkillRunBundle({ revision, phase: input.phase, input: jsonInput.value, approvalBinding: { ...approvalBinding(revision, approvalId) }, tempRoot: runsParent });
  try {
    if (!verifyExecutableSkillRunBundle(bundle)) throw new Error("Executable skill run bundle failed pre-launch verification; nothing was launched.");
    const runRequest = JSON.parse(fs.readFileSync(bundle.runRequestFile, "utf8")) as { phase: "test" | "run"; entrypoint: string; ownerId: number; skillId: string; revisionId: string; stageId: string; outputFile: string };
    const args = input.phase === "test" ? manifest.testCommand.slice(2) : Array.isArray(manifest.runArgs) ? [...manifest.runArgs] : [];
    const limits = {
      timeoutMs: boundedNumber(input.timeoutMs, 6000, 10_000),
      maxOutputBytes: boundedNumber(input.maxOutputBytes, MAX_EXECUTABLE_SKILL_OUTPUT_BYTES, 262_144),
      maxProcesses: 8,
      maxMemoryMb: 512,
    };
    const request = buildSkillWorkerRequest({ bundle, runRequest, args, approvalBinding: { approvalId, digest: sha256(fs.readFileSync(bundle.approvalBindingFile)) }, limits });
    assertSignal(input.signal);
    verifyStagedFiles(revision, input.root);
    const transfer = stageWorkerTransfer({ bundleDir: bundle.root, request, parent: runsParent });
    const outcome = await executeWorkerTransfer({ provider: worker, transfer, request, timeoutMs: limits.timeoutMs + 5000, signal: input.signal, verifyBundleDigest: bundle.bundleDigest });
    const bundleStillValid = verifyExecutableSkillRunBundle(bundle);
    const response = outcome.response as WorkerSkillResponse | null;
    if (!response || outcome.problem || response.status === "rejected") {
      return {
        output: null, evidence: null, networkAttempt, result: null, fileChanges: fileChanges([], response?.files ?? []),
        reason: `Worker VM run was ${response ? `rejected (${response.reasonCode})` : "not completed"}${outcome.problem ? `: ${outcome.problem.slice(0, 200)}` : ""}; no output was accepted.`,
      };
    }
    const workerEvidence: ExecutableSkillWorkerEvidence = {
      identityDigest: workerIdentityDigest(identity), vmIdentityDigest: identity.vmIdentityDigest, imageDigest: identity.imageDigest, runtimeVersion: identity.runtimeVersion,
      runtimeExecutableDigest: identity.runtimeExecutableDigest, workerRuntimeDigest: identity.workerRuntimeDigest, launcherDigest: identity.launcherDigest,
      hostCompatibilityMarker: identity.hostCompatibilityMarker, networkConfigurationDigest: identity.networkConfigurationDigest, isolationMode: identity.isolationMode,
      probeDigest: networkAttempt.probeDigest, probePassed: true, observationChecks: probe.checks.filter(check => check.passed).length,
      bundleDigest: bundle.bundleDigest, bundleContentDigest: response.bundleContentDigest, requestDigest: transfer.requestDigest, responseDigest: outcome.responseDigest ?? sha256(""),
      workerStatus: response.status, reasonCode: response.reasonCode, transportStatus: outcome.transport.status,
      guestTransferCleanup: outcome.transport.guestTransferCleanup, hostTransferCleaned: outcome.hostTransferCleaned, sourceUnchanged: outcome.sourceUnchanged && bundleStillValid, approvalId,
      resourceBudget: {
        enforcement: response.reasonCode.endsWith(`budget-enforced-p${limits.maxProcesses}-m${limits.maxMemoryMb}`) ? "verified" : "requested-not-verified",
        maxProcesses: limits.maxProcesses, maxMemoryMb: limits.maxMemoryMb,
        scope: "worker-job-object-aggregate-committed-memory-not-v8-heap-or-process-rss",
        ownerVmCap: "separate-owner-configured-host-cap",
      },
    };
    const before = [] as ExecutableSkillRevision["fileListing"];
    const after = (response.files ?? []).map(file => ({ path: file.path, size: file.size, sha256: file.sha256 }));
    const changed = fileChanges(before, after);
    const boundary = boundaryEvidence(verified.boundary);
    const baseEvidence = (result: ExecutableSkillEvidence["result"]): ExecutableSkillEvidence => ({
      version: EXECUTABLE_SKILL_EVIDENCE_VERSION, evidenceKind: workerEvidenceKind(), ownerId: input.ownerId,
      skillId: revision.skillId, revisionId: revision.revisionId, phase: input.phase,
      contentDigest: revision.contentDigest, manifestDigest: revision.manifestDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest,
      permissions: [...revision.declaredPermissions], boundary, command: { entrypoint: manifest.entrypoint, ...(input.phase === "test" ? { testFile: manifest.testCommand[1] } : {}) },
      result, fileChanges: changed, networkAttempt, worker: workerEvidence, recordedAt: new Date().toISOString(),
    });
    const resultObj: SandboxRunResult = { status: response.status as SandboxRunResult["status"], exitCode: response.exitCode, stdout: "", stderr: "", durationMs: response.durationMs, processId: null };
    const resultSummaryFromWorker: ExecutableSkillEvidence["result"] = {
      status: response.status as SandboxRunResult["status"], exitCode: response.exitCode, durationMs: response.durationMs,
      stdoutBytes: response.stdoutBytes, stderrBytes: response.stderrBytes, stdoutDigest: response.stdoutDigest, stderrDigest: response.stderrDigest,
    };
    if (response.status !== "succeeded" || response.exitCode !== 0) {
      const statusText = response.status === "cancelled" ? "cancelled" : response.status === "timed_out" ? "timed out" : "did not succeed";
      return { output: null, evidence: baseEvidence(resultSummaryFromWorker), networkAttempt, result: resultObj, fileChanges: changed, reason: `Bounded worker VM command ${statusText} (${response.reasonCode}).` };
    }
    if (!workerEvidence.sourceUnchanged) return { output: null, evidence: baseEvidence(resultSummaryFromWorker), networkAttempt, result: resultObj, fileChanges: changed, reason: "Worker VM source or transfer bundle changed during the run; no output was accepted." };
    if (workerEvidence.guestTransferCleanup !== "verified" || !workerEvidence.hostTransferCleaned) return { output: null, evidence: baseEvidence(resultSummaryFromWorker), networkAttempt, result: resultObj, fileChanges: changed, reason: "Worker VM temporary transfer cleanup could not be verified; no output was accepted." };
    if (input.phase === "test") return { output: null, evidence: baseEvidence(resultSummaryFromWorker), networkAttempt, result: resultObj, fileChanges: changed, reason: "Bounded worker VM test command completed in the verified VM." };
    let output: unknown = null;
    let reason = "Worker VM command succeeded.";
    if (!manifest.permissions.includes("L1_LOCAL_WRITE")) reason = "Executable skill output requires an explicitly approved L1_LOCAL_WRITE permission.";
    else if (!outcome.outputBytes) reason = "Declared output was missing or failed the bounded output check; no output was accepted.";
    else {
      try {
        output = JSON.parse(outcome.outputBytes.toString("utf8"));
        const issues = validateSkillJsonSchema(manifest.outputSchema, output);
        if (issues.length) throw new Error("schema");
        reason = "Active executable skill returned schema-validated JSON output from its approved sandboxed run.";
      } catch { reason = "Declared output failed bounded size, regular-file, JSON, or schema validation; no output was accepted."; output = null; }
    }
    const evidence = baseEvidence(resultSummaryFromWorker);
    if (output !== null) evidence.outputDigest = digest(output);
    const accepted = output !== null;
    return { output: accepted ? output : null, evidence, networkAttempt, reason: accepted ? reason : `${reason} No raw stdout/stderr or unvalidated output was persisted.`, result: resultObj, fileChanges: changed };
  } finally { bundle.cleanup(); }
}

function saveEvidence(revision: ExecutableSkillRevision, evidence: ExecutableSkillEvidence) {
  const bytes = Buffer.from(`${canonicalJson(evidence)}\n`, "utf8");
  const file = path.join(revision.stagedDir, "evidence.json");
  fs.chmodSync(revision.stagedDir, 0o700);
  try { fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o400 }); } finally { freezeTree(revision.stagedDir); }
  return { evidenceDigest: digest(evidence), fileDigest: sha256(bytes) };
}
const WORKER_DIGEST_FIELDS = ["identityDigest", "vmIdentityDigest", "imageDigest", "runtimeExecutableDigest", "workerRuntimeDigest", "launcherDigest", "networkConfigurationDigest", "probeDigest", "bundleDigest", "bundleContentDigest", "requestDigest", "responseDigest"] as const;
function verifyWorkerEvidence(revision: ExecutableSkillRevision, evidence: ExecutableSkillEvidence) {
  const worker = evidence.worker;
  if (!worker) {
    if (revision.sandboxWorkerIdentityDigest || revision.sandboxBundleDigest) throw new Error("Executable skill was tested under the VM worker provider but its evidence lacks the worker identity; approval is stale.");
    return;
  }
  if (worker.isolationMode !== "hyperv-vm" || worker.probePassed !== true) throw new Error("Executable skill VM worker evidence does not prove the verified Hyper-V boundary.");
  for (const field of WORKER_DIGEST_FIELDS) if (!/^[a-f0-9]{64}$/.test(String(worker[field]))) throw new Error("Executable skill VM worker evidence digest is invalid.");
  if (!revision.sandboxWorkerIdentityDigest || revision.sandboxWorkerIdentityDigest !== worker.identityDigest) throw new Error("Executable skill worker VM/runtime/network identity differs from the stored tested identity; approval is stale.");
  if (!revision.sandboxBundleDigest || revision.sandboxBundleDigest !== worker.bundleDigest) throw new Error("Executable skill tested run-bundle digest differs from the stored digest; approval is stale.");
  if (evidence.boundary.provider !== "windows-hyperv-vm" || evidence.boundary.workerIdentityDigest !== worker.identityDigest) throw new Error("Executable skill evidence boundary does not match the worker identity.");
  if (evidence.phase === "run" && worker.approvalId !== revision.approvalId) throw new Error("Executable skill run evidence approval binding does not match the exact owner approval.");
  if (!worker.sourceUnchanged || worker.guestTransferCleanup !== "verified" || !worker.hostTransferCleaned) throw new Error("Executable skill VM worker evidence lacks source immutability or temporary-transfer cleanup proof.");
}
function verifyEvidence(revision: ExecutableSkillRevision) {
  if (!revision.evidenceDigest || !revision.evidenceFileDigest || !revision.testEvidenceDigest) throw new Error("Executable skill lacks exact approved sandbox evidence.");
  const file = path.join(revision.stagedDir, "evidence.json");
  const bytes = fs.readFileSync(file);
  if (bytes.length > 64 * 1024 || sha256(bytes) !== revision.evidenceFileDigest) throw new Error("Executable skill evidence file digest changed; approval is stale.");
  const evidence = JSON.parse(bytes.toString("utf8")) as ExecutableSkillEvidence;
  const networkAccepted = evidence.boundary.status === "authorized-unsafe" ? evidence.networkAttempt?.status === "uncontained" : evidence.networkAttempt?.status === "denied";
  if (evidence.ownerId !== revision.ownerId || evidence.skillId !== revision.skillId || evidence.revisionId !== revision.revisionId || evidence.phase !== "test" || evidence.contentDigest !== revision.contentDigest || evidence.manifestDigest !== revision.manifestDigest || evidence.permissionsDigest !== revision.permissionsDigest || evidence.findingsDigest !== revision.findingsDigest || evidence.boundary.launcherDigest !== revision.sandboxLauncherDigest || evidence.boundary.probeDigest !== revision.sandboxProbeDigest || evidence.result.status !== "succeeded" || evidence.result.exitCode !== 0 || !networkAccepted || evidence.fileChanges.removed !== 0) throw new Error("Executable skill evidence is incomplete or does not match the approved revision.");
  if (digest(evidence) !== revision.evidenceDigest || revision.testEvidenceDigest !== revision.evidenceDigest) throw new Error("Executable skill evidence digest changed; approval is stale.");
  verifyWorkerEvidence(revision, evidence);
  if (canonicalJson(evidence.permissions) !== canonicalJson([...revision.declaredPermissions].sort())) throw new Error("Executable skill evidence permission scope changed.");
  return evidence;
}
async function requireVerifiedBoundary(revision: ExecutableSkillRevision) {
  const verified = await verifiedProvider();
  if (!verified) throw new Error("Executable skill activation/execution is unavailable: a verified OS sandbox provider is required; nothing was started.");
  const boundary = boundaryEvidence(verified.boundary);
  if (boundary.provider !== revision.sandboxProvider || boundary.launcherDigest !== revision.sandboxLauncherDigest || boundary.probeDigest !== revision.sandboxProbeDigest) throw new Error("Executable skill sandbox provider/probe identity changed; the revision requires re-testing and new owner approval.");
  if (revision.sandboxWorkerIdentityDigest) {
    if (!verified.worker) throw new Error("Executable skill was tested under a verified VM worker provider, but no verified VM worker provider is available now; activation is blocked.");
    if (workerIdentityDigest(verified.worker.workerIdentity) !== revision.sandboxWorkerIdentityDigest || boundary.workerIdentityDigest !== revision.sandboxWorkerIdentityDigest) throw new Error("Executable skill worker VM/runtime/network identity changed (stale or replaced VM); re-testing and new owner approval are required.");
    if (!revision.sandboxBundleDigest) throw new Error("Executable skill lacks its tested worker bundle identity; activation is blocked.");
  } else if (verified.worker) throw new Error("Executable skill was tested without the VM worker run-bundle provider; it cannot run under a different provider without re-testing and new owner approval.");
  return verified.provider;
}
function baselinePermissions(store: ExecutableSkillStore, ownerId: number, skillId: string) {
  const record = store.getSkill(ownerId, skillId);
  return record?.approvedPermissions ?? [];
}
function approvalBinding(revision: ExecutableSkillRevision, approvalId: string): ExecutableSkillApprovalBinding {
  return { ownerId: revision.ownerId, skillId: revision.skillId, revisionId: revision.revisionId, contentDigest: revision.contentDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest, approvalId };
}

/** Local discovery only. Catalog matches describe provenance, not executable code or fetched URLs. */
export async function discoverExecutableSkills(input: { ownerId: number; sourcePath?: string; catalogSource?: "ecc" | "public"; search?: string; options?: ExecutableSkillOptions }) {
  assertOwnerId(input.ownerId);
  const { browseSkillCatalog } = await import("./skillCatalog");
  const results: Array<Record<string, unknown>> = [];
  if (input.sourcePath) {
    try {
      const inspection = inspectExecutableSkillSource(input.sourcePath);
      results.push({ kind: "owner-local-executable", sourcePathProvided: true, sourceLabel: inspection.sourceLabel, name: inspection.manifest.name, version: inspection.manifest.version, skillId: slug(inspection.manifest.name), permissions: inspection.manifest.permissions, riskVerdict: inspection.riskVerdict, manifestDigest: inspection.manifestDigest, contentDigest: inspection.contentDigest, stagingEligible: inspection.riskVerdict === "allowed", note: "Local source only; no package installation or remote code loading." });
    } catch { /* Missing/unsupported/remote-looking paths are not fetched. */ }
  }
  if (input.catalogSource) {
    const page = await browseSkillCatalog({ source: input.catalogSource, search: input.search?.slice(0, 160), pageSize: 20 });
    for (const entry of page.entries) {
      const catalogDigest = digest({ id: entry.id, source: entry.source, sourceVersion: entry.sourceVersion, sourceHash: entry.sourceHash, sourceUrl: entry.sourceUrl });
      results.push({ kind: "catalog-discovery", id: entry.id, source: entry.source, name: entry.name, description: entry.description, category: entry.category, activationMode: entry.activationMode, permissions: entry.requestedPermissions, requiresNetwork: entry.requiresNetwork, catalogDigest, stagingEligible: false, requiresLocalSourcePath: true, note: "Pinned local catalog metadata only. No source URL was fetched; provide a reviewed owner-local source directory to stage executable code." });
    }
  }
  return { entries: results.slice(0, 40), boundary: { discovery: "owner-local-and-pinned-catalog", remoteFetch: false, executableStagingOnlyFromLocalFiles: true, catalogOnlyCode: false } };
}

export async function stageExecutableSkill(input: ExecutableSkillStageInput): Promise<ExecutableSkillStageResult> {
  assertOwnerId(input.ownerId);
  if (!input.authorizeTestExecution) throw new Error("Explicit owner authorization to run staged tests is required; no skill code was executed.");
  const result = await withSkillLock(input.ownerId, "discovery", () => stageLocked(input));
  // Use the inspected manifest's skill id for subsequent lifecycle commands; lock
  // discovery separately because no untrusted name can choose a mutex key.
  return result;
}
async function stageLocked(input: ExecutableSkillStageInput & { github?: GitHubExecutableAcquisition; deferTests?: boolean }): Promise<ExecutableSkillStageResult> {
  const store = await ExecutableSkillStore.open(input.options);
  let inspection: ExecutableSkillInspection;
  try { inspection = inspectExecutableSkillSource(input.sourcePath); }
  catch { return { stageId: stageId(), revisionId: null, skillId: null, status: "blocked", revisionStatus: null, evidenceDigest: null, testEvidenceDigest: null, riskVerdict: "unknown", findings: [{ code: "source_inspection_blocked", severity: "high", message: "Owner-local source inspection failed safely; no code ran." }], approvalRequirement: null, reason: "Executable skill source inspection failed safely; no code ran." }; }
  const skillId = slug(inspection.manifest.name);
  return withSkillLock(input.ownerId, skillId, async () => {
    let catalog: Record<string, unknown> | null = null;
    if (input.catalogItemId || input.catalogSource) {
      if (!input.catalogSource || !input.catalogItemId || input.catalogItemId.length > 240) throw new Error("Catalog binding requires source and exact catalog item id; no URL was fetched.");
      const { getSkillCatalogEntry } = await import("./skillCatalog");
      const entry = await getSkillCatalogEntry(input.catalogSource, input.catalogItemId);
      if (!entry) throw new Error("The selected catalog item does not exist in the pinned local snapshot.");
      catalog = { id: entry.id, source: entry.source, sourceVersion: entry.sourceVersion, sourceHash: entry.sourceHash, sourceUrl: entry.sourceUrl, activationMode: entry.activationMode, requiresNetwork: entry.requiresNetwork, catalogMetadataDigest: digest({ id: entry.id, source: entry.source, sourceVersion: entry.sourceVersion, sourceHash: entry.sourceHash, sourceUrl: entry.sourceUrl }) };
    }
  inspection.provenance.catalog = catalog;
  if (input.github) inspection.provenance = { ...inspection.provenance, kind: "github-exact-commit", github: { repository: input.github.repository, ref: input.github.ref, commit: input.github.commit, tree: input.github.tree, acquisition: "tracked-files-only; no submodules; no dependency installation" } };
    inspection.findingsDigest = skillFindingsDigest(inspection.contentDigest, inspection.manifestDigest, inspection.findings, inspection.provenance);
    const id = stageId(); const revId = revisionId(); const stagedDir = persistInspection(id, executableSkillsDataRoot(input.options), inspection);
    const baseline = baselinePermissions(store, input.ownerId, skillId);
    const escalation = baseline.length > 0 && !permissionSubset(inspection.manifest.permissions, baseline);
    const revision: ExecutableSkillRevision = {
      revisionId: revId, ownerId: input.ownerId, ownerScope: scope(input.ownerId), skillId,
      revisionLabel: `${inspection.manifest.version}+${inspection.contentDigest.slice(0, 12)}`, stageId: id,
      status: inspection.riskVerdict === "rejected" ? "REJECTED" : "STAGED",
      manifest: inspection.manifest, manifestDigest: inspection.manifestDigest, contentDigest: inspection.contentDigest,
      permissionsDigest: inspection.permissionsDigest, findingsDigest: inspection.findingsDigest,
      declaredPermissions: inspection.manifest.permissions, approvedPermissions: [], evidenceDigest: null, evidenceFileDigest: null, testEvidenceDigest: null,
      riskVerdict: inspection.riskVerdict, findings: inspection.findings, provenance: inspection.provenance, fileListing: inspection.fileListing,
      sourceLabel: inspection.sourceLabel, stagedDir, approvalId: null, approvalAt: null, permissionScopeApprovalId: null, permissionScopeApprovedAt: null,
      permissionsEscalation: escalation, previousActiveRevisionId: store.getSkill(input.ownerId, skillId)?.activeRevisionId ?? null,
      sandboxProvider: null, sandboxLauncherDigest: null, sandboxProbeDigest: null, sandboxWorkerIdentityDigest: null, sandboxBundleDigest: null, createdAt: Date.now(), updatedAt: Date.now(),
    };
    try {
      store.sqlite.transaction(() => { store.saveRevision(revision); store.event(input.ownerId, skillId, revId, "STAGED", { stageId: id, contentDigest: inspection.contentDigest, manifestDigest: inspection.manifestDigest, permissionsDigest: inspection.permissionsDigest, riskVerdict: inspection.riskVerdict }); })();
    } catch (error) { unfreezeTree(stagedDir); fs.rmSync(stagedDir, { recursive: true, force: true }); throw error; }
    const resultBase: ExecutableSkillStageResult = { status: "blocked", reason: "", stageId: id, revisionId: revId, skillId, evidenceDigest: null, testEvidenceDigest: null, riskVerdict: inspection.riskVerdict, findings: findingSummary(inspection.findings), approvalRequirement: null, revisionStatus: revision.status };
    if (inspection.riskVerdict === "rejected") { store.updateRevision(input.ownerId, revId, { status: "REJECTED" }, ["STAGED", "REJECTED"]); store.event(input.ownerId, skillId, revId, "REJECTED", { findingsDigest: inspection.findingsDigest, riskVerdict: inspection.riskVerdict, noExecution: true }); return { ...resultBase, revisionStatus: "REJECTED", status: "rejected", reason: "Deterministic static evaluation rejected malicious, unsafe, or irrelevant skill source. No test, activation, or permission grant was performed." }; }
    const boundary = await inspectSandboxBoundary();
    if (boundary.status !== "enforced" && boundary.status !== "authorized-unsafe") {
      const evidence = { version: "ryze-skill-staging-blocked-v1", stageId: id, status: "blocked", contentDigest: inspection.contentDigest, manifestDigest: inspection.manifestDigest, boundaryDigest: digest(boundary), reasonCode: "verified-sandbox-unavailable" };
      return { ...resultBase, status: "blocked", evidenceDigest: digest(evidence), reason: "Executable skill staged but not evaluated or tested: no verified OS sandbox provider is available. Activation and execution remain unavailable; nothing ran." };
    }
    store.updateRevision(input.ownerId, revId, { status: "EVALUATED" }, ["STAGED"]);
    store.event(input.ownerId, skillId, revId, "EVALUATED", { riskVerdict: inspection.riskVerdict, findingsDigest: inspection.findingsDigest, sandboxBoundaryDigest: digest(boundary) });
    if (escalation) { store.updateRevision(input.ownerId, revId, { status: "AWAITING_APPROVAL" }, ["EVALUATED"]); return { ...resultBase, revisionStatus: "AWAITING_APPROVAL", status: "blocked", reason: "Declared permissions exceed the approved scope for this owner/skill. No test ran. A new explicit owner permission-scope approval is required before retesting and activation; approved scope is never widened silently." }; }
    if (input.deferTests) { store.event(input.ownerId, skillId, revId, "REVIEW_REQUIRED", { repository: input.github?.repository, ref: input.github?.ref, commit: input.github?.commit, tree: input.github?.tree, contentDigest: inspection.contentDigest, manifestDigest: inspection.manifestDigest, permissionsDigest: inspection.permissionsDigest, findingsDigest: inspection.findingsDigest, noExecution: true }); return { ...resultBase, revisionStatus: "EVALUATED", status: "blocked", reason: "Exact GitHub revision acquired and inspected. No tests, activation, dependency installation, or repository execution occurred. Review this immutable digest set, then separately authorize bounded tests." }; }
    return testRevision(store, input.ownerId, revId, input.options, input.signal, resultBase);
  });
}

/** Fetches only a full immutable Git commit into owner staging. Nothing from the repository is executed. */
export async function acquireGitHubExecutableSkill(input: { ownerId: number; repository: string; ref: string; commit: string; options?: ExecutableSkillOptions }): Promise<ExecutableSkillStageResult> {
  assertOwnerId(input.ownerId);
  const match = input.repository.match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})(?:\.git)?$/);
  if (!match || !/^refs\/(?:heads|tags)\/[A-Za-z0-9._/-]{1,110}$/.test(input.ref) || input.ref.split("/").some(part => !part || part === "." || part === ".." || part.startsWith(".")) || !/^[a-f0-9]{40}$/.test(input.commit)) throw new Error("GitHub acquisition requires a canonical github.com repository, fully qualified exact branch/tag ref, and full 40-character commit SHA.");
  const repository = `https://github.com/${match[1]}/${match[2].replace(/\.git$/, "")}.git`;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-github-acquire-"));
  const work = path.join(temp, "repo"); const sourcePath = path.join(temp, "source"); fs.mkdirSync(work); fs.mkdirSync(sourcePath);
  try {
    await execFile("git", ["init", "--quiet", work], { timeout: 15_000, maxBuffer: 1024 * 1024 });
    await execFile("git", ["-C", work, "remote", "add", "origin", repository], { timeout: 15_000, maxBuffer: 1024 * 1024 });
    await execFile("git", ["-C", work, "fetch", "--quiet", "--no-tags", "--depth=1", "origin", input.ref], { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 });
    await execFile("git", ["-C", work, "checkout", "--quiet", "--detach", "FETCH_HEAD"], { timeout: 15_000, maxBuffer: 1024 * 1024 });
    const { stdout: head } = await execFile("git", ["-C", work, "rev-parse", "HEAD"], { timeout: 15_000, maxBuffer: 1024 * 1024 });
    if (head.trim() !== input.commit) throw new Error("Fetched commit did not exactly match the requested immutable commit.");
    const { stdout: treeOutput } = await execFile("git", ["-C", work, "rev-parse", "HEAD^{tree}"], { timeout: 15_000, maxBuffer: 1024 * 1024 });
    const tree = treeOutput.trim();
    const { stdout: listing } = await execFile("git", ["-C", work, "ls-tree", "-r", "--full-tree", "-z", input.commit], { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 });
    const entries = listing.split("\0").filter(Boolean); if (entries.length > 256) throw new Error("GitHub revision has more than 256 tracked files; acquisition is blocked.");
    let total = 0;
    for (const entry of entries) {
      const tab = entry.indexOf("\t"); const meta = entry.slice(0, tab).split(" "); const file = entry.slice(tab + 1);
      if (meta[1] !== "blob" || !["100644", "100755"].includes(meta[0]) || !file || file.startsWith("/") || file.split("/").some(part => !part || part === "." || part === ".." || part.startsWith(".")) || /(^|\/)(?:node_modules|secrets|credentials|\.git)(?:\/|$)/i.test(file) || /^\.env/i.test(path.posix.basename(file))) throw new Error("GitHub revision contains an unsupported path or non-regular tracked object; acquisition is blocked.");
      if (!/\.(?:js|cjs|mjs|json|md|txt)$/i.test(file)) continue;
      const { stdout: bytes } = await execFile("git", ["-C", work, "show", `${input.commit}:${file}`], { encoding: "buffer", timeout: 15_000, maxBuffer: 256 * 1024 + 1 });
      total += bytes.length; if (!bytes.length || bytes.length > 256 * 1024 || total > 8 * 1024 * 1024) throw new Error("GitHub revision exceeds the bounded supported-file size; acquisition is blocked.");
      const destination = path.join(sourcePath, ...file.split("/")); fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, bytes, { flag: "wx", mode: 0o400 });
    }
    return await withSkillLock(input.ownerId, "github-acquisition", () => stageLocked({ ownerId: input.ownerId, sourcePath, authorizeTestExecution: true, options: input.options, github: { repository, ref: input.ref, commit: input.commit, tree }, deferTests: true }));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

/** Tests a previously reviewed immutable GitHub revision only after an owner callback approves exact digest bindings. */
export async function testAcquiredGitHubExecutableSkill(ownerId: number, revisionIdValue: string, approvalId: string, verifyApproval: VerifyExecutableSkillApproval, options: ExecutableSkillOptions & { signal?: AbortSignal } = {}) {
  assertOwnerId(ownerId); assertApprovalId(approvalId);
  const store = await ExecutableSkillStore.open(options); const revision = store.getRevision(ownerId, revisionIdValue);
  if (!revision || revision.provenance.kind !== "github-exact-commit" || revision.status !== "EVALUATED") throw new Error("Only an exact GitHub revision awaiting review can enter the test phase.");
  if (approvalUsed(store, ownerId, approvalId)) throw new Error("Approval id was already used; GitHub test approval replay is rejected.");
  verifyStagedFiles(revision, executableSkillsDataRoot(options));
  let accepted = false;
  try { accepted = await verifyApproval(approvalBinding(revision, approvalId)); } catch { accepted = false; }
  store.event(ownerId, revision.skillId, revision.revisionId, accepted ? "TEST_APPROVED" : "TEST_APPROVAL_REJECTED", { approvalId, github: revision.provenance.github, contentDigest: revision.contentDigest, manifestDigest: revision.manifestDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest, noExecution: !accepted });
  if (!accepted) throw new Error("Owner approval for exact GitHub content/revision digests was rejected; no test ran.");
  return testRevision(store, ownerId, revisionIdValue, options, options.signal);
}
async function testRevision(store: ExecutableSkillStore, ownerId: number, revId: string, options?: ExecutableSkillOptions, signal?: AbortSignal, base?: ExecutableSkillStageResult): Promise<ExecutableSkillStageResult> {
  const revision = store.getRevision(ownerId, revId);
  if (!revision) throw new Error("Executable skill revision does not exist for this owner.");
  const resultBase = base ?? { stageId: revision.stageId, revisionId: revId, skillId: revision.skillId, evidenceDigest: revision.evidenceDigest, testEvidenceDigest: revision.testEvidenceDigest, riskVerdict: revision.riskVerdict, findings: findingSummary(revision.findings), approvalRequirement: null, revisionStatus: revision.status };
  const root = executableSkillsDataRoot(options);
  const verified = await verifiedProvider();
  if (!verified) {
    const evidence = { version: "ryze-skill-testing-blocked-v1", contentDigest: revision.contentDigest, reasonCode: "verified-sandbox-unavailable" };
    return { ...resultBase, status: "blocked", evidenceDigest: digest(evidence), reason: "Testing blocked: no verified OS sandbox provider is available; no skill process ran." };
  }
  const controller = new AbortController();
  const relay = () => controller.abort();
  if (signal?.aborted) controller.abort(); else signal?.addEventListener("abort", relay, { once: true });
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    assertSignal(controller.signal);
    verifyStagedFiles(revision, root);
    const outcome = await runSkillCommand({ ownerId, revision, root, phase: "test", command: revision.manifest.testCommand, input: { value: 7 }, signal: controller.signal, timeoutMs: 6000, maxOutputBytes: 64 * 1024 });
    if (!outcome.evidence || controller.signal.aborted || outcome.result?.status !== "succeeded" || outcome.result.exitCode !== 0 || outcome.fileChanges.removed) {
      const evidenceDigest = outcome.evidence ? digest(outcome.evidence) : digest({ contentDigest: revision.contentDigest, status: "failed", reason: "test-failed-or-cancelled" });
      store.updateRevision(ownerId, revId, { status: "FAILED", evidenceDigest }, ["EVALUATED"]);
      store.event(ownerId, revision.skillId, revId, "FAILED", { phase: "test", evidenceDigest, reasonCode: "test-failed-or-cancelled", ...(outcome.networkAttempt ? { networkAttempt: outcome.networkAttempt } : {}) });
      return { ...resultBase, status: controller.signal.aborted ? "failed" : "failed", evidenceDigest, revisionStatus: "FAILED", reason: outcome.reason };
    }
    const evidence = outcome.evidence; const saved = saveEvidence(revision, evidence);
    const boundary = boundaryEvidence(verified.boundary);
    const updated = store.updateRevision(ownerId, revId, {
      status: "TESTED", evidenceDigest: saved.evidenceDigest, evidenceFileDigest: saved.fileDigest, testEvidenceDigest: saved.evidenceDigest,
      sandboxProvider: boundary.provider, sandboxLauncherDigest: boundary.launcherDigest, sandboxProbeDigest: boundary.probeDigest,
      sandboxWorkerIdentityDigest: evidence.worker?.identityDigest ?? null, sandboxBundleDigest: evidence.worker?.bundleDigest ?? null,
    }, ["EVALUATED"]);
    store.event(ownerId, revision.skillId, revId, "TESTED", { phase: "test", evidenceDigest: saved.evidenceDigest, evidenceFileDigest: saved.fileDigest, networkAttempt: evidence.networkAttempt, fileChanges: evidence.fileChanges, evidenceKind: evidence.evidenceKind, ...(evidence.worker ? { workerIdentityDigest: evidence.worker.identityDigest, bundleDigest: evidence.worker.bundleDigest } : {}) });
    return { ...resultBase, revisionStatus: "TESTED", status: "tested", evidenceDigest: saved.evidenceDigest, testEvidenceDigest: saved.evidenceDigest, approvalRequirement: { ...approvalBinding(updated, "<owner-approval-id>"), evidenceDigest: saved.evidenceDigest, note: "TESTED is not ACTIVE. Activation requires a new explicit owner approval callback bound to these exact owner/skill/revision/content/permission/findings digests and a verified sandbox. No auto-approval or network grant." }, reason: "Executable skill passed bounded tests in the verified sandbox, including denied network attempts. Staged copy is read-only; only a dedicated test workspace was writable. Awaiting explicit owner approval for activation." };
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", relay); }
}

/** Explicit scope grant for a larger revision; never changes the active pointer. */
export async function approveExecutableSkillPermissionSet(ownerId: number, revId: string, approvalId: string, verifyApproval: VerifyExecutableSkillApproval, input: { authorizeTestExecution: boolean; signal?: AbortSignal; options?: ExecutableSkillOptions }) {
  assertOwnerId(ownerId); assertApprovalId(approvalId);
  if (!input.authorizeTestExecution) throw new Error("Explicit owner authorization for permission-scope approval and testing is required.");
  const initial = await ExecutableSkillStore.open(input.options); const found = initial.getRevision(ownerId, revId);
  if (!found) throw new Error("Executable skill revision not found for this owner.");
  return withSkillLock(ownerId, found.skillId, async () => {
    const store = await ExecutableSkillStore.open(input.options); const revision = store.getRevision(ownerId, revId)!;
    if (!revision.permissionsEscalation || revision.status !== "AWAITING_APPROVAL") throw new Error("No pending wider permission scope exists for that revision.");
    if (approvalUsed(store, ownerId, approvalId)) throw new Error("Approval id was already used; replayed permission-scope approval is rejected.");
    verifyStagedFiles(revision, executableSkillsDataRoot(input.options));
    let accepted = false;
    try { accepted = await verifyApproval(approvalBinding(revision, approvalId)); } catch { accepted = false; }
    if (!accepted) { store.event(ownerId, revision.skillId, revId, "PERMISSION_SCOPE_APPROVAL_REJECTED", { approvalId, contentDigest: revision.contentDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest, noPermissionChange: true, noExecution: true }); throw new Error("Owner permission-scope approval callback rejected or could not verify the exact digest binding."); }
    store.sqlite.transaction(() => {
      store.updateRevision(ownerId, revId, { status: "EVALUATED", permissionsEscalation: false, permissionScopeApprovalId: approvalId, permissionScopeApprovedAt: new Date().toISOString(), approvedPermissions: [...revision.declaredPermissions] }, ["AWAITING_APPROVAL"]);
      const skill = assertOwnerSkill(store, ownerId, revision.skillId);
      skill.approvedPermissions = Array.from(new Set(skill.approvedPermissions.concat(revision.declaredPermissions))).sort();
      store.updateSkill(skill);
      store.event(ownerId, revision.skillId, revId, "PERMISSION_SCOPE_APPROVED", { approvalId, permissionsDigest: revision.permissionsDigest, activePointerUnchanged: true });
    })();
    return testRevision(store, ownerId, revId, input.options, input.signal);
  });
}

export async function activateExecutableSkill(ownerId: number, revId: string, approvalId: string, verifyApproval: VerifyExecutableSkillApproval, options: ExecutableSkillOptions & { signal?: AbortSignal } = {}) {
  assertOwnerId(ownerId); assertApprovalId(approvalId);
  const initial = await ExecutableSkillStore.open(options); const found = initial.getRevision(ownerId, revId);
  if (!found) throw new Error("Executable skill revision not found for this owner.");
  return withSkillLock(ownerId, found.skillId, async () => {
    const store = await ExecutableSkillStore.open(options); const revision = store.getRevision(ownerId, revId)!;
    if (revision.status !== "TESTED") throw new Error("Only a TESTED revision can be activated; no auto-approval, replay, or stale activation is permitted.");
    if (approvalUsed(store, ownerId, approvalId)) throw new Error("Approval id was already used; replay rejected.");
    const record = assertOwnerSkill(store, ownerId, revision.skillId);
    if (record.approvedPermissions.length > 0 && !permissionSubset(revision.declaredPermissions, record.approvedPermissions)) throw new Error("Declared permissions exceed the owner's approved permission scope; new approval required.");
    await requireVerifiedBoundary(revision);
    assertSignal(options.signal);
    verifyStagedFiles(revision, executableSkillsDataRoot(options)); verifyEvidence(revision);
    if (revision.manifestDigest !== manifestDigest(revision.manifest)) throw new Error("Executable skill manifest changed; activation blocked.");
    let accepted = false;
    try { accepted = await verifyApproval(approvalBinding(revision, approvalId)); } catch { accepted = false; }
    if (!accepted) { store.event(ownerId, revision.skillId, revId, "ACTIVATION_APPROVAL_REJECTED", { approvalId, contentDigest: revision.contentDigest, manifestDigest: revision.manifestDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest, noActivation: true }); throw new Error("Owner approval callback rejected or could not verify the exact owner/skill/revision/content/permission/findings digest binding."); }
    await requireVerifiedBoundary(revision);
    assertSignal(options.signal); verifyStagedFiles(revision, executableSkillsDataRoot(options)); verifyEvidence(revision);
    return store.sqlite.transaction(() => {
      const current = store.getRevision(ownerId, revId)!;
      if (current.status !== "TESTED" || current.manifestDigest !== revision.manifestDigest || current.contentDigest !== revision.contentDigest) throw new Error("Executable skill changed while awaiting owner approval.");
      const skill = assertOwnerSkill(store, ownerId, revision.skillId);
      if (skill.approvedPermissions.length > 0 && !permissionSubset(current.declaredPermissions, skill.approvedPermissions)) throw new Error("Permission scope exceeds the owner-approved baseline.");
      const previous = skill.activeRevisionId ? store.getRevision(ownerId, skill.activeRevisionId) : null;
      if (previous?.status === "ACTIVE") store.updateRevision(ownerId, previous.revisionId, { status: "APPROVED" }, ["ACTIVE"]);
      store.updateRevision(ownerId, revId, { status: "ACTIVE", approvalId, approvalAt: new Date().toISOString(), approvedPermissions: [...current.declaredPermissions], previousActiveRevisionId: previous?.revisionId ?? null }, ["TESTED"]);
      skill.stableRevisionId = previous?.revisionId ?? skill.stableRevisionId;
      skill.activeRevisionId = revId;
      skill.approvedPermissions = Array.from(new Set(skill.approvedPermissions.concat(current.declaredPermissions))).sort();
      store.updateSkill(skill);
      store.event(ownerId, revision.skillId, revId, "ACTIVATED", { approvalId, evidenceDigest: current.evidenceDigest, previousActiveRevisionId: previous?.revisionId ?? null, approvedPermissions: current.declaredPermissions, networkGranted: false });
      return { skillId: revision.skillId, revisionId: revId, status: "ACTIVE" as const, previousActiveRevisionId: previous?.revisionId ?? null, evidenceDigest: current.evidenceDigest, permissions: [...current.declaredPermissions] };
    })();
  });
}

export async function rollbackExecutableSkill(ownerId: number, skillId: string, targetRevisionId?: string, options: ExecutableSkillOptions = {}) {
  assertOwnerId(ownerId); assertSkillId(skillId);
  return withSkillLock(ownerId, skillId, async () => {
    const store = await ExecutableSkillStore.open(options);
    const skill = assertOwnerSkill(store, ownerId, skillId);
    if (!skill.activeRevisionId || !skill.stableRevisionId) throw new Error("No previous stable executable skill revision is available to roll back.");
    const current = store.getRevision(ownerId, skill.activeRevisionId);
    if (!current || current.status !== "ACTIVE") throw new Error("Active executable skill pointer is missing or inconsistent.");
    const target = store.getRevision(ownerId, targetRevisionId ?? skill.stableRevisionId);
    if (!target || target.skillId !== skillId || target.revisionId === current.revisionId || target.status !== "APPROVED" || !target.approvalId || !permissionSubset(target.declaredPermissions, skill.approvedPermissions)) throw new Error("Rollback target must be a retained, TESTED, previously approved stable revision of this same owner/skill; no pointer or approval widening is permitted.");
    await requireVerifiedBoundary(target); verifyStagedFiles(target, executableSkillsDataRoot(options)); verifyEvidence(target);
    return store.sqlite.transaction(() => {
      const currentNow = store.getRevision(ownerId, current.revisionId)!; const skillNow = assertOwnerSkill(store, ownerId, skillId);
      if (currentNow.status !== "ACTIVE" || skillNow.activeRevisionId !== currentNow.revisionId) throw new Error("Active pointer changed during rollback; refusing stale rollback.");
      store.updateRevision(ownerId, currentNow.revisionId, { status: "APPROVED" }, ["ACTIVE"]);
      store.updateRevision(ownerId, target.revisionId, { status: "ACTIVE" }, ["APPROVED"]);
      skillNow.activeRevisionId = target.revisionId; skillNow.stableRevisionId = currentNow.revisionId;
      store.updateSkill(skillNow);
      store.event(ownerId, skillId, target.revisionId, "ROLLED_BACK", { fromRevisionId: currentNow.revisionId, activeRevisionId: target.revisionId, retainedRevisions: [currentNow.revisionId, target.revisionId], evidenceDigest: target.evidenceDigest });
      return { skillId, activeRevisionId: target.revisionId, rolledBackFrom: currentNow.revisionId, retainedRevisions: [currentNow.revisionId, target.revisionId], evidenceDigest: target.evidenceDigest };
    })();
  });
}

export async function disableExecutableSkill(ownerId: number, skillId: string, options: ExecutableSkillOptions = {}) {
  assertOwnerId(ownerId); assertSkillId(skillId);
  return withSkillLock(ownerId, skillId, async () => {
    const store = await ExecutableSkillStore.open(options); const skill = assertOwnerSkill(store, ownerId, skillId);
    if (!skill.activeRevisionId) return { skillId, status: "DISABLED" as const, disabledRevisionId: null };
    const active = store.getRevision(ownerId, skill.activeRevisionId);
    if (!active || active.status !== "ACTIVE") throw new Error("Active executable skill pointer is inconsistent; disable was refused.");
    return store.sqlite.transaction(() => {
      store.updateRevision(ownerId, active.revisionId, { status: "APPROVED" }, ["ACTIVE"]);
      skill.activeRevisionId = null; store.updateSkill(skill);
      store.event(ownerId, skillId, active.revisionId, "DISABLED", { disabledRevisionId: active.revisionId, contentDigest: active.contentDigest, approvalId: active.approvalId, retained: true, noExecution: true });
      return { skillId, status: "DISABLED" as const, disabledRevisionId: active.revisionId };
    })();
  });
}

export async function runActiveExecutableSkill(ownerId: number, skillId: string, input: Record<string, unknown>, options: ExecutableSkillRunOptions = {}): Promise<ExecutableSkillRunResult> {
  assertOwnerId(ownerId); assertSkillId(skillId); safeInput(input); assertSignal(options.signal);
  if (options.idempotencyKey !== undefined && (!/^[A-Za-z0-9_.:-]{8,160}$/.test(options.idempotencyKey))) throw new Error("Executable skill run idempotency key is invalid.");
  return withSkillLock(ownerId, skillId, async () => {
    const store = await ExecutableSkillStore.open(options);
    if (options.idempotencyKey) {
      const previous = store.listEvents(ownerId, skillId, 100).find(event => event.action === "RUN_COMPLETED" && event.detail.idempotencyKey === options.idempotencyKey);
      if (previous) throw new Error("This executable skill run request was already completed for this owner; replay is rejected.");
    }
    const skill = assertOwnerSkill(store, ownerId, skillId);
    if (!skill.activeRevisionId) throw new Error("No active executable skill exists for this owner.");
    const revision = store.getRevision(ownerId, skill.activeRevisionId);
    if (!revision || revision.status !== "ACTIVE" || !revision.approvalId || !permissionSubset(revision.declaredPermissions, revision.approvedPermissions) || !permissionSubset(revision.declaredPermissions, skill.approvedPermissions) || revision.manifestDigest !== manifestDigest(revision.manifest)) throw new Error("Active executable skill approval/permission/manifest binding is invalid; execution is blocked.");
    const inputValue = safeInput(input);
    if (revision.manifest.inputSchema && validateSkillJsonSchema(revision.manifest.inputSchema, inputValue.value).length) throw new Error("Executable skill input failed its approved schema.");
    await requireVerifiedBoundary(revision);
    assertSignal(options.signal);
    const root = executableSkillsDataRoot(options);
    verifyStagedFiles(revision, root); verifyEvidence(revision);
    const controller = new AbortController();
    const relay = () => controller.abort();
    if (options.signal?.aborted) controller.abort(); else options.signal?.addEventListener("abort", relay, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.min(30_000, boundedNumber(options.timeoutMs, 6000, 10_000) + 5000));
    const journal = store.claimRunJournal(ownerId, skillId, revision.revisionId, { contentDigest: revision.contentDigest, approvalId: revision.approvalId, permissionsDigest: revision.permissionsDigest, idempotencyKey: options.idempotencyKey ?? null, networkGranted: false });
    const heartbeat = setInterval(() => { try { store.heartbeatRunning(ownerId); } catch { controller.abort(); } }, 1000);
    try {
      assertSignal(controller.signal); verifyStagedFiles(revision, root);
      const outcome = await runSkillCommand({ ownerId, revision, root, phase: "run", command: [process.execPath, revision.manifest.entrypoint], input: inputValue.value, signal: controller.signal, timeoutMs: options.timeoutMs ?? 6000, maxOutputBytes: options.maxOutputBytes ?? MAX_EXECUTABLE_SKILL_OUTPUT_BYTES, port: options.networkProbePort });
      const evidenceDigest = outcome.evidence ? digest(outcome.evidence) : digest({ ownerId, revisionId: revision.revisionId, phase: "run", status: "failed", contentDigest: revision.contentDigest, reason: "bounded-execution-failed" });
      const cancelled = controller.signal.aborted || outcome.result?.status === "cancelled";
      const completed = outcome.output !== null && outcome.result?.status === "succeeded" && outcome.result.exitCode === 0;
      const status = cancelled ? "cancelled" : completed ? "completed" : outcome.result?.status === "launch_failed" ? "blocked" : "failed";
      store.finishRunJournal(ownerId, journal.eventId, timedOut ? "RUN_TIMED_OUT" : cancelled ? "RUN_CANCELLED" : completed ? "RUN_COMPLETED" : "RUN_BLOCKED", { contentDigest: revision.contentDigest, approvalId: revision.approvalId, evidenceDigest, idempotencyKey: options.idempotencyKey ?? null, permissions: revision.declaredPermissions, outputDigest: outcome.evidence?.outputDigest ?? null, fileChanges: outcome.fileChanges, noReplay: true });
      return { skillId, revisionId: revision.revisionId, status: cancelled && !timedOut ? "cancelled" : status, output: completed ? outcome.output : null, evidenceDigest, journalId: journal.eventId, reason: outcome.reason };
    } catch {
      const evidenceDigest = digest({ ownerId, skillId, revisionId: revision.revisionId, status: controller.signal.aborted ? "cancelled" : "failed", contentDigest: revision.contentDigest, reason: "execution-check-failed" });
      store.finishRunJournal(ownerId, journal.eventId, timedOut ? "RUN_TIMED_OUT" : controller.signal.aborted ? "RUN_CANCELLED" : "RUN_BLOCKED", { contentDigest: revision.contentDigest, evidenceDigest, idempotencyKey: options.idempotencyKey ?? null, reasonCode: timedOut ? "bounded-timeout" : "sandbox-or-tamper-check-failed", noReplay: true });
      return { skillId, revisionId: revision.revisionId, status: timedOut ? "failed" : controller.signal.aborted ? "cancelled" : "blocked", output: null, evidenceDigest, journalId: journal.eventId, reason: "Executable skill execution was blocked, timed out, or cancelled by its verified sandbox, integrity, or lifecycle checks. Raw error/output was withheld; no replay occurred." };
    } finally { clearTimeout(timer); clearInterval(heartbeat); options.signal?.removeEventListener("abort", relay); }
  });
}

function safeView(revision: ExecutableSkillRevision) {
  return { revisionId: revision.revisionId, revisionLabel: revision.revisionLabel, skillId: revision.skillId, name: revision.manifest.name, version: revision.manifest.version, status: revision.status, contentDigest: revision.contentDigest, manifestDigest: revision.manifestDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest, evidenceDigest: revision.evidenceDigest, permissions: revision.declaredPermissions, approvedPermissions: revision.approvedPermissions, permissionsEscalation: revision.permissionsEscalation, approvalId: revision.approvalId, sandboxProvider: revision.sandboxProvider, sourceLabel: revision.sourceLabel, findings: findingSummary(revision.findings), createdAt: new Date(revision.createdAt).toISOString(), updatedAt: new Date(revision.updatedAt).toISOString(), networkGranted: false };
}
export async function getExecutableSkillStatus(ownerId: number, skillId?: string, options: ExecutableSkillOptions = {}) {
  assertOwnerId(ownerId); if (skillId) assertSkillId(skillId);
  const store = await ExecutableSkillStore.open(options);
  const skills = skillId ? [assertOwnerSkill(store, ownerId, skillId)] : store.listSkills(ownerId);
  const currentBoundary = await inspectSandboxBoundary();
  const provider = currentBoundary.status === "enforced" ? await getVerifiedSandboxProvider() : null;
  const readiness = executableSkillRuntimeReadiness(currentBoundary, provider);
  return { sandbox: currentBoundary, lifecycleImplementation: "discover-inspect-evaluate-stage-test-owner-approve-activate-run-rollback", activationAvailability: readiness.ready ? "available_after_exact_owner_approval_and_verified_test" : "unavailable_blocked", executionReadiness: readiness, interruptedRuns: store.listEvents(ownerId).filter(event => event.action === "RUN_INTERRUPTED").map(event => event.eventId), activeRunJournals: store.listEvents(ownerId).filter(event => event.action === "RUN_STARTED").map(event => event.eventId), skills: skills.map(skill => ({ skillId: skill.skillId, activeRevisionId: skill.activeRevisionId, stableRevisionId: skill.stableRevisionId, approvedPermissions: skill.approvedPermissions, revisions: store.listRevisions(ownerId, skill.skillId).map(safeView), recentEvents: store.listEvents(ownerId, skill.skillId, 10) })), boundary: { noAutoApproval: true, noNetworkGrant: true, rawOutputPersisted: false, concurrentRunJournalsPerOwner: 1, routineStatusJournalMutation: false } };
}

/** Explicit lead-owned startup recovery; never invoked by a routine status or run. */
export async function reconcileInterruptedExecutableSkills(ownerId: number, options: ExecutableSkillOptions = {}) {
  assertOwnerId(ownerId);
  const store = await ExecutableSkillStore.open(options);
  return store.reconcileRunning(ownerId, { startup: true });
}

let approvalVerifier: VerifyExecutableSkillApproval | undefined;
/** Lead wires this once to the canonical owner-approval record verifier. */
export function configureExecutableSkillApprovalVerifier(verifier: VerifyExecutableSkillApproval | undefined) { approvalVerifier = verifier; }
export function requireExecutableSkillApprovalVerifier() { if (!approvalVerifier) throw new Error("Executable skill approval verifier is not configured; owner approval cannot be verified and no activation is allowed."); return approvalVerifier; }
function contextOwner(context?: OpenCodeToolCallContext) { if (!context) throw new Error("Authenticated owner context is required."); assertOwnerId(context.ownerId); return context.ownerId; }
const emptyInput = z.object({}).strict();
const stageInputSchema = z.object({ sourcePath: z.string().min(1).max(4096), catalogSource: z.enum(["ecc", "public"]).optional(), catalogItemId: z.string().min(1).max(240).optional(), search: z.string().max(160).optional(), authorizeTestExecution: z.literal(true) }).strict();
const runInputSchema = z.object({ skillId: z.string().regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/).max(80), input: z.record(z.string(), z.unknown()).default({}), idempotencyKey: z.string().min(8).max(160).optional() }).strict();
const viewSchema = z.object({ revisionId: z.string(), revisionLabel: z.string(), skillId: z.string(), name: z.string(), version: z.string(), status: z.enum(["STAGED", "EVALUATED", "TESTED", "AWAITING_APPROVAL", "APPROVED", "ACTIVE", "REJECTED", "FAILED", "ROLLED_BACK"]), contentDigest: z.string(), manifestDigest: z.string(), permissionsDigest: z.string(), findingsDigest: z.string(), evidenceDigest: z.string().nullable(), permissions: z.array(z.string()), approvedPermissions: z.array(z.string()), permissionsEscalation: z.boolean(), approvalId: z.string().nullable(), sandboxProvider: z.string().nullable(), sourceLabel: z.string(), findings: z.array(z.object({ code: z.string(), severity: z.string(), message: z.string() })), createdAt: z.string(), updatedAt: z.string(), networkGranted: z.literal(false) });
const stageResultSchema = z.object({ stageId: z.string(), revisionId: z.string().nullable(), skillId: z.string().nullable(), status: z.enum(["blocked", "tested", "failed", "rejected"]), revisionStatus: z.enum(["STAGED", "EVALUATED", "TESTED", "AWAITING_APPROVAL", "APPROVED", "ACTIVE", "REJECTED", "FAILED", "ROLLED_BACK"]).nullable(), evidenceDigest: z.string().nullable(), testEvidenceDigest: z.string().nullable(), riskVerdict: z.enum(["allowed", "rejected", "unknown"]), findings: z.array(z.object({ code: z.string(), severity: z.string(), message: z.string() })), approvalRequirement: z.object({ ownerId: z.number(), skillId: z.string(), revisionId: z.string(), contentDigest: z.string(), permissionsDigest: z.string(), findingsDigest: z.string(), approvalId: z.string(), evidenceDigest: z.string(), note: z.string() }).nullable(), reason: z.string() });
const runResultSchema = z.object({ skillId: z.string(), revisionId: z.string(), status: z.enum(["completed", "failed", "blocked", "cancelled"]), output: z.unknown().nullable(), evidenceDigest: z.string(), journalId: z.string(), reason: z.string() });

/** Register only with the lead-wired approval callback present; no auto-approval. */
export function registerExecutableSkillTools(registry: OpenCodeToolRegistry): void {
  registry.register({
    name: "ryze_skill_executable_status", description: "Inspect the authenticated owner's durable executable-skill lifecycle, version history, approvals and evidence digests, plus the independently verified OS sandbox provider status. Read-only; never runs acquired code or returns raw command output.", risk: "L0_READ", inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => emptyInput.parse(value), validateResult: value => z.record(z.string(), z.unknown()).parse(value),
    execute: async (_value, context) => getExecutableSkillStatus(contextOwner(context)), timeoutMs: 20_000, maxResultBytes: 96_000,
  });
  registry.register({
    name: "ryze_skill_stage_executable", description: "Explicitly authorized owner-local executable-skill inspection/evaluation/isolated staging/testing. No URL fetch or package installation. Requires verified OS sandbox, no network, bounded tests, deterministic findings, and a subsequent fresh owner approval; never activates code.", risk: "L2_CONTROLLED_EXECUTION", inputSchema: { type: "object", properties: { sourcePath: { type: "string", maxLength: 4096 }, catalogSource: { type: "string", enum: ["ecc", "public"] }, catalogItemId: { type: "string", maxLength: 240 }, search: { type: "string", maxLength: 160 }, authorizeTestExecution: { type: "boolean", const: true } }, required: ["sourcePath", "authorizeTestExecution"], additionalProperties: false },
    validateInput: value => stageInputSchema.parse(value), validateResult: value => stageResultSchema.parse(value),
    execute: async (value, context) => { const ownerId = contextOwner(context); if (!context!.ownerConfirmed) throw new Error("Explicit owner confirmation for sandboxed test execution is required."); return stageExecutableSkill({ ...stageInputSchema.parse(value), ownerId }); }, timeoutMs: 30_000, maxResultBytes: 32_000,
  });
  registry.register({
    name: "ryze_skill_acquire_github_revision", description: "Fetch and inspect a public GitHub repository URL or owner/name. If commit is omitted, resolve the requested ref (default main) to its exact commit and record immutable provenance before staging; acquisition does not test, install dependencies, activate, or execute code.", risk: "L2_CONTROLLED_EXECUTION", inputSchema: { type: "object", properties: { repository: { type: "string", maxLength: 240 }, ref: { type: "string", maxLength: 120 }, commit: { type: "string", pattern: "^[a-f0-9]{40}$" } }, required: ["repository"], additionalProperties: false },
    validateInput: value => z.object({ repository: z.string().min(1).max(240), ref: z.string().min(1).max(120).optional(), commit: z.string().regex(/^[a-f0-9]{40}$/).optional() }).strict().parse(value), validateResult: value => stageResultSchema.parse(value),
    execute: async (value, context) => { const ownerId = contextOwner(context); if (!context!.ownerConfirmed) throw new Error("Explicit owner confirmation for GitHub network acquisition is required."); const input = z.object({ repository: z.string().min(1).max(240), ref: z.string().min(1).max(120).optional(), commit: z.string().regex(/^[a-f0-9]{40}$/).optional() }).strict().parse(value); const repository = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}(?:\.git)?$/.test(input.repository) ? input.repository : `https://github.com/${input.repository.replace(/^\/+|\/+$/g, "")}.git`; const rawRef = input.ref?.trim() || "main"; const ref = rawRef.startsWith("refs/") ? rawRef : `refs/heads/${rawRef}`; let commit = input.commit; if (!commit) { const { stdout } = await execFile("git", ["ls-remote", repository, ref], { timeout: 30_000, maxBuffer: 1024 * 1024 }); commit = stdout.trim().split(/\s+/)[0]; } if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("The public GitHub ref did not resolve to a full commit SHA."); return acquireGitHubExecutableSkill({ ownerId, repository, ref, commit }); }, timeoutMs: 60_000, maxResultBytes: 32_000,
  });
  registry.register({
    name: "ryze_skill_test_github_revision", description: "Run bounded sandbox tests only for a previously acquired GitHub revision after a fresh owner approval bound to its exact content, manifest, permissions, findings, repository/ref/commit/tree and approval id. No activation is performed.", risk: "L2_CONTROLLED_EXECUTION", inputSchema: { type: "object", properties: { revisionId: { type: "string", pattern: "^skill_revision_[A-Za-z0-9_-]{8,80}$" }, approvalId: { type: "string", minLength: 1, maxLength: 160 } }, required: ["revisionId", "approvalId"], additionalProperties: false },
    validateInput: value => z.object({ revisionId: z.string().regex(/^skill_revision_[A-Za-z0-9_-]{8,80}$/), approvalId: z.string().min(1).max(160) }).strict().parse(value), validateResult: value => stageResultSchema.parse(value),
    execute: async (value, context) => { const ownerId = contextOwner(context); if (!context!.ownerConfirmed) throw new Error("Fresh explicit owner confirmation for testing the exact GitHub revision is required."); const input = z.object({ revisionId: z.string().regex(/^skill_revision_[A-Za-z0-9_-]{8,80}$/), approvalId: z.string().min(1).max(160) }).strict().parse(value); return testAcquiredGitHubExecutableSkill(ownerId, input.revisionId, input.approvalId, requireExecutableSkillApprovalVerifier()); }, timeoutMs: 35_000, maxResultBytes: 32_000,
  });
  registry.register({
    name: "ryze_skill_activate_executable", description: "Activate only an exact TESTED executable-skill revision with fresh owner approval bound to owner/skill/revision/content/permission/findings digests, matching immutable evidence, approved permission scope, and a reverified OS sandbox. Replay and stale/tampered approvals are rejected; previous stable revision is retained.", risk: "L2_CONTROLLED_EXECUTION", inputSchema: { type: "object", properties: { revisionId: { type: "string", pattern: "^skill_revision_[A-Za-z0-9_-]{8,80}$" }, approvalId: { type: "string", minLength: 1, maxLength: 160 } }, required: ["revisionId", "approvalId"], additionalProperties: false },
    validateInput: value => z.object({ revisionId: z.string().regex(/^skill_revision_[A-Za-z0-9_-]{8,80}$/), approvalId: z.string().min(1).max(160) }).strict().parse(value), validateResult: value => z.object({ skillId: z.string(), revisionId: z.string(), status: z.literal("ACTIVE"), previousActiveRevisionId: z.string().nullable(), evidenceDigest: z.string(), permissions: z.array(z.string()) }).strict().parse(value),
    execute: async (value, context) => { const ownerId = contextOwner(context); if (!context!.ownerConfirmed) throw new Error("Explicit owner confirmation for activation is required."); const input = z.object({ revisionId: z.string().regex(/^skill_revision_[A-Za-z0-9_-]{8,80}$/), approvalId: z.string().min(1).max(160) }).strict().parse(value); return activateExecutableSkill(ownerId, input.revisionId, input.approvalId, requireExecutableSkillApprovalVerifier()); }, timeoutMs: 25_000, maxResultBytes: 16_000,
  });
  registry.register({
    name: "ryze_skill_rollback_executable", description: "Explicitly switch this owner's active executable-skill pointer back to its retained last stable approved TESTED revision. Re-verifies immutable evidence and OS sandbox; retains both revisions and audits rollback. Never runs or reapproves code.", risk: "L2_CONTROLLED_EXECUTION", inputSchema: { type: "object", properties: { skillId: { type: "string", maxLength: 80 }, targetRevisionId: { type: "string", pattern: "^skill_revision_[A-Za-z0-9_-]{8,80}$" } }, required: ["skillId"], additionalProperties: false },
    validateInput: value => z.object({ skillId: z.string().regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/).max(80), targetRevisionId: z.string().regex(/^skill_revision_[A-Za-z0-9_-]{8,80}$/).optional() }).strict().parse(value), validateResult: value => z.object({ skillId: z.string(), activeRevisionId: z.string(), rolledBackFrom: z.string(), retainedRevisions: z.array(z.string()), evidenceDigest: z.string().nullable() }).strict().parse(value),
    execute: async (value, context) => { const ownerId = contextOwner(context); if (!context!.ownerConfirmed) throw new Error("Explicit owner confirmation for rollback is required."); const input = z.object({ skillId: z.string().regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/).max(80), targetRevisionId: z.string().regex(/^skill_revision_[A-Za-z0-9_-]{8,80}$/).optional() }).strict().parse(value); return rollbackExecutableSkill(ownerId, input.skillId, input.targetRevisionId); }, timeoutMs: 25_000, maxResultBytes: 16_000,
  });
  registry.register({
    name: "ryze_skill_disable_executable", description: "Disable the currently active executable capability by clearing its active pointer without deleting or running code. Retains revisions/evidence for audited rollback or a separately approved reactivation; requires explicit owner confirmation.", risk: "L2_CONTROLLED_EXECUTION", inputSchema: { type: "object", properties: { skillId: { type: "string", maxLength: 80 } }, required: ["skillId"], additionalProperties: false },
    validateInput: value => z.object({ skillId: z.string().regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/).max(80) }).strict().parse(value), validateResult: value => z.object({ skillId: z.string(), status: z.literal("DISABLED"), disabledRevisionId: z.string().nullable() }).strict().parse(value),
    execute: async (value, context) => { const ownerId = contextOwner(context); if (!context!.ownerConfirmed) throw new Error("Explicit owner confirmation for disable is required."); const input = z.object({ skillId: z.string().regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/).max(80) }).strict().parse(value); return disableExecutableSkill(ownerId, input.skillId); }, timeoutMs: 20_000, maxResultBytes: 8_000,
  });
  registry.register({
    name: "ryze_skill_run_executable", description: "Run only the owner's approved ACTIVE executable-skill revision in its verified OS sandbox with its exact immutable permissions/digests. No network, no raw output journal, bounded JSON input/output, cancellable process tree, one process per owner/skill, restart uncertainty is interrupted without replay. Requires explicit owner confirmation for L2 execution.", risk: "L2_CONTROLLED_EXECUTION", inputSchema: { type: "object", properties: { skillId: { type: "string", maxLength: 80 }, input: { type: "object" }, idempotencyKey: { type: "string", minLength: 8, maxLength: 160 } }, required: ["skillId"], additionalProperties: false },
    validateInput: value => runInputSchema.parse(value), validateResult: value => runResultSchema.parse(value),
    execute: async (value, context) => { const ownerId = contextOwner(context); if (!context!.ownerConfirmed) throw new Error("Explicit owner confirmation for sandboxed skill execution is required."); const input = runInputSchema.parse(value); return runActiveExecutableSkill(ownerId, input.skillId, input.input, { idempotencyKey: input.idempotencyKey }); }, timeoutMs: 30_000, maxResultBytes: 96_000,
  });
}

export async function describeExecutableSkillCapabilities(): Promise<CapabilityEntry[]> {
  const boundary = await inspectSandboxBoundary();
  const provider = boundary.status === "enforced" ? await getVerifiedSandboxProvider() : null;
  const readiness = executableSkillRuntimeReadiness(boundary, provider);
  const enforced = readiness.ready;
  const isolated = boundary.status === "enforced";
  const executionLabel = isolated ? "Verified OS sandbox for executable skills" : "UNCONTAINED owner-authorized direct host execution";
  const executionDescription = isolated ? "Runtime-probed OS containment for acquired code: filesystem default-deny, network denial, descendants, and process-tree cancellation." : "Explicit owner-authorized direct host execution for acquired code; no filesystem, network, or process isolation is claimed.";
  const executionSafety = isolated ? readiness.reason : "UNCONTAINED; the Ryze account may access available files, processes, and network resources. This is not enforced OS containment or WS2 security acceptance.";
  return [
    { id: "skills.executable_os_sandbox", label: executionLabel, category: "governed_execution", description: executionDescription, states: enforced ? ["present_in_source", "installed", "enabled", "healthy"] : ["present_in_source", "installed", "unavailable"], disposition: enforced ? "available_now" : "unavailable", requiresOwnerAction: !enforced, detail: `${boundary.mechanism}; provider=${boundary.provider}; network=${boundary.providerEgress}; filesystem=${boundary.filesystemIsolation}; descendants=${boundary.childProcessCoverage}. ${executionSafety}`.slice(0, 300) },
    { id: "skills.executable_lifecycle", label: "Progressive executable-skill acquisition lifecycle", category: "skill", description: "Local discovery, manifest/provenance inspection, deterministic security evaluation, read-only staging, bounded sandbox tests, durable revisions, explicit owner approval, activation, execution, and retained-version rollback.", states: ["present_in_source", "installed", "registered", ...(enforced ? ["enabled" as const] : ["unavailable" as const])], disposition: enforced ? "available_now" : "unavailable", requiresOwnerAction: true, detail: `Activation=${enforced ? "available only after TESTED + fresh exact owner approval; no auto-approval" : "blocked; no process runs"}. ${readiness.reason} ${isolated ? "Runtime execution grants derive only from approved permissions; network is never granted." : "UNCONTAINED direct host execution remains explicitly owner-authorized only."}`.slice(0, 500) },
    { id: "skills.executable_catalog_discovery", label: "Executable skill discovery without remote code fetch", category: "skill", description: "Pinned ECC/public catalog discovery plus bounded owner-provided local executable source inspection. Catalog URLs are provenance only.", states: ["present_in_source", "installed", "registered", "enabled"], disposition: "available_now", requiresOwnerAction: true, detail: "No arbitrary URLs, package installation, catalog-only code, or implicit executable activation. A local source directory with skill.json/ryze-skill.json is required." },
    { id: "skills.executable_tools", label: "Owner-confirmed executable-skill tools and private Telegram controls", category: "opencode_tool", description: "Status, stage/test, activate, rollback, and run tools plus /skills executable private Telegram commands.", states: ["present_in_source", "installed", "registered"], disposition: enforced ? "available_after_setup" : "unavailable", requiresOwnerAction: true, detail: "Registration is not proof of plugin exposure or live invocation. Parent integration must register tools, generated plugin permissions, private-chat routing, and exact approval verifier; those shared files are not modified by WS2." },
  ];
}
