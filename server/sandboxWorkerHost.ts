import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { digest, sha256 } from "./governedExecutableSkillInspection";
import type { VerifiedSandboxProvider } from "./sandboxBoundary";
import type { ExecutableSkillRunBundle } from "./sandboxRunBundle";
import {
  WORKER_BUNDLE_VERSION, parseWorkerResponse, serializeWorkerRequest, validateWorkerRequest,
  type WorkerLimits, type WorkerRequest, type WorkerResponse, type WorkerSkillRequest, type WorkerStatus,
} from "./workerProtocol";

/**
 * Host-side orchestration for the Hyper-V VM worker transport.
 *
 * Everything platform-independent lives here: transfer staging, request
 * serialization, strict result parsing, output collection and host-side
 * tamper checks. Providers only move bytes into the worker VM and run the
 * fixed worker entrypoint.
 */

/** Fail-closed identity of a verified worker VM/provider. Every field is required. */
export type SandboxWorkerIdentity = {
  provider: "windows-hyperv-vm";
  mechanism: string;
  isolationMode: "hyperv-vm";
  vmIdentityDigest: string;
  imageDigest: string;
  runtimeVersion: string;
  runtimeExecutableDigest: string;
  workerRuntimeDigest: string;
  launcherDigest: string;
  hostCompatibilityMarker: string;
  networkConfigurationDigest: string;
};

export type WorkerTransportRequest = {
  runId: string;
  transferDir: string;
  requestFile: string;
  outputDir: string;
  cancelFile: string;
  timeoutMs: number;
  limits: WorkerLimits;
  signal?: AbortSignal;
  /** Boundary probe only: a protected host file the worker must not be able to read. */
  protectedHostFile?: string;
};

export type WorkerTransportResult = {
  status: "completed" | "timed_out" | "cancelled" | "launch_failed" | "blocked";
  exitCode: number | null;
  durationMs: number;
  /** Whether the provider proved that guest-side temporary transfer state was removed. */
  guestTransferCleanup: "verified" | "not-verified";
  reason?: string;
};

export interface ExecutableSkillWorkerProvider extends Omit<VerifiedSandboxProvider, "id" | "runWorker" | "workerIdentity"> {
  readonly id: "windows-hyperv-vm";
  readonly workerIdentity: SandboxWorkerIdentity;
  runWorker(request: WorkerTransportRequest): Promise<WorkerTransportResult>;
}

/** A verified VM worker provider additionally seeds the protected probe file and exposes probe targets. */
export interface HypervVmWorkerProvider extends ExecutableSkillWorkerProvider {
  prepareProtected(transferDir: string, protectedHostFile: string): Promise<void>;
  probeTargets: import("./sandboxWorkerBoundaryProbe").WorkerProbeTargets;
}

export const WORKER_IDENTITY_FIELDS = [
  "provider", "mechanism", "isolationMode", "vmIdentityDigest", "imageDigest", "runtimeVersion",
  "runtimeExecutableDigest", "workerRuntimeDigest", "launcherDigest", "hostCompatibilityMarker", "networkConfigurationDigest",
] as const;

export function workerIdentityDigest(identity: SandboxWorkerIdentity) {
  return digest(identity as unknown as Record<string, unknown>);
}

/** Returns the first reason an identity is incomplete, or null when complete. */
export function workerIdentityProblem(identity: Partial<SandboxWorkerIdentity> | null | undefined): string | null {
  if (!identity) return "worker identity is missing";
  for (const field of WORKER_IDENTITY_FIELDS) {
    const value = (identity as Record<string, unknown>)[field];
    if (typeof value !== "string" || value.length === 0 || value.length > 256) return `worker identity field ${field} is missing or unbounded`;
  }
  if (identity.provider !== "windows-hyperv-vm" || identity.isolationMode !== "hyperv-vm") return "worker identity provider/isolation mode is not the verified Hyper-V VM worker";
  for (const field of ["vmIdentityDigest", "imageDigest", "runtimeExecutableDigest", "workerRuntimeDigest", "launcherDigest", "networkConfigurationDigest"]) {
    if (!/^[a-f0-9]{64}$/.test((identity as Record<string, unknown>)[field] as string)) return `worker identity field ${field} is not a lowercase SHA-256 digest`;
  }
  if (!/^v\d+\.\d+\.\d+$/.test(identity.runtimeVersion as string)) return "worker runtime version is not pinned";
  if (!/^[A-Za-z0-9 .;:_=+-]{1,200}$/.test(identity.hostCompatibilityMarker as string)) return "host compatibility marker is invalid";
  return null;
}

