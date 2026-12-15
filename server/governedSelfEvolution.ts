import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { collectGovernedEvidence, type GovernedEvidence, type GovernedEvidenceInput } from "./governedEvidenceCollector";
import { workspaceRoot, validateWorkspaceRelativePath } from "./governedOpenCodeWorkspace";

export type CheckpointRecord = {
  version: "governed-checkpoint-v1";
  checkpointId: string;
  ownerScope: string;
  proposalId: string;
  activeRevision: string;
  workspaceId: string;
  createdAt: string;
  source: "ryze";
};

export type RetryBudget = { maxAttempts: number; maxRecoveryAttempts: number; attempted: number; recoveries: number };
export type RetryOutcome = { methodKey: string; status: "failed" | "interrupted" | "succeeded"; failureCategory?: string };
export type RetryDecision = { allowed: boolean; reason: string; nextRetryOrdinal: number };

export type ExactSelfEvolutionProposal = {
  version: "governed-self-evolution-proposal-v1";
  proposalId: string;
  ownerScope: string;
  goal: string;
  baselineRevision: string;
  workspaceRevision: string;
  allowedPaths: string[];
  methodKey: string;
  providerBoundary: string;
  deliveryTarget: string;
  evidence: GovernedEvidence;
  limits: { maxAttempts: number; timeLimitSeconds: number; recoveryLimit: number };
  rollback: { checkpointRequired: true; plan: string };
  proposalHash: string;
};

const idPattern = /^[A-Za-z0-9_-]{8,120}$/;
const ownerPattern = /^owner:[0-9]+$/;
const revisionPattern = /^[A-Za-z0-9_.:/-]{1,256}$/;

