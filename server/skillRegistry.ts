export const SKILL_TIERS = ["core", "evolving"] as const;
export type SkillTier = (typeof SKILL_TIERS)[number];

export const SKILL_STATUSES = [
  "proposed",
  "prepared",
  "isolated",
  "validated",
  "approved",
  "active",
  "monitored",
  "rolled_back",
  "retired",
  "blocked",
  "disabled",
] as const;
export type SkillStatus = (typeof SKILL_STATUSES)[number];

export const VALIDATION_STATUSES = ["not-run", "passed", "failed", "expired"] as const;
export type SkillValidationStatus = (typeof VALIDATION_STATUSES)[number];

export const SKILL_PERMISSIONS = ["L0_READ", "L1_LOCAL_WRITE", "L2_EXTERNAL_SEND", "L3_SHELL_OR_CREDENTIAL"] as const;
export type SkillPermission = (typeof SKILL_PERMISSIONS)[number];

export type SkillRegistryRevision = {
  id: string;
  userId: number;
  ownerScope: string;
  skillId: string;
  name: string;
  tier: SkillTier;
  revision: string;
  status: SkillStatus;
  description: string;
  permissions: SkillPermission[];
  dependencies: string[];
  inputContract: Record<string, unknown>;
  outputContract: Record<string, unknown>;
  contentHash: string;
  sourceCatalog?: "ecc" | "public" | null;
  sourceItemId?: string | null;
  sourceVersion?: string | null;
  sourceHash?: string | null;
  activationMode?: "declarative" | "adapter_required" | "catalog_only";
  instructionContent?: string;
  previousRevision: string | null;
  validationStatus: SkillValidationStatus;
  validationEvidence: string | null;
  ownerApprovalId: string | null;
  ownerApprovalAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type SkillRegistryValidationResult = {
  valid: boolean;
  issues: string[];
};

const TRANSITIONS: Record<SkillStatus, readonly SkillStatus[]> = {
  proposed: ["prepared", "blocked"],
  prepared: ["isolated", "blocked"],
  isolated: ["validated", "blocked"],
  validated: ["approved", "blocked"],
  approved: ["active", "retired", "blocked"],
  active: ["monitored", "rolled_back", "retired", "blocked", "disabled"],
  monitored: ["active", "rolled_back", "retired", "blocked", "disabled"],
  rolled_back: ["retired", "blocked"],
  retired: [],
  blocked: [],
  disabled: ["proposed", "retired", "blocked"],
};

const SKILL_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const REVISION = /^(?:[1-9]\d*|v?[1-9]\d*(?:\.\d+){0,2})$/i;
const SAFE_EVIDENCE = /^[a-zA-Z0-9._:/-]+$/;
const FORBIDDEN_METADATA_KEYS = new Set([
  "apiKey", "apikey", "authorization", "credential", "credentials", "database", "db", "exec", "executable",
  "fileBytes", "password", "payload", "private", "script", "secret", "session", "shell", "sql", "stderr",
  "stdin", "stdout", "token", "tool", "command", "code", "telegramSession",
]);

function jsonEqual(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function boundedString(value: unknown, max: number) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function stringArray(value: unknown, maxItems: number, maxItemLength: number) {
  return Array.isArray(value)
    && value.length <= maxItems
    && value.every(item => typeof item === "string" && item.length > 0 && item.length <= maxItemLength);
}

function hasForbiddenMetadata(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (Array.isArray(value)) return value.some(item => hasForbiddenMetadata(item, depth + 1));
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, child]) => FORBIDDEN_METADATA_KEYS.has(key) || hasForbiddenMetadata(child, depth + 1));
}

function isBoundedStructuredMetadata(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value) || hasForbiddenMetadata(value)) return false;
  try {
    return JSON.stringify(value).length <= 4000;
  } catch {
    return false;
  }
}

function redactStructuredMetadata(value: unknown, depth = 0): unknown {
  if (depth > 8) return undefined;
  if (Array.isArray(value)) return value.slice(0, 32).map(item => redactStructuredMetadata(item, depth + 1)).filter(item => item !== undefined);
  if (!value || typeof value !== "object") return typeof value === "string" ? value.slice(0, 500) : value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_METADATA_KEYS.has(key)) continue;
    const redacted = redactStructuredMetadata(child, depth + 1);
    if (redacted !== undefined) output[key] = redacted;
  }
  return output;
}