function walk(root: string, relative = ""): Array<{ path: string; size: number; sha256: string }> {
  const files: Array<{ path: string; size: number; sha256: string }> = [];
  for (const name of fs.readdirSync(root).sort()) {
    const absolute = path.join(root, name);
    const rel = relative ? `${relative}/${name}` : name;
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error("Worker transfer cannot contain symlinks.");
    if (stat.isDirectory()) files.push(...walk(absolute, rel));
    else if (stat.isFile()) files.push({ path: rel, size: stat.size, sha256: sha256(fs.readFileSync(absolute)) });
    else throw new Error("Worker transfer contains a non-regular file.");
  }
  return files;
}

export function transferBundleDigest(bundleDir: string) {
  return digest({ version: WORKER_BUNDLE_VERSION, files: walk(bundleDir) });
}

function copyReadOnly(sourceRoot: string, targetRoot: string) {
  fs.mkdirSync(targetRoot, { recursive: true, mode: 0o700 });
  for (const file of walk(sourceRoot)) {
    const target = path.join(targetRoot, ...file.path.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, fs.readFileSync(path.join(sourceRoot, ...file.path.split("/"))), { flag: "wx", mode: 0o400 });
  }
}

function forceRemove(root: string) {
  if (!fs.existsSync(root)) return;
  const visit = (target: string) => {
    const stat = fs.lstatSync(target);
    if (stat.isDirectory()) { try { fs.chmodSync(target, 0o700); } catch { /* best effort */ } for (const name of fs.readdirSync(target)) visit(path.join(target, name)); }
  };
  visit(root);
  fs.rmSync(root, { recursive: true, force: true });
}

export type WorkerTransfer = {
  runId: string;
  request: WorkerRequest;
  transferDir: string;
  bundleDir: string;
  outputDir: string;
  requestFile: string;
  requestDigest: string;
  cancelFile: string;
  cleanup: () => void;
};

/**
 * Stages the immutable bundle and the single request file into a fresh transfer
 * directory. Probe requests need the final transfer path, so the request may be
 * produced by `requestFor(transferDir)` after the directory exists.
 */
export function stageWorkerTransfer(input: { bundleDir?: string; request?: WorkerRequest; requestFor?: (transferDir: string) => WorkerRequest; protectedContent?: string; parent?: string }): WorkerTransfer {
  const parent = path.resolve(input.parent ?? os.tmpdir());
  if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory() || fs.lstatSync(parent).isSymbolicLink()) throw new Error("Worker transfer parent must be a real directory.");
  const transferDir = fs.mkdtempSync(path.join(parent, "ryze-worker-transfer-"));
  const cleanup = () => forceRemove(transferDir);
  try {
    fs.chmodSync(transferDir, 0o700);
    const request = validateWorkerRequest(input.request ?? input.requestFor!(transferDir));
    const bundleDir = path.join(transferDir, "bundle");
    if (input.bundleDir) {
      copyReadOnly(input.bundleDir, bundleDir);
      const copied = transferBundleDigest(bundleDir);
      const expected = request.kind === "skill" ? request.bundle.digest : null;
      if (expected && copied !== expected) throw new Error("Staged worker bundle does not match the immutable bundle digest.");
    } else if (request.kind === "boundary-probe") {
      fs.mkdirSync(path.join(bundleDir, "source"), { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(bundleDir, "source", "probe.txt"), "ryze-boundary-probe\n", { flag: "wx", mode: 0o400 });
      fs.writeFileSync(path.join(bundleDir, "input.json"), "{\"probe\":true}\n", { flag: "wx", mode: 0o400 });
    } else throw new Error("A skill worker request requires the immutable run bundle.");
    const outputDir = path.join(transferDir, "output");
    fs.mkdirSync(outputDir, { mode: 0o700 });
    if (request.kind === "boundary-probe" && input.protectedContent !== undefined) {
      const protectedDir = path.join(transferDir, "protected");
      fs.mkdirSync(protectedDir, { mode: 0o700 });
      fs.writeFileSync(path.join(protectedDir, "protected.env"), input.protectedContent, { flag: "wx", mode: 0o600 });
    }
    const serialized = serializeWorkerRequest(request);
    const requestFile = path.join(transferDir, "request.json");
    fs.writeFileSync(requestFile, serialized.bytes, { flag: "wx", mode: 0o400 });
    fs.writeFileSync(path.join(transferDir, "request.sha256"), serialized.digest, { flag: "wx", mode: 0o400 });
    return { runId: request.runId, request, transferDir, bundleDir, outputDir, requestFile, requestDigest: serialized.digest, cancelFile: path.join(outputDir, "CANCEL"), cleanup };
  } catch (error) { cleanup(); throw error; }
}

