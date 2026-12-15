import { runGovernedOpenCodeProcess } from "./governedOpenCodeRunner";
import { createGovernedWorkspaceForOpenCode } from "./governedOpenCodeRunner";
import { cleanupWorkspace } from "./governedOpenCodeWorkspace";
import { executeSpecialistPlan, type SpecialistDelegationPlan, type SpecialistExecutionReport } from "./governedSpecialistDelegation";
import { assignmentEvidenceDigest, createSpecialistAssignment, transitionSpecialistAssignment } from "./specialistAssignments";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type SpecialistProcessOverrides = {
  spawn?: (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdio: ["ignore", "pipe", "pipe"]; windowsHide: boolean }) => {
    stdout: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
    stderr: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
    once(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
    kill(signal?: NodeJS.Signals): boolean;
  };
  command?: string;
};

function boundedSummary(stdout: string, stderr: string) {
  const text = stdout.trim() || stderr.trim();
  return text.slice(0, 2000) || "The governed specialist process returned no bounded summary.";
}

function assertImplementerEvidence(result: Awaited<ReturnType<typeof runGovernedOpenCodeProcess>>, plan: SpecialistDelegationPlan, workspaceRoot: string) {
  const evidence = result.evidenceSummary;
  if (!result.workspaceRetained || !evidence || evidence.changedFiles.length === 0) throw new Error(`Implementer evidence must include at least one changed file from the retained governed workspace. Provider output: ${result.stdout.slice(0, 500)}`);
  if (evidence.reports.length === 0 || evidence.reports.some(report => report.status !== "passed")) throw new Error("Implementer evidence must include a passed test report.");
  for (const file of evidence.changedFiles) {
    if (!plan.allowedPaths.some(allowed => file.path === allowed || file.path.startsWith(`${allowed}/`))) throw new Error("Implementer changed-file evidence exceeded the delegated workspace paths.");
    if (file.change === "deleted") continue;
    const absolute = path.resolve(workspaceRoot, file.path);
    if (!absolute.startsWith(`${path.resolve(workspaceRoot)}${path.sep}`) || !fs.existsSync(absolute)) throw new Error("Implementer changed-file evidence does not exist in the governed workspace.");
    const bytes = fs.readFileSync(absolute);
    if (bytes.length !== file.bytes || crypto.createHash("sha256").update(bytes).digest("hex") !== file.digest) throw new Error("Implementer changed-file evidence does not match the governed workspace content.");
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
  signal?: AbortSignal;
  overrides?: SpecialistProcessOverrides;
  round?: number;
  reassignmentReason?: string;
}): Promise<SpecialistExecutionReport> {
  const plan = input.plan;
  if (plan.workspaceProfile === "inspect") throw new Error("Inspect-only specialist plans cannot launch an executable OpenCode process.");
  const jobId = `specialist_job_${plan.delegationId}`;
  const workspace = createGovernedWorkspaceForOpenCode({
    workspaceId: input.workspaceId,
    jobId,
    proposalId: plan.delegationId,
    ownerScope: input.ownerScope,
    profile: plan.workspaceProfile,
    sourceSnapshot: input.sourceSnapshot,
    allowedPaths: plan.allowedPaths,
  });
  const assignment = await createSpecialistAssignment({ ownerId: input.ownerId, parentTaskId: input.parentTaskId, channel: input.channel, deliveryTarget: input.deliveryTarget, plan, sourceSnapshot: input.sourceSnapshot, workspaceManifestHash: crypto.createHash("sha256").update(JSON.stringify(workspace)).digest("hex"), budgetRemaining: Math.max(0, 3 - (input.round ?? 1)), round: input.round, nextAction: input.reassignmentReason ?? null });
  await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "PLANNED", to: "QUEUED" });
  await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "QUEUED", to: "RUNNING" });
  try {
    const report = await executeSpecialistPlan({
    plan,
    ownerScope: input.ownerScope,
    parentTaskId: input.parentTaskId,
    workspaceId: input.workspaceId,
    run: async received => {
      const result = await runGovernedOpenCodeProcess({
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
        try { assertImplementerEvidence(result, received, workspace.root); }
        finally { cleanupWorkspace(workspace.workspaceId); }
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
      };
    },
    });
    await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "RUNNING", to: "REVIEWING", evidence: report, resultDigest: assignmentEvidenceDigest({ assignmentId: assignment.id, executionIdentity: assignment.executionIdentity, evidence: report }) });
    await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "REVIEWING", to: "ACCEPTED", evidence: report, resultDigest: assignmentEvidenceDigest({ assignmentId: assignment.id, executionIdentity: assignment.executionIdentity, evidence: report }) });
    return report;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Specialist execution failed safely.";
    await transitionSpecialistAssignment({ assignmentId: assignment.id, ownerId: input.ownerId, from: "RUNNING", to: "BLOCKED", failureDetails: message, nextAction: "Review the specialist evidence before correction or reassignment." }).catch(() => undefined);
    throw error;
  }
}
