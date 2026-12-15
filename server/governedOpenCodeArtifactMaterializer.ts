import type { ExactSelfEvolutionProposal } from "./governedSelfEvolution";
import type { WorkspaceManifest } from "./governedOpenCodeWorkspace";
import type { GovernedProcessResult } from "./governedOpenCodeRunner";
import { createGovernedRevisionStoreAdapter } from "./governedRevisionStore";

function paths(values: Array<{ path: string }>) {
  return values.map(value => value.path).sort().join("\n");
}

export async function materializeSuccessfulOpenCodeWorkspace(input: {
  proposal: ExactSelfEvolutionProposal;
  workspace: WorkspaceManifest;
  result: GovernedProcessResult;
  checkpointId: string;
}) {
  if (input.result.status !== "succeeded" || input.result.workspaceRetained !== true) throw new Error("Only a successful retained governed OpenCode workspace can be materialized.");
  if (!input.result.evidenceSummary) throw new Error("OpenCode evidence is missing from the materialization result.");
  const expected = paths([...input.proposal.evidence.changedFiles, ...input.proposal.evidence.artifacts]);
  const actual = paths([...input.result.evidenceSummary.changedFiles, ...input.result.evidenceSummary.artifacts]);
  if (expected !== actual) throw new Error("OpenCode evidence paths do not match the approved proposal.");
  return createGovernedRevisionStoreAdapter().promote({ proposal: input.proposal, workspace: input.workspace, checkpointId: input.checkpointId });
}