export function validateSkillRegistryRevision(
  record: Partial<SkillRegistryRevision>,
): SkillRegistryValidationResult {
  const issues: string[] = [];
  if (typeof record.userId !== "number" || !Number.isInteger(record.userId) || record.userId <= 0) issues.push("userId must be a positive integer.");
  if (!boundedString(record.ownerScope, 120)) issues.push("ownerScope is required and bounded.");
  if (!boundedString(record.skillId, 80) || !SKILL_ID.test(record.skillId ?? "")) issues.push("skillId must be lowercase and stable.");
  if (!boundedString(record.name, 160)) issues.push("name is required and bounded.");
  if (!SKILL_TIERS.includes(record.tier as SkillTier)) issues.push("tier is invalid.");
  if (!boundedString(record.revision, 40) || !REVISION.test(record.revision ?? "")) issues.push("revision must be a positive immutable revision label.");
  if (!SKILL_STATUSES.includes(record.status as SkillStatus)) issues.push("status is invalid.");
  if (!boundedString(record.description, 2000)) issues.push("description is required and bounded.");
  if (!stringArray(record.permissions, 8, 40) || (record.permissions ?? []).some(permission => !SKILL_PERMISSIONS.includes(permission as SkillPermission))) issues.push("permissions contain an invalid value.");
  if (!stringArray(record.dependencies, 32, 240)) issues.push("dependencies must be a bounded string list.");
  if (!isBoundedStructuredMetadata(record.inputContract)) issues.push("inputContract must be bounded metadata without forbidden payload fields.");
  if (!isBoundedStructuredMetadata(record.outputContract)) issues.push("outputContract must be bounded metadata without forbidden payload fields.");
  if (!boundedString(record.contentHash, 64) || !SHA256.test(record.contentHash ?? "")) issues.push("contentHash must be a SHA-256 value.");
  if (record.sourceCatalog !== undefined && record.sourceCatalog !== null && !["ecc", "public"].includes(record.sourceCatalog)) issues.push("sourceCatalog is invalid.");
  if (record.sourceItemId !== undefined && record.sourceItemId !== null && !boundedString(record.sourceItemId, 240)) issues.push("sourceItemId is invalid.");
  if (record.sourceVersion !== undefined && record.sourceVersion !== null && !boundedString(record.sourceVersion, 160)) issues.push("sourceVersion is invalid.");
  if (record.sourceHash !== undefined && record.sourceHash !== null && !SHA256.test(record.sourceHash)) issues.push("sourceHash must be a SHA-256 value.");
  if (record.activationMode !== undefined && !["declarative", "adapter_required", "catalog_only"].includes(record.activationMode)) issues.push("activationMode is invalid.");
  if (record.instructionContent !== undefined && (typeof record.instructionContent !== "string" || record.instructionContent.length > 4000)) issues.push("instructionContent must be bounded plain-text guidance.");
  if (record.status === "active" && record.activationMode !== undefined && record.activationMode !== "declarative") issues.push("only declarative catalog content can be activated without a separately approved adapter.");
  if (record.previousRevision !== null && record.previousRevision !== undefined && (!boundedString(record.previousRevision, 40) || !REVISION.test(record.previousRevision))) issues.push("previousRevision is invalid.");
  if (!VALIDATION_STATUSES.includes(record.validationStatus as SkillValidationStatus)) issues.push("validationStatus is invalid.");
  if (record.validationEvidence !== null && record.validationEvidence !== undefined && (!boundedString(record.validationEvidence, 200) || !SAFE_EVIDENCE.test(record.validationEvidence))) issues.push("validationEvidence must be a sanitized reference.");
  if (record.ownerApprovalId !== null && record.ownerApprovalId !== undefined && !boundedString(record.ownerApprovalId, 160)) issues.push("ownerApprovalId is invalid.");
  if (record.ownerApprovalAt !== null && record.ownerApprovalAt !== undefined && !(record.ownerApprovalAt instanceof Date && !Number.isNaN(record.ownerApprovalAt.getTime()))) issues.push("ownerApprovalAt is invalid.");

  if (record.status === "active" || record.status === "monitored") {
    if (record.validationStatus !== "passed") issues.push("active or monitored revisions require passed validation.");
    if (!record.ownerApprovalId || !record.ownerApprovalAt) issues.push("active or monitored revisions require exact owner approval.");
  }
  if (record.status === "approved" && (record.validationStatus !== "passed" || !record.ownerApprovalId || !record.ownerApprovalAt)) {
    issues.push("approved revisions require passed validation and exact owner approval.");
  }
  if (record.tier === "evolving" && record.status === "active" && (!record.ownerApprovalId || !record.ownerApprovalAt)) {
    issues.push("evolving revisions cannot become active without owner approval.");
  }
  if (record.status === "validated" && record.validationStatus !== "passed") issues.push("validated lifecycle state requires passed validation.");
  if (record.status === "disabled" && record.tier !== "evolving") issues.push("only evolving skills may start disabled.");

  return { valid: issues.length === 0, issues };
}

