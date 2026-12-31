import { runGovernedResearchProcess } from "./governedResearchRunner";
import { runGovernedOpenCodeProcess } from "./governedOpenCodeRunner";
import type { GovernedExecutionProviderResolver } from "./governedOpenCodeRunner";
import { createGovernedWorkspaceForOpenCode } from "./governedOpenCodeRunner";
import { cleanupWorkspace } from "./governedOpenCodeWorkspace";
import { materializeApprovedGitSnapshot, type ApprovedSourceSnapshot } from "./governedSourceSnapshot";
import { executeSpecialistPlan, type SpecialistDelegationPlan, type SpecialistExecutionReport, type SpecialistResearchFindings } from "./governedSpecialistDelegation";
import { assignmentEvidenceDigest, createSpecialistAssignment, transitionSpecialistAssignment } from "./specialistAssignments";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { executeIndependentTest, inventoryWorkspaceChanges, type VerificationCommand } from "./governedTestVerifier";

export type SpecialistProcessOverrides = {
  spawn?: (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdio: ["ignore", "pipe", "pipe"]; windowsHide: boolean }) => {
    stdout: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
    stderr: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
    once(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
    kill(signal?: NodeJS.Signals): boolean;
  };
  command?: string;
  resolveExecutionProvider?: GovernedExecutionProviderResolver;
};

function boundedSummary(stdout: string, stderr: string) {
  const text = stdout.trim() || stderr.trim();
  return text.slice(0, 2000) || "The governed specialist process returned no bounded summary.";
}

const protectedValidationPaths = new Set([
  "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.json",
  "vitest.config.ts", "vite.config.ts", ".npmrc",
]);

function isProtectedValidationPath(relative: string) {
  const normalized = relative.replace(/\\/g, "/").toLowerCase();
  return protectedValidationPaths.has(normalized)
    || /^tsconfig(?:\.[^/]+)?\.json$/.test(normalized)
    || /^pnpm-lock\.yaml$/.test(normalized);
}

