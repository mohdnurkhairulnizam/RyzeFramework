import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { catalogAdapterProposalHash, createCatalogAdapterProposal, validateCatalogAdapterInIsolation } from "./catalogAdapterEvolution";
import { browserBridgeRecipeRegistry, createBrowserBridgeAdapterProposal } from "./browserBridgeAdapter";
import type { PublicApiCatalogEntry } from "./publicApiCatalog";
import { eq } from "drizzle-orm";
import { ryzeCatalogAdapterProposals } from "../drizzle/schema";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-catalog-adapter-persistence-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "catalog-persistence-owner");

const db = await import("./db");
const persistence = await import("./catalogAdapterPersistence");

const entry: PublicApiCatalogEntry = {
  name: "Synthetic Weather",
  description: "Synthetic current weather data",
  auth: "No",
  https: "Yes",
  cors: "Yes",
  documentationUrl: "https://synthetic.example/docs",
  category: "Weather",
  status: "catalog-only",
};

function candidate(ownerId: number) {
  return validateCatalogAdapterInIsolation(createCatalogAdapterProposal({
    entry,
    ownerScope: `owner:${ownerId}`,
    revision: "v2",
    rollbackRevision: "v1",
    boundary: {
      providerKey: "synthetic-weather",
      documentationUrl: entry.documentationUrl,
      allowedOrigins: ["https://api.synthetic.example"],
      allowedPaths: ["/v1/current"],
      method: "GET",
      authMode: "none",
      inputContract: { location: "string" },
      outputContract: { temperature: "number" },
      timeoutMs: 5_000,
      maxResponseBytes: 32_000,
    },
    recipeKey: "synthetic-weather-v1",
  }));
}

