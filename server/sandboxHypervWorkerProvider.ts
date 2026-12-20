import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { sha256 } from "./governedExecutableSkillInspection";
import { workerIdentityProblem, type HypervVmWorkerProvider, type SandboxWorkerIdentity, type WorkerTransportRequest, type WorkerTransportResult } from "./sandboxWorkerHost";

/**
 * Windows dedicated Hyper-V VM worker provider (`windows-hyperv-vm`).
 *
 * This provider is only created when it can verify the complete worker
 * identity: VM identity, VM image digest, guest Node runtime version and
 * executable digest, worker runtime digest, launcher digest, host
 * compatibility marker and network configuration digest. Any missing or
 * unknown fact returns null, so production discovery falls back to the
 * fail-closed AppContainer helper provider (which has no JavaScript
 * capability) and governed JavaScript stays disabled. It never falls back to
 * AppContainer, Job Objects or unrestricted local Node for JavaScript.
 *
 * The independent boundary probe (server/sandboxWorkerBoundaryProbe.ts) must
 * still pass afterwards; a working launch alone is never treated as proof.
 */

export const HYPERV_VM_VERIFY_VERSION = "ryze-hyperv-vm-verify-v1";

export type HypervVmConfig = {
  vmName: string;
  credentialFile: string;
  expectedImageDigest: string;
  expectedRuntimeExecutableDigest?: string;
  workerAccount: string;
  probeHostAddress: string;
  scriptPath: string;
  guestTransferRoot: string;
  guestProtectedPath: string;
  guestOutsidePath: string;
};

export type HypervVmVerifyFacts = {
  protocolVersion: string;
  vmName: string;
  vmState: string;
  vmGeneration: number;
  secureBoot: string;
  hostCompatibilityMarker: string;
  vmIdentityDigest: string;
  imageDigest: string;
  networkConfigurationDigest: string;
  networkAdapters: Array<{ name: string; switchName: string; switchType: string; macAddress: string }>;
  runtimeVersion: string;
  runtimeExecutableDigest: string;
  workerRuntimeDigest: string;
  workerAccount: string;
  firewallProfiles: string;
  probeHostAddress: string;
};

export type HypervVmHost = {
  verify(facts: HypervVmConfig): Promise<unknown>;
  prepareProtected(config: HypervVmConfig, transferDir: string, protectedHostFile: string): Promise<void>;
  runWorker(config: HypervVmConfig, request: WorkerTransportRequest): Promise<unknown>;
  teardown(config: HypervVmConfig, transferDir: string): Promise<void>;
};

const SAFE_VM_NAME = /^[A-Za-z0-9-]{1,63}$/;
const SAFE_ACCOUNT = /^[A-Za-z0-9_.@\\-]{1,120}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const IPV4 = /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/;

export function workerRuntimeDigestLocal() { return sha256(fs.readFileSync(path.resolve(process.cwd(), "scripts", "sandbox", "worker", "worker.mjs"))); }
export function workerLauncherScriptDigestLocal(scriptPath: string) { return sha256(fs.readFileSync(scriptPath)); }