function createIndependentValidationWorkspace(input: {
  snapshot: ApprovedSourceSnapshot;
  workspace: ReturnType<typeof createGovernedWorkspaceForOpenCode>;
  changes: ReturnType<typeof inventoryWorkspaceChanges>;
}) {
  const protectedChanges = input.changes.filter(change => isProtectedValidationPath(change.path));
  if (protectedChanges.length) {
    throw new Error("Implementer changed protected validation configuration; independent verification is blocked until those changes are reviewed separately.");
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-specialist-validation-"));
  try {
    materializeApprovedGitSnapshot({
      snapshot: input.snapshot,
      workspaceRoot: root,
      allowedPaths: input.snapshot.files.map(file => file.path),
    });

    for (const change of input.changes) {
      const source = path.resolve(input.workspace.root, change.path);
      const target = path.resolve(root, change.path);
      if (target !== root && !target.startsWith(root + path.sep)) throw new Error("Implementer validation overlay escaped its temporary root.");
      if (change.change === "deleted") {
        fs.rmSync(target, { force: true });
        continue;
      }
      if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error("Implementer change is missing from the retained workspace.");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }

    // The approved source checkout supplies dependencies installed from its
    // frozen lockfile. The verifier runs only the trusted TypeScript compiler;
    // it never executes project scripts, tests, generated code or agent output.
    const nodeModules = path.join(input.snapshot.repositoryRoot, "node_modules");
    const tscPath = path.join(nodeModules, "typescript", "bin", "tsc");
    const packagePath = path.join(input.snapshot.repositoryRoot, "package.json");
    if (!fs.existsSync(tscPath) || !fs.existsSync(packagePath)) {
      throw new Error("Independent TypeScript verification requires frozen-lockfile dependencies in the approved source checkout.");
    }
    const projectPackage = JSON.parse(fs.readFileSync(packagePath, "utf8")) as { devDependencies?: Record<string, string>; dependencies?: Record<string, string> };
    const expectedVersion = projectPackage.devDependencies?.typescript ?? projectPackage.dependencies?.typescript;
    const installedPackage = JSON.parse(fs.readFileSync(path.join(nodeModules, "typescript", "package.json"), "utf8")) as { version?: string };
    if (!expectedVersion || installedPackage.version !== expectedVersion) {
      throw new Error("The approved source checkout TypeScript version does not match package.json.");
    }
    fs.symlinkSync(nodeModules, path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    if (!fs.existsSync(path.join(root, "tsconfig.json"))) throw new Error("Approved source snapshot does not contain tsconfig.json.");
    return { root, tscPath };
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function assertImplementerEvidence(result: Awaited<ReturnType<typeof runGovernedOpenCodeProcess>>, plan: SpecialistDelegationPlan, actualChanges: ReturnType<typeof inventoryWorkspaceChanges>, independentTest: Awaited<ReturnType<typeof executeIndependentTest>>) {
  const evidence = result.evidenceSummary;
  if (!result.workspaceRetained || !evidence || actualChanges.length === 0) throw new Error(`Implementer evidence must include an actual changed file from the retained governed workspace. Provider output: ${result.stdout.slice(0, 500)}`);
  if (independentTest.status !== "passed" || independentTest.exitCode !== 0) {
    // Keep the bounded verifier output so failures can be diagnosed from evidence.
    const rawDetail = (independentTest.stderr || independentTest.stdout || "No verifier output was captured.")
      .replace(/(bearer|token|password|api[_-]?key)\s*[:=]\s*[^\s]+/gi, "$1=[REDACTED]")
      .slice(0, 600);
    throw new Error("Implementer independent test verification " + independentTest.status + " (exit " + (independentTest.exitCode ?? "none") + "): " + rawDetail);
  }
  for (const file of actualChanges) {
    if (!plan.allowedPaths.some(allowed => file.path === allowed || file.path.startsWith(`${allowed}/`))) throw new Error("Implementer changed-file evidence exceeded the delegated workspace paths.");
    if (file.change === "deleted") continue;
  }
}

/**
 * Production composition for a single specialist. The actual OpenCode process
 * is launched by governedOpenCodeRunner; this adapter only supplies the
 * specialist-bound prompt and workspace manifest. It never grants permissions
 * beyond the plan and refuses plans whose workspace profile cannot execute.
 */
export async function executeSpecialistThroughGovernedOpenCode(input: {
  plan: SpecialistDelegationPlan;
  ownerScope: string;
  parentTaskId: string;
  workspaceId: string;
  ownerId: number;
  channel: "telegram" | "dashboard";
  deliveryTarget: string;
  sourceSnapshot: string;
  approvedSourceSnapshot: ApprovedSourceSnapshot;
  signal?: AbortSignal;
  overrides?: SpecialistProcessOverrides;
  round?: number;
  reassignmentReason?: string;
  verificationCommand: VerificationCommand;
}): Promise<SpecialistExecutionReport> {
  const plan = input.plan;
  if (plan.workspaceProfile === "inspect") throw new Error("Inspect-only specialist plans cannot launch an executable OpenCode process.");
  if (!input.approvedSourceSnapshot || input.sourceSnapshot !== input.approvedSourceSnapshot.manifestSha256) throw new Error("Specialist source snapshot provenance is missing or inconsistent.");
  const jobId = `specialist_job_${plan.delegationId}`;
  const workspace = createGovernedWorkspaceForOpenCode({
    workspaceId: input.workspaceId,
    jobId,
    proposalId: plan.delegationId,
    ownerScope: input.ownerScope,
    profile: plan.workspaceProfile,
    sourceSnapshot: input.sourceSnapshot,
    sourceCommit: input.approvedSourceSnapshot.commit,
    sourceTree: input.approvedSourceSnapshot.tree,
    sourceManifestSha256: input.approvedSourceSnapshot.manifestSha256,
    allowedPaths: plan.allowedPaths,
  });
  materializeApprovedGitSnapshot({ snapshot: input.approvedSourceSnapshot, workspaceRoot: workspace.root, allowedPaths: plan.allowedPaths });
  const assignment = await createSpecialistAssignment({ ownerId: input.ownerId, parentTaskId: input.parentTaskId, channel: input.channel, deliveryTarget: input.deliveryTarget, plan, sourceSnapshot: input.sourceSnapshot, workspaceManifestHash: crypto.createHash("sha256").update(JSON.stringify(workspace)).digest("hex"), budgetRemaining: Math.max(0, 3 - (input.round ?? 1)), dispatchJobId: jobId, round: input.round, nextAction: input.reassignmentReason ?? null });
  await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "PLANNED", to: "QUEUED" });
  await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "QUEUED", to: "RUNNING" });
  try {
    const report = await executeSpecialistPlan({
    plan,
    ownerScope: input.ownerScope,
    parentTaskId: input.parentTaskId,
    workspaceId: input.workspaceId,
    run: async received => {
      // Researcher specialists run through the WS6 sandboxed research path (verified OS sandbox per tool
      // operation, allowlisted egress broker, per-run research token); other specialists use the
      // workspace-governed OpenCode process.
      const legacyResearchSeam = process.env.RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS === "true" && Boolean(process.env.VITEST_WORKER_ID || process.env.NODE_ENV === "test");
      const processRunner = (received.specialist === "researcher" && !legacyResearchSeam ? runGovernedResearchProcess : runGovernedOpenCodeProcess) as typeof runGovernedOpenCodeProcess;
      const result = await processRunner({
        jobId,
        proposalId: received.delegationId,
        ownerScope: input.ownerScope,
        workspace,
        prompt: `You are the ${received.specialist} specialist. Work only toward this bounded goal: ${received.goal}. Do not change permissions, approve work, promote revisions, access external services, or leave the governed workspace. Return a concise evidence-based summary.`,
        signal: input.signal,
        retainWorkspaceOnSuccess: received.specialist === "implementer",
      }, input.overrides);
      if (result.status !== "succeeded") throw new Error(`Governed specialist process ${result.status} (exit ${result.exitCode}): ${result.stderr.slice(0, 500)}`);
      if (received.specialist === "implementer") {
        const actualChanges = inventoryWorkspaceChanges({ snapshot: input.approvedSourceSnapshot, workspaceRoot: workspace.root, allowedPaths: received.allowedPaths });
        const validation = createIndependentValidationWorkspace({ snapshot: input.approvedSourceSnapshot, workspace, changes: actualChanges });
        let independentTest: Awaited<ReturnType<typeof executeIndependentTest>>;
        try {
          independentTest = await executeIndependentTest({
            executable: process.execPath,
            args: [validation.tscPath, "--noEmit", "--project", path.join(validation.root, "tsconfig.json")],
          }, validation.root, workspace.limits.maxSeconds);
        } finally {
          fs.rmSync(validation.root, { recursive: true, force: true });
        }
        try { assertImplementerEvidence(result, received, actualChanges, independentTest); }
        finally { cleanupWorkspace(workspace.workspaceId); }
        return {
          summary: boundedSummary(result.stdout, result.stderr),
          findings: undefined,
          evidence: { status: result.status, exitCode: result.exitCode, signal: result.signal, outputDigest: result.outputDigest, evidenceDigest: result.evidenceDigest, journalId: result.journalId, workspaceId: input.workspaceId, actualChanges, independentTest },
        };
      }
      return {
        summary: boundedSummary(result.stdout, result.stderr),
        evidence: {
          status: result.status,
          exitCode: result.exitCode,
          signal: result.signal,
          outputDigest: result.outputDigest,
          evidenceDigest: result.evidenceDigest,
          journalId: result.journalId,
          workspaceId: input.workspaceId,
        },
        ...(received.specialist === "researcher" && result.evidenceSummary?.researchFindings ? { findings: result.evidenceSummary.researchFindings as SpecialistResearchFindings } : {}),
      };
    },
    });
    await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "RUNNING", to: "REVIEWING", evidence: report, resultDigest: assignmentEvidenceDigest({ assignmentId: assignment.id, executionIdentity: assignment.executionIdentity, evidence: report }) });
    await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "REVIEWING", to: "ACCEPTED", evidence: report, resultDigest: assignmentEvidenceDigest({ assignmentId: assignment.id, executionIdentity: assignment.executionIdentity, evidence: report }) });
    return report;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Specialist execution failed safely.";
    await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "RUNNING", to: input.signal?.aborted ? "CANCELLED" : "BLOCKED", failureDetails: message, nextAction: input.signal?.aborted ? null : "Review the specialist evidence before correction or reassignment." }).catch(() => undefined);
    throw error;
  }
}
