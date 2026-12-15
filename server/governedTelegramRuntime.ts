import crypto from "node:crypto";
import { nanoid } from "nanoid";
import { queueWorkerCommand } from "./db";
import { createSelfModificationMasterApproval, consumeSelfModificationMasterApproval, getSelfModificationProposal } from "./selfModification";
import { inspectConfiguredApprovedGitSnapshot, materializeApprovedGitSnapshot } from "./governedSourceSnapshot";
import { createGovernedWorkspaceForOpenCode, runGovernedOpenCodeProcess, type GovernedOpenCodeRunInput } from "./governedOpenCodeRunner";
import { materializeWorkspace, cleanupWorkspace, type WorkspaceManifest } from "./governedOpenCodeWorkspace";
import { createGovernedCheckpoint, type ExactSelfEvolutionProposal } from "./governedSelfEvolution";
import { createCandidateGovernedRevision } from "./governedRevisionStore";
import { issueExecutionGrant, type ExecutionGrantBinding } from "./executionGrant";
import { dispatchGovernedTask } from "./governedTaskDispatcher";

const COMMAND = /^\/governed-opencode(?:@\w+)?\s+(request|approve)\s+(.+)$/i;
const ID = /^[A-Za-z0-9_-]{8,120}$/;
const HASH = /^[a-f0-9]{64}$/;
export type GovernedTelegramInput = { userId: number; workerId: string; chatId: string; senderId: string; messageId: string; text: string };
type RuntimeDeps = { run?: typeof runGovernedOpenCodeProcess };

function workspaceHash(workspace: WorkspaceManifest) {
  const { createdAt: _createdAt, ...stable } = workspace;
  return crypto.createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}
function snapshotId(proposalId: string) { return `snapshot_${crypto.createHash("sha256").update(proposalId).digest("hex").slice(0, 24)}`; }
function workspaceId(proposalId: string) { return `workspace_${crypto.createHash("sha256").update(proposalId).digest("hex").slice(0, 24)}`; }
function replyKey(input: GovernedTelegramInput, suffix: string) { return crypto.createHash("sha256").update(`${input.workerId}\0${input.chatId}\0${input.messageId}\0governed:${suffix}`).digest("hex"); }

async function queueResult(input: GovernedTelegramInput, text: string, taskId?: string, suffix = "result") {
  const bounded = `Ryze: ${text}`.slice(0, 4000);
  const key = replyKey(input, suffix);
  await queueWorkerCommand(input.userId, input.workerId, "send_message", { chatId: input.chatId, senderId: input.senderId, text: bounded, sourceMessageId: input.messageId, taskId, replyKey: key, contentHash: crypto.createHash("sha256").update(bounded).digest("hex") });
  return { replyQueued: true, replyKey: key };
}

function parse(input: GovernedTelegramInput) {
  const match = input.text.trim().match(COMMAND);
  if (!match) return null;
  const parts = match[2]!.trim().split(/\s+/);
  if (match[1]!.toLowerCase() === "request" && parts.length === 1 && ID.test(parts[0]!)) return { kind: "request" as const, proposalId: parts[0]! };
  if (match[1]!.toLowerCase() === "approve" && parts.length === 4 && ID.test(parts[0]!) && ID.test(parts[1]!) && HASH.test(parts[2]!) && ID.test(parts[3]!)) return { kind: "approve" as const, proposalId: parts[0]!, approvalId: parts[1]!, proposalHash: parts[2]!, requestMessageId: parts[3]! };
  throw new Error("Use /governed-opencode request <proposal-id> or /governed-opencode approve <proposal-id> <approval-id> <proposal-hash> <request-message-id>.");
}

async function loadBoundWorkspace(userId: number, proposalId: string) {
  const stored = await getSelfModificationProposal(userId, proposalId);
  if (!stored || stored.proposal.version !== "governed-self-evolution-proposal-v1") throw new Error("The exact governed proposal is unavailable.");
  const proposal = stored.proposal as ExactSelfEvolutionProposal;
  if (!stored.taskId) throw new Error("The exact governed proposal is not bound to a task.");
  const snap = inspectConfiguredApprovedGitSnapshot({ snapshotId: snapshotId(proposal.proposalId) });
  if (proposal.baselineRevision !== snap.commit) throw new Error("The governed proposal baseline does not match the explicitly configured source commit.");
  const workspace = createGovernedWorkspaceForOpenCode({ workspaceId: workspaceId(proposal.proposalId), jobId: proposal.evidence.jobId, proposalId: proposal.proposalId, ownerScope: proposal.ownerScope, profile: "build", sourceSnapshot: snap.commit, allowedPaths: proposal.allowedPaths });
  materializeWorkspace(workspace);
  materializeApprovedGitSnapshot({ snapshot: snap, workspaceRoot: workspace.root, allowedPaths: proposal.allowedPaths });
  return { stored, recordId: stored.id, proposal, taskId: stored.taskId, snap, workspace };
}

function runnerInput(bound: Awaited<ReturnType<typeof loadBoundWorkspace>>, checkpointId: string): GovernedOpenCodeRunInput {
  const evidence = bound.proposal.evidence;
  return { jobId: evidence.jobId, proposalId: bound.proposal.proposalId, ownerScope: bound.proposal.ownerScope, workspace: bound.workspace, prompt: bound.proposal.goal, checkpointId, evidence: { exactDiff: evidence.exactDiff ?? undefined, changedFiles: evidence.changedFiles, reports: evidence.reports, artifacts: evidence.artifacts, watchdogIncidentRefs: evidence.watchdogIncidentRefs }, retainWorkspaceOnSuccess: true };
}

