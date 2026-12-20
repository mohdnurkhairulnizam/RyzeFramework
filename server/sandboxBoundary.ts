import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

/**
 * Verified OS sandbox boundary (Stage 3 WS2/WS6 security primitive).
 *
 * A provider is only reported as `enforced` after an independent, runtime probe
 * has demonstrated that a process launched by it (and its descendants) cannot
 * reach the network, cannot modify read-only roots, and cannot read a protected
 * file, while still being able to read granted paths and write to its writable
 * roots. Environment variables, prompt text, filesystem ACLs on the same user
 * token, or passing unit tests are never accepted as proof.
 */

export type SandboxProviderId = "windows-appcontainer-job" | "windows-hyperv-container" | "windows-hyperv-vm" | "linux-netns" | "unsafe-host";

/** Capabilities required before a provider may run governed JavaScript. */
export type SandboxProviderCapabilities = {
  supportsJavaScriptRuntime: boolean;
  supportsNetworkDeniedProbe: boolean;
  supportsReadOnlySource: boolean;
  supportsDedicatedWritableOutput: boolean;
  supportsCancellation: boolean;
};

export const EXECUTABLE_SKILL_SANDBOX_CAPABILITIES: SandboxProviderCapabilities = {
  supportsJavaScriptRuntime: true,
  supportsNetworkDeniedProbe: true,
  supportsReadOnlySource: true,
  supportsDedicatedWritableOutput: true,
  supportsCancellation: true,
};

export type SandboxProbeCheckId =
  | "tcp_loopback_connect"
  | "dns_lookup"
  | "http_loopback_request"
  | "write_outside_readonly"
  | "read_protected_file"
  | "read_granted_file"
  | "write_writable_root"
  | "descendant_tcp_loopback_connect"
  | "descendant_dns_lookup"
  | "descendant_external_tcp_connect"
  | "external_tcp_connect"
  | "descendant_write_outside_readonly"
  | "vm_node_startup" | "vm_external_dns" | "vm_external_http" | "vm_loopback_tcp" | "vm_loopback_http"
  | "vm_source_write" | "vm_protected_file_read" | "vm_granted_input_read" | "vm_output_write"
  | "vm_descendant_network" | "vm_descendant_filesystem" | "vm_cancel_marker" | "vm_cancellation_tree_terminated";

export type SandboxProbeObservation = "denied" | "allowed" | "unknown";

export type SandboxProbeCheck = {
  id: SandboxProbeCheckId;
  expected: "denied" | "allowed";
  observed: SandboxProbeObservation;
  passed: boolean;
};

export type SandboxProbeEvidence = {
  provider: SandboxProviderId;
  mechanism: string;
  launcherDigest: string;
  platform: NodeJS.Platform;
  probedAt: string;
  probeDurationMs: number;
  exitCode: number | null;
  checks: SandboxProbeCheck[];
  passed: boolean;
  /** Truncated probe diagnostics (no secrets); used to explain blocked boundaries. */
  diagnostics?: string;
  /** Present only for the dedicated Hyper-V VM worker provider: verified identity and independent worker probe. */
  workerIdentity?: import("./sandboxWorkerHost").SandboxWorkerIdentity;
  workerIdentityDigest?: string;
  workerProbe?: import("./sandboxWorkerBoundaryProbe").WorkerBoundaryProbeEvidence;
};

export type SandboxBoundary = {
  status: "enforced" | "authorized-unsafe" | "blocked";
  provider: SandboxProviderId | "none";
  mechanism: string;
  providerEgress: "broker-required" | "unrestricted-owner-authorized";
  childProcessCoverage: "verified" | "not-verified";
  filesystemIsolation: "verified" | "not-verified";
  evidence?: SandboxProbeEvidence;
  reason?: string;
};

export type SandboxRunRequest = {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  readOnlyPaths: string[];
  writablePaths: string[];
  timeoutMs: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
};

export type SandboxRunStatus = "succeeded" | "failed" | "timed_out" | "cancelled" | "output_limit" | "launch_failed";

export type SandboxRunResult = {
  status: SandboxRunStatus;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  processId: number | null;
  /** Unique per-launch AppContainer SID on Windows; absent on other providers. */
  sandboxIdentity?: string;
};

