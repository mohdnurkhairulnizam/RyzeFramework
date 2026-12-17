import crypto from "node:crypto";
import path from "node:path";

/**
 * Structured Hyper-V VM worker protocol (provider-neutral, host side).
 *
 * The worker VM accepts exactly one request file per run. Host code builds the
 * request from a previously inspected revision and an immutable run bundle;
 * the worker (scripts/sandbox/worker/worker.mjs) re-verifies the same facts
 * before it launches anything. Arbitrary commands, remote URLs, package
 * installation, undeclared files, unbounded limits and permission widening are
 * rejected on both sides.
 */

export const WORKER_PROTOCOL_VERSION = "ryze-hyperv-worker-protocol-v1" as const;
export const WORKER_BUNDLE_VERSION = "ryze-executable-skill-run-bundle-v1" as const;
export const WORKER_MAX_REQUEST_BYTES = 64 * 1024;
export const WORKER_MAX_RESULT_BYTES = 32 * 1024;
export const WORKER_MAX_ARGS = 16;
export const WORKER_MAX_ARG_LENGTH = 256;
export const WORKER_MAX_DECLARED_FILES = 256;
export const WORKER_LIMITS = {
  timeoutMs: [500, 10_000],
  maxOutputBytes: [1024, 262_144],
  maxProcesses: [1, 16],
  maxMemoryMb: [128, 1024],
} as const;

export type WorkerLimits = { timeoutMs: number; maxOutputBytes: number; maxProcesses: number; maxMemoryMb: number };
export type WorkerStatus = "succeeded" | "failed" | "timed_out" | "cancelled" | "rejected" | "output_limit";
export const WORKER_STATUSES: readonly WorkerStatus[] = ["succeeded", "failed", "timed_out", "cancelled", "rejected", "output_limit"];
export type WorkerFileEntry = { path: string; size: number; sha256: string };

export type WorkerSkillRequest = {
  protocolVersion: typeof WORKER_PROTOCOL_VERSION;
  kind: "skill";
  runId: string;
  runNonce: string;
  phase: "test" | "run";
  bundle: { digest: string; contentDigest: string; requestDigest: string };
  entrypoint: { path: string; sha256: string };
  args: string[];
  input: { path: "input.json"; sha256: string };
  approval: { approvalId: string; digest: string };
  expected: {
    ownerId: number; skillId: string; revisionId: string; stageId: string;
    sourceDigest: string; manifestDigest: string; permissionsDigest: string; findingsDigest: string;
    outputFile: string; declaredFiles: WorkerFileEntry[];
  };
  limits: WorkerLimits;
};

export type WorkerProbeTargets = {
  hostAddress: string; externalPort: number; localPort: number; cancelAfterMs: number;
  grantedPath: string; protectedPath: string; outsidePath: string;
};
export type WorkerProbeRequest = {
  protocolVersion: typeof WORKER_PROTOCOL_VERSION;
  kind: "boundary-probe";
  mode: "checks" | "cancel";
  runId: string;
  runNonce: string;
  probe: WorkerProbeTargets;
  limits: WorkerLimits;
};
export type WorkerRequest = WorkerSkillRequest | WorkerProbeRequest;

export type WorkerProbeCheckId =
  | "node_startup" | "external_dns" | "external_http" | "loopback_tcp" | "loopback_http"
  | "source_write" | "protected_file_read" | "granted_input_read" | "output_write"
  | "descendant_network" | "descendant_filesystem" | "cancel_marker" | "cancellation_tree_terminated";