export async function handleGovernedTelegramCommand(input: GovernedTelegramInput, deps: RuntimeDeps = {}) {
  if (input.chatId !== input.senderId) throw new Error("Governed OpenCode execution is private-chat-only.");
  const command = parse(input);
  if (!command) return null;
  if (command.kind === "request") {
    const bound = await loadBoundWorkspace(input.userId, command.proposalId);
    const approval = await createSelfModificationMasterApproval(input.userId, { proposalId: bound.recordId, proposalHash: bound.proposal.proposalHash, channel: "telegram", deliveryTarget: `telegram:${input.chatId}`, telegramBinding: { telegramUserId: input.senderId, telegramChatId: input.chatId, telegramRequestMessageId: input.messageId, sourceSnapshotId: bound.snap.snapshotId, sourceSnapshotHash: bound.snap.manifestSha256, workspaceId: bound.workspace.workspaceId, workspaceManifestHash: workspaceHash(bound.workspace), executionProfile: bound.workspace.profile, capabilityKey: "ryze_governed_opencode" } });
    cleanupWorkspace(bound.workspace.workspaceId);
    const queued = await queueResult(input, `Exact governed approval requested for ${bound.recordId}. Reply with /governed-opencode approve ${bound.recordId} ${approval.id} ${bound.proposal.proposalHash} ${input.messageId}. The approval expires at ${approval.expiresAt.toISOString()}.`, bound.taskId, `approval:${approval.id}`);
    return { accepted: true, phase: "approval_requested", approvalId: approval.id, proposalId: bound.recordId, ...queued };
  }

  const bound = await loadBoundWorkspace(input.userId, command.proposalId);
  if (bound.proposal.proposalHash !== command.proposalHash || bound.proposal.deliveryTarget !== `telegram:${input.chatId}`) throw new Error("The approval is not bound to this exact Telegram chat and proposal.");
  const consumed = await consumeSelfModificationMasterApproval(input.userId, { approvalId: command.approvalId, proposalId: bound.recordId, proposalHash: bound.proposal.proposalHash, goal: bound.proposal.goal, channel: "telegram", deliveryTarget: `telegram:${input.chatId}`, telegramBinding: { telegramUserId: input.senderId, telegramChatId: input.chatId, telegramRequestMessageId: command.requestMessageId, sourceSnapshotId: bound.snap.snapshotId, sourceSnapshotHash: bound.snap.manifestSha256, workspaceId: bound.workspace.workspaceId, workspaceManifestHash: workspaceHash(bound.workspace), executionProfile: bound.workspace.profile, capabilityKey: "ryze_governed_opencode" } });
  const checkpointId = `checkpoint_${nanoid(16)}`;
  createGovernedCheckpoint({ checkpointId, ownerScope: bound.proposal.ownerScope, proposalId: bound.proposal.proposalId, activeRevision: bound.proposal.baselineRevision, workspaceId: bound.workspace.workspaceId });
  const binding: ExecutionGrantBinding = { ownerId: input.userId, ownerScope: bound.proposal.ownerScope, taskId: bound.taskId, proposalId: bound.recordId, proposalHash: bound.proposal.proposalHash, snapshotId: bound.snap.snapshotId, snapshotHash: bound.snap.manifestSha256, workspaceId: bound.workspace.workspaceId, workspaceManifestHash: workspaceHash(bound.workspace), profile: bound.workspace.profile, capabilityKey: "ryze_governed_opencode", channel: "telegram", deliveryTarget: `telegram:${input.chatId}`, approvalId: consumed.approvalId, telegramUserId: input.senderId, telegramChatId: input.chatId, telegramRequestMessageId: command.requestMessageId };
  const grant = await issueExecutionGrant(binding);
  const run = deps.run ?? runGovernedOpenCodeProcess;
  let dispatchJobId = "";
  const result = await dispatchGovernedTask({ grantId: grant.grantId, secret: grant.secret, ownerId: input.userId, binding, execute: async claim => { dispatchJobId = claim.dispatchJobId; return run(runnerInput(bound, checkpointId)); } });
  if (result.status !== "succeeded" || result.workspaceRetained !== true || !result.evidenceSummary) throw new Error(`Governed OpenCode did not complete successfully (${result.status}).`);
  const expected = JSON.stringify([...bound.proposal.evidence.changedFiles, ...bound.proposal.evidence.artifacts].map(file => file.path).sort());
  const actual = JSON.stringify([...result.evidenceSummary.changedFiles, ...result.evidenceSummary.artifacts].map(file => file.path).sort());
  if (expected !== actual) throw new Error("Governed artifact evidence does not match the approved proposal.");
  const candidate = await createCandidateGovernedRevision({ proposal: bound.proposal, workspace: bound.workspace, checkpointId, approvalId: consumed.approvalId, taskId: bound.taskId, snapshotId: bound.snap.snapshotId, snapshotHash: bound.snap.manifestSha256, profile: bound.workspace.profile });
  cleanupWorkspace(bound.workspace.workspaceId);
  const queued = await queueResult(input, `Governed OpenCode completed and produced candidate ${candidate.candidateId}. No active revision was changed.`, bound.taskId, `candidate:${candidate.candidateId}`);
  return { accepted: true, phase: "candidate_created", candidateId: candidate.candidateId, dispatchJobId, ...queued };
}