function assertId(value: string, label: string) { if (!idPattern.test(value)) throw new Error(`Invalid ${label}.`); }
function assertRevision(value: string, label: string) { if (!revisionPattern.test(value)) throw new Error(`Invalid ${label}.`); }
function digest(value: unknown) { return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

export function exactSelfEvolutionProposalHash(proposal: Omit<ExactSelfEvolutionProposal, "proposalHash"> | ExactSelfEvolutionProposal) {
  const { proposalHash: _, ...payload } = proposal as ExactSelfEvolutionProposal;
  return digest(payload);
}

export function verifyExactSelfEvolutionProposal(proposal: ExactSelfEvolutionProposal) {
  return exactSelfEvolutionProposalHash(proposal as Omit<ExactSelfEvolutionProposal, "proposalHash">) === proposal.proposalHash;
}

export function createGovernedCheckpoint(input: { checkpointId: string; ownerScope: string; proposalId: string; activeRevision: string; workspaceId: string }) {
  assertId(input.checkpointId, "checkpoint identifier");
  assertId(input.proposalId, "proposal identifier");
  if (!ownerPattern.test(input.ownerScope)) throw new Error("Invalid owner scope.");
  assertRevision(input.activeRevision, "active revision");
  assertId(input.workspaceId, "workspace identifier");
  const checkpoint: CheckpointRecord = { version: "governed-checkpoint-v1", ...input, createdAt: new Date().toISOString(), source: "ryze" };
  const root = workspaceRoot(input.workspaceId);
  const checkpointPath = path.join(root, "checkpoint.json");
  if (path.dirname(checkpointPath) !== root) throw new Error("Checkpoint path escaped the governed workspace.");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(checkpointPath, JSON.stringify(checkpoint, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  return { checkpoint, checkpointPath, checkpointDigest: digest(checkpoint) };
}

export function verifyActiveRevision(expected: string, actual: string) {
  assertRevision(expected, "expected revision");
  assertRevision(actual, "active revision");
  return expected === actual;
}

export function assertCheckpointBinding(checkpoint: CheckpointRecord, input: { ownerScope: string; proposalId: string; checkpointId: string }) {
  if (checkpoint.ownerScope !== input.ownerScope || checkpoint.proposalId !== input.proposalId || checkpoint.checkpointId !== input.checkpointId) {
    throw new Error("Checkpoint binding does not match the governed proposal.");
  }
  return checkpoint;
}

export async function restoreGovernedCheckpoint(input: { checkpoint: CheckpointRecord; ownerScope: string; proposalId: string; checkpointId: string; currentRevision: string; restore: (checkpoint: CheckpointRecord) => Promise<string> }) {
  assertCheckpointBinding(input.checkpoint, input);
  if (!verifyActiveRevision(input.checkpoint.activeRevision, input.currentRevision)) {
    const restoredRevision = await input.restore(input.checkpoint);
    if (!verifyActiveRevision(input.checkpoint.activeRevision, restoredRevision)) throw new Error("Checkpoint restoration did not verify the expected revision.");
    return { restored: true, revision: restoredRevision } as const;
  }
  return { restored: false, revision: input.currentRevision } as const;
}

export function decideBoundedRetry(input: { budget: RetryBudget; history: RetryOutcome[]; proposedMethodKey: string; failureCategory?: string }): RetryDecision {
  const budgetValues = [input.budget.maxAttempts, input.budget.maxRecoveryAttempts, input.budget.attempted, input.budget.recoveries];
  if (!budgetValues.every(value => Number.isSafeInteger(value) && value >= 0) || input.budget.maxAttempts < 1 || input.budget.maxRecoveryAttempts < 1) return { allowed: false, reason: "invalid_retry_budget", nextRetryOrdinal: Math.max(0, input.budget.attempted || 0) };
  if (input.budget.attempted >= input.budget.maxAttempts) return { allowed: false, reason: "attempt_budget_exhausted", nextRetryOrdinal: input.budget.attempted };
  if (input.budget.recoveries >= input.budget.maxRecoveryAttempts) return { allowed: false, reason: "recovery_budget_exhausted", nextRetryOrdinal: input.budget.attempted };
  const sameKnownFailure = input.history.some(item => item.methodKey === input.proposedMethodKey && (item.status === "failed" || item.status === "interrupted") && item.failureCategory === input.failureCategory && ["policy", "scope", "timeout"].includes(item.failureCategory ?? ""));
  if (sameKnownFailure) return { allowed: false, reason: "same_known_bad_method_rejected", nextRetryOrdinal: input.budget.attempted };
  return { allowed: true, reason: "original_approved_budget_allows_retry", nextRetryOrdinal: input.budget.attempted + 1 };
}

export function buildExactSelfEvolutionProposal(input: {
  proposalId: string; ownerScope: string; goal: string; baselineRevision: string; workspaceRevision: string;
  allowedPaths: string[]; methodKey: string; providerBoundary: string; deliveryTarget: string;
  evidence: GovernedEvidenceInput; maxAttempts: number; timeLimitSeconds: number; recoveryLimit: number;
}): ExactSelfEvolutionProposal {
  assertId(input.proposalId, "proposal identifier");
  if (!ownerPattern.test(input.ownerScope)) throw new Error("Invalid owner scope.");
  assertRevision(input.baselineRevision, "baseline revision");
  assertRevision(input.workspaceRevision, "workspace revision");
  if (!input.goal.trim() || !input.methodKey.trim() || !input.providerBoundary.trim() || !input.deliveryTarget.trim()) throw new Error("Exact proposal metadata is incomplete.");
  const allowedPaths = Array.from(new Set(input.allowedPaths.map(validateWorkspaceRelativePath))).sort();
  if (!allowedPaths.length) throw new Error("Exact proposal scope cannot be empty.");
  if (![input.maxAttempts, input.timeLimitSeconds, input.recoveryLimit].every(value => Number.isSafeInteger(value) && value >= 1)) throw new Error("Proposal limits are invalid.");
  const evidence = collectGovernedEvidence({ ...input.evidence, jobId: input.evidence.jobId, proposalId: input.proposalId, ownerScope: input.ownerScope, baselineRevision: input.baselineRevision, workspaceRevision: input.workspaceRevision });
  const proposalWithoutHash = { version: "governed-self-evolution-proposal-v1" as const, proposalId: input.proposalId, ownerScope: input.ownerScope, goal: input.goal.trim(), baselineRevision: input.baselineRevision, workspaceRevision: input.workspaceRevision, allowedPaths, methodKey: input.methodKey.trim(), providerBoundary: input.providerBoundary.trim(), deliveryTarget: input.deliveryTarget.trim(), evidence, limits: { maxAttempts: input.maxAttempts, timeLimitSeconds: input.timeLimitSeconds, recoveryLimit: input.recoveryLimit }, rollback: { checkpointRequired: true as const, plan: "Ryze verifies and restores the exact owner-bound checkpoint before retry or delivery." } };
  return { ...proposalWithoutHash, proposalHash: exactSelfEvolutionProposalHash(proposalWithoutHash) };
}
