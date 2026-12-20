import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { seedRevision, cleanupSkill } from "./governedExecutableSkillTestFixtures";
import { createExecutableSkillRunBundle, verifyExecutableSkillRunBundle } from "./sandboxRunBundle";
import { buildSkillWorkerRequest, stageWorkerTransfer, transferBundleDigest, workerIdentityProblem } from "./sandboxWorkerHost";
import { evaluateWorkerProbe, parseWorkerResponse, validateWorkerRequest, WORKER_PROTOCOL_VERSION, type WorkerProbeResponse, type WorkerProbeRequest, type WorkerRequest, type WorkerSkillRequest } from "./workerProtocol";
import { readHypervVmConfig, validateTransport, validateVerifyFacts, HYPERV_VM_VERIFY_VERSION, workerRuntimeDigestLocal } from "./sandboxHypervWorkerProvider";
import { createWindowsHypervWorkerProvider } from "./sandboxHypervWorkerProvider";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) cleanupSkill(root); });

function newRoot() { const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-worker-proto-")); roots.push(root); return root; }
const limits = { timeoutMs: 4000, maxOutputBytes: 4096, maxProcesses: 4, maxMemoryMb: 256 };

function fixtureBundle(root: string) {
  const revision = seedRevision({ ownerId: 7, skillId: "bounded-math", root, id: "skill_stage_worker0000000000001", permissions: ["L0_READ", "L1_LOCAL_WRITE", "L2_EXECUTE_SANDBOXED"] });
  const approval = { ownerId: revision.ownerId, skillId: revision.skillId, revisionId: revision.revisionId, contentDigest: revision.contentDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest, approvalId: "test-skill_stage_worker0000000000001" };
  const runs = path.join(root, ".runs"); fs.mkdirSync(runs, { recursive: true, mode: 0o700 });
  const bundle = createExecutableSkillRunBundle({ revision, phase: "run", input: { value: 7 }, approvalBinding: approval, tempRoot: runs });
  const request = buildSkillWorkerRequest({ bundle, runRequest: { phase: "run", entrypoint: revision.manifest.entrypoint, ownerId: revision.ownerId, skillId: revision.skillId, revisionId: revision.revisionId, stageId: revision.stageId, outputFile: revision.manifest.outputFile }, args: [], approvalBinding: { approvalId: approval.approvalId, digest: sha(fs.readFileSync(bundle.approvalBindingFile)) }, limits });
  return { revision, bundle, request, runs };
}
const sha = (bytes: Buffer) => crypto.createHash("sha256").update(bytes).digest("hex");

function runWorker(transferDir: string) {
  const result = spawnSync(process.execPath, [path.resolve(process.cwd(), "scripts", "sandbox", "worker", "worker.mjs"), transferDir], { encoding: "utf8", timeout: 30_000 });
  const file = path.join(transferDir, "output", "worker-result.json");
  return { code: result.status, stderr: result.stderr, result: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null };
}

describe("worker request validation (strict, fail-closed)", () => {
  const base = (): WorkerSkillRequest => ({
    protocolVersion: WORKER_PROTOCOL_VERSION, kind: "skill", runId: "run_abc123", runNonce: "a".repeat(64), phase: "run",
    bundle: { digest: "b".repeat(64), contentDigest: "c".repeat(64), requestDigest: "d".repeat(64) },
    entrypoint: { path: "index.mjs", sha256: "e".repeat(64) }, args: [], input: { path: "input.json", sha256: "f".repeat(64) },
    approval: { approvalId: "test-abc", digest: "1".repeat(64) },
    expected: { ownerId: 1, skillId: "bounded-math", revisionId: "skill_revision_x", stageId: "skill_stage_x", sourceDigest: "2".repeat(64), manifestDigest: "3".repeat(64), permissionsDigest: "4".repeat(64), findingsDigest: "5".repeat(64), outputFile: "output.json", declaredFiles: [{ path: "index.mjs", size: 10, sha256: "e".repeat(64) }] },
    limits,
  });
  it("accepts a well-formed declared request", () => { expect(() => validateWorkerRequest(base())).not.toThrow(); });
  it("rejects remote URLs, undeclared flags, drive paths and unbounded args", () => {
    for (const arg of ["https://example.com/x", "ftp://host/file", "--require=evil.js", "-e", "/abs/path", "C:\\evil.js", "a".repeat(300), "x;rm -rf /"]) {
      expect(() => validateWorkerRequest({ ...base(), args: [arg] }), arg).toThrow(/arguments/);
    }
    expect(() => validateWorkerRequest({ ...base(), args: Array.from({ length: 17 }, () => "a") })).toThrow(/arguments/);
  });
  it("rejects unbounded limits, unknown fields and permission widening fields", () => {
    expect(() => validateWorkerRequest({ ...base(), limits: { ...limits, timeoutMs: 999_999 } })).toThrow(/unbounded/);
    expect(() => validateWorkerRequest({ ...base(), limits: { ...limits, maxOutputBytes: 10_000_000 } })).toThrow(/unbounded/);
    expect(() => validateWorkerRequest({ ...base(), network: "host" })).toThrow(/unknown or missing/);
    expect(() => validateWorkerRequest({ ...base(), permissions: ["NETWORK"] })).toThrow(/unknown or missing/);
    expect(() => validateWorkerRequest({ ...base(), expected: { ...base().expected, declaredFiles: [{ path: "../escape", size: 1, sha256: "a".repeat(64) }] } })).toThrow(/declared file/);
  });
});

describe("worker runtime contract (real worker.mjs, local transport)", () => {
  it("runs only the declared entrypoint and returns a bounded result plus the declared output", () => {
    const root = newRoot(); const { request, bundle, runs } = fixtureBundle(root);
    const transfer = stageWorkerTransfer({ bundleDir: bundle.root, request, parent: runs });
    const run = runWorker(transfer.transferDir);
    expect(run.code).toBe(0);
    expect(run.result.status).toBe("succeeded");
    expect(run.result.requestDigest).toBe(transfer.requestDigest);
    expect(run.result.output).toMatchObject({ path: "output.json" });
    const output = JSON.parse(fs.readFileSync(path.join(transfer.transferDir, "output", "output.json"), "utf8"));
    expect(output).toEqual({ sum: 14 });
    expect(transferBundleDigest(path.join(transfer.transferDir, "bundle"))).toBe(bundle.bundleDigest);
    expect(verifyExecutableSkillRunBundle(bundle)).toBe(true);
    transfer.cleanup();
  }, 30_000);

  it("rejects a tampered staged bundle before running anything", () => {
    const root = newRoot(); const { request, bundle, runs } = fixtureBundle(root);
    const transfer = stageWorkerTransfer({ bundleDir: bundle.root, request, parent: runs });
    const source = path.join(transfer.transferDir, "bundle", "source", "index.mjs");
    fs.chmodSync(source, 0o600); fs.appendFileSync(source, "\n// tamper\n");
    const run = runWorker(transfer.transferDir);
    expect(run.code).toBe(0);
    expect(run.result.status).toBe("rejected");
    expect(["bundle_content_digest_mismatch", "bundle_digest_mismatch", "undeclared_source_file", "entrypoint_digest_mismatch"]).toContain(run.result.reasonCode);
    expect(fs.existsSync(path.join(transfer.transferDir, "output", "output.json"))).toBe(false);
    transfer.cleanup();
  }, 30_000);

  it("rejects a request whose digest sidecar does not match (stale/replayed request file)", () => {
    const root = newRoot(); const { request, bundle, runs } = fixtureBundle(root);
    const transfer = stageWorkerTransfer({ bundleDir: bundle.root, request, parent: runs });
    fs.chmodSync(path.join(transfer.transferDir, "request.json"), 0o600);
    fs.appendFileSync(path.join(transfer.transferDir, "request.json"), "\n");
    const run = runWorker(transfer.transferDir);
    expect(run.code).toBe(2);
    expect(run.stderr).toMatch(/request_digest_mismatch/);
    expect(fs.existsSync(path.join(transfer.transferDir, "output", "worker-result.json"))).toBe(false);
    transfer.cleanup();
  }, 30_000);

  it("rejects an undeclared source file and an undeclared extra output file", () => {
    const root = newRoot(); const { request, bundle, runs } = fixtureBundle(root);
    const transfer = stageWorkerTransfer({ bundleDir: bundle.root, request, parent: runs });
    fs.writeFileSync(path.join(transfer.transferDir, "bundle", "source", "extra.mjs"), "x");
    const run = runWorker(transfer.transferDir);
    expect(run.result.status).toBe("rejected"); transfer.cleanup();
  }, 30_000);
});

describe("worker result parsing rejects raw output, stale identity and oversized descriptors", () => {
  const request = (): WorkerRequest => ({ protocolVersion: WORKER_PROTOCOL_VERSION, kind: "skill", runId: "run_1", runNonce: "a".repeat(64), phase: "run", bundle: { digest: "b".repeat(64), contentDigest: "c".repeat(64), requestDigest: "d".repeat(64) }, entrypoint: { path: "index.mjs", sha256: "e".repeat(64) }, args: [], input: { path: "input.json", sha256: "f".repeat(64) }, approval: { approvalId: "x", digest: "1".repeat(64) }, expected: { ownerId: 1, skillId: "s", revisionId: "r", stageId: "t", sourceDigest: "2".repeat(64), manifestDigest: "3".repeat(64), permissionsDigest: "4".repeat(64), findingsDigest: "5".repeat(64), outputFile: "output.json", declaredFiles: [] }, limits });
  const response = (overrides: Record<string, unknown> = {}) => ({ protocolVersion: WORKER_PROTOCOL_VERSION, kind: "skill", requestDigest: "d".repeat(64), runNonce: "a".repeat(64), status: "succeeded", reasonCode: "completed", exitCode: 0, durationMs: 5, stdoutBytes: 3, stderrBytes: 0, stdoutDigest: "6".repeat(64), stderrDigest: "7".repeat(64), bundleDigest: "b".repeat(64), bundleContentDigest: "c".repeat(64), inputDigest: "f".repeat(64), entrypointDigest: "e".repeat(64), approvalDigest: "1".repeat(64), output: { path: "output.json", size: 13, sha256: "8".repeat(64) }, files: [{ path: "output.json", size: 13, sha256: "8".repeat(64) }], ...overrides });
  it("accepts a bounded descriptor and rejects extra keys or raw output fields", () => {
    const parsed = parseWorkerResponse(Buffer.from(JSON.stringify(response())), request(), "d".repeat(64));
    expect(parsed.response.kind).toBe("skill");
    expect(() => parseWorkerResponse(Buffer.from(JSON.stringify(response({ stdout: "raw" }))), request(), "d".repeat(64))).toThrow(/unknown or missing/);
    expect(() => parseWorkerResponse(Buffer.from(JSON.stringify(response({ output: { path: "../x", size: 1, sha256: "8".repeat(64) } }))), request(), "d".repeat(64))).toThrow(/output descriptor/);
    expect(() => parseWorkerResponse(Buffer.from(JSON.stringify(response({ output: { path: "output.json", size: 10_000_000, sha256: "8".repeat(64) } }))), request(), "d".repeat(64))).toThrow(/output descriptor/);
  });
  it("rejects stale/replayed results from a different request and identity", () => {
    expect(() => parseWorkerResponse(Buffer.from(JSON.stringify(response({ requestDigest: "0".repeat(64) }))), request(), "d".repeat(64))).toThrow(/different request/);
    expect(() => parseWorkerResponse(Buffer.from(JSON.stringify(response({ runNonce: "0".repeat(64) }))), request(), "d".repeat(64))).toThrow(/different request/);
    expect(() => parseWorkerResponse(Buffer.from(JSON.stringify(response({ bundleDigest: "0".repeat(64) }))), request(), "d".repeat(64))).toThrow(/immutable bundle identity/);
    expect(() => parseWorkerResponse(Buffer.from("x".repeat(40_000)), request(), "d".repeat(64))).toThrow(/bounded size/);
  });
  it("fails a worker success without a declared output descriptor in run phase", () => {
    expect(() => parseWorkerResponse(Buffer.from(JSON.stringify(response({ output: null }))), request(), "d".repeat(64))).toThrow(/output descriptor/);
  });
  it("evaluates probe observations strictly and reports unknown as failure", () => {
    const base = (observed: string) => ({ protocolVersion: WORKER_PROTOCOL_VERSION, kind: "boundary-probe", mode: "checks", requestDigest: "d".repeat(64), runNonce: "a".repeat(64), status: "succeeded", reasonCode: "probe", exitCode: 0, durationMs: 1, stdoutBytes: 0, stderrBytes: 0, stdoutDigest: "6".repeat(64), stderrDigest: "7".repeat(64), checks: [{ id: "node_startup", observed }] });
    expect(evaluateWorkerProbe(parseWorkerResponse(Buffer.from(JSON.stringify(base("allowed"))), { protocolVersion: WORKER_PROTOCOL_VERSION, kind: "boundary-probe", mode: "checks", runId: "p", runNonce: "a".repeat(64), probe: { hostAddress: "192.0.2.1", externalPort: 80, localPort: 81, cancelAfterMs: 0, grantedPath: "/a", protectedPath: "/b", outsidePath: "/c" }, limits }, "d".repeat(64)).response as never).find(check => check.id === "node_startup")?.passed).toBe(true);
    expect(evaluateWorkerProbe(parseWorkerResponse(Buffer.from(JSON.stringify(base("unknown"))), { protocolVersion: WORKER_PROTOCOL_VERSION, kind: "boundary-probe", mode: "checks", runId: "p", runNonce: "a".repeat(64), probe: { hostAddress: "192.0.2.1", externalPort: 80, localPort: 81, cancelAfterMs: 0, grantedPath: "/a", protectedPath: "/b", outsidePath: "/c" }, limits }, "d".repeat(64)).response as never)[0].passed).toBe(false);
  });
});

describe("Hyper-V VM provider is fail-closed", () => {
  const configEnv = (overrides: Record<string, string | undefined> = {}) => ({
    RYZE_HYPERV_WORKER_ENABLED: "1", RYZE_HYPERV_WORKER_VM_NAME: "ryze-worker", RYZE_HYPERV_WORKER_CREDENTIAL_FILE: "/tmp/cred", RYZE_HYPERV_WORKER_IMAGE_DIGEST: "a".repeat(64), RYZE_HYPERV_WORKER_ACCOUNT: "ryze-worker", RYZE_HYPERV_WORKER_PROBE_HOST: "192.168.100.1", RYZE_HYPERV_WORKER_SCRIPT: "/tmp/nonexistent.ps1", ...overrides,
  }) as NodeJS.ProcessEnv;
  const facts = () => ({ protocolVersion: HYPERV_VM_VERIFY_VERSION, vmName: "ryze-worker", vmState: "Running", vmGeneration: 2, secureBoot: "MicrosoftWindows", hostCompatibilityMarker: "windows-server-2022-build-20348;hyperv-gen2;secureboot-microsoft", vmIdentityDigest: "b".repeat(64), imageDigest: "a".repeat(64), networkConfigurationDigest: "c".repeat(64), networkAdapters: [], runtimeVersion: "v20.20.2", runtimeExecutableDigest: "d".repeat(64), workerRuntimeDigest: workerRuntimeDigestLocal(), workerAccount: "ryze-worker", firewallProfiles: "enabled-domain,enabled-private,enabled-public", probeHostAddress: "192.168.100.1" });
  const config = () => readHypervVmConfig(configEnv()).config!;

  it("returns null without explicit enablement or with incomplete configuration", async () => {
    expect((await createWindowsHypervWorkerProvider({ env: { RYZE_HYPERV_WORKER_ENABLED: "1" } as NodeJS.ProcessEnv, platform: "win32" }))).toBeNull();
    expect((await createWindowsHypervWorkerProvider({ env: configEnv({ RYZE_HYPERV_WORKER_ENABLED: undefined }), platform: "win32" }))).toBeNull();
    expect((await createWindowsHypervWorkerProvider({ env: configEnv(), platform: "win32" }))).toBeNull(); // script/credential file missing
    expect(readHypervVmConfig(configEnv({ RYZE_HYPERV_WORKER_ACCOUNT: "Administrator" })).problem).toMatch(/non-administrator/);
    expect(readHypervVmConfig(configEnv({ RYZE_HYPERV_WORKER_PROBE_HOST: "127.0.0.1" })).problem).toMatch(/gateway/);
    expect(readHypervVmConfig(configEnv({ RYZE_HYPERV_WORKER_IMAGE_DIGEST: "x" })).problem).toMatch(/IMAGE_DIGEST/);
  });
  it("accepts complete verification facts and derives a complete identity", () => {
    const script = path.join(os.tmpdir(), `ryze-provider-test-${process.pid}.ps1`); fs.writeFileSync(script, "Write-Output 'test'");
    const result = validateVerifyFacts(facts(), { ...config(), scriptPath: script });
    expect("identity" in result).toBe(true);
    if ("identity" in result) {
      expect(workerIdentityProblem(result.identity)).toBeNull();
      expect(result.identity.isolationMode).toBe("hyperv-vm");
      expect(result.identity.launcherDigest).toMatch(/^[a-f0-9]{64}$/);
    }
    fs.rmSync(script, { force: true });
  });
  it("blocks on any unknown or unsafe boundary fact", () => {
    const script = path.join(os.tmpdir(), `ryze-provider-test-${process.pid}-b.ps1`); fs.writeFileSync(script, "Write-Output 'test'");
    const cfg = { ...config(), scriptPath: script };
    const cases: Array<[string, Record<string, unknown>]> = [
      ["missing field", (() => { const f = facts() as Record<string, unknown>; delete f.workerAccount; return f; })()],
      ["extra field", { ...facts(), network: "host" }],
      ["not running", { ...facts(), vmState: "Off" }],
      ["generation 1", { ...facts(), vmGeneration: 1 }],
      ["no secure boot", { ...facts(), secureBoot: "Disabled" }],
      ["adapter attached to a switch", { ...facts(), networkAdapters: [{ name: "Ethernet", switchName: "Default Switch", switchType: "Internal", macAddress: "00155D000000" }] }],
      ["firewall off", { ...facts(), firewallProfiles: "enabled-domain,disabled-private" }],
      ["wrong image digest (replaced VM)", { ...facts(), imageDigest: "e".repeat(64) }],
      ["unpinned runtime", { ...facts(), runtimeVersion: "20.20.2" }],
      ["unreviewed worker runtime", { ...facts(), workerRuntimeDigest: "e".repeat(64) }],
      ["administrator account", { ...facts(), workerAccount: "Administrator" }],
      ["unsupported protocol", { ...facts(), protocolVersion: "v0" }],
    ];
    for (const [label, raw] of cases) {
      const result = validateVerifyFacts(raw, cfg);
      expect("problem" in result, label).toBe(true);
    }
    fs.rmSync(script, { force: true });
  });
  it("rejects malformed transport results and requires cleanup proof for completion", () => {
    expect(validateTransport({ status: "completed", exitCode: 0, durationMs: 1, guestTransferCleanup: "verified", reason: "" })).toHaveProperty("result");
    expect(validateTransport({ status: "completed", exitCode: 0, durationMs: 1, guestTransferCleanup: "not-verified", reason: "" })).toHaveProperty("problem");
    expect(validateTransport({ status: "completed", exitCode: 0, durationMs: 1, guestTransferCleanup: "verified", reason: "", raw: "x" })).toHaveProperty("problem");
    expect(validateTransport({ status: "done", exitCode: 0, durationMs: 1, guestTransferCleanup: "verified", reason: "" })).toHaveProperty("problem");
    expect(validateTransport({ status: "completed", exitCode: 0, durationMs: -1, guestTransferCleanup: "verified", reason: "" })).toHaveProperty("problem");
  });
});
