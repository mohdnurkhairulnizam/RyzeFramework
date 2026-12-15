import crypto from "node:crypto";
import { nanoid } from "nanoid";
import { queueWorkerCommand, ensureSession, createTask } from "./db";
import { createSelfModificationMasterApproval, consumeSelfModificationMasterApproval, getSelfModificationProposal } from "./selfModification";
import { inspectConfiguredApprovedGitSnapshot, materializeApprovedGitSnapshot } from "./governedSourceSnapshot";
import { createGovernedWorkspaceForOpenCode, runGovernedOpenCodeProcess, type GovernedOpenCodeRunInput } from "./governedOpenCodeRunner";
import { materializeWorkspace, cleanupWorkspace, type WorkspaceManifest } from "./governedOpenCodeWorkspace";
import { createGovernedCheckpoint, type ExactSelfEvolutionProposal } from "./governedSelfEvolution";
import { createCandidateGovernedRevision } from "./governedRevisionStore";
import { issueExecutionGrant, type ExecutionGrantBinding } from "./executionGrant";
import { dispatchGovernedTask } from "./governedTaskDispatcher";
import { runGovernedEvolutionProposal } from "./governedEvolutionWorkspaceRun";
import { promoteGovernedCandidate } from "./governedCandidatePromotion";

const COMMAND = /^\/governed-opencode(?:@\w+)?\s+(request|approve|evolve|promote)\s+(.+)$/i;
const ID = /^[A-Za-z0-9_-]{8,120}$/;
const HASH = /^[a-f0-9]{64}$/;
export type GovernedTelegramInput = { userId: number; workerId: string; chatId: string; senderId: string; messageId: string; text: string };
type RuntimeDeps = { run?: typeof runGovernedOpenCodeProcess; evolve?: typeof runGovernedEvolutionProposal };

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
  const verb = match[1]!.toLowerCase();
  if (verb === "evolve") {
    const paths: string[] = [];
    const words = match[2]!.trim().split(/\s+/);
    const goalWords: string[] = [];
    for (let index = 0; index < words.length; index += 1) {
      if (words[index] === "--path") { const next = words[index + 1]; if (!next || paths.length >= 3) throw new Error("Use --path <relative file> at most three times."); paths.push(next); index += 1; } else goalWords.push(words[index]!);
    }
    const goal = goalWords.join(" ").trim();
    if (goal.length < 3 || goal.length > 1000 || /[\u0000-\u001f]/.test(goal)) throw new Error("Describe the evolution goal in plain words (3 to 1000 characters).");
    if (!paths.length) throw new Error("Name at least one file the change may touch with --path <relative file>.");
    return { kind: "evolve" as const, goal, paths };
  }
  if (verb === "promote" && parts.length === 2 && /^candidate_[a-f0-9]{64}$/.test(parts[0]!) && ID.test(parts[1]!)) return { kind: "promote" as const, candidateId: parts[0]!, approvalId: parts[1]! };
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
  if (command.kind === "evolve") {
    const evolve = deps.evolve ?? runGovernedEvolutionProposal;
    const session = await ensureSession(input.userId);
    const task = await createTask(input.userId, session.id, `Governed evolution: ${command.goal}`, "governed_opencode");
    const outcome = await evolve({ userId: input.userId, goal: command.goal, allowedPaths: command.paths, deliveryTarget: `telegram:${input.chatId}`, taskId: task.id });
    if (outcome.status !== "proposal_ready") {
      const queued = await queueResult(input, `I could not prepare a safe change for that request (${outcome.stopReason.replace(/_/g, " ")}). ${outcome.detail} Nothing was changed.`, undefined, `evolve-stopped:${input.messageId}`);
      return { accepted: true, phase: "stopped", stopReason: outcome.stopReason, ...queued };
    }
    const bound = await loadBoundWorkspace(input.userId, outcome.recordId);
    const approval = await createSelfModificationMasterApproval(input.userId, { proposalId: bound.recordId, proposalHash: bound.proposal.proposalHash, channel: "telegram", deliveryTarget: `telegram:${input.chatId}`, telegramBinding: { telegramUserId: input.senderId, telegramChatId: input.chatId, telegramRequestMessageId: input.messageId, sourceSnapshotId: bound.snap.snapshotId, sourceSnapshotHash: bound.snap.manifestSha256, workspaceId: bound.workspace.workspaceId, workspaceManifestHash: workspaceHash(bound.workspace), executionProfile: bound.workspace.profile, capabilityKey: "ryze_governed_opencode" } });
    cleanupWorkspace(bound.workspace.workspaceId);
    const files = outcome.changedFiles.join(", ");
    const queued = await queueResult(input, `I prepared a change for "${bound.proposal.goal.slice(0, 200)}" touching ${files.slice(0, 400)}. It is not applied yet. To let OpenCode build a candidate in an isolated copy, reply with /governed-opencode approve ${bound.recordId} ${approval.id} ${bound.proposal.proposalHash} ${input.messageId}. The approval expires at ${approval.expiresAt.toISOString()}.`, bound.taskId, `approval:${approval.id}`);
    return { accepted: true, phase: "approval_requested", approvalId: approval.id, proposalId: bound.recordId, ...queued };
  }
  if (command.kind === "promote") {
    const promoted = await promoteGovernedCandidate({ userId: input.userId, candidateId: command.candidateId, approvalId: command.approvalId });
    const queued = await queueResult(input, `Change applied. Active governed revision is now ${promoted.activeRevision}. The previous revision was checkpointed as ${promoted.checkpointId}.`, undefined, `promoted:${promoted.candidateId}`);
    return { accepted: true, phase: "promoted", candidateId: promoted.candidateId, activeRevision: promoted.activeRevision, checkpointId: promoted.checkpointId, ...queued };
  }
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
  const candidate = await createCandidateGovernedRevision({ proposal: bound.proposal, workspace: bound.workspace, checkpointId, approvalId: consumed.approvalId, proposalRecordId: bound.recordId, taskId: bound.taskId, snapshotId: bound.snap.snapshotId, snapshotHash: bound.snap.manifestSha256, profile: bound.workspace.profile });
  cleanupWorkspace(bound.workspace.workspaceId);
  const queued = await queueResult(input, `OpenCode built candidate ${candidate.candidateId} in an isolated copy; no active revision was changed. To apply it, reply with /governed-opencode promote ${candidate.candidateId} ${consumed.approvalId}.`, bound.taskId, `candidate:${candidate.candidateId}`);
  return { accepted: true, phase: "candidate_created", candidateId: candidate.candidateId, dispatchJobId, ...queued };
}
