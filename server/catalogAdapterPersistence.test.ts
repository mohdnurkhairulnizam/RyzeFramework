import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCatalogAdapterProposal, validateCatalogAdapterInIsolation } from "./catalogAdapterEvolution";
import type { PublicApiCatalogEntry } from "./publicApiCatalog";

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

  it("rejects invalid lifecycle transitions and requires all active-gate evidence", async () => {
    const owner = await db.getUserByOpenId("catalog-persistence-owner");
    const saved = await persistence.saveCatalogAdapterProposal(owner!.id, candidate(owner!.id));
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "active" })).rejects.toThrow(/validated -> active/);

    const approved = await persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "approved" });
    expect(approved?.status).toBe("approved");
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "active" })).rejects.toThrow(/require validation evidence/);

    const active = await persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, {
      status: "active",
      validationEvidence: saved.validationEvidence,
      ownerApprovalId: "approval_catalog_001",
      rollbackCheckpointId: "rollback_catalog_001",
    });
    expect(active).toMatchObject({ status: "active", ownerApprovalId: "approval_catalog_001", rollbackCheckpointId: "rollback_catalog_001" });
    await expect(persistence.transitionCatalogAdapterProposal(owner!.id, saved.id, { status: "validated" })).rejects.toThrow(/active -> validated/);
  });
});
