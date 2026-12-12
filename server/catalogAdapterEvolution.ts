import { createHash } from "node:crypto";
import {
  canPromoteValidatedSkill,
  evaluateSkillMutationProposal,
  type SkillMutationProposal,
} from "./stage3Governance";
import {
  assertValidSkillRegistryRevision,
  type SkillRegistryRevision,
} from "./skillRegistry";
import type { PublicApiCatalogEntry } from "./publicApiCatalog";

export type CatalogAdapterBoundary = {
  providerKey: string;
  documentationUrl: string;
  allowedOrigins: string[];
  allowedPaths: string[];
  method: "GET" | "POST";
  authMode: "none" | "configured-secret-reference";
  inputContract: Record<string, unknown>;
  outputContract: Record<string, unknown>;
  timeoutMs: number;
  maxResponseBytes: number;
};

export type CatalogAdapterProposal = {
  proposal: SkillMutationProposal;
  catalog: Pick<PublicApiCatalogEntry, "name" | "description" | "auth" | "https" | "documentationUrl" | "category">;
  boundary: CatalogAdapterBoundary;
  proposalHash: string;
  status: "proposed" | "isolated" | "validated" | "approved" | "active" | "blocked";
  validationEvidence: string | null;
  ownerApprovalId: string | null;
  rollbackCheckpointId: string | null;
  recipeKey: string | null;
};

export type CatalogAdapterExecutionContext = {
  ownerId: number;
  ownerScope: string;
};

export type ProviderAdapterRecipe<TInput = unknown, TResult = unknown> = {
  key: string;
  providerKey: string;
  execute: (input: TInput, context: CatalogAdapterExecutionContext) => Promise<TResult>;
};

export type CatalogAdapterRegistry = ReturnType<typeof createCatalogAdapterRegistry>;

export type CatalogAdapterEvolutionDecision = {
  allowed: boolean;
  issues: string[];
  proposalHash: string;
  requiresOwnerApproval: boolean;
};