export function buildSkillWorkerRequest(input: {
  bundle: ExecutableSkillRunBundle;
  runRequest: { phase: "test" | "run"; entrypoint: string; ownerId: number; skillId: string; revisionId: string; stageId: string; outputFile: string };
  args: string[];
  approvalBinding: { approvalId: string; digest: string };
  limits: WorkerLimits;
}): WorkerSkillRequest {
  const entrypointPath = input.runRequest.entrypoint.replace(/^\.\//, "");
  const approvalBytes = fs.readFileSync(input.bundle.approvalBindingFile);
  const requestBytes = fs.readFileSync(input.bundle.runRequestFile);
  const inputBytes = fs.readFileSync(input.bundle.inputFile);
  const files = walk(input.bundle.sourceDir);
  const runRequest = JSON.parse(requestBytes.toString("utf8")) as Record<string, unknown>;
  return validateWorkerRequest({
    protocolVersion: "ryze-hyperv-worker-protocol-v1",
    kind: "skill",
    runId: `run_${crypto.randomBytes(12).toString("hex")}`,
    runNonce: crypto.randomBytes(32).toString("hex"),
    phase: input.runRequest.phase,
    bundle: { digest: input.bundle.bundleDigest, contentDigest: String(runRequest.bundleContentDigest), requestDigest: sha256(requestBytes) },
    entrypoint: { path: entrypointPath, sha256: files.find(file => file.path === entrypointPath)?.sha256 ?? "" },
    args: input.args,
    input: { path: "input.json", sha256: sha256(inputBytes) },
    approval: { approvalId: input.approvalBinding.approvalId, digest: sha256(approvalBytes) },
    expected: {
      ownerId: input.runRequest.ownerId, skillId: input.runRequest.skillId, revisionId: input.runRequest.revisionId, stageId: input.runRequest.stageId,
      sourceDigest: String(runRequest.sourceDigest), manifestDigest: String(runRequest.manifestDigest), permissionsDigest: String(runRequest.permissionsDigest), findingsDigest: String(runRequest.findingsDigest),
      outputFile: input.runRequest.outputFile, declaredFiles: files,
    },
    limits: input.limits,
  }) as WorkerSkillRequest;
}

export type WorkerExecutionOutcome = {
  transport: WorkerTransportResult;
  response: WorkerResponse | null;
  responseDigest: string | null;
  /** Declared output file bytes (skill runs only, when present). */
  outputBytes: Buffer | null;
  /** Host-side proof that the staged source was not modified during the run. */
  sourceUnchanged: boolean;
  /** Host-side proof that the temporary transfer directory was removed. */
  hostTransferCleaned: boolean;
  problem: string | null;
};

function readRegularBounded(file: string, max: number): Buffer {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > max) throw new Error("Worker output file is missing, non-regular or oversized.");
  const bytes = fs.readFileSync(file);
  if (bytes.length !== stat.size || bytes.length > max) throw new Error("Worker output file changed during the bounded read.");
  return bytes;
}