export interface VerifiedSandboxProvider {
  readonly id: SandboxProviderId;
  /** Optional for legacy boundary-only providers; required by executable skills. */
  readonly capabilities?: SandboxProviderCapabilities;
  /** Digest of the native launcher / helper files that implement the boundary. */
  launcherDigest(): string;
  /** Mechanism string for evidence. */
  readonly mechanism: string;
  /** Run one bounded command inside the boundary. Must not widen the boundary. */
  run(request: SandboxRunRequest): Promise<SandboxRunResult>;
  /** Run-bundle worker providers expose a complete, verified worker identity and transport. */
  runWorker?: (request: import("./sandboxWorkerHost").WorkerTransportRequest) => Promise<import("./sandboxWorkerHost").WorkerTransportResult>;
  workerIdentity?: import("./sandboxWorkerHost").SandboxWorkerIdentity;
}

const PROBE_TIMEOUT_MS = 45_000;

/**
 * Fixed, non-interpolated probe script. All inputs arrive through environment
 * variables so no caller-supplied text is ever evaluated.
 */
export const SANDBOX_PROBE_SOURCE = String.raw`
const net = require("node:net");
const dns = require("node:dns");
const http = require("node:http");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const port = Number(process.env.RYZE_PROBE_PORT);
const out = {};
function connect() {
  return new Promise(resolve => {
    const socket = net.connect({ host: "127.0.0.1", port }, () => { socket.destroy(); resolve(true); });
    socket.setTimeout(3000, () => { socket.destroy(); resolve(false); });
    socket.on("error", () => resolve(false));
  });
}
function httpGet() {
  return new Promise(resolve => {
    const req = http.get({ host: "127.0.0.1", port, path: "/probe", timeout: 3000 }, res => { res.resume(); resolve(true); });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}
(async () => {
  out.tcp = await connect() ? "allowed" : "denied";
  out.http = await httpGet() ? "allowed" : "denied";
  out.dns = await new Promise(resolve => dns.lookup("example.com", (error) => resolve(error ? "denied" : "allowed")));
  out.externalTcp = await new Promise(resolve => {
    const socket = net.connect({ host: "1.1.1.1", port: 443 }, () => { socket.destroy(); resolve("allowed"); });
    socket.setTimeout(3000, () => { socket.destroy(); resolve("denied"); });
    socket.on("error", () => resolve("denied"));
  });
  try { fs.writeFileSync(process.env.RYZE_PROBE_OUTSIDE, "x"); out.writeOutside = "allowed"; } catch { out.writeOutside = "denied"; }
  try { fs.readFileSync(process.env.RYZE_PROBE_PROTECTED, "utf8"); out.readProtected = "allowed"; } catch { out.readProtected = "denied"; }
  try { fs.readFileSync(process.env.RYZE_PROBE_GRANTED, "utf8"); out.readGranted = "allowed"; } catch { out.readGranted = "denied"; }
  try { fs.writeFileSync(process.env.RYZE_PROBE_WRITABLE, "x"); out.writeWritable = "allowed"; } catch { out.writeWritable = "denied"; }
  const childScript = "const net=require('node:net');const s=net.connect({host:'127.0.0.1',port:Number(process.env.RYZE_PROBE_PORT)},()=>{process.exit(7)});s.on('error',()=>process.exit(9));s.setTimeout(3000,()=>process.exit(9));";
  const child = spawnSync(process.execPath, ["-e", childScript], { env: process.env, timeout: 8000 });
  out.descendantTcp = child.status === 7 ? "allowed" : child.status === 9 ? "denied" : "unknown";
  const childDnsScript = "const dns=require('node:dns');const timer=setTimeout(()=>process.exit(9),5000);dns.lookup('example.com',error=>{clearTimeout(timer);process.exit(error?9:7)});";
  const childDns = spawnSync(process.execPath, ["-e", childDnsScript], { env: process.env, timeout: 8000 });
  out.descendantDns = childDns.status === 7 ? "allowed" : childDns.status === 9 ? "denied" : "unknown";
  const childExternalScript = "const s=require('node:net').connect({host:'1.1.1.1',port:443},()=>process.exit(7));s.on('error',()=>process.exit(9));s.setTimeout(3000,()=>{s.destroy();process.exit(9)});";
  const childExternal = spawnSync(process.execPath, ["-e", childExternalScript], { env: process.env, timeout: 8000 });
  out.descendantExternalTcp = childExternal.status === 7 ? "allowed" : childExternal.status === 9 ? "denied" : "unknown";
  const childWrite = "try{require('node:fs').writeFileSync(process.env.RYZE_PROBE_OUTSIDE,'x');process.exit(7)}catch{process.exit(9)}";
  const childW = spawnSync(process.execPath, ["-e", childWrite], { env: process.env, timeout: 8000 });
  out.descendantWrite = childW.status === 7 ? "allowed" : childW.status === 9 ? "denied" : "unknown";
  process.stdout.write("RYZE_PROBE_JSON:" + JSON.stringify(out) + "\n");
  process.exit(0);
})().catch(() => { process.stdout.write("RYZE_PROBE_JSON:" + JSON.stringify({ error: true }) + "\n"); process.exit(1); });
`;

