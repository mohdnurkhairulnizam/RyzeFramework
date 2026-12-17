import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { ENV } from "./_core/env";
import { finishJournalAction } from "./governedActionJournal";
import { digestEvidence, sanitizeEvidence, type WorkspaceManifest } from "./governedOpenCodeWorkspace";
import type { GovernedProcessResult, GovernedOpenCodeRunInput } from "./governedOpenCodeRunner";
import { egressPolicyDigest, egressPolicyFromEnv, createResearchEgressBroker } from "./governedEgressBroker";
import { sandboxedResearchEvidence } from "./governedSandboxedResearch";
import { attachResearchBroker, completeResearchRun, createResearchRun, detachResearchBroker } from "./governedResearchRuns";
import { writeResearchOpenCodeProfile } from "./researchOpenCodeProfile";

export const RESEARCH_BRIDGE_URL = () => `http://127.0.0.1:${process.env.RYZE_SERVER_PORT ?? "3777"}/api/opencode/v1/tools/execute`;

type ChildLike = {
  stdout: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
  stderr: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
  once(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
  pid?: number;
};

function appendBounded(current: string, chunk: Buffer | string, maxBytes: number) {
  const next = current + chunk.toString();
  if (Buffer.byteLength(next, "utf8") <= maxBytes) return { value: next, exceeded: false };
  return { value: `${Buffer.from(next, "utf8").subarray(0, maxBytes).toString("utf8")}\n[OUTPUT_LIMIT]`, exceeded: true };
}

function researchFindingsFromOutput(stdout: string) {
  for (const line of stdout.split(/\r?\n/).map(value => value.trim()).reverse()) {
    if (!line.startsWith("{")) continue;
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      if (value.researchFindings && typeof value.researchFindings === "object") return value.researchFindings as Record<string, string[]>;
    } catch { /* continue */ }
  }
  return undefined;
}

function killChild(child: ChildLike) {
  try { child.kill("SIGTERM"); } catch { /* exited */ }
  setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* exited */ } }, 250).unref();
}

/**
 * Runs one governed research OpenCode process.
 *
 * The model/inference process is a normal user process (it must call the model
 * gateway), but it has no OpenCode native tools: every research action is sent
 * to the Ryze bridge with a per-run secret token and executed by a helper
 * process inside the verified OS sandbox (no network, read-only snapshot).
 * Provider fetches go only through the allowlisted egress broker.
 */
