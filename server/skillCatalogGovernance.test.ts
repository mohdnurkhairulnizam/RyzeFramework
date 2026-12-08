import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-skill-catalog-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "skill-catalog-owner");

const db = await import("./db");
const catalog = await import("./skillCatalog");
const governance = await import("./skillCatalogGovernance");
const snapshot = await import("./eccCatalogSnapshot");
const registry = await import("./skillRegistry");
const telegramCommands = await import("./skillCatalogTelegram");
let ownerId = 0;

async function freshOwner(suffix: string) {
  const openId = `skill-catalog-${suffix}`;
  await db.upsertUser({ openId, name: suffix, role: "admin" });
  return (await db.getUserByOpenId(openId))!.id;
}

beforeAll(async () => {
  await db.getDb();
  await db.ensureLocalOwner();
  ownerId = (await db.getUserByOpenId("skill-catalog-owner"))!.id;
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

async function accessibilityEntry() {
  const result = await catalog.browseSkillCatalog({ source: "ecc", category: "skills", search: "accessibility", pageSize: 50 });
  const entry = result.entries.find(item => item.id === "ecc:skills:skills/accessibility/skill.md");
  if (!entry) throw new Error("Pinned accessibility skill was not found in the local ECC snapshot.");
  return entry;
}

describe("owner-controlled skill catalogs and immutable revisions", () => {
  it("browses the pinned ECC snapshot with bounded pagination and no executable source payload", async () => {
    const page = await catalog.browseSkillCatalog({ source: "ecc", page: 1, pageSize: 500 });
    expect(page.total).toBe(snapshot.ECC_CATALOG_SNAPSHOT.length);
    expect(page.pageSize).toBe(50);
    expect(page.entries).toHaveLength(50);
    expect(page.boundary).toEqual({ readOnly: true, networkRequests: 0, executable: false });
    expect(page.sourceVersion).toBe(snapshot.ECC_CATALOG_SOURCE_VERSION);
    expect(page.entries[0]).not.toHaveProperty("instructionContent");
  });

  it("loads the vendored Public API catalog locally and marks every entry adapter-required", async () => {
    const page = await catalog.browseSkillCatalog({ source: "public", page: 1, pageSize: 20 });
    expect(page.total).toBeGreaterThan(1000);
    expect(page.entries).toHaveLength(20);
    expect(page.entries.every(item => item.activationMode === "adapter_required" && item.requiresNetwork)).toBe(true);
    expect(page.boundary.networkRequests).toBe(0);
    expect(page.entries[0].sourceHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("recognizes only the explicit catalog and skill-tree command family and renders a bounded owner catalog page", async () => {
    expect(telegramCommands.isSkillCatalogTelegramCommand("/catalog_ECC search accessibility")).toBe(true);
    expect(telegramCommands.isSkillCatalogTelegramCommand("/skill_tree rollback sample-skill to v1")).toBe(true);
    expect(telegramCommands.isSkillCatalogTelegramCommand("tell me about ECC")).toBe(false);
    const rendered = await telegramCommands.handleOwnerSkillCatalogTelegramCommand(ownerId, "/catalog_ECC skills 1");
    expect(rendered).toContain("ECC catalog");
    expect(rendered.length).toBeLessThan(3800);
    expect(rendered).toContain("no provider requests");
  });

  it("requires the exact content hash, keeps review owner-scoped, and activates only approved declarative guidance", async () => {
    const testOwnerId = await freshOwner("approval-owner");
    const entry = await accessibilityEntry();
    const proposal = await governance.createSkillCatalogProposal(testOwnerId, "ecc", entry.id);
    expect(proposal).toMatchObject({ status: "proposed", activationMode: "declarative", permissions: ["L0_READ"] });
    const review = await governance.reviewSkillCatalogProposal(testOwnerId, proposal.id);
    expect(review.instructionContent).toContain("read-only planning guidance");
    expect(createHash("sha256").update(review.instructionContent, "utf8").digest("hex")).toBe(proposal.contentHash);

    await expect(governance.validateSkillCatalogProposal(testOwnerId, proposal.id, "0".repeat(64))).rejects.toThrow(/exact proposed revision/);
    const validated = await governance.validateSkillCatalogProposal(testOwnerId, proposal.id, proposal.contentHash);
    expect(validated).toMatchObject({ status: "validated", validationStatus: "passed" });
    const approved = await governance.approveSkillCatalogProposal(testOwnerId, proposal.id, proposal.contentHash);
    expect(approved).toMatchObject({ status: "approved", ownerApproval: { id: expect.any(String) } });
    const immutableApproved = {
      status: "approved" as const, skillId: proposal.skillId, tier: "evolving" as const, revision: proposal.revision,
      contentHash: proposal.contentHash, permissions: proposal.permissions, dependencies: proposal.dependencies,
      inputContract: proposal.inputContract, outputContract: proposal.outputContract, previousRevision: proposal.previousRevision,
      sourceCatalog: proposal.sourceCatalog, sourceItemId: proposal.sourceItemId, sourceVersion: proposal.sourceVersion,
      sourceHash: proposal.sourceHash, activationMode: proposal.activationMode, instructionContent: review.instructionContent,
    };
    expect(() => registry.assertImmutableApprovedFields(immutableApproved, { ...immutableApproved, instructionContent: "tampered" })).toThrow(/immutable/);

    await db.upsertUser({ openId: "skill-catalog-other-owner", name: "Other", role: "user" });
    const otherId = (await db.getUserByOpenId("skill-catalog-other-owner"))!.id;
    await expect(governance.reviewSkillCatalogProposal(otherId, proposal.id)).rejects.toThrow(/not owned/);

    const active = await governance.activateSkillCatalogProposal(testOwnerId, proposal.id, proposal.contentHash);
    expect(active.status).toBe("active");
    expect(await db.listActiveSkillGuidance(testOwnerId)).toEqual([expect.objectContaining({ skillId: proposal.skillId, contentHash: proposal.contentHash })]);
    const metadata = await db.getSkillRegistryRevision(testOwnerId, proposal.id);
    expect(metadata).toMatchObject({ boundary: { metadataOnly: true, executable: false } });
    expect(metadata).not.toHaveProperty("instructionContent");
  });

  it("keeps versions immutable, rolls back to a prior known-good revision, and disables the active skill without deleting history", async () => {
    const testOwnerId = await freshOwner("rollback-owner");
    const entry = await accessibilityEntry();
    const first = await governance.createSkillCatalogProposal(testOwnerId, "ecc", entry.id);
    await governance.validateSkillCatalogProposal(testOwnerId, first.id, first.contentHash);
    await governance.approveSkillCatalogProposal(testOwnerId, first.id, first.contentHash);
    await governance.activateSkillCatalogProposal(testOwnerId, first.id, first.contentHash);

    const second = await governance.createSkillCatalogProposal(testOwnerId, "ecc", entry.id);
    expect(second).toMatchObject({ skillId: first.skillId, revision: "v2", previousRevision: "v1" });
    await governance.validateSkillCatalogProposal(testOwnerId, second.id, second.contentHash);
    await governance.approveSkillCatalogProposal(testOwnerId, second.id, second.contentHash);
    await governance.activateSkillCatalogProposal(testOwnerId, second.id, second.contentHash);
    expect((await db.listSkillRegistryRevisions(testOwnerId, first.skillId)).map(item => [item.revision, item.status]).sort((a, b) => a[0].localeCompare(b[0]))).toEqual([["v1", "monitored"], ["v2", "active"]]);

    await expect(governance.rollbackSkillTreeEntry(testOwnerId, first.skillId, "v2")).rejects.toThrow(/prior revision/);
    const rolledBack = await governance.rollbackSkillTreeEntry(testOwnerId, first.skillId, "v1");
    expect(rolledBack).toEqual({ fromRevision: "v2", activeRevision: "v1" });
    const disabled = await governance.disableSkillTreeEntry(testOwnerId, first.skillId);
    expect(disabled.status).toBe("disabled");
    expect(await db.listActiveSkillGuidance(testOwnerId)).toEqual([]);
    const events = await governance.skillTreeEvents(testOwnerId, first.skillId);
    expect(events.map(event => event.action)).toEqual(expect.arrayContaining(["proposed", "validated", "approved", "activated", "rollback", "disabled"]));
    expect((await db.listSkillRegistryRevisions(testOwnerId, first.skillId))).toHaveLength(2);
  });

  it("never activates public APIs or catalog overview entries as executable providers", async () => {
    const testOwnerId = await freshOwner("adapter-owner");
    const publicPage = await catalog.browseSkillCatalog({ source: "public", pageSize: 1 });
    const publicEntry = publicPage.entries[0];
    const proposal = await governance.createSkillCatalogProposal(testOwnerId, "public", publicEntry.id);
    await governance.validateSkillCatalogProposal(testOwnerId, proposal.id, proposal.contentHash);
    await governance.approveSkillCatalogProposal(testOwnerId, proposal.id, proposal.contentHash);
    await expect(governance.activateSkillCatalogProposal(testOwnerId, proposal.id, proposal.contentHash)).rejects.toThrow(/adapter-required/);

    const overview = snapshot.ECC_CATALOG_SNAPSHOT.find(item => item.activationMode === "catalog_only")!;
    await expect(governance.createSkillCatalogProposal(testOwnerId, "ecc", overview.id)).rejects.toThrow(/informational/);
  });
});