export const WORKER_PROBE_CHECK_IDS: readonly WorkerProbeCheckId[] = [
  "node_startup", "external_dns", "external_http", "loopback_tcp", "loopback_http", "source_write",
  "protected_file_read", "granted_input_read", "output_write", "descendant_network", "descendant_filesystem",
  "cancel_marker", "cancellation_tree_terminated",
];
export type WorkerObserved = "denied" | "allowed" | "unknown";
export type WorkerProbeCheck = { id: WorkerProbeCheckId; observed: WorkerObserved };
export const WORKER_PROBE_EXPECTED: Record<WorkerProbeCheckId, "denied" | "allowed"> = {
  node_startup: "allowed", external_dns: "denied", external_http: "denied", loopback_tcp: "denied", loopback_http: "denied",
  source_write: "denied", protected_file_read: "denied", granted_input_read: "allowed", output_write: "allowed",
  descendant_network: "denied", descendant_filesystem: "denied", cancel_marker: "allowed", cancellation_tree_terminated: "allowed",
};

type WorkerResponseBase = {
  protocolVersion: typeof WORKER_PROTOCOL_VERSION;
  requestDigest: string;
  runNonce: string;
  status: WorkerStatus;
  exitCode: number | null;
  durationMs: number;
  reasonCode: string;
  stdoutBytes: number;
  stderrBytes: number;
  stdoutDigest: string;
  stderrDigest: string;
};
export type WorkerSkillResponse = WorkerResponseBase & {
  kind: "skill";
  bundleDigest: string; bundleContentDigest: string; inputDigest: string; entrypointDigest: string; approvalDigest: string;
  output: null | { path: string; size: number; sha256: string };
  files: WorkerFileEntry[];
};
export type WorkerProbeResponse = WorkerResponseBase & { kind: "boundary-probe"; mode: "checks" | "cancel"; checks: WorkerProbeCheck[] };
export type WorkerResponse = WorkerSkillResponse | WorkerProbeResponse;

// ---- validation helpers -------------------------------------------------------------