export async function runGovernedResearchProcess(
  input: GovernedOpenCodeRunInput,
  journalId: string,
  overrides: { spawn?: (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdio: ["ignore", "pipe", "pipe"]; windowsHide: boolean }) => ChildLike; command?: string } = {},
): Promise<GovernedProcessResult> {
  // Vitest-only forced-unavailable seam (mirrors governedResearchNetworkBoundary).
  if (process.env.RYZE_FORCE_RESEARCH_BOUNDARY_UNAVAILABLE === "true" && (process.env.VITEST_WORKER_ID || process.env.NODE_ENV === "test")) {
    throw new Error("Researcher network boundary unavailable: forced unavailable for tests.");
  }
  const sandbox = await sandboxedResearchEvidence();
  if (!sandbox.available) throw new Error("Researcher network boundary unavailable: no verified OS sandbox provider is available for sandboxed research tool execution.");
  if (!ENV.freeLlmApiBaseUrl || !ENV.freeLlmApiKey || !ENV.openCodeServerPassword) throw new Error("Researcher execution requires the configured model gateway and OpenCode bridge credential.");
  const ownerId = Number.parseInt(input.ownerScope.replace(/^owner:/, ""), 10);
  if (!Number.isInteger(ownerId) || ownerId <= 0) throw new Error("Researcher execution requires an owner binding.");
  const policy = egressPolicyFromEnv();
  const configDir = path.resolve(path.dirname(input.workspace.root), `${input.workspace.workspaceId}.research-config`);
  const egressDir = path.join(configDir, "egress");
  fs.rmSync(configDir, { recursive: true, force: true });
  const run = await createResearchRun({ ownerId, parentTaskId: input.proposalId, workspaceRoot: input.workspace.root, allowedPaths: input.workspace.allowedPaths, egressPolicyDigest: egressPolicyDigest(policy) });
  const broker = createResearchEgressBroker({ directory: egressDir, policy });
  attachResearchBroker(run.run.runId, broker);
  const profile = writeResearchOpenCodeProfile({ directory: configDir, gatewayBaseUrl: ENV.freeLlmApiBaseUrl.replace(/\/+$/, ""), model: ENV.freeLlmApiModel || "auto", bridgeUrl: RESEARCH_BRIDGE_URL(), runToken: run.token });
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "",
    SystemRoot: process.env.SystemRoot,
    WINDIR: process.env.WINDIR,
    LANG: "C.UTF-8",
    ...profile.env,
    RYZE_FREELLMAPI_API_KEY: ENV.freeLlmApiKey,
    OPENCODE_SERVER_PASSWORD: ENV.openCodeServerPassword,
    RYZE_GOVERNED_WORKSPACE: input.workspace.workspaceId,
    RYZE_GOVERNED_PROFILE: "research",
    RYZE_SERVER_PORT: process.env.RYZE_SERVER_PORT ?? "3777",
  };
  const args = ["run", "--format", "json", "--agent", "ryze-research", input.prompt];
  const command = overrides.command ?? (process.platform === "win32" ? "opencode.exe" : "opencode");
  const maxBytes = input.workspace.limits.maxBytes;
  const maxSeconds = input.workspace.limits.maxSeconds;
  const started = Date.now();
  let stdout = "";
  let stderr = "";
  type ProcStatus = "succeeded" | "failed" | "cancelled" | "timed_out" | "output_limit";
  const statusRef = { current: null as ProcStatus | null };
  let status: "succeeded" | "failed" | "cancelled" | "timed_out" | "output_limit" | null = null;
  let child: ChildLike | undefined;
  let exitCode: number | null = null;
  let signal: NodeJS.Signals | null = null;
  try {
    if (input.signal?.aborted) {
      status = "cancelled";
    } else {
      child = (overrides.spawn ?? ((cmd, childArgs, options) => spawn(cmd, childArgs, options) as unknown as ChildLike))(command, args, { cwd: input.workspace.root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (next: NonNullable<typeof status>) => { if (!settled) { settled = true; status = next; if (timer) clearTimeout(timer); } };
      const abort = () => { if (!settled) { finish("cancelled"); killChild(child!); } };
      input.signal?.addEventListener("abort", abort, { once: true });
      child.stdout.on("data", (chunk: Buffer | string) => { const next = appendBounded(stdout, chunk, maxBytes); stdout = next.value; if (next.exceeded) { finish("output_limit"); killChild(child!); } });
      child.stderr.on("data", (chunk: Buffer | string) => { const next = appendBounded(stderr, chunk, maxBytes); stderr = next.value; if (next.exceeded) { finish("output_limit"); killChild(child!); } });
      timer = setTimeout(() => { finish("timed_out"); killChild(child!); }, maxSeconds * 1000);
      [exitCode, signal] = await new Promise<[number | null, NodeJS.Signals | null]>(resolve => child!.once("close", (code, closedSignal) => resolve([code, closedSignal])));
      input.signal?.removeEventListener("abort", abort);
      if (!status) finish(exitCode === 0 ? "succeeded" : "failed");
    }
  } finally {
    detachResearchBroker(run.run.runId);
    // Capture the summary returned after active provider requests have settled;
    // the pre-stop snapshot can omit the final in-flight result and byte counts.
    const brokerSummary = await broker.stop().catch(() => broker.summary());
    await completeResearchRun(run.run.runId, ownerId, (status as string | null) === "succeeded" ? "COMPLETED" : (status as string | null) === "cancelled" ? "CANCELLED" : "FAILED", `research process ${status ?? "failed"}`);
    fs.rmSync(configDir, { recursive: true, force: true });
    const researchBoundary = {
      ...sandbox,
      egressPolicyDigest: egressPolicyDigest(policy),
      egressAllowlist: policy.allowlist,
      egress: brokerSummary ? { requestsSeen: brokerSummary.requestsSeen, served: brokerSummary.served, denied: brokerSummary.denied, replayed: brokerSummary.replayed, totalBytes: brokerSummary.totalBytes, decisions: brokerSummary.events.slice(-20).map(event => ({ decision: event.decision, urlOrigin: event.urlOrigin, reason: event.reason, httpStatus: event.httpStatus })) } : null,
      researchRunId: run.run.runId,
    };
    const findings = researchFindingsFromOutput(stdout);
    const outputDigest = digestEvidence({ stdout, stderr, researchBoundary });
    await finishJournalAction({
      ownerScope: input.ownerScope, jobId: input.jobId, id: journalId, status: (status as string | null) === "succeeded" ? "succeeded" : "failed",
      failureCategory: (status as string | null) === "timed_out" ? "timeout" : (status as string | null) === "cancelled" || (status as string | null) === "failed" ? "process" : (status as string | null) === "output_limit" ? "policy" : undefined,
      result: { status, exitCode, signal, outputDigest },
      evidence: { stdout: sanitizeEvidence(stdout, maxBytes), stderr: sanitizeEvidence(stderr, maxBytes), durationMs: Date.now() - started, researchBoundary },
    });
    return {
      status: status ?? "failed",
      exitCode, signal,
      stdout: sanitizeEvidence(stdout, maxBytes),
      stderr: sanitizeEvidence(stderr, maxBytes),
      outputDigest,
      durationMs: Date.now() - started,
      processId: child?.pid ?? null,
      startedAt: new Date(started).toISOString(),
      completedAt: new Date().toISOString(),
      journalId,
      evidenceDigest: crypto.createHash("sha256").update(outputDigest).digest("hex"),
      evidenceSummary: findings ? {
        exactDiffDigest: null, changedFiles: [], reports: [], artifacts: [], watchdogIncidentRefs: [],
        researchFindings: { findings: findings.findings ?? [], sourceReferences: findings.sourceReferences ?? [], identifiedIssues: findings.identifiedIssues ?? [], uncertainties: findings.uncertainties ?? [], recommendations: findings.recommendations ?? [] },
      } : undefined,
    };
  }
}

export function researchWorkspaceConfigDir(manifest: WorkspaceManifest) {
  return path.resolve(path.dirname(manifest.root), `${manifest.workspaceId}.research-config`);
}