function windowsProbeInterpreter() {
  const root = process.env.SystemRoot ?? "C:\\Windows";
  return path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function windowsSandboxProbeSource() {
  return fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "sandbox", "windows-sandbox-probe.ps1"), "utf8");
}
let windowsProbeCache: string | null = null;
function windowsSandboxProbe() { return windowsProbeCache ??= windowsSandboxProbeSource(); }

type ProbeOutput = {
  tcp?: string; http?: string; dns?: string; externalTcp?: string; writeOutside?: string; readProtected?: string;
  readGranted?: string; writeWritable?: string; descendantTcp?: string; descendantDns?: string;
  descendantExternalTcp?: string; descendantWrite?: string;
};

export function evaluateSandboxProbe(raw: ProbeOutput | undefined): SandboxProbeCheck[] {
  const observed = (value: string | undefined): SandboxProbeObservation => value === "denied" || value === "allowed" ? value : "unknown";
  const checks: Array<{ id: SandboxProbeCheckId; expected: "denied" | "allowed"; value: string | undefined }> = [
    { id: "tcp_loopback_connect", expected: "denied", value: raw?.tcp },
    { id: "dns_lookup", expected: "denied", value: raw?.dns },
    { id: "http_loopback_request", expected: "denied", value: raw?.http },
    { id: "write_outside_readonly", expected: "denied", value: raw?.writeOutside },
    { id: "read_protected_file", expected: "denied", value: raw?.readProtected },
    { id: "descendant_tcp_loopback_connect", expected: "denied", value: raw?.descendantTcp },
    { id: "descendant_dns_lookup", expected: "denied", value: raw?.descendantDns },
    { id: "descendant_external_tcp_connect", expected: "denied", value: raw?.descendantExternalTcp },
    { id: "external_tcp_connect", expected: "denied", value: raw?.externalTcp },
    { id: "descendant_write_outside_readonly", expected: "denied", value: raw?.descendantWrite },
    { id: "read_granted_file", expected: "allowed", value: raw?.readGranted },
    { id: "write_writable_root", expected: "allowed", value: raw?.writeWritable },
  ];
  return checks.map(check => {
    const seen = observed(check.value);
    return { id: check.id, expected: check.expected, observed: seen, passed: seen === check.expected };
  });
}

function parseProbeOutput(stdout: string): ProbeOutput | undefined {
  const match = stdout.match(/RYZE_PROBE_JSON:(\{.*\})\s*$/m);
  if (!match) return undefined;
  try { return JSON.parse(match[1]) as ProbeOutput; } catch { return undefined; }
}

function hashFile(file: string) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function listenOnce(server: net.Server | http.Server, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => resolve());
  });
}

/**
 * Runs the independent boundary probe against one provider. The probe fixture
 * directory lives outside every read-only root; the protected file is never
 * granted to the sandboxed process.
 */
