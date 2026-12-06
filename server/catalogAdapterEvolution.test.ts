import { describe, expect, it } from "vitest";
import { createCatalogAdapterProposal, createCatalogAdapterRegistry, makePreparedSkillRegistryRevision, validateCatalogAdapterInIsolation, validateCatalogAdapterProposal } from "./catalogAdapterEvolution";
import { createBrowserBridgeAdapterProposal } from "./browserBridgeAdapter";
import type { PublicApiCatalogEntry } from "./publicApiCatalog";

const entry: PublicApiCatalogEntry = {
  name: "Example Weather",
  description: "Current weather data",
  auth: "No",
  https: "Yes",
  cors: "Yes",
  documentationUrl: "https://example.test/docs",
  category: "Weather",
  status: "catalog-only",
};

function proposal() {
  return createCatalogAdapterProposal({
    entry,
    ownerScope: "owner:1",
    revision: "v2",
    rollbackRevision: "v1",
    boundary: {
      providerKey: "example-weather",
      documentationUrl: entry.documentationUrl,
      allowedOrigins: ["https://api.example.test"],
      allowedPaths: ["/v1/current"],
      method: "GET",
      authMode: "none",
      inputContract: { location: "string" },
      outputContract: { temperature: "number", unit: "string" },
      timeoutMs: 5_000,
      maxResponseBytes: 32_000,
    },
    recipeKey: "example-weather-v1",
  });
}

describe("governed catalog adapter evolution", () => {
  it("defines Browser Bridge as a fixed loopback proposal only", () => {
    const candidate = createBrowserBridgeAdapterProposal(1);
    expect(validateCatalogAdapterProposal(candidate)).toMatchObject({ allowed: true, requiresOwnerApproval: true });
    expect(candidate.status).toBe("proposed");
    expect(candidate.boundary).toMatchObject({ allowedOrigins: ["http://127.0.0.1:8000"], allowedPaths: ["/browse"], method: "POST", authMode: "none" });
  });

  it("creates a bounded proposal and rejects unsafe boundaries before execution exists", () => {
    const candidate = proposal();
    expect(validateCatalogAdapterProposal(candidate)).toMatchObject({ allowed: true, requiresOwnerApproval: true });
    const unsafe = { ...candidate, boundary: { ...candidate.boundary, allowedOrigins: ["https://api.example.test", "https://*.example.test"] } };
    expect(validateCatalogAdapterProposal(unsafe).allowed).toBe(false);
    expect(unsafe.status).toBe("proposed");
  });

  it("isolates validation without contacting a provider and prepares a validated skill record", () => {
    const isolated = validateCatalogAdapterInIsolation(proposal());
    expect(isolated.status).toBe("validated");
    expect(isolated.validationEvidence).toMatch(/^catalog-adapter-static-v1:/);
    const record = makePreparedSkillRegistryRevision(isolated, 1);
    expect(record.status).toBe("validated");
    expect(record.validationStatus).toBe("passed");
    expect(record.ownerApprovalId).toBeNull();
  });

  it("requires an explicit recipe, owner approval, and rollback checkpoint before promotion", () => {
    const registry = createCatalogAdapterRegistry();
    const isolated = validateCatalogAdapterInIsolation(proposal());
    expect(() => registry.promote({ candidate: isolated, validationPassed: true, ownerApprovalId: "approval-1", rollbackCheckpointId: "checkpoint-1", rollbackCheckpointAvailable: true })).toThrow(/approved_provider_recipe_required/);

    registry.registerRecipe({ key: "example-weather-v1", providerKey: "example-weather", execute: async input => ({ input, ok: true }) });
    const promoted = registry.promote({ candidate: isolated, validationPassed: true, ownerApprovalId: "approval-1", rollbackCheckpointId: "checkpoint-1", rollbackCheckpointAvailable: true });
    expect(promoted.status).toBe("active");
    expect(promoted.ownerApprovalId).toBe("approval-1");
    expect(promoted.rollbackCheckpointId).toBe("checkpoint-1");
  });

  it("cannot execute a candidate that has only been discovered or validated", async () => {
    const registry = createCatalogAdapterRegistry();
    await expect(registry.execute("example-weather", { location: "London" }, { ownerId: 1, ownerScope: "owner:1" })).rejects.toThrow(/No promoted adapter/);
  });

  it("executes only the explicitly registered recipe after promotion", async () => {
    const registry = createCatalogAdapterRegistry();
    registry.registerRecipe({ key: "example-weather-v1", providerKey: "example-weather", execute: async (input, context) => ({ input, ownerId: context.ownerId }) });
    const promoted = registry.promote({ candidate: validateCatalogAdapterInIsolation(proposal()), validationPassed: true, ownerApprovalId: "approval-2", rollbackCheckpointId: "checkpoint-2", rollbackCheckpointAvailable: true });
    expect(promoted.status).toBe("active");
    await expect(registry.execute("example-weather", { location: "London" }, { ownerId: 1, ownerScope: "owner:1" })).resolves.toEqual({ input: { location: "London" }, ownerId: 1 });
  });
});
