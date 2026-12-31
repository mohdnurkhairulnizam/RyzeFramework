import { spawn } from "node:child_process";
import { ENV } from "./_core/env";
import { createWorkspaceManifest, type WorkspaceManifest, type WorkspaceProfile, materializeWorkspace, cleanupWorkspace, sanitizeEvidence, digestEvidence, applyResearchSecurityBoundary } from "./governedOpenCodeWorkspace";
import { finishJournalAction, journalPreAction, startJournalAction, type FailureCategory } from "./governedActionJournal";
import { collectGovernedEvidence, type EvidenceArtifact, type EvidenceFile, type EvidenceReport } from "./governedEvidenceCollector";
import { inspectResearchNetworkBoundary, resolveResearchNetworkBoundary, type ResearchNetworkBoundary } from "./governedResearchNetworkBoundary";
import { runGovernedResearchProcess } from "./governedResearchRunner";
import { getSandboxProviderForAuthorizedExecution, inspectSandboxBoundary, ownerAuthorizedUnsafeBoundary, type SandboxBoundary, type VerifiedSandboxProvider } from "./sandboxBoundary";

const MAX_PROMPT_BYTES = 16 * 1024;
const MAX_ARGUMENTS = 8;
const SAFE_ENV_NAMES = new Set(["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE", "LANG", "LC_ALL"]);
const secretLike = /(api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret|credential|authorization|bearer)\s*[:=]/i;

export type GovernedProcessStatus = "succeeded" | "failed" | "cancelled" | "timed_out" | "output_limit";
export type GovernedProcessResult = {
  status: GovernedProcessStatus;
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  outputDigest: string;
  durationMs: number;
  processId: number | null;
  startedAt: string;
  completedAt: string;
  journalId: string;
  evidenceDigest?: string;
  executionBoundary?: SandboxBoundary;
  evidenceSummary?: {
    exactDiffDigest: string | null;
    changedFiles: EvidenceFile[];
    reports: EvidenceReport[];
    artifacts: EvidenceArtifact[];
    watchdogIncidentRefs: string[];
    researchFindings?: { findings: string[]; sourceReferences: string[]; identifiedIssues: string[]; uncertainties: string[]; recommendations: string[] };
  };
  workspaceRetained?: boolean;
};

export type GovernedOpenCodeRunInput = {
  jobId: string;
  proposalId: string;
  ownerScope: string;
  workspace: WorkspaceManifest;
  prompt: string;
  sequence?: number;
  retryOrdinal?: number;
  checkpointId?: string;
  signal?: AbortSignal;
  /** Require an actual provider-backed launch; a verified probe alone is insufficient. */
  requireContainment?: boolean;
  evidence?: {
    exactDiff?: string;
    changedFiles?: EvidenceFile[];
    reports?: EvidenceReport[];
    artifacts?: EvidenceArtifact[];
    watchdogIncidentRefs?: string[];
  };
  retainWorkspaceOnSuccess?: boolean;
};

type ChildLike = {
  stdout: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
  stderr: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
  once(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
  pid?: number;
};
type RunnerDeps = {
  spawn: (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdio: ["ignore", "pipe", "pipe"]; windowsHide: boolean }) => ChildLike;
  command?: string;
  /** Explicit authorized-direct test fixture, never enabled outside a Vitest worker. */
  resolveExecutionProvider?: () => Promise<{ boundary: SandboxBoundary; provider: VerifiedSandboxProvider | null }>;
};

export type GovernedExecutionProviderResolver = NonNullable<RunnerDeps["resolveExecutionProvider"]>;

function boundedPrompt(prompt: string) {
  const normalized = prompt.trim();
  if (!normalized || Buffer.byteLength(normalized, "utf8") > MAX_PROMPT_BYTES) throw new Error("OpenCode prompt is empty or exceeds the governed limit.");
  if (secretLike.test(normalized)) throw new Error("OpenCode prompt appears to contain a credential or secret.");
  return normalized;
}

const UNCONTAINED_DETAIL = "UNCONTAINED HOST MODE — workspace permissions, filtered output and a deny-all native-tool profile do not enforce filesystem, network or descendant-process isolation. Process success is not containment acceptance.";