export function readHypervVmConfig(env: NodeJS.ProcessEnv = process.env): { config: HypervVmConfig | null; problem: string | null } {
  if (env.RYZE_HYPERV_WORKER_ENABLED !== "1") return { config: null, problem: "dedicated Hyper-V VM worker is not explicitly enabled (RYZE_HYPERV_WORKER_ENABLED=1 required)" };
  const vmName = env.RYZE_HYPERV_WORKER_VM_NAME ?? "";
  const credentialFile = env.RYZE_HYPERV_WORKER_CREDENTIAL_FILE ?? "";
  const expectedImageDigest = (env.RYZE_HYPERV_WORKER_IMAGE_DIGEST ?? "").toLowerCase();
  const workerAccount = env.RYZE_HYPERV_WORKER_ACCOUNT ?? "";
  const probeHostAddress = env.RYZE_HYPERV_WORKER_PROBE_HOST ?? "";
  if (!SAFE_VM_NAME.test(vmName)) return { config: null, problem: "RYZE_HYPERV_WORKER_VM_NAME is missing or invalid" };
  if (!credentialFile || credentialFile.length > 400 || !path.isAbsolute(credentialFile) || credentialFile.includes("..")) return { config: null, problem: "RYZE_HYPERV_WORKER_CREDENTIAL_FILE must be an absolute path to the owner-protected credential file" };
  if (!DIGEST.test(expectedImageDigest)) return { config: null, problem: "RYZE_HYPERV_WORKER_IMAGE_DIGEST must be the owner-pinned lowercase SHA-256 VM disk digest" };
  if (!SAFE_ACCOUNT.test(workerAccount) || /administrator|^system$/i.test(workerAccount)) return { config: null, problem: "RYZE_HYPERV_WORKER_ACCOUNT must name a bounded, non-administrator worker account" };
  if (!IPV4.test(probeHostAddress) || probeHostAddress === "127.0.0.1" || probeHostAddress === "0.0.0.0") return { config: null, problem: "RYZE_HYPERV_WORKER_PROBE_HOST must be the VM switch gateway IPv4 address of the host" };
  const expectedRuntime = env.RYZE_HYPERV_WORKER_RUNTIME_DIGEST ? env.RYZE_HYPERV_WORKER_RUNTIME_DIGEST.toLowerCase() : undefined;
  if (expectedRuntime && !DIGEST.test(expectedRuntime)) return { config: null, problem: "RYZE_HYPERV_WORKER_RUNTIME_DIGEST must be a lowercase SHA-256 digest" };
  return {
    config: {
      vmName, credentialFile, expectedImageDigest, expectedRuntimeExecutableDigest: expectedRuntime, workerAccount, probeHostAddress,
      scriptPath: env.RYZE_HYPERV_WORKER_SCRIPT ?? path.resolve(process.cwd(), "scripts", "sandbox", "ryze-hyperv-vm-worker.ps1"),
      guestTransferRoot: "C:\\ryze-transfer", guestProtectedPath: "C:\\ryze-probe\\protected.env", guestOutsidePath: "C:\\ryze-probe\\outside.txt",
    },
    problem: null,
  };
}