export function assertValidSkillRegistryRevision(record: Partial<SkillRegistryRevision>) {
  const result = validateSkillRegistryRevision(record);
  if (!result.valid) throw new Error(`Skill registry validation failed: ${result.issues.join(" ")}`);
}

export function canTransitionSkillStatus(from: SkillStatus, to: SkillStatus) {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertSkillStatusTransition(from: SkillStatus, to: SkillStatus) {
  if (!canTransitionSkillStatus(from, to)) {
    throw new Error(`Skill registry lifecycle transition ${from} -> ${to} is not permitted.`);
  }
}

export function assertImmutableApprovedFields(
  before: Pick<SkillRegistryRevision, "status" | "skillId" | "tier" | "revision" | "contentHash" | "permissions" | "dependencies" | "inputContract" | "outputContract" | "previousRevision" | "sourceCatalog" | "sourceItemId" | "sourceVersion" | "sourceHash" | "activationMode" | "instructionContent">,
  after: Pick<SkillRegistryRevision, "skillId" | "tier" | "revision" | "contentHash" | "permissions" | "dependencies" | "inputContract" | "outputContract" | "previousRevision" | "sourceCatalog" | "sourceItemId" | "sourceVersion" | "sourceHash" | "activationMode" | "instructionContent">,
) {
  if (before.status !== "approved" && before.status !== "active" && before.status !== "monitored") return;
  const fields: Array<keyof typeof after> = ["skillId", "tier", "revision", "contentHash", "permissions", "dependencies", "inputContract", "outputContract", "previousRevision", "sourceCatalog", "sourceItemId", "sourceVersion", "sourceHash", "activationMode", "instructionContent"];
  for (const field of fields) {
    if (!jsonEqual(before[field], after[field])) throw new Error(`Approved skill registry field ${field} is immutable.`);
  }
}

export function assertValidRollbackPointer(current: Pick<SkillRegistryRevision, "userId" | "skillId" | "tier" | "revision">, target: Pick<SkillRegistryRevision, "userId" | "skillId" | "tier" | "revision" | "status" | "validationStatus" | "ownerApprovalId" | "ownerApprovalAt"> | null) {
  if (!target) throw new Error("Rollback target does not exist.");
  if (target.userId !== current.userId || target.skillId !== current.skillId || target.tier !== current.tier) throw new Error("Rollback target must belong to the same owner, skill, and tier.");
  if (target.revision === current.revision) throw new Error("Rollback target must be a prior revision.");
  if (!["active", "monitored"].includes(target.status) || target.validationStatus !== "passed" || !target.ownerApprovalId || !target.ownerApprovalAt) throw new Error("Rollback target must be a known-good approved revision.");
}

export function redactSkillRegistryRevision(record: SkillRegistryRevision) {
  return {
    id: record.id,
    ownerScope: record.ownerScope,
    skillId: record.skillId,
    name: record.name,
    tier: record.tier,
    revision: record.revision,
    status: record.status,
    description: record.description,
    permissions: [...record.permissions],
    dependencies: [...record.dependencies],
    inputContract: redactStructuredMetadata(record.inputContract),
    outputContract: redactStructuredMetadata(record.outputContract),
    contentHash: record.contentHash,
    sourceCatalog: record.sourceCatalog ?? null,
    sourceItemId: record.sourceItemId ?? null,
    sourceVersion: record.sourceVersion ?? null,
    sourceHash: record.sourceHash ?? null,
    activationMode: record.activationMode ?? "declarative",
    previousRevision: record.previousRevision,
    validationStatus: record.validationStatus,
    validationEvidence: record.validationEvidence,
    ownerApproval: record.ownerApprovalId && record.ownerApprovalAt
      ? { id: record.ownerApprovalId, approvedAt: record.ownerApprovalAt.toISOString() }
      : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    boundary: {
      metadataOnly: true,
      executable: false,
      promotionEnabled: false,
    },
  };
}