async function resolveDirectExecutionBoundary(input: GovernedOpenCodeRunInput, overrides: Partial<RunnerDeps>): Promise<SandboxBoundary> {
  if (overrides.resolveExecutionProvider && !process.env.VITEST_WORKER_ID) throw new Error("The controlled execution-provider fixture is available only inside Vitest.");
  const { boundary, provider } = overrides.resolveExecutionProvider
    ? await overrides.resolveExecutionProvider()
    : await (async () => {
      const provider = await getSandboxProviderForAuthorizedExecution();
      // Use the same verified/owner-authorized resolver, without probing twice.
      return { boundary: await inspectSandboxBoundary(), provider };
    })();
  const uncontained = boundary.status === "authorized-unsafe" && provider?.id === "unsafe-host"
    && boundary.provider === "unsafe-host" && boundary.childProcessCoverage !== "verified" && boundary.filesystemIsolation !== "verified";
  if (input.requireContainment && boundary.status !== "enforced") {
    throw new Error(`Owner-provider gateway BLOCKED: OpenCode direct launch cannot use a verified provider-bound gateway. ${UNCONTAINED_DETAIL}`);
  }
  if (uncontained) {
    return { ...ownerAuthorizedUnsafeBoundary(provider!, UNCONTAINED_DETAIL), evidence: { ...boundary.evidence!, diagnostics: UNCONTAINED_DETAIL } };
  }
  // A provider probe does not contain the independently spawned OpenCode process.
  throw new Error(`Owner-provider gateway BLOCKED: no actual provider-backed OpenCode gateway/launch is available. ${UNCONTAINED_DETAIL}`);
}

function buildArgs(prompt: string) {
  // The runner deliberately exposes one fixed non-interactive OpenCode operation.
  // It does not accept shell text, a cwd override, arbitrary flags, or a provider.
  const args = ["run", "--format", "json", prompt];
  if (args.length > MAX_ARGUMENTS) throw new Error("OpenCode argument policy rejected the request.");
  return args;
}

function safeEnvironment(manifest: WorkspaceManifest): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of Array.from(SAFE_ENV_NAMES)) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  for (const name of manifest.environment.names) {
    if (!SAFE_ENV_NAMES.has(name)) continue;
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  env.RYZE_GOVERNED_WORKSPACE = manifest.workspaceId;
  env.RYZE_GOVERNED_PROFILE = manifest.profile;
  env.RYZE_NETWORK_POLICY = "deny";
  return env;
}

function appendBounded(current: string, chunk: Buffer | string, maxBytes: number) {
  const next = current + chunk.toString();
  if (Buffer.byteLength(next, "utf8") <= maxBytes) return { value: next, exceeded: false };
  const clipped = Buffer.from(next, "utf8").subarray(0, maxBytes).toString("utf8");
  return { value: `${clipped}\n[OUTPUT_LIMIT]`, exceeded: true };
}

function structuredEvidenceFromOutput(stdout: string) {
  for (const line of stdout.split(/\r?\n/).map(value => value.trim()).reverse()) {
    if (!line.startsWith("{")) continue;
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      if (!Array.isArray(value.changedFiles) && !Array.isArray(value.reports) && typeof value.exactDiff !== "string" && !(value.researchFindings && typeof value.researchFindings === "object")) continue;
      return {
        exactDiff: typeof value.exactDiff === "string" ? value.exactDiff : undefined,
        changedFiles: Array.isArray(value.changedFiles) ? value.changedFiles : [],
        reports: Array.isArray(value.reports) ? value.reports : [],
        artifacts: Array.isArray(value.artifacts) ? value.artifacts : [],
        researchFindings: value.researchFindings && typeof value.researchFindings === "object" ? value.researchFindings : undefined,
      };
    } catch {
      // Non-JSON progress lines remain bounded log evidence.
    }
  }
  return undefined;
}

function killChild(child: ChildLike) {
  try { child.kill("SIGTERM"); } catch { /* process already exited */ }
  setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* process already exited */ } }, 250).unref();
}

