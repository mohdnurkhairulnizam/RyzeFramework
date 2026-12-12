import { z } from "zod";

/**
 * Initial Milestone 2 boundary. This module validates owner intent only; it
 * does not read the database, activate a recipe, contact a provider, or
 * promote anything at runtime.
 */
export const CATALOG_ADAPTER_PROMOTION_VERSION = "catalog-adapter-promotion-v1" as const;

export const catalogAdapterPromotionCommandSchema = z.object({
  proposalId: z.string().trim().min(1).max(160),
  expectedProposalHash: z.string().regex(/^[a-f0-9]{64}$/i),
  ownerConfirmed: z.literal(true),
  requestedFrom: z.literal("dashboard"),
}).strict();

export type CatalogAdapterPromotionCommand = z.infer<typeof catalogAdapterPromotionCommandSchema>;

export type CatalogAdapterPromotionSnapshot = {
  proposalId: string;
  proposalHash: string;
  status: "proposed" | "isolated" | "validated" | "approved" | "active" | "blocked";
  validationEvidence: string | null;
  ownerApprovalId: string | null;
  rollbackCheckpointId: string | null;
  recipeKey: string | null;
  ownerScope: string;
};

export type CatalogAdapterPromotionDecision =
  | { allowed: true; command: CatalogAdapterPromotionCommand }
  | { allowed: false; issues: string[] };

/**
 * Parse the future owner-facing command without performing any side effect.
 * Callers must still load the owner-scoped proposal and re-check every
 * lifecycle guard immediately before approval or activation.
 */
export function parseCatalogAdapterPromotionCommand(value: unknown): CatalogAdapterPromotionCommand {
  return catalogAdapterPromotionCommandSchema.parse(value);
}

export const CATALOG_ADAPTER_PROMOTION_GUARDRAILS = Object.freeze({
  requiresOwnerConfirmation: true,
  requiresExpectedProposalHash: true,
  requiresStaticValidation: true,
  requiresOwnerApproval: true,
  requiresRollbackCheckpoint: true,
  requiresRegisteredRecipe: true,
  allowsGenericHttp: false,
  executesGeneratedCode: false,
  storesRawCredentials: false,
});