function statusFromTransport(transport: WorkerTransportResult): WorkerStatus | null {
  return transport.status === "timed_out" ? "timed_out" : transport.status === "cancelled" ? "cancelled" : null;
}

/** Runs one validated worker request through a verified transport and collects only bounded evidence. */
export async function executeWorkerTransfer(input: {
  provider: ExecutableSkillWorkerProvider; transfer: WorkerTransfer; request: WorkerRequest; timeoutMs: number;
  signal?: AbortSignal; protectedHostFile?: string;
  /** When set, the staged bundle is recomputed after the run and must still match (source immutability). */
  verifyBundleDigest?: string;
}): Promise<WorkerExecutionOutcome> {
  const { transfer, provider, request } = input;
  let transport: WorkerTransportResult = { status: "blocked", exitCode: null, durationMs: 0, guestTransferCleanup: "not-verified", reason: "transport-not-started" };
  let response: WorkerResponse | null = null;
  let responseDigest: string | null = null;
  let outputBytes: Buffer | null = null;
  let sourceUnchanged = true;
  let problem: string | null = null;
  try {
    if (input.signal?.aborted) return { transport: { status: "cancelled", exitCode: null, durationMs: 0, guestTransferCleanup: "not-verified" }, response: null, responseDigest: null, outputBytes: null, sourceUnchanged: true, hostTransferCleaned: true, problem: "cancelled before transport launch" };
    transport = await provider.runWorker({ runId: transfer.runId, transferDir: transfer.transferDir, requestFile: transfer.requestFile, outputDir: transfer.outputDir, cancelFile: transfer.cancelFile, timeoutMs: input.timeoutMs, limits: request.limits, signal: input.signal, protectedHostFile: input.protectedHostFile });
    if (transport.status === "blocked" || transport.status === "launch_failed") {
      return { transport, response: null, responseDigest: null, outputBytes: null, sourceUnchanged: true, hostTransferCleaned: false, problem: transport.reason ?? "worker transport failed" };
    }
    try {
      const resultBytes = readRegularBounded(path.join(transfer.outputDir, "worker-result.json"), 32 * 1024);
      const parsed = parseWorkerResponse(resultBytes, request, transfer.requestDigest);
      response = parsed.response; responseDigest = parsed.responseDigest;
    } catch (error) {
      problem = error instanceof Error ? error.message : "worker result could not be parsed";
      return { transport, response: null, responseDigest: null, outputBytes: null, sourceUnchanged: true, hostTransferCleaned: false, problem };
    }
    const forced = statusFromTransport(transport);
    if (forced && response.status !== forced && response.status !== "rejected") { problem = `worker transport reported ${forced} but the worker result reported ${response.status}`; }
    if (request.kind === "skill" && response.kind === "skill" && !problem && response.status === "succeeded" && response.output) {
      try {
        outputBytes = readRegularBounded(path.join(transfer.outputDir, response.output.path), Math.min(request.limits.maxOutputBytes, 256 * 1024));
        if (outputBytes.length !== response.output.size || sha256(outputBytes) !== response.output.sha256) { problem = "declared output digest/size does not match the worker result"; outputBytes = null; }
      } catch (error) { problem = error instanceof Error ? error.message : "declared output could not be collected"; outputBytes = null; }
    }
  } finally {
    try {
      if (input.verifyBundleDigest) sourceUnchanged = transferBundleDigest(path.join(transfer.transferDir, "bundle")) === input.verifyBundleDigest;
    } catch { sourceUnchanged = false; }
    transfer.cleanup();
  }
  const hostTransferCleaned = !fs.existsSync(transfer.transferDir);
  return { transport, response, responseDigest, outputBytes, sourceUnchanged, hostTransferCleaned, problem };
}

export type { WorkerResponse };