export async function runGovernedOpenCodeProcess(input: GovernedOpenCodeRunInput, overrides: Partial<RunnerDeps> = {}): Promise<GovernedProcessResult> {
  const prompt = boundedPrompt(input.prompt);
  if (input.workspace.jobId !== input.jobId || input.workspace.proposalId !== input.proposalId || input.workspace.ownerScope !== input.ownerScope) {
    throw new Error("Workspace manifest is not bound to the governed job, proposal, or owner.");
  }
  if (!input.workspace.limits.allowExecute) throw new Error("The workspace profile does not permit process execution.");
  const args = buildArgs(prompt);
  const isResearch = input.workspace.profile === "research";
  const resolvedResearch = isResearch ? await resolveResearchNetworkBoundary() : undefined;
  const testOnlySeam = resolvedResearch?.mechanism === "test-only-fake-process-boundary";
  const researchBoundary = (testOnlySeam ? inspectResearchNetworkBoundary() : resolvedResearch) as ResearchNetworkBoundary | undefined;
  if (resolvedResearch && resolvedResearch.status !== "enforced" && !researchBoundary?.testOnly) {
    throw new Error(`Researcher network boundary unavailable: ${resolvedResearch.reason ?? "no verified OS sandbox"}`);
  }
  const testOnlyHostBoundary: SandboxBoundary = {
    status: "authorized-unsafe", provider: "unsafe-host", mechanism: "test-only-fake-process-boundary",
    providerEgress: "unrestricted-owner-authorized", childProcessCoverage: "not-verified", filesystemIsolation: "not-verified",
    reason: `${UNCONTAINED_DETAIL} TEST ONLY: scripted OpenCode process; no real host launch or containment acceptance.`,
  };
  const executionBoundary = isResearch
    ? resolvedResearch?.status === "enforced"
      ? {
        status: "authorized-unsafe" as const, provider: (resolvedResearch.sandbox?.provider ?? "none") as SandboxBoundary["provider"],
        mechanism: "research-tool-boundary-only-model-host-uncontained", providerEgress: "broker-required" as const,
        childProcessCoverage: "not-verified" as const, filesystemIsolation: "not-verified" as const,
        reason: `${UNCONTAINED_DETAIL} Research bridge tools use the independently verified sandbox; this does not sandbox the OpenCode model host.`,
      }
      : testOnlySeam ? testOnlyHostBoundary : await resolveDirectExecutionBoundary(input, overrides)
    : await resolveDirectExecutionBoundary(input, overrides);
  if (input.requireContainment && executionBoundary.status !== "enforced") {
    throw new Error(`Owner-provider gateway BLOCKED: safe OpenCode launch requires a provider-backed gateway and descendant boundary. ${UNCONTAINED_DETAIL}`);
  }
  const maxBytes = input.workspace.limits.maxBytes;
  const maxSeconds = input.workspace.limits.maxSeconds;
  const action = await journalPreAction({ jobId: input.jobId, proposalId: input.proposalId, ownerScope: input.ownerScope, workspaceId: input.workspace.workspaceId, sequence: input.sequence ?? input.retryOrdinal ?? 0, actionType: "opencode_process", methodKey: "opencode.run.fixed-json-v1", input: { promptDigest: digestEvidence(prompt), researchNetworkBoundary: researchBoundary, executionBoundary }, allowedScope: input.workspace.allowedPaths, checkpointId: input.checkpointId, retryOrdinal: input.retryOrdinal });
  if (!await startJournalAction(input.ownerScope, input.jobId, action.id)) throw new Error("Governed OpenCode action could not be started.");

  materializeWorkspace(input.workspace);
  if (isResearch) {
    // Production research runs execute every tool inside the verified OS sandbox via the
    // bridge and the egress broker. The legacy in-process path below exists only for the
    // explicit Vitest-only seam used by fake-process orchestration tests.
    if (!researchBoundary?.testOnly) {
      return { ...await runGovernedResearchProcess(input, action.id, overrides as Parameters<typeof runGovernedResearchProcess>[2]), executionBoundary };
    }
  }
  if (input.signal?.aborted) {
    await finishJournalAction({ ownerScope: input.ownerScope, jobId: input.jobId, id: action.id, status: "failed", failureCategory: "process", evidence: { status: "cancelled-before-start", executionBoundary } });
    cleanupWorkspace(input.workspace.workspaceId);
    const cancelledAt = new Date().toISOString();
    return { status: "cancelled", exitCode: null, signal: null, stdout: "", stderr: "", outputDigest: digestEvidence({ status: "cancelled-before-start" }), durationMs: 0, processId: null, startedAt: cancelledAt, completedAt: cancelledAt, journalId: action.id, executionBoundary };
  }
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const command = overrides.command ?? (process.platform === "win32" ? "opencode.exe" : "opencode");
  let child: ChildLike;
  try {
    child = (overrides.spawn ?? ((cmd, childArgs, options) => spawn(cmd, childArgs, options) as unknown as ChildLike))(command, args, { cwd: input.workspace.root, env: safeEnvironment(input.workspace), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  } catch (error) {
    await finishJournalAction({ ownerScope: input.ownerScope, jobId: input.jobId, id: action.id, status: "failed", failureCategory: "process", evidence: { error: error instanceof Error ? error.message : "process start failed", executionBoundary } });
    cleanupWorkspace(input.workspace.workspaceId);
    throw error;
  }
  let stdout = "";
  let stderr = "";
  let status: GovernedProcessStatus | null = null;
  let settled = false;
  let timer: NodeJS.Timeout | undefined;

  const finish = (next: GovernedProcessStatus) => { if (!settled) { settled = true; status = next; if (timer) clearTimeout(timer); } };
  const abort = () => { if (!settled) { finish("cancelled"); killChild(child); } };
  if (input.signal?.aborted) abort(); else input.signal?.addEventListener("abort", abort, { once: true });

  const outputOverflow = () => { finish("output_limit"); killChild(child); };
  child.stdout.on("data", (chunk: Buffer | string) => { const result = appendBounded(stdout, chunk, maxBytes); stdout = result.value; if (result.exceeded) outputOverflow(); });
  child.stderr.on("data", (chunk: Buffer | string) => { const result = appendBounded(stderr, chunk, maxBytes); stderr = result.value; if (result.exceeded) outputOverflow(); });
  timer = setTimeout(() => { finish("timed_out"); killChild(child); }, maxSeconds * 1000);

  const [exitCode, signal] = await new Promise<[number | null, NodeJS.Signals | null]>(resolve => child.once("close", (code, closedSignal) => resolve([code, closedSignal])));
  if (!status) finish(exitCode === 0 ? "succeeded" : "failed");
  input.signal?.removeEventListener("abort", abort);
  const structuredEvidence = structuredEvidenceFromOutput(stdout);
  const resultEvidence = collectGovernedEvidence({
    jobId: input.jobId,
    proposalId: input.proposalId,
    ownerScope: input.ownerScope,
    baselineRevision: input.workspace.sourceSnapshot,
    workspaceRevision: input.workspace.sourceSnapshot,
    exactDiff: input.evidence?.exactDiff ?? structuredEvidence?.exactDiff,
    changedFiles: input.evidence?.changedFiles ?? structuredEvidence?.changedFiles ?? [],
    reports: input.evidence?.reports ?? structuredEvidence?.reports,
    artifacts: input.evidence?.artifacts ?? structuredEvidence?.artifacts,
    sanitizedLogs: [stdout, stderr].filter(Boolean),
    watchdogIncidentRefs: input.evidence?.watchdogIncidentRefs,
  });
  const evidenceSummary = { exactDiffDigest: resultEvidence.exactDiffDigest, changedFiles: resultEvidence.changedFiles, reports: resultEvidence.reports, artifacts: resultEvidence.artifacts, watchdogIncidentRefs: resultEvidence.watchdogIncidentRefs, researchFindings: structuredEvidence?.researchFindings as { findings: string[]; sourceReferences: string[]; identifiedIssues: string[]; uncertainties: string[]; recommendations: string[] } | undefined };
  const completedAt = new Date().toISOString();
  const result: GovernedProcessResult = { status: status!, exitCode, signal, stdout: sanitizeEvidence(stdout, maxBytes), stderr: sanitizeEvidence(stderr, maxBytes), outputDigest: digestEvidence({ stdout, stderr, executionBoundary }), durationMs: Date.now() - started, processId: child.pid ?? null, startedAt, completedAt, journalId: action.id, evidenceDigest: resultEvidence.evidenceDigest, evidenceSummary, executionBoundary };
  const failureCategory: FailureCategory | undefined = result.status === "timed_out" ? "timeout" : result.status === "cancelled" ? "process" : result.status === "output_limit" ? "policy" : result.status === "failed" ? "process" : undefined;
  await finishJournalAction({ ownerScope: input.ownerScope, jobId: input.jobId, id: action.id, status: result.status === "succeeded" ? "succeeded" : "failed", failureCategory, result: { status: result.status, exitCode, signal, outputDigest: result.outputDigest, evidenceDigest: result.evidenceDigest, executionBoundary }, evidence: { stdout: result.stdout, stderr: result.stderr, durationMs: result.durationMs, evidenceDigest: result.evidenceDigest, evidenceSummary, executionBoundary, containmentAccepted: false } });
  const workspaceRetained = input.retainWorkspaceOnSuccess === true && result.status === "succeeded";
  if (!workspaceRetained) cleanupWorkspace(input.workspace.workspaceId);
  return workspaceRetained ? { ...result, workspaceRetained: true } : result;
}

export function createGovernedWorkspaceForOpenCode(input: { workspaceId: string; jobId: string; proposalId: string; ownerScope: string; profile: WorkspaceProfile; sourceSnapshot: string; sourceCommit?: string; sourceTree?: string; sourceManifestSha256?: string; allowedPaths: string[]; environmentNames?: string[] }) {
  return createWorkspaceManifest(input);
}
