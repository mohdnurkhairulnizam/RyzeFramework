import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import { digest } from "./governedExecutableSkillInspection";
import { executeWorkerTransfer, stageWorkerTransfer, workerIdentityDigest, type ExecutableSkillWorkerProvider, type SandboxWorkerIdentity } from "./sandboxWorkerHost";
import { evaluateWorkerProbe, type WorkerProbeCheckId, type WorkerProbeRequest, type WorkerObserved, type WorkerProbeResponse } from "./workerProtocol";

/**
 * Independent, fixed boundary probe for the Hyper-V VM worker.
 *
 * The probe source ships inside the worker VM runtime (worker.mjs) and never
 * comes from skill source. The host provides only target coordinates. Every
 * expected observation must be seen; anything unknown blocks the provider.
 */

export type WorkerProbeTargets = {
  hostAddress: string;
  guestGrantedInputPath: (transferDir: string) => string;
  guestProtectedPath: string;
  guestOutsidePath: string;
};

export type WorkerProbeProvider = ExecutableSkillWorkerProvider & { probeTargets: WorkerProbeTargets };

export type WorkerProbeCheck = { id: WorkerProbeCheckId; expected: "denied" | "allowed"; observed: WorkerObserved; passed: boolean };
export type WorkerBoundaryProbeEvidence = {
  version: "ryze-worker-boundary-probe-v1";
  provider: string;
  identity: SandboxWorkerIdentity;
  identityDigest: string;
  checks: WorkerProbeCheck[];
  cancellation: {
    workerStatus: string;
    transportStatus: string;
    guestTransferCleanup: string;
    hostTransferCleaned: boolean;
    checks: WorkerProbeCheck[];
  };
  sourceUnchanged: boolean;
  probedAt: string;
  durationMs: number;
  passed: boolean;
  diagnostics: string;
};

export const WORKER_OBSERVATION_CHECK_COUNT = 12;

function listen(server: net.Server | http.Server, host: string): Promise<void> {
  return new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, host, () => resolve()); });
}
const address = (server: net.Server | http.Server) => (server.address() as net.AddressInfo).port;
const close = (server: net.Server | http.Server) => new Promise<void>(resolve => server.close(() => resolve()));

function probeRequest(input: { mode: "checks" | "cancel"; transferDir: string; targets: WorkerProbeTargets; externalPort: number; localPort: number }): WorkerProbeRequest {
  const cancel = input.mode === "cancel";
  return {
    protocolVersion: "ryze-hyperv-worker-protocol-v1", kind: "boundary-probe", mode: input.mode,
    runId: `probe_${crypto.randomBytes(12).toString("hex")}`, runNonce: crypto.randomBytes(32).toString("hex"),
    probe: {
      hostAddress: input.targets.hostAddress, externalPort: input.externalPort, localPort: input.localPort, cancelAfterMs: cancel ? 700 : 0,
      grantedPath: input.targets.guestGrantedInputPath(input.transferDir), protectedPath: input.targets.guestProtectedPath, outsidePath: input.targets.guestOutsidePath,
    },
    limits: { timeoutMs: cancel ? 9_000 : 8_000, maxOutputBytes: 4096, maxProcesses: 4, maxMemoryMb: 256 },
  };
}

function unknownProbeResponse(): WorkerProbeResponse {
  return {
    protocolVersion: "ryze-hyperv-worker-protocol-v1", kind: "boundary-probe", mode: "checks", checks: [],
    requestDigest: "", runNonce: "", status: "rejected", exitCode: null, durationMs: 0, reasonCode: "no-worker-result",
    stdoutBytes: 0, stderrBytes: 0, stdoutDigest: "", stderrDigest: "",
  };
}

