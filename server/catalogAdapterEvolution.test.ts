import { describe, expect, it, vi } from "vitest";
import { createCatalogAdapterProposal, createCatalogAdapterRegistry, makePreparedSkillRegistryRevision, validateCatalogAdapterInIsolation, validateCatalogAdapterProposal } from "./catalogAdapterEvolution";
import { BROWSER_BRIDGE_ENDPOINT, BROWSER_BRIDGE_PROVIDER_KEY, BROWSER_BRIDGE_RECIPE_KEY, browserBridgeRecipeRegistry, createBrowserBridgeAdapterProposal, registerBrowserBridgeRecipe, validateBrowserBridgeInput } from "./browserBridgeAdapter";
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

  it("rejects non-public HTTPS targets before the fixed recipe can send a request", () => {
    expect(validateBrowserBridgeInput({ url: "https://example.com/docs" })).toEqual({ url: "https://example.com/docs" });
    for (const url of ["http://example.com", "https://user:pass@example.com", "https://127.0.0.1/private", "https://192.168.1.10", "https://example.com:8443"]) {
      expect(() => validateBrowserBridgeInput({ url })).toThrow();
    }
  });

  it("registers only the fixed Browser Bridge recipe and sends only to its loopback endpoint", async () => {
    expect(browserBridgeRecipeRegistry.hasRecipe(BROWSER_BRIDGE_RECIPE_KEY, BROWSER_BRIDGE_PROVIDER_KEY)).toBe(true);
    const registry = createCatalogAdapterRegistry();
    registerBrowserBridgeRecipe(registry);
    const candidate = validateCatalogAdapterInIsolation(createBrowserBridgeAdapterProposal(1));
    const promoted = registry.promote({ candidate, validationPassed: true, ownerApprovalId: "approval-browser-1", rollbackCheckpointId: "rollback-browser-1", rollbackCheckpointAvailable: true });
    expect(promoted.recipeKey).toBe(BROWSER_BRIDGE_RECIPE_KEY);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(BROWSER_BRIDGE_ENDPOINT);
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe(JSON.stringify({ url: "https://example.com/" }));
      return new Response(JSON.stringify({ success: true, url: "https://example.com/", markdown: "# Example", error: "" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(registry.execute("ryze-browser-bridge", { url: "https://example.com/" }, { ownerId: 1, ownerScope: "owner:1" })).resolves.toMatchObject({ success: true, url: "https://example.com/" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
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