const SAFE_KEY = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;
const SAFE_REFERENCE = /^[a-zA-Z0-9._:/-]+$/;
const SAFE_ORIGIN = /^(?:https:\/\/[a-z0-9.-]+(?::443)?|http:\/\/(?:127\.0\.0\.1|localhost):[0-9]{1,5})$/i;
const SAFE_PATH = /^\/[a-zA-Z0-9._~!$&'()*+,;=:@%/-]{1,180}$/;
const FORBIDDEN_BOUNDARY_TEXT = /(generic|arbitrary|unrestricted|any url|任意|wildcard|shell|command|proxy)/i;

export function catalogAdapterProposalHash(value: Pick<CatalogAdapterProposal, "proposal" | "catalog" | "boundary">): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function slugify(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return SAFE_KEY.test(slug) ? slug : "catalog-adapter";
}

function boundedRecord(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  try {
    return JSON.stringify(value).length <= 4000;
  } catch {
    return false;
  }
}

function catalogSnapshot(entry: PublicApiCatalogEntry) {
  return {
    name: entry.name,
    description: entry.description,
    auth: entry.auth,
    https: entry.https,
    documentationUrl: entry.documentationUrl,
    category: entry.category,
  } as const;
}

export function createCatalogAdapterProposal(input: {
  entry: PublicApiCatalogEntry;
  ownerScope: string;
  revision: string;
  rollbackRevision: string;
  boundary: CatalogAdapterBoundary;
  recipeKey?: string;
}): CatalogAdapterProposal {
  const providerKey = input.boundary.providerKey;
  const skillId = `adapter-${slugify(providerKey)}`;
  const proposal: SkillMutationProposal = {
    skillId,
    revision: input.revision,
    summary: `Prepare a bounded ${input.entry.name} provider adapter proposal for capability discovery and owner review.`,
    rationale: `The catalog identifies ${input.entry.name} as a candidate for the ${input.entry.category} capability. This proposal defines a fixed provider boundary and preserves the existing permission policy.`,
    changedBehavior: `Ryze may select the reviewed ${providerKey} adapter for a matching ordinary user goal only after isolated validation, owner approval, and rollback checkpoint creation.`,
    permissions: ["L0_READ"],
    validationPlan: [
      "Validate the catalog snapshot, HTTPS documentation URL, fixed origin, fixed path, method, contracts, and bounded limits.",
      "Reject any boundary that is not explicit, fixed, bounded, and compatible with the permission policy.",
      "Verify that an explicitly registered provider recipe matches the provider key before executable promotion.",
    ],
    rollbackRevision: input.rollbackRevision,
    ownerScope: input.ownerScope,
  };
  return {
    proposal,
    catalog: catalogSnapshot(input.entry),
    boundary: { ...input.boundary, allowedOrigins: [...input.boundary.allowedOrigins], allowedPaths: [...input.boundary.allowedPaths] },
    proposalHash: catalogAdapterProposalHash({ proposal, catalog: catalogSnapshot(input.entry), boundary: input.boundary }),
    status: "proposed",
    validationEvidence: null,
    ownerApprovalId: null,
    rollbackCheckpointId: null,
    recipeKey: input.recipeKey ?? null,
  };
}

export function validateCatalogAdapterProposal(candidate: CatalogAdapterProposal): CatalogAdapterEvolutionDecision {
  const issues: string[] = [];
  const { boundary, catalog, proposal } = candidate;
  if (candidate.proposalHash !== catalogAdapterProposalHash({ proposal, catalog, boundary })) issues.push("proposal_hash_mismatch");
  if (candidate.status !== "proposed" && candidate.status !== "isolated" && candidate.status !== "validated") issues.push("proposal_state_invalid");
  if (catalog.https !== "Yes") issues.push("catalog_provider_must_support_https");
  if (!/^https:\/\//i.test(catalog.documentationUrl)) issues.push("documentation_url_must_be_https");
  if (!SAFE_KEY.test(boundary.providerKey)) issues.push("provider_key_invalid");
  if (boundary.providerKey !== slugify(boundary.providerKey)) issues.push("provider_key_must_be_stable_slug");
  if (boundary.allowedOrigins.length < 1 || boundary.allowedOrigins.length > 3 || boundary.allowedOrigins.some(origin => !SAFE_ORIGIN.test(origin))) issues.push("fixed_https_origin_required");
  if (boundary.allowedPaths.length < 1 || boundary.allowedPaths.length > 8 || boundary.allowedPaths.some(path => !SAFE_PATH.test(path))) issues.push("fixed_path_allowlist_required");
  if (boundary.method !== "GET" && boundary.method !== "POST") issues.push("method_invalid");
  if (boundary.authMode === "configured-secret-reference" && !catalog.auth.trim()) issues.push("credential_mode_requires_catalog_auth_metadata");
  if (!boundedRecord(boundary.inputContract) || !boundedRecord(boundary.outputContract)) issues.push("bounded_contracts_required");
  if (!Number.isInteger(boundary.timeoutMs) || boundary.timeoutMs < 250 || boundary.timeoutMs > 15_000) issues.push("timeout_out_of_bounds");
  if (!Number.isInteger(boundary.maxResponseBytes) || boundary.maxResponseBytes < 1024 || boundary.maxResponseBytes > 256 * 1024) issues.push("response_limit_out_of_bounds");
  if (FORBIDDEN_BOUNDARY_TEXT.test(JSON.stringify({ boundary, catalog }))) issues.push("forbidden_network_or_execution_intent");
  const governance = evaluateSkillMutationProposal(proposal);
  issues.push(...governance.issues);
  return { allowed: issues.length === 0, issues, proposalHash: candidate.proposalHash, requiresOwnerApproval: true };
}

/**
 * Performs only static isolated validation. It never imports generated code,
 * executes a generated function, contacts a provider, or reads credentials.
 */
export function validateCatalogAdapterInIsolation(candidate: CatalogAdapterProposal): CatalogAdapterProposal {
  const decision = validateCatalogAdapterProposal({ ...candidate, status: "isolated" });
  if (!decision.allowed) return { ...candidate, status: "blocked", validationEvidence: null };
  return { ...candidate, status: "validated", validationEvidence: `catalog-adapter-static-v1:${candidate.proposalHash.slice(0, 16)}` };
}

export function createCatalogAdapterRegistry() {
  const recipes = new Map<string, ProviderAdapterRecipe>();
  const active = new Map<string, CatalogAdapterProposal>();
  return {
    registerRecipe(recipe: ProviderAdapterRecipe<any, any>): void {
      if (!SAFE_KEY.test(recipe.key) || !SAFE_KEY.test(recipe.providerKey) || recipe.key.length > 100 || typeof recipe.execute !== "function") throw new Error("Provider recipe is invalid.");
      if (recipes.has(recipe.key)) throw new Error("Provider recipe key is already registered.");
      recipes.set(recipe.key, recipe);
    },
    hasRecipe(recipeKey: string | null, providerKey: string): boolean {
      if (!recipeKey) return false;
      const recipe = recipes.get(recipeKey);
      return Boolean(recipe && recipe.providerKey === providerKey);
    },
    getActive(providerKey: string): CatalogAdapterProposal | undefined {
      return active.get(providerKey);
    },
    deactivate(providerKey: string): boolean {
      return active.delete(providerKey);
    },
    promote(input: {
      candidate: CatalogAdapterProposal;
      validationPassed: boolean;
      ownerApprovalId: string;
      rollbackCheckpointId: string;
      rollbackCheckpointAvailable: boolean;
    }): CatalogAdapterProposal {
      const candidate = input.candidate;
      const validationEvidence = candidate.validationEvidence ?? "";
      const promotion = canPromoteValidatedSkill({
        proposal: candidate.proposal,
        validationPassed: input.validationPassed,
        validationEvidence,
        ownerApprovalId: input.ownerApprovalId,
        rollbackCheckpointAvailable: input.rollbackCheckpointAvailable,
      });
      const decision = validateCatalogAdapterProposal(candidate);
      const issues = [...decision.issues, ...promotion.issues];
      if (!this.hasRecipe(candidate.recipeKey, candidate.boundary.providerKey)) issues.push("approved_provider_recipe_required");
      if (!SAFE_REFERENCE.test(input.ownerApprovalId) || !SAFE_REFERENCE.test(input.rollbackCheckpointId)) issues.push("approval_or_checkpoint_reference_invalid");
      if (issues.length > 0) throw new Error(`Catalog adapter promotion rejected: ${Array.from(new Set(issues)).join(",")}`);
      const promoted: CatalogAdapterProposal = { ...candidate, status: "active", ownerApprovalId: input.ownerApprovalId, rollbackCheckpointId: input.rollbackCheckpointId };
      active.set(candidate.boundary.providerKey, promoted);
      return promoted;
    },
    async execute<TInput, TResult>(providerKey: string, input: TInput, context: CatalogAdapterExecutionContext): Promise<TResult> {
      const candidate = active.get(providerKey);
      if (!candidate || !candidate.recipeKey) throw new Error("No promoted adapter is active for this provider.");
      const recipe = recipes.get(candidate.recipeKey);
      if (!recipe || recipe.providerKey !== providerKey) throw new Error("The promoted provider recipe is unavailable.");
      return recipe.execute(input, context) as Promise<TResult>;
    },
  };
}

export function makePreparedSkillRegistryRevision(candidate: CatalogAdapterProposal, userId: number): SkillRegistryRevision {
  if (!candidate.validationEvidence) throw new Error("Adapter must pass isolated validation before registry preparation.");
  const now = new Date();
  const record: SkillRegistryRevision = {
    id: `skill_${candidate.proposalHash.slice(0, 20)}`,
    userId,
    ownerScope: candidate.proposal.ownerScope,
    skillId: candidate.proposal.skillId,
    name: `${candidate.catalog.name} adapter`,
    tier: "evolving",
    revision: candidate.proposal.revision,
    status: "validated",
    description: candidate.proposal.summary,
    permissions: ["L0_READ"],
    dependencies: [candidate.catalog.documentationUrl, ...candidate.boundary.allowedOrigins],
    inputContract: candidate.boundary.inputContract,
    outputContract: candidate.boundary.outputContract,
    contentHash: candidate.proposalHash,
    previousRevision: candidate.proposal.rollbackRevision,
    validationStatus: "passed",
    validationEvidence: candidate.validationEvidence,
    ownerApprovalId: null,
    ownerApprovalAt: null,
    createdAt: now,
    updatedAt: now,
  };
  assertValidSkillRegistryRevision(record);
  return record;
}