function exactKeys(object: unknown, keys: readonly string[]): object is Record<string, unknown> {
  if (!object || typeof object !== "object" || Array.isArray(object)) return false;
  const actual = Object.keys(object).sort(); const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

/** Strictly validates the verification facts. Returns identity or a reason string. */
export function validateVerifyFacts(raw: unknown, config: HypervVmConfig): { identity: SandboxWorkerIdentity; facts: HypervVmVerifyFacts } | { problem: string } {
  const keys = ["firewallProfiles", "hostCompatibilityMarker", "imageDigest", "networkAdapters", "networkConfigurationDigest", "probeHostAddress", "protocolVersion", "runtimeExecutableDigest", "runtimeVersion", "secureBoot", "vmGeneration", "vmIdentityDigest", "vmName", "vmState", "workerAccount", "workerRuntimeDigest"];
  if (!exactKeys(raw, keys)) return { problem: "worker VM verification facts are missing or contain unknown fields" };
  const facts = raw as unknown as HypervVmVerifyFacts;
  if (facts.protocolVersion !== HYPERV_VM_VERIFY_VERSION) return { problem: "worker VM verification protocol version is unsupported" };
  if (facts.vmName !== config.vmName) return { problem: "worker VM name does not match the configured VM" };
  if (facts.vmState !== "Running") return { problem: `worker VM is not running (state=${String(facts.vmState).slice(0, 40)})` };
  if (facts.vmGeneration !== 2) return { problem: "worker VM must be a generation 2 (UEFI) VM" };
  if (!/MicrosoftWindows/i.test(facts.secureBoot)) return { problem: "worker VM Secure Boot template is not a Microsoft Windows template" };
  if (!/^[A-Za-z0-9 .;:_=+-]{1,200}$/.test(facts.hostCompatibilityMarker)) return { problem: "host compatibility marker is invalid" };
  for (const key of ["vmIdentityDigest", "imageDigest", "networkConfigurationDigest", "runtimeExecutableDigest", "workerRuntimeDigest"] as const) {
    if (!DIGEST.test(facts[key])) return { problem: `worker VM fact ${key} is not a lowercase SHA-256 digest` };
  }
  if (facts.imageDigest !== config.expectedImageDigest) return { problem: "worker VM image digest differs from the owner-pinned image digest (stale or replaced VM)" };
  if (!/^v\d+\.\d+\.\d+$/.test(facts.runtimeVersion)) return { problem: "guest Node runtime version is not pinned" };
  if (config.expectedRuntimeExecutableDigest && facts.runtimeExecutableDigest !== config.expectedRuntimeExecutableDigest) return { problem: "guest Node executable digest differs from the owner-pinned runtime digest" };
  if (facts.workerRuntimeDigest !== workerRuntimeDigestLocal()) return { problem: "guest worker runtime digest differs from the reviewed worker runtime" };
  if (facts.workerAccount !== config.workerAccount || /administrator|^system$/i.test(facts.workerAccount)) return { problem: "guest worker account differs from the configured non-administrator worker account" };
  const firewall = String(facts.firewallProfiles).toLowerCase();
  if (!(/(domain|enabled-domain)[^a-z]*(enabled)?/.test(firewall) && /private|enabled-private/.test(firewall) && /public|enabled-public/.test(firewall) && !/disabled/.test(firewall) && /enabled/.test(firewall))) return { problem: "guest firewall profiles are not all enabled" };
  if (!Array.isArray(facts.networkAdapters) || facts.networkAdapters.length > 8) return { problem: "guest network adapter list is invalid" };
  for (const adapter of facts.networkAdapters) {
    if (!exactKeys(adapter, ["macAddress", "name", "switchName", "switchType"])) return { problem: "guest network adapter entry is invalid" };
    // The dedicated worker VM must not be attached to any virtual switch, so it has no route to the host, LAN or internet.
    if (typeof adapter.switchName !== "string" || adapter.switchName.length > 0) return { problem: "worker VM has a network adapter attached to a virtual switch; external and local network denial is not proven" };
  }
  if (facts.probeHostAddress !== config.probeHostAddress) return { problem: "guest-reported probe host address does not match the configured switch gateway address" };
  const scriptDigest = workerLauncherScriptDigestLocal(config.scriptPath);
  const identity: SandboxWorkerIdentity = {
    provider: "windows-hyperv-vm",
    mechanism: `windows-hyperv-gen2-vm+worker-protocol-v1+ps-direct+no-nic+firewall;account=${facts.workerAccount}`.slice(0, 256),
    isolationMode: "hyperv-vm",
    vmIdentityDigest: facts.vmIdentityDigest,
    imageDigest: facts.imageDigest,
    runtimeVersion: facts.runtimeVersion,
    runtimeExecutableDigest: facts.runtimeExecutableDigest,
    workerRuntimeDigest: facts.workerRuntimeDigest,
    launcherDigest: sha256(`${scriptDigest}${facts.vmIdentityDigest}${facts.workerRuntimeDigest}${facts.networkConfigurationDigest}`),
    hostCompatibilityMarker: facts.hostCompatibilityMarker,
    networkConfigurationDigest: facts.networkConfigurationDigest,
  };
  const problem = workerIdentityProblem(identity);
  return problem ? { problem } : { identity, facts };
}

function logBounded(reason: string) { try { console.warn(`[ryze-sandbox] Hyper-V VM worker unavailable: ${reason.slice(0, 240)}`); } catch { /* ignore */ } }

export async function createWindowsHypervWorkerProvider(options: { host?: HypervVmHost; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {}): Promise<HypervVmWorkerProvider | null> {
  if ((options.platform ?? process.platform) !== "win32") return null;
  const env = options.env ?? process.env;
  const { config, problem } = readHypervVmConfig(env);
  if (!config) { logBounded(problem ?? "configuration is incomplete"); return null; }
  if (!fs.existsSync(config.scriptPath) || !fs.existsSync(config.credentialFile)) { logBounded("launcher script or credential file is missing"); return null; }
  const host = options.host ?? createPowerShellHypervVmHost();
  let verified: { identity: SandboxWorkerIdentity; facts: HypervVmVerifyFacts };
  try {
    const raw = await host.verify(config);
    const result = validateVerifyFacts(raw, config);
    if ("problem" in result) { logBounded(result.problem); return null; }
    verified = result;
  } catch (error) { logBounded(error instanceof Error ? error.message : "verification failed"); return null; }
  const identity = verified.identity;
  return {
    id: "windows-hyperv-vm",
    capabilities: { supportsJavaScriptRuntime: true, supportsNetworkDeniedProbe: true, supportsReadOnlySource: true, supportsDedicatedWritableOutput: true, supportsCancellation: true },
    mechanism: identity.mechanism,
    launcherDigest: () => identity.launcherDigest,
    workerIdentity: identity,
    // `run` exists only for interface compatibility. Executable skills must use runWorker.
    run: async () => ({ status: "launch_failed", exitCode: null, stdout: "", stderr: "windows-hyperv-vm supports governed JavaScript only through runWorker", durationMs: 0, processId: null }),
    runWorker: async request => {
      try {
        const raw = await host.runWorker(config, request);
        const transport = validateTransport(raw);
        if ("problem" in transport) return { status: "blocked", exitCode: null, durationMs: 0, guestTransferCleanup: "not-verified", reason: transport.problem };
        return transport.result;
      } catch (error) {
        try { await host.teardown(config, request.transferDir); } catch { /* bounded cleanup failure keeps the run blocked */ }
        return { status: "launch_failed", exitCode: null, durationMs: 0, guestTransferCleanup: "not-verified", reason: error instanceof Error ? error.message.slice(0, 200) : "worker transport failed" };
      }
    },
    prepareProtected: async (transferDir: string, protectedHostFile: string) => host.prepareProtected(config, transferDir, protectedHostFile),
    probeTargets: {
      hostAddress: config.probeHostAddress,
      guestGrantedInputPath: (transferDir: string) => `${config.guestTransferRoot}\\${path.basename(transferDir)}\\bundle\\input.json`,
      guestProtectedPath: config.guestProtectedPath,
      guestOutsidePath: config.guestOutsidePath,
    },
  } satisfies HypervVmWorkerProvider;
}

const TRANSPORT_STATUSES = ["completed", "timed_out", "cancelled", "launch_failed", "blocked"];
export function validateTransport(raw: unknown): { result: WorkerTransportResult } | { problem: string } {
  if (!exactKeys(raw, ["durationMs", "exitCode", "guestTransferCleanup", "reason", "status"])) return { problem: "worker transport result is missing or contains unknown fields" };
  const record = raw as Record<string, unknown>;
  if (!TRANSPORT_STATUSES.includes(record.status as string)) return { problem: "worker transport status is invalid" };
  if (record.exitCode !== null && !(typeof record.exitCode === "number" && Number.isSafeInteger(record.exitCode) && Math.abs(record.exitCode) <= 1_000_000)) return { problem: "worker transport exit code is invalid" };
  if (!(typeof record.durationMs === "number" && Number.isFinite(record.durationMs) && record.durationMs >= 0 && record.durationMs <= 3_600_000)) return { problem: "worker transport duration is invalid" };
  if (record.guestTransferCleanup !== "verified" && record.guestTransferCleanup !== "not-verified") return { problem: "worker transport cleanup proof is invalid" };
  if (typeof record.reason !== "string" || record.reason.length > 300) return { problem: "worker transport reason is unbounded" };
  const result = record as unknown as WorkerTransportResult;
  if (result.status === "completed" && result.guestTransferCleanup !== "verified") return { problem: "worker transport completed without proving guest transfer cleanup" };
  return { result };
}

// ---- PowerShell-backed host (Windows only) ------------------------------------------

type PsResult = { ok?: string; exitCode?: string | number | null; status?: string; durationMs?: string | number; guestTransferCleanup?: string; reason?: string; facts?: unknown; error?: string };

function powershell() { return path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"); }

function parsePsOutput(stdout: string): PsResult {
  const match = stdout.match(/RYZE_HYPERV_RESULT:(\{[\s\S]*\})\s*$/m);
  if (!match) return { error: "launcher produced no bounded result marker" };
  try { return JSON.parse(match[1]) as PsResult; } catch { return { error: "launcher result is not valid JSON" }; }
}

export function createPowerShellHypervVmHost(): HypervVmHost {
  const invoke = (config: HypervVmConfig, action: string, request: Record<string, unknown>, timeoutMs: number, onChild?: (child: ReturnType<typeof spawn>) => void) => new Promise<PsResult>((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-hyperv-call-"));
    try {
      const requestFile = path.join(dir, "request.json");
      fs.writeFileSync(requestFile, JSON.stringify({ action, ...request }), { mode: 0o600 });
      const child = spawn(powershell(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", config.scriptPath, "-RequestFile", requestFile], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
      let stdout = ""; let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; try { child.kill(); } catch { /* exited */ } reject(new Error(`launcher action ${action} timed out`)); } }, timeoutMs);
      onChild?.(child);
      child.stdout.on("data", (chunk: Buffer) => { if (stdout.length < 64_000) stdout += chunk.toString("utf8"); });
      child.once("error", error => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } });
      child.once("close", () => { if (!settled) { settled = true; clearTimeout(timer); resolve(parsePsOutput(stdout)); } });
    } catch (error) { reject(error); } finally { setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }, 30_000).unref?.(); }
  });
  const mustOk = (result: PsResult) => { if (result.ok !== "true") throw new Error(result.error ?? "launcher action failed"); return result; };
  return {
    async verify(config) {
      const result = mustOk(await invoke(config, "Verify", { vmName: config.vmName, credentialFile: config.credentialFile, workerAccount: config.workerAccount, guestTransferRoot: config.guestTransferRoot, workerRuntimeDigest: workerRuntimeDigestLocal() }, 120_000));
      return result.facts;
    },
    async prepareProtected(config, transferDir, protectedHostFile) {
      mustOk(await invoke(config, "PrepareProtected", { vmName: config.vmName, credentialFile: config.credentialFile, transferDir, protectedHostFile, guestTransferDir: `${config.guestTransferRoot}\\${path.basename(transferDir)}`, guestProtectedPath: config.guestProtectedPath }, 60_000));
    },
    async runWorker(config, request) {
      const guestTransferDir = `${config.guestTransferRoot}\\${path.basename(request.transferDir)}`;
      let cancelling = false;
      const cancel = () => { if (!cancelling) { cancelling = true; try { fs.writeFileSync(request.cancelFile, "cancel\n", { flag: "wx" }); } catch { /* present */ } } };
      const timer = request.timeoutMs > 0 ? setTimeout(cancel, request.timeoutMs + 1500) : null;
      const onAbort = () => cancel();
      request.signal?.addEventListener("abort", onAbort, { once: true });
      if (request.signal?.aborted) onAbort();
      try {
        const result = mustOk(await invoke(config, "Run", { vmName: config.vmName, credentialFile: config.credentialFile, workerAccount: config.workerAccount, transferDir: request.transferDir, requestFile: request.requestFile, outputDir: request.outputDir, guestTransferDir, guestProtectedPath: config.guestProtectedPath, cancelFile: request.cancelFile, timeoutMs: request.limits.timeoutMs, maxOutputBytes: request.limits.maxOutputBytes }, request.timeoutMs + 120_000));
        return { status: result.status, exitCode: result.exitCode === undefined || result.exitCode === null || result.exitCode === "" ? null : Number(result.exitCode), durationMs: Number(result.durationMs ?? 0), guestTransferCleanup: result.guestTransferCleanup, reason: result.reason ?? "" };
      } finally {
        if (timer) clearTimeout(timer);
        request.signal?.removeEventListener("abort", onAbort);
      }
    },
    async teardown(config, transferDir) {
      mustOk(await invoke(config, "Teardown", { vmName: config.vmName, credentialFile: config.credentialFile, guestTransferDir: `${config.guestTransferRoot}\\${path.basename(transferDir)}` }, 60_000));
    },
  };
}
