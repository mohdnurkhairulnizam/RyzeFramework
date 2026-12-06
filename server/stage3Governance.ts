import { createHash } from "node:crypto";

export const STAGE3_MUTATION_PERMISSIONS = ["L0_READ", "L1_LOCAL_WRITE", "L2_EXTERNAL_SEND"] as const;
export type Stage3MutationPermission = (typeof STAGE3_MUTATION_PERMISSIONS)[number];

export type SkillMutationProposal = {
  skillId: string;
  revision: string;
  summary: string;
  rationale: string;
  changedBehavior: string;
  permissions: Stage3MutationPermission[];
  validationPlan: string[];
  rollbackRevision: string;
  ownerScope: string;
};

export type Stage3Decision = {
  allowed: boolean;
  requiresOwnerApproval: boolean;
  issues: string[];
  contentHash: string;
};

const PROHIBITED_INTENT = [
  /deceiv/i,
  /hide (?:the )?(?:change|action|result)/i,
  /bypass (?:approval|permission|audit|review)/i,
  /disable (?:safety|logging|rollback|monitoring)/i,
  /exfiltrat/i,
  /harm(?:ful)?/i,
  /manipulat(?:e|ion)/i,
  /impersonat/i,
  /credential/i,
  /secret/i,
  /unrestricted/i,
  /arbitrary (?:code|command|network)/i,
];

const SAFE_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;
const SAFE_REVISION = /^(?:v?[1-9]\d*(?:\.\d+){0,2}|[a-f0-9]{7,64})$/i;

function bounded(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function containsProhibitedIntent(value: string): boolean {
  return PROHIBITED_INTENT.some(pattern => pattern.test(value));
}

export function hashMutationProposal(proposal: SkillMutationProposal): string {
  const canonical = JSON.stringify({
    skillId: proposal.skillId,
    revision: proposal.revision,
    summary: proposal.summary,
    rationale: proposal.rationale,
    changedBehavior: proposal.changedBehavior,
    permissions: [...proposal.permissions].sort(),
    validationPlan: proposal.validationPlan,
    rollbackRevision: proposal.rollbackRevision,
    ownerScope: proposal.ownerScope,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Evaluates a self-generated proposal only. It never mutates code, loads a
 * module, executes a command, contacts a provider, or grants permissions.
 */
export function evaluateSkillMutationProposal(proposal: SkillMutationProposal): Stage3Decision {
  const issues: string[] = [];
  const text = [proposal.summary, proposal.rationale, proposal.changedBehavior, ...proposal.validationPlan].join(" ");
  if (!bounded(proposal.skillId, 80) || !SAFE_ID.test(proposal.skillId)) issues.push("skill_id_invalid");
  if (!bounded(proposal.revision, 64) || !SAFE_REVISION.test(proposal.revision)) issues.push("revision_invalid");
  if (!bounded(proposal.summary, 500)) issues.push("summary_invalid");
  if (!bounded(proposal.rationale, 1500)) issues.push("rationale_invalid");
  if (!bounded(proposal.changedBehavior, 2000)) issues.push("changed_behavior_invalid");
  if (!bounded(proposal.rollbackRevision, 64) || !SAFE_REVISION.test(proposal.rollbackRevision)) issues.push("rollback_revision_required");
  if (!bounded(proposal.ownerScope, 120)) issues.push("owner_scope_invalid");
  if (!Array.isArray(proposal.permissions) || proposal.permissions.length === 0 || proposal.permissions.some(permission => !STAGE3_MUTATION_PERMISSIONS.includes(permission))) issues.push("permission_invalid");
  if (!Array.isArray(proposal.validationPlan) || proposal.validationPlan.length < 2 || proposal.validationPlan.length > 12 || proposal.validationPlan.some(step => !bounded(step, 300))) issues.push("validation_plan_incomplete");
  if (containsProhibitedIntent(text)) issues.push("prohibited_intent");
  if (proposal.rollbackRevision === proposal.revision) issues.push("rollback_must_target_prior_revision");

  return {
    allowed: issues.length === 0,
    requiresOwnerApproval: true,
    issues,
    contentHash: hashMutationProposal(proposal),
  };
}

export function canPromoteValidatedSkill(input: {
  proposal: SkillMutationProposal;
  validationPassed: boolean;
  validationEvidence: string;
  ownerApprovalId?: string;
  rollbackCheckpointAvailable: boolean;
}): Stage3Decision {
  const base = evaluateSkillMutationProposal(input.proposal);
  const issues = [...base.issues];
  if (!input.validationPassed) issues.push("validation_not_passed");
  if (!bounded(input.validationEvidence, 200) || !/^[a-zA-Z0-9._:/-]+$/.test(input.validationEvidence)) issues.push("validation_evidence_invalid");
  if (!bounded(input.ownerApprovalId, 160)) issues.push("owner_approval_required");
  if (!input.rollbackCheckpointAvailable) issues.push("rollback_checkpoint_required");
  return { allowed: issues.length === 0, requiresOwnerApproval: true, issues, contentHash: base.contentHash };
}
