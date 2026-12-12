import { describe, expect, it } from "vitest";
import {
  CATALOG_ADAPTER_PROMOTION_GUARDRAILS,
  CATALOG_ADAPTER_PROMOTION_VERSION,
  parseCatalogAdapterPromotionCommand,
} from "./catalogAdapterPromotion";

describe("catalog adapter promotion command scaffold", () => {
  it("accepts only an explicit dashboard owner confirmation with an exact hash", () => {
    const command = parseCatalogAdapterPromotionCommand({
      proposalId: "catalog_adapter_123",
      expectedProposalHash: "a".repeat(64),
      ownerConfirmed: true,
      requestedFrom: "dashboard",
    });
    expect(command).toMatchObject({
      proposalId: "catalog_adapter_123",
      expectedProposalHash: "a".repeat(64),
      ownerConfirmed: true,
      requestedFrom: "dashboard",
    });
  });

  it("fails closed for missing confirmation, stale-shaped hashes, or extra fields", () => {
    expect(() => parseCatalogAdapterPromotionCommand({
      proposalId: "catalog_adapter_123",
      expectedProposalHash: "a".repeat(64),
      ownerConfirmed: false,
      requestedFrom: "dashboard",
    })).toThrow();
    expect(() => parseCatalogAdapterPromotionCommand({
      proposalId: "catalog_adapter_123",
      expectedProposalHash: "stale",
      ownerConfirmed: true,
      requestedFrom: "dashboard",
    })).toThrow();
    expect(() => parseCatalogAdapterPromotionCommand({
      proposalId: "catalog_adapter_123",
      expectedProposalHash: "a".repeat(64),
      ownerConfirmed: true,
      requestedFrom: "dashboard",
      recipe: "unexpected",
    })).toThrow();
  });

  it("documents the non-operative, deny-by-default promotion boundary", () => {
    expect(CATALOG_ADAPTER_PROMOTION_VERSION).toBe("catalog-adapter-promotion-v1");
    expect(CATALOG_ADAPTER_PROMOTION_GUARDRAILS).toMatchObject({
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
  });
});