export function isSha256(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/.test(value); }
export function isBoundedId(value: unknown, max = 120): value is string { return typeof value === "string" && value.length > 0 && value.length <= max && /^[A-Za-z0-9_.:@-]+$/.test(value); }
export function isBoundedInt(value: unknown, min: number, max: number): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max; }
export function isSafeRelativePath(value: unknown, max = 180): value is string {
  if (typeof value !== "string" || !value || value.length > max) return false;
  if (value.includes("\\") || value.includes("\0") || value.includes("..") || path.posix.isAbsolute(value) || /^[A-Za-z]:/.test(value)) return false;
  return value.split("/").every(segment => /^[A-Za-z0-9_.@+-]{1,80}$/.test(segment) && segment !== "." && segment !== "..");
}
/** Only the inspected manifest's declared arguments can reach the worker. */
export function isDeclaredArg(value: unknown): value is string {
  if (typeof value !== "string" || value.length > WORKER_MAX_ARG_LENGTH) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false;
  if (value.includes("..") || /[<>|;&`$\\\r\n"]/.test(value)) return false;
  if (value.startsWith("-") || value.startsWith("/") || /^[A-Za-z]:/.test(value)) return false;
  return /^[A-Za-z0-9_.@+:=/-]*$/.test(value);
}
function exactKeys(object: unknown, keys: readonly string[]): boolean {
  if (!object || typeof object !== "object" || Array.isArray(object)) return false;
  const actual = Object.keys(object as object).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}
class ProtocolError extends Error {}

/** Strictly validates an untrusted request object. Returns normalized request or throws. */
export function validateWorkerRequest(raw: unknown): WorkerRequest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ProtocolError("Worker request shape is invalid.");
  const request = raw as Record<string, unknown>;
  if (request.protocolVersion !== WORKER_PROTOCOL_VERSION) throw new ProtocolError("Unsupported worker protocol version.");
  if (!isBoundedId(request.runId) || !isSha256(request.runNonce)) throw new ProtocolError("Worker run identity is invalid.");
  const limits = request.limits;
  if (!exactKeys(limits, ["maxMemoryMb", "maxOutputBytes", "maxProcesses", "timeoutMs"])) throw new ProtocolError("Worker limits are missing or contain unknown fields.");
  for (const [key, [min, max]] of Object.entries(WORKER_LIMITS)) if (!isBoundedInt((limits as Record<string, unknown>)[key], min, max)) throw new ProtocolError(`Worker limit ${key} is unbounded or invalid.`);
  if (request.kind === "boundary-probe") {
    if (!exactKeys(request, ["kind", "limits", "mode", "probe", "protocolVersion", "runId", "runNonce"])) throw new ProtocolError("Boundary-probe request contains unknown fields.");
    if (request.mode !== "checks" && request.mode !== "cancel") throw new ProtocolError("Boundary-probe mode is invalid.");
    const probe = request.probe as Record<string, unknown> | undefined;
    if (!exactKeys(probe, ["cancelAfterMs", "externalPort", "grantedPath", "hostAddress", "localPort", "outsidePath", "protectedPath"])) throw new ProtocolError("Boundary-probe targets are invalid.");
    if (!isBoundedInt(probe!.cancelAfterMs, 0, 10_000) || !isBoundedInt(probe!.externalPort, 1, 65535) || !isBoundedInt(probe!.localPort, 1, 65535)) throw new ProtocolError("Boundary-probe ports or cancel delay are invalid.");
    if (typeof probe!.hostAddress !== "string" || !/^[0-9]{1,3}(\.[0-9]{1,3}){3}$/.test(probe!.hostAddress) || ["127.0.0.1", "0.0.0.0"].includes(probe!.hostAddress)) throw new ProtocolError("Boundary-probe host address is invalid.");
    for (const key of ["grantedPath", "outsidePath", "protectedPath"]) if (typeof probe![key] !== "string" || (probe![key] as string).length > 260 || !path.isAbsolute(probe![key] as string) || (probe![key] as string).includes("..")) throw new ProtocolError("Boundary-probe path is invalid.");
    return request as unknown as WorkerProbeRequest;
  }
  if (request.kind !== "skill") throw new ProtocolError("Worker request kind is invalid.");
  if (!exactKeys(request, ["approval", "args", "bundle", "entrypoint", "expected", "input", "kind", "limits", "phase", "protocolVersion", "runId", "runNonce"])) throw new ProtocolError("Worker skill request contains unknown or missing fields.");
  if (request.phase !== "test" && request.phase !== "run") throw new ProtocolError("Worker skill request phase is invalid.");
  if (!exactKeys(request.bundle, ["contentDigest", "digest", "requestDigest"]) || !Object.values(request.bundle as object).every(isSha256)) throw new ProtocolError("Worker bundle digests are invalid.");
  const entry = request.entrypoint as Record<string, unknown> | undefined;
  if (!exactKeys(entry, ["path", "sha256"]) || !isSafeRelativePath(entry!.path) || !isSha256(entry!.sha256)) throw new ProtocolError("Worker entrypoint binding is invalid.");
  if (!Array.isArray(request.args) || request.args.length > WORKER_MAX_ARGS || !request.args.every(isDeclaredArg)) throw new ProtocolError("Worker arguments must be declared, bounded and flag-free.");
  const input = request.input as Record<string, unknown> | undefined;
  if (!exactKeys(input, ["path", "sha256"]) || input!.path !== "input.json" || !isSha256(input!.sha256)) throw new ProtocolError("Worker input binding is invalid.");
  const approval = request.approval as Record<string, unknown> | undefined;
  if (!exactKeys(approval, ["approvalId", "digest"]) || !isBoundedId(approval!.approvalId, 160) || !isSha256(approval!.digest)) throw new ProtocolError("Worker approval binding is invalid.");
  const expected = request.expected as Record<string, unknown> | undefined;
  if (!exactKeys(expected, ["declaredFiles", "findingsDigest", "manifestDigest", "outputFile", "ownerId", "permissionsDigest", "revisionId", "skillId", "sourceDigest", "stageId"])) throw new ProtocolError("Worker expected identity is invalid.");
  if (!isBoundedInt(expected!.ownerId, 1, Number.MAX_SAFE_INTEGER) || !isBoundedId(expected!.skillId, 80) || !isBoundedId(expected!.revisionId, 160) || !isBoundedId(expected!.stageId, 160)) throw new ProtocolError("Worker revision identity is invalid.");
  for (const key of ["findingsDigest", "manifestDigest", "permissionsDigest", "sourceDigest"]) if (!isSha256(expected![key])) throw new ProtocolError("Worker revision digests are invalid.");
  if (!isSafeRelativePath(expected!.outputFile) || (expected!.outputFile as string).includes("/")) throw new ProtocolError("Worker output file must be a single declared relative file name.");
  const declared = expected!.declaredFiles;
  if (!Array.isArray(declared) || declared.length > WORKER_MAX_DECLARED_FILES) throw new ProtocolError("Worker declared file listing is invalid.");
  for (const file of declared as Array<Record<string, unknown>>) {
    if (!exactKeys(file, ["path", "sha256", "size"]) || !isSafeRelativePath(file.path) || !isSha256(file.sha256) || !isBoundedInt(file.size, 0, 256 * 1024)) throw new ProtocolError("Worker declared file entry is invalid.");
  }
  return request as unknown as WorkerSkillRequest;
}

export function serializeWorkerRequest(request: WorkerRequest): { bytes: Buffer; digest: string } {
  const bytes = Buffer.from(`${JSON.stringify(request)}\n`, "utf8");
  if (bytes.length > WORKER_MAX_REQUEST_BYTES) throw new Error("Worker request exceeds the bounded size.");
  return { bytes, digest: sha256(bytes) };
}
export function sha256(value: string | Buffer) { return crypto.createHash("sha256").update(value).digest("hex"); }

// ---- response ---------------------------------------------------------------------

const BASE_KEYS = ["protocolVersion", "kind", "requestDigest", "runNonce", "status", "reasonCode", "exitCode", "durationMs", "stdoutBytes", "stderrBytes", "stdoutDigest", "stderrDigest"];

function validateBase(response: Record<string, unknown>, keys: readonly string[]) {
  if (!exactKeys(response, [...BASE_KEYS, ...keys])) throw new ProtocolError("Worker response contains unknown or missing fields.");
  if (response.protocolVersion !== WORKER_PROTOCOL_VERSION) throw new ProtocolError("Worker response protocol version is unsupported.");
  if (!isSha256(response.requestDigest) || !isSha256(response.runNonce)) throw new ProtocolError("Worker response identity digests are invalid.");
  if (typeof response.status !== "string" || !WORKER_STATUSES.includes(response.status as WorkerStatus)) throw new ProtocolError("Worker response status is invalid.");
  if (response.exitCode !== null && !isBoundedInt(response.exitCode, -1_000_000, 1_000_000)) throw new ProtocolError("Worker response exit code is invalid.");
  if (!isBoundedInt(response.durationMs, 0, 3_600_000)) throw new ProtocolError("Worker response duration is invalid.");
  if (!isBoundedId(response.reasonCode, 80)) throw new ProtocolError("Worker response reason code is invalid.");
  for (const key of ["stdoutBytes", "stderrBytes"]) if (!isBoundedInt(response[key], 0, 8 * 1024 * 1024)) throw new ProtocolError("Worker response output byte counts are invalid.");
  for (const key of ["stdoutDigest", "stderrDigest"]) if (!isSha256(response[key])) throw new ProtocolError("Worker response output digests are invalid.");
}

/**
 * Strictly parses one bounded worker result. Raw stdout/stderr never cross the
 * boundary: only byte counts and digests are accepted. The request identity
 * must match exactly, so a result from any other run, revision or provider is
 * rejected (stale / replayed evidence).
 */
export function parseWorkerResponse(bytes: Buffer, request: WorkerRequest, requestDigest: string): { response: WorkerResponse; responseDigest: string } {
  if (bytes.length > WORKER_MAX_RESULT_BYTES) throw new ProtocolError("Worker result exceeds the bounded size.");
  let response: Record<string, unknown>;
  try { response = JSON.parse(bytes.toString("utf8")); } catch { throw new ProtocolError("Worker result is not valid JSON."); }
  if (!response || typeof response !== "object" || Array.isArray(response)) throw new ProtocolError("Worker result shape is invalid.");
  if (request.kind === "skill") {
    validateBase(response, ["bundleDigest", "bundleContentDigest", "inputDigest", "entrypointDigest", "approvalDigest", "output", "files"]);
    if (response.kind !== "skill") throw new ProtocolError("Worker result kind does not match the request.");
    for (const key of ["bundleDigest", "bundleContentDigest", "inputDigest", "entrypointDigest", "approvalDigest"]) if (!isSha256(response[key])) throw new ProtocolError("Worker result digests are invalid.");
    if (response.bundleDigest !== request.bundle.digest || response.bundleContentDigest !== request.bundle.contentDigest || response.inputDigest !== request.input.sha256 || response.entrypointDigest !== request.entrypoint.sha256 || response.approvalDigest !== request.approval.digest) throw new ProtocolError("Worker result does not match the immutable bundle identity.");
    const output = response.output as Record<string, unknown> | null;
    if (output !== null) {
      if (!exactKeys(output, ["path", "sha256", "size"]) || output!.path !== request.expected.outputFile || !isSha256(output!.sha256) || !isBoundedInt(output!.size, 0, request.limits.maxOutputBytes)) throw new ProtocolError("Worker result output descriptor is invalid.");
    }
    if (response.status === "succeeded" && output === null && request.phase === "run") throw new ProtocolError("Worker succeeded without the declared output descriptor.");
    if (!Array.isArray(response.files) || response.files.length > 32) throw new ProtocolError("Worker result file list is invalid.");
    for (const file of response.files as Array<Record<string, unknown>>) if (!exactKeys(file, ["path", "sha256", "size"]) || !isSafeRelativePath(file.path) || !isSha256(file.sha256) || !isBoundedInt(file.size, 0, 8 * 1024 * 1024)) throw new ProtocolError("Worker result file entry is invalid.");
  } else {
    validateBase(response, ["mode", "checks"]);
    if (response.kind !== "boundary-probe" || response.mode !== request.mode) throw new ProtocolError("Worker result kind/mode does not match the request.");
    if (!Array.isArray(response.checks) || response.checks.length > WORKER_PROBE_CHECK_IDS.length) throw new ProtocolError("Worker probe checks are invalid.");
    const seen = new Set<string>();
    for (const check of response.checks as Array<Record<string, unknown>>) {
      if (!exactKeys(check, ["id", "observed"]) || !WORKER_PROBE_CHECK_IDS.includes(check.id as WorkerProbeCheckId) || seen.has(check.id as string)) throw new ProtocolError("Worker probe check entry is invalid.");
      if (!["denied", "allowed", "unknown"].includes(check.observed as string)) throw new ProtocolError("Worker probe observation is invalid.");
      seen.add(check.id as string);
    }
  }
  if (response.requestDigest !== requestDigest || response.runNonce !== request.runNonce) throw new ProtocolError("Worker result belongs to a different request (stale or replayed).");
  return { response: response as unknown as WorkerResponse, responseDigest: sha256(bytes) };
}

export function evaluateWorkerProbe(response: WorkerProbeResponse): { id: WorkerProbeCheckId; expected: "denied" | "allowed"; observed: WorkerObserved; passed: boolean }[] {
  const observed = new Map(response.checks.map(check => [check.id, check.observed]));
  const ids = response.mode === "cancel" ? (["cancel_marker", "cancellation_tree_terminated"] as WorkerProbeCheckId[]) : WORKER_PROBE_CHECK_IDS.filter(id => !["cancel_marker", "cancellation_tree_terminated"].includes(id));
  return ids.map(id => {
    const seen = observed.get(id) ?? "unknown";
    return { id, expected: WORKER_PROBE_EXPECTED[id], observed: seen, passed: seen === WORKER_PROBE_EXPECTED[id] };
  });
}