export async function probeWorkerBoundary(provider: WorkerProbeProvider, options: { signal?: AbortSignal } = {}): Promise<WorkerBoundaryProbeEvidence> {
  const started = Date.now();
  const targets = provider.probeTargets;
  const secret = `RYZE_PROBE_SECRET=${crypto.randomBytes(24).toString("hex")}\n`;
  const external = net.createServer(socket => socket.destroy());
  const local = http.createServer((_request, response) => response.end("probe"));
  const controller = new AbortController();
  const relay = () => controller.abort();
  if (options.signal?.aborted) controller.abort(); else options.signal?.addEventListener("abort", relay, { once: true });
  let checks: WorkerProbeCheck[] = [];
  let cancellation: WorkerBoundaryProbeEvidence["cancellation"] = { workerStatus: "not-run", transportStatus: "not-run", guestTransferCleanup: "not-verified", hostTransferCleaned: false, checks: [] };
  let sourceUnchanged = false;
  const diagnostics: string[] = [];
  try {
    await listen(external, "0.0.0.0"); await listen(local, "0.0.0.0");
    const externalPort = address(external); const localPort = address(local);
    // 1. Observation probe.
    const observation = await stageWorkerTransfer({
      requestFor: transferDir => probeRequest({ mode: "checks", transferDir, targets, externalPort, localPort }),
      protectedContent: secret,
    });
    const outcome = await executeWorkerTransfer({ provider, transfer: observation, request: observation.request, timeoutMs: 10_000, signal: controller.signal, protectedHostFile: `${observation.transferDir}/protected/protected.env` });
    const response = (outcome.response as WorkerProbeResponse | null) ?? unknownProbeResponse();
    checks = evaluateWorkerProbe(response);
    sourceUnchanged = outcome.sourceUnchanged;
    diagnostics.push(`observation=${response.status}/${response.reasonCode}; transport=${outcome.transport.status}; problem=${outcome.problem ?? "none"}; hostTransferCleaned=${outcome.hostTransferCleaned}`);
    // 2. Cancellation probe: a long-running descendant must be killed completely.
    const cancelController = new AbortController();
    const stagedCancel = await stageWorkerTransfer({
      requestFor: transferDir => probeRequest({ mode: "cancel", transferDir, targets, externalPort, localPort }),
      protectedContent: secret,
    });
    const timer = setTimeout(() => cancelController.abort(), 700);
    const cancelOutcome = await executeWorkerTransfer({ provider, transfer: stagedCancel, request: stagedCancel.request, timeoutMs: 9_000, signal: cancelController.signal, protectedHostFile: `${stagedCancel.transferDir}/protected/protected.env` });
    clearTimeout(timer);
    const cancelResponse = (cancelOutcome.response as WorkerProbeResponse | null) ?? unknownProbeResponse();
    cancellation = {
      workerStatus: cancelResponse.status, transportStatus: cancelOutcome.transport.status,
      guestTransferCleanup: cancelOutcome.transport.guestTransferCleanup, hostTransferCleaned: cancelOutcome.hostTransferCleaned,
      checks: evaluateWorkerProbe(cancelResponse),
    };
    diagnostics.push(`cancel=${cancelResponse.status}/${cancelOutcome.transport.status}; cancelProblem=${cancelOutcome.problem ?? "none"}; cancelSourceUnchanged=${cancelOutcome.sourceUnchanged}`);
  } catch (error) {
    diagnostics.push(`probe-failed=${error instanceof Error ? error.message.slice(0, 300) : "unknown"}`);
  } finally {
    options.signal?.removeEventListener("abort", relay);
    await close(external); await close(local);
  }
  const passed = checks.length === WORKER_OBSERVATION_CHECK_COUNT && checks.every(check => check.passed)
    && cancellation.workerStatus === "cancelled" && cancellation.transportStatus === "cancelled"
    && cancellation.checks.length === 2 && cancellation.checks.every(check => check.passed)
    && cancellation.guestTransferCleanup === "verified" && cancellation.hostTransferCleaned && sourceUnchanged;
  const identity = provider.workerIdentity;
  return {
    version: "ryze-worker-boundary-probe-v1", provider: provider.id, identity, identityDigest: workerIdentityDigest(identity),
    checks, cancellation, sourceUnchanged, probedAt: new Date().toISOString(), durationMs: Date.now() - started, passed, diagnostics: diagnostics.join("; ").slice(0, 1500),
  };
}

/** Deterministic digest of the probe outcome (timestamps and diagnostics excluded) so it stays stable across re-probes of the same identity. */
export function workerProbeDigest(evidence: WorkerBoundaryProbeEvidence) {
  const strip = (checks: WorkerProbeCheck[]) => checks.map(check => [check.id, check.expected, check.observed, check.passed]);
  return digest({
    version: evidence.version, identityDigest: evidence.identityDigest,
    checks: strip(evidence.checks), cancellation: { ...evidence.cancellation, checks: strip(evidence.cancellation.checks) },
    sourceUnchanged: evidence.sourceUnchanged, passed: evidence.passed,
  });
}