beforeAll(async () => {
  await db.getDb();
  await db.ensureLocalOwner();
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("durable governed catalog-adapter proposals", () => {
  it("persists valid proposals idempotently and returns them only to the owning user", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    expect(owner).toBeTruthy();
    const proposal = candidate(owner!.id);
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, proposal);
    const repeated = await persistence.saveCatalogAdapterProposal(owner!.id, proposal);
    expect(repeated.id).toBe(saved.id);
    expect(repeated.proposalHash).toBe(saved.proposalHash);
    expect((await persistence.listCatalogAdapterProposals(owner!.id))).toHaveLength(1);
    expect((await persistence.getCatalogAdapterProposal(owner!.id, saved.id))).toMatchObject({
      proposalHash: saved.proposalHash,
      boundary: { providerKey: "synthetic-weather" },
      recipeKey: "synthetic-weather-v1",
    });
    expect((await persistence.getCatalogAdapterProposal(owner!.id, saved.id)) as object).not.toHaveProperty("execute");

    await db.upsertUser({ openId: "catalog-persistence-other", name: "Other", role: "user" });
    const other = await db.getUserByOpenId("catalog-persistence-other");
    expect(await persistence.listCatalogAdapterProposals(other!.id)).toEqual([]);
    await expect(persistence.saveCatalogAdapterProposal(other!.id, proposal)).rejects.toThrow(/not owned/);
  });

  it("rejects a stale proposal hash after any boundary field is tampered with", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const tampered = candidate(owner!.id);
    tampered.boundary = { ...tampered.boundary, allowedPaths: ["/v1/other"] };
    await expect(persistence.saveCatalogAdapterProposal(owner!.id, tampered)).rejects.toThrow(/proposal_hash_mismatch/);
  });

  it("fails closed when a persisted proposal has malformed JSON or a mismatched hash", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const database = await db.getDb();
    const malformed = await persistence.saveCatalogAdapterProposal(owner!.id, candidate(owner!.id));
    await database.update(ryzeCatalogAdapterProposals)
      .set({ catalogSnapshot: "{malformed" })
      .where(eq(ryzeCatalogAdapterProposals.id, malformed.id));
    await expect(persistence.getCatalogAdapterProposal(owner!.id, malformed.id)).rejects.toThrow(/malformed/);
    await database.update(ryzeCatalogAdapterProposals)
      .set({ catalogSnapshot: JSON.stringify(malformed.catalog) })
      .where(eq(ryzeCatalogAdapterProposals.id, malformed.id));

    const mismatched = await persistence.saveCatalogAdapterProposal(owner!.id, candidate(owner!.id));
    await database.update(ryzeCatalogAdapterProposals)
      .set({ proposalHash: "b".repeat(64) })
      .where(eq(ryzeCatalogAdapterProposals.id, mismatched.id));
    await expect(persistence.getCatalogAdapterProposal(owner!.id, mismatched.id)).rejects.toThrow(/hash mismatch/);
    await database.update(ryzeCatalogAdapterProposals)
      .set({ proposalHash: mismatched.proposalHash })
      .where(eq(ryzeCatalogAdapterProposals.id, mismatched.id));
  });

  it("rejects invalid lifecycle transitions and prevents approval or activation bypasses", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, candidate(owner!.id));
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "proposed" })).rejects.toThrow(/validated -> proposed/);
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "active" })).rejects.toThrow(/dedicated owner-reviewed adapter lifecycle/);
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "approved", ownerApprovalId: "forged-approval" })).rejects.toThrow(/dedicated owner-reviewed adapter lifecycle/);

    await expect(persistence.approveCatalogAdapterProposal(owner!.id, saved.id, "b".repeat(64))).rejects.toThrow(/hash is stale/);
    const approved = await persistence.approveCatalogAdapterProposal(owner!.id, saved.id);
    expect(approved?.status).toBe("approved");
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, {
      status: "active",
      validationEvidence: saved.validationEvidence,
      ownerApprovalId: approved!.ownerApprovalId,
      rollbackCheckpointId: "rollback_catalog_001",
    })).rejects.toThrow(/dedicated owner-reviewed adapter lifecycle/);
    await expect(persistence.activateBrowserBridgeCatalogAdapterProposal(owner!.id, saved.id)).rejects.toThrow(/Only the fixed Browser Bridge proposal/);
  });

  it("requires static validation before owner approval and keeps activation separate", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const pending = candidate(owner!.id);
    pending.boundary = { ...pending.boundary, providerKey: "synthetic-weather-approval" };
    pending.proposalHash = catalogAdapterProposalHash({ proposal: pending.proposal, catalog: pending.catalog, boundary: pending.boundary });
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, { ...pending, status: "proposed", validationEvidence: null });
    await expect(persistence.approveCatalogAdapterProposal(owner!.id, saved.id)).rejects.toThrow(/static validation is required/);
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, {
      status: "validated",
      validationEvidence: `catalog-adapter-static-v1:${saved.proposalHash.slice(0, 16)}`,
    })).rejects.toThrow(/dedicated static adapter validation workflow/);

    const validated = await persistence.validateStoredCatalogAdapterProposal(owner!.id, saved.id);
    expect(validated).toMatchObject({ status: "validated", validationEvidence: expect.stringMatching(/^catalog-adapter-static-v1:/) });
    const approved = await persistence.approveCatalogAdapterProposal(owner!.id, saved.id);
    expect(approved).toMatchObject({ status: "approved", ownerApprovalId: expect.stringMatching(/^adapter_approval_/) });
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "active" })).rejects.toThrow(/dedicated owner-reviewed adapter lifecycle/);
  });

  it("activates an approved Browser Bridge proposal with a rollback checkpoint", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, createBrowserBridgeAdapterProposal(owner!.id));
    const validated = await persistence.validateStoredCatalogAdapterProposal(owner!.id, saved.id);
    expect(validated?.status).toBe("validated");
    const approved = await persistence.approveCatalogAdapterProposal(owner!.id, saved.id);
    expect(approved?.status).toBe("approved");
    await expect(persistence.activateBrowserBridgeCatalogAdapterProposal(owner!.id, saved.id, "b".repeat(64))).rejects.toThrow(/hash is stale/);
    const active = await persistence.activateBrowserBridgeCatalogAdapterProposal(owner!.id, saved.id);
    expect(active).toMatchObject({
      status: "active",
      ownerApprovalId: expect.stringMatching(/^adapter_approval_/),
      rollbackCheckpointId: expect.stringMatching(/^adapter_rollback_/),
    });
    expect((await persistence.getActiveCatalogAdapterProposal(owner!.id, "ryze-browser-bridge"))?.id).toBe(saved.id);

    // Mirrors the packaged sidecar: a successful crawl reports a null error.
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ success: true, url: "https://example.com/", markdown: "Example Domain", error: null }) }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { createOpenCodeLiveToolRegistry } = await import("./openCodeLiveTools");
      const tool = createOpenCodeLiveToolRegistry().get("ryze_browser_bridge_browse");
      expect(tool).toBeDefined();
      const result = await tool!.execute({ url: "https://example.com" }, {
        ownerId: owner!.id,
        origin: { kind: "dashboard", ownerId: owner!.id, senderId: "test" },
        requestedBy: "model",
        ownerConfirmed: false,
        runtime: "enabled",
        maximumRisk: "L0_READ",
      });
      expect(result).toMatchObject({ success: true, url: "https://example.com/" });
      expect(result).toMatchObject({ error: "" });
      expect(fetchMock).toHaveBeenCalledWith("http://127.0.0.1:8000/browse", expect.objectContaining({ method: "POST" }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("edits by creating a new proposal and blocks the old row instead of deleting history", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const originalCandidate = candidate(owner!.id);
    originalCandidate.proposal.revision = "v1.1.0";
    originalCandidate.boundary = { ...originalCandidate.boundary, allowedPaths: ["/v1/current-v2"] };
    originalCandidate.proposalHash = catalogAdapterProposalHash({ proposal: originalCandidate.proposal, catalog: originalCandidate.catalog, boundary: originalCandidate.boundary });
    const original = await persistence.saveCatalogAdapterProposal(owner!.id, originalCandidate);
    const changed = candidate(owner!.id);
    changed.boundary = { ...changed.boundary, allowedPaths: ["/v1/forecast"] };
    changed.proposalHash = catalogAdapterProposalHash({ proposal: changed.proposal, catalog: changed.catalog, boundary: changed.boundary });
    const edited = await persistence.editCatalogAdapterProposal(owner!.id, original.id, changed);
    expect(edited?.status).toBe("proposed");
    expect((await persistence.getCatalogAdapterProposal(owner!.id, original.id))?.status).toBe("blocked");
  });

  it("blocks an adapter while keeping it visible and unarchived", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, candidate(owner!.id));
    const blocked = await persistence.blockCatalogAdapterProposal(owner!.id, saved.id);
    expect(blocked).toMatchObject({ status: "blocked", archivedAt: null });
    expect(await persistence.listCatalogAdapterProposals(owner!.id)).toContainEqual(expect.objectContaining({ id: saved.id, status: "blocked", archivedAt: null }));
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "proposed" })).rejects.toThrow(/blocked -> proposed/);
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "isolated" })).rejects.toThrow(/blocked -> isolated/);
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "validated" })).rejects.toThrow(/dedicated static adapter validation workflow/);
    await expect(persistence.validateStoredCatalogAdapterProposal(owner!.id, saved.id)).rejects.toThrow(/blocked cannot be statically validated/);
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "approved" })).rejects.toThrow(/dedicated owner-reviewed adapter lifecycle/);
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "active" })).rejects.toThrow(/dedicated owner-reviewed adapter lifecycle/);
  });

  it("does not expose or mutate another owner's proposal through lifecycle operations", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    await db.upsertUser({ openId: "catalog-persistence-lifecycle-intruder", name: "Lifecycle intruder", role: "user" });
    const intruder = await db.getUserByOpenId("catalog-persistence-lifecycle-intruder");
    const unique = candidate(owner!.id);
    unique.boundary = { ...unique.boundary, providerKey: "synthetic-weather-owner-scope" };
    unique.proposalHash = catalogAdapterProposalHash({ proposal: unique.proposal, catalog: unique.catalog, boundary: unique.boundary });
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, unique);
    expect(await persistence.getCatalogAdapterProposal(intruder!.id, saved.id)).toBeNull();
    expect(await persistence.validateStoredCatalogAdapterProposal(intruder!.id, saved.id)).toBeNull();
    expect(await persistence.approveCatalogAdapterProposal(intruder!.id, saved.id)).toBeNull();
    expect(await persistence.activateBrowserBridgeCatalogAdapterProposal(intruder!.id, saved.id)).toBeNull();
    expect((await persistence.getCatalogAdapterProposal(owner!.id, saved.id))?.status).toBe("validated");
  });

  it("archives an active adapter without deleting it and restores it only as blocked", async () => {
    await db.upsertUser({ openId: "catalog-persistence-archive-owner", name: "Archive owner", role: "user" });
    const owner = await db.getUserByOpenId("catalog-persistence-archive-owner");
    const proposal = createBrowserBridgeAdapterProposal(owner!.id);
    proposal.proposal.revision = "2.0.1";
    proposal.proposalHash = catalogAdapterProposalHash({ proposal: proposal.proposal, catalog: proposal.catalog, boundary: proposal.boundary });
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, proposal);
    await persistence.validateStoredCatalogAdapterProposal(owner!.id, saved.id);
    await persistence.approveCatalogAdapterProposal(owner!.id, saved.id);
    await persistence.activateBrowserBridgeCatalogAdapterProposal(owner!.id, saved.id);
    expect((await persistence.getActiveCatalogAdapterProposal(owner!.id, "ryze-browser-bridge"))?.id).toBe(saved.id);
    expect(browserBridgeRecipeRegistry.getActive("ryze-browser-bridge")).toBeDefined();

    const archived = await persistence.removeCatalogAdapterProposal(owner!.id, saved.id);
    expect(archived).toMatchObject({ status: "blocked", archivedAt: expect.any(Date) });
    expect(browserBridgeRecipeRegistry.getActive("ryze-browser-bridge")).toBeUndefined();
    expect(await persistence.getCatalogAdapterProposal(owner!.id, saved.id)).toMatchObject({ id: saved.id, status: "blocked" });
    expect(await persistence.getActiveCatalogAdapterProposal(owner!.id, "ryze-browser-bridge")).toBeNull();

    const restored = await persistence.restoreCatalogAdapterProposal(owner!.id, saved.id);
    expect(restored).toMatchObject({ status: "blocked", archivedAt: null });
    expect(await persistence.getActiveCatalogAdapterProposal(owner!.id, "ryze-browser-bridge")).toBeNull();
    await expect(persistence.restoreCatalogAdapterProposal(owner!.id, saved.id)).rejects.toThrow(/Only archived/);
  });

  it("revokes runtime access when an active adapter transitions to blocked", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const proposal = createBrowserBridgeAdapterProposal(owner!.id);
    proposal.proposal.revision = "2.0.2";
    proposal.proposalHash = catalogAdapterProposalHash({ proposal: proposal.proposal, catalog: proposal.catalog, boundary: proposal.boundary });
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, proposal);
    await persistence.validateStoredCatalogAdapterProposal(owner!.id, saved.id);
    await persistence.approveCatalogAdapterProposal(owner!.id, saved.id);
    await persistence.activateBrowserBridgeCatalogAdapterProposal(owner!.id, saved.id);
    expect(browserBridgeRecipeRegistry.getActive("ryze-browser-bridge")).toBeDefined();
    const blocked = await persistence.blockCatalogAdapterProposal(owner!.id, saved.id);
    expect(blocked?.status).toBe("blocked");
    expect(browserBridgeRecipeRegistry.getActive("ryze-browser-bridge")).toBeUndefined();
  });

  it("retries a blocked proposal as a new hash and preserves the blocked row", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const pending = candidate(owner!.id);
    pending.boundary = { ...pending.boundary, providerKey: "synthetic-weather-retry" };
    pending.proposalHash = catalogAdapterProposalHash({ proposal: pending.proposal, catalog: pending.catalog, boundary: pending.boundary });
    const original = await persistence.saveCatalogAdapterProposal(owner!.id, { ...pending, status: "proposed", validationEvidence: null });
    await persistence.removeCatalogAdapterProposal(owner!.id, original.id);
    const retried = await persistence.retryBlockedCatalogAdapterProposal(owner!.id, original.id);
    expect(retried).toMatchObject({ status: "proposed", boundary: { providerKey: "synthetic-weather-retry" } });
    expect(retried?.id).not.toBe(original.id);
    expect(retried?.proposalHash).not.toBe(original.proposalHash);
    expect((await persistence.getCatalogAdapterProposal(owner!.id, original.id))?.status).toBe("blocked");
    await expect(persistence.retryBlockedCatalogAdapterProposal(owner!.id, retried!.id)).rejects.toThrow(/Only blocked/);
  });
});