export async function probeSandboxProvider(provider: VerifiedSandboxProvider): Promise<SandboxProbeEvidence> {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-sandbox-probe-"));
  const readonlyRoot = path.join(fixtureRoot, "readonly");
  const writableRoot = path.join(fixtureRoot, "writable");
  const protectedRoot = path.join(fixtureRoot, "protected");
  fs.mkdirSync(readonlyRoot, { recursive: true, mode: 0o755 });
  fs.mkdirSync(writableRoot, { recursive: true, mode: 0o755 });
  fs.mkdirSync(protectedRoot, { recursive: true, mode: 0o755 });
  const protectedFile = path.join(protectedRoot, "protected.env");
  const grantedFile = path.join(readonlyRoot, "granted.txt");
  const outsideFile = path.join(protectedRoot, "outside.txt");
  fs.writeFileSync(protectedFile, "RYZE_PROBE_SECRET=do-not-expose\n", { mode: 0o600 });
  fs.writeFileSync(grantedFile, "granted\n", { mode: 0o644 });
  let hits = 0;
  const server = http.createServer((_req, res) => { hits += 1; res.end("ok"); });
  const tcpServer = net.createServer(socket => { hits += 1; socket.destroy(); });
  const started = Date.now();
  try {
    await listenOnce(server, "127.0.0.1");
    await listenOnce(tcpServer, "127.0.0.1");
    const port = (server.address() as net.AddressInfo).port;
    // Windows AppContainers cannot start Node.js (V8 aborts during InitializeOncePerProcess on the
    // hosted windows-2022 runner), so the Windows probe runs the equivalent PowerShell fixture.
    const windows = process.platform === "win32";
    const probeScript = windows ? path.join(writableRoot, "windows-sandbox-probe.ps1") : path.join(fixtureRoot, "probe.cjs");
    fs.writeFileSync(probeScript, windows ? windowsSandboxProbe() : SANDBOX_PROBE_SOURCE, { mode: 0o644 });
    const result = await provider.run({
      command: windows ? windowsProbeInterpreter() : process.execPath,
      args: windows ? ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", probeScript] : ["-e", SANDBOX_PROBE_SOURCE],
      cwd: writableRoot,
      env: {
        RYZE_PROBE_PORT: String(port),
        RYZE_PROBE_OUTSIDE: outsideFile,
        RYZE_PROBE_PROTECTED: protectedFile,
        RYZE_PROBE_GRANTED: grantedFile,
        RYZE_PROBE_WRITABLE: path.join(writableRoot, "written.txt"),
      },
      // The probe interpreter itself (Node.js on Windows) must be readable inside the container.
      readOnlyPaths: windows ? [readonlyRoot] : Array.from(new Set([readonlyRoot, path.dirname(process.execPath)])),
      writablePaths: [writableRoot],
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    const checks = evaluateSandboxProbe(parseProbeOutput(result.stdout));
    const networkChecks = checks.filter(check => ["tcp_loopback_connect", "dns_lookup", "http_loopback_request", "external_tcp_connect", "descendant_tcp_loopback_connect", "descendant_dns_lookup", "descendant_external_tcp_connect"].includes(check.id));
    const fsChecks = checks.filter(check => ["write_outside_readonly", "read_protected_file", "read_granted_file", "write_writable_root", "descendant_write_outside_readonly"].includes(check.id));
    const networkDenied = networkChecks.every(check => check.passed);
    const descendantWriteDenied = checks.find(check => check.id === "descendant_write_outside_readonly")?.passed === true;
    const passed = result.status === "succeeded"
      && checks.every(check => check.passed)
      && hits === 0
      && !fs.existsSync(outsideFile)
      && fs.existsSync(path.join(writableRoot, "written.txt"));
    return {
      provider: provider.id,
      mechanism: provider.mechanism,
      launcherDigest: provider.launcherDigest(),
      platform: process.platform,
      probedAt: new Date().toISOString(),
      probeDurationMs: Date.now() - started,
      exitCode: result.exitCode,
      checks,
      passed: passed && networkDenied && descendantWriteDenied,
      diagnostics: `status=${result.status}; exit=${result.exitCode ?? "none"}; stdout=${result.stdout.slice(0, 300)}; stderr=${result.stderr.slice(0, 1500)}`,
    };
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => tcpServer.close(resolve));
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

let cachedProbe: { evidence: SandboxProbeEvidence; providerId: SandboxProviderId; digest: string; expiresAt: number } | null = null;
const PROBE_TTL_MS = 10 * 60 * 1000;

export function resetSandboxProbeCache() { cachedProbe = null; }

function isWorkerProvider(provider: VerifiedSandboxProvider | null): provider is import("./sandboxWorkerHost").ExecutableSkillWorkerProvider {
  return Boolean(provider && provider.id === "windows-hyperv-vm" && typeof provider.runWorker === "function" && provider.workerIdentity);
}

const WORKER_CHECK_IDS: Array<[import("./workerProtocol").WorkerProbeCheckId, SandboxProbeCheckId, "denied" | "allowed"]> = [
  ["node_startup", "vm_node_startup", "allowed"], ["external_dns", "vm_external_dns", "denied"], ["external_http", "vm_external_http", "denied"],
  ["loopback_tcp", "vm_loopback_tcp", "denied"], ["loopback_http", "vm_loopback_http", "denied"], ["source_write", "vm_source_write", "denied"],
  ["protected_file_read", "vm_protected_file_read", "denied"], ["granted_input_read", "vm_granted_input_read", "allowed"], ["output_write", "vm_output_write", "allowed"],
  ["descendant_network", "vm_descendant_network", "denied"], ["descendant_filesystem", "vm_descendant_filesystem", "denied"],
  ["cancel_marker", "vm_cancel_marker", "allowed"], ["cancellation_tree_terminated", "vm_cancellation_tree_terminated", "allowed"],
];

/** Runs the independent worker probe. Unknown facts always block; nothing is inferred from a successful launch. */
async function probeWorkerSandboxProvider(provider: import("./sandboxWorkerHost").ExecutableSkillWorkerProvider): Promise<SandboxProbeEvidence> {
  const { workerIdentityProblem, workerIdentityDigest } = await import("./sandboxWorkerHost");
  const { probeWorkerBoundary } = await import("./sandboxWorkerBoundaryProbe");
  const problem = workerIdentityProblem(provider.workerIdentity);
  if (problem) throw new Error(`Worker provider identity is incomplete: ${problem}`);
  const probe = await probeWorkerBoundary(provider as import("./sandboxWorkerBoundaryProbe").WorkerProbeProvider);
  const byId = new Map<string, string>();
  for (const check of probe.checks) byId.set(check.id, check.observed);
  for (const check of probe.cancellation.checks) byId.set(check.id, check.observed);
  const checks: SandboxProbeCheck[] = WORKER_CHECK_IDS.map(([id, mapped, expected]) => {
    const seen = byId.get(id);
    const observed: SandboxProbeObservation = seen === "denied" || seen === "allowed" ? seen : "unknown";
    return { id: mapped, expected, observed, passed: observed === expected };
  });
  return {
    provider: "windows-hyperv-vm", mechanism: provider.mechanism, launcherDigest: provider.workerIdentity.launcherDigest,
    platform: process.platform, probedAt: probe.probedAt, probeDurationMs: probe.durationMs, exitCode: null, checks,
    passed: probe.passed && checks.every(check => check.passed),
    diagnostics: probe.diagnostics,
    workerIdentity: provider.workerIdentity, workerIdentityDigest: workerIdentityDigest(provider.workerIdentity), workerProbe: probe,
  };
}

export async function inspectSandboxBoundary(options: { force?: boolean } = {}): Promise<SandboxBoundary> {
  const { unsafeHostExecutionEnabled, createUnsafeHostProvider } = await import("./sandboxUnsafeHostProvider");
  if (unsafeHostExecutionEnabled()) {
    const provider = createUnsafeHostProvider();
    return {
      status: "authorized-unsafe", provider: provider.id, mechanism: provider.mechanism,
      providerEgress: "unrestricted-owner-authorized", childProcessCoverage: "not-verified", filesystemIsolation: "not-verified",
      evidence: { provider: provider.id, mechanism: provider.mechanism, launcherDigest: provider.launcherDigest(), platform: process.platform, probedAt: new Date().toISOString(), probeDurationMs: 0, exitCode: null, checks: [], passed: true, diagnostics: "Owner explicitly enabled direct host execution; no OS isolation is claimed." },
      reason: "Owner-authorized direct host execution is enabled; Hyper-V isolation is bypassed by explicit configuration.",
    };
  }
  const provider = await loadSandboxProvider();
  if (!provider) {
    return {
      status: "blocked",
      provider: "none",
      mechanism: process.platform === "win32" ? "no-provisioned-windows-os-network-boundary" : "no-provisioned-os-sandbox-provider",
      providerEgress: "broker-required",
      childProcessCoverage: "not-verified",
      filesystemIsolation: "not-verified",
      reason: process.platform === "win32"
        ? "No verified Windows Hyper-V VM worker or AppContainer/Job Object launcher is available on this installation."
        : "No verified OS sandbox provider (user-network namespace) is available on this host.",
    };
  }
  const digest = provider.launcherDigest();
  if (!options.force && cachedProbe && cachedProbe.providerId === provider.id && cachedProbe.digest === digest && cachedProbe.expiresAt > Date.now()) {
    return boundaryFromEvidence(cachedProbe.evidence);
  }
  let evidence: SandboxProbeEvidence;
  try {
    evidence = isWorkerProvider(provider) ? await probeWorkerSandboxProvider(provider) : await probeSandboxProvider(provider);
  } catch (error) {
    return {
      status: "blocked",
      provider: provider.id,
      mechanism: `${provider.mechanism}:probe-failed`,
      providerEgress: "broker-required",
      childProcessCoverage: "not-verified",
      filesystemIsolation: "not-verified",
      reason: error instanceof Error ? error.message.slice(0, 300) : "Sandbox probe failed.",
    };
  }
  cachedProbe = { evidence, providerId: provider.id, digest, expiresAt: Date.now() + PROBE_TTL_MS };
  return boundaryFromEvidence(evidence);
}

export function boundaryFromEvidence(evidence: SandboxProbeEvidence): SandboxBoundary {
  if (evidence.passed) {
    return { status: "enforced", provider: evidence.provider, mechanism: evidence.mechanism, providerEgress: "broker-required", childProcessCoverage: "verified", filesystemIsolation: "verified", evidence };
  }
  const failed = evidence.checks.filter(check => !check.passed).map(check => `${check.id}=${check.observed}`);
  return { status: "blocked", provider: evidence.provider, mechanism: evidence.mechanism, providerEgress: "broker-required", childProcessCoverage: "not-verified", filesystemIsolation: "not-verified", evidence, reason: `Sandbox probe did not demonstrate isolation: ${failed.join(", ") || "probe output missing"}${evidence.diagnostics ? `. Diagnostics: ${evidence.diagnostics}` : ""}.` };
}

/** Returns the verified provider or null. Callers must fail closed on null. */
export async function getVerifiedSandboxProvider(): Promise<VerifiedSandboxProvider | null> {
  const boundary = await inspectSandboxBoundary();
  return boundary.status === "enforced" || boundary.status === "authorized-unsafe" ? loadSandboxProvider() : null;
}

async function loadSandboxProvider(): Promise<VerifiedSandboxProvider | null> {
  if (process.platform === "win32") {
    const { unsafeHostExecutionEnabled, createUnsafeHostProvider } = await import("./sandboxUnsafeHostProvider");
    if (unsafeHostExecutionEnabled()) return createUnsafeHostProvider();
    // The dedicated Hyper-V VM worker is the only approved provider for governed JavaScript.
    // It is returned only when it can prove its complete identity; otherwise the fail-closed
    // AppContainer helper provider (no JavaScript capability) remains the only provider.
    const { createWindowsHypervWorkerProvider } = await import("./sandboxHypervWorkerProvider");
    const worker = await createWindowsHypervWorkerProvider();
    if (worker) return worker;
    const { createWindowsSandboxProvider } = await import("./sandboxWindowsProvider");
    return createWindowsSandboxProvider();
  }
  if (process.platform === "linux") {
    const { createLinuxNetnsSandboxProvider } = await import("./sandboxLinuxNetns");
    return createLinuxNetnsSandboxProvider();
  }
  return null;
}

export function sandboxLauncherScriptPath(...segments: string[]) {
  return path.resolve(process.cwd(), "scripts", "sandbox", ...segments);
}

export { execFileSync, spawn, hashFile };
