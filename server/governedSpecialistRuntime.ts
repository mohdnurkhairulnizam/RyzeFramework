import { runGovernedOpenCodeProcess } from "./governedOpenCodeRunner";
import { createGovernedWorkspaceForOpenCode } from "./governedOpenCodeRunner";
import { executeSpecialistPlan, type SpecialistDelegationPlan, type SpecialistExecutionReport } from "./governedSpecialistDelegation";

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
  sourceSnapshot: string;
  signal?: AbortSignal;
  overrides?: SpecialistProcessOverrides;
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
  return executeSpecialistPlan({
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
      }, input.overrides);
      if (result.status !== "succeeded") throw new Error(`Governed specialist process ${result.status}.`);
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
}
