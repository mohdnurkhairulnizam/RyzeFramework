import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-core-skills-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "core-skills-owner");

const db = await import("./db");
const core = await import("./coreSkills");
const governance = await import("./skillCatalogGovernance");
let ownerId = 0;

beforeAll(async () => {
  await db.getDb();
  await db.ensureLocalOwner();
  ownerId = (await db.getUserByOpenId("core-skills-owner"))!.id;
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("protected core skills registry", () => {
  it("registers every pinned core skill once as proposed metadata-only guidance and stays idempotent", async () => {
    const first = await core.registerCoreSkills(ownerId);
    expect(first.registered).toHaveLength(core.CORE_SKILL_DEFINITIONS.length);
    expect(first.created).toBe(core.CORE_SKILL_DEFINITIONS.length);
    expect(first.registered.every(item => item.outcome === "created" && item.status === "proposed" && item.revision === "v1")).toBe(true);

    const second = await core.registerCoreSkills(ownerId);
    expect(second.created).toBe(0);
    expect(second.unchanged).toBe(core.CORE_SKILL_DEFINITIONS.length);

    const rows = await db.listSkillRegistryRevisions(ownerId);
    const coreRows = rows.filter(row => row.tier === "core");
    expect(coreRows).toHaveLength(core.CORE_SKILL_DEFINITIONS.length);
    expect(coreRows.every(row => row.status === "proposed" && row.validationStatus === "not-run" && row.ownerApproval === null && row.activationMode === "declarative")).toBe(true);
    expect(coreRows.every(row => JSON.stringify(row.permissions) === JSON.stringify(["L0_READ"]))).toBe(true);
    expect(coreRows.every(row => row.inputContract.origin === "core-registry")).toBe(true);
    // Registration alone must not activate guidance.
    expect(await db.listActiveSkillGuidance(ownerId)).toHaveLength(0);
  });

  it("lists pinned definitions with their registration state and expected content hash", async () => {
    const listed = await core.listCoreSkills(ownerId);
    expect(listed).toHaveLength(core.CORE_SKILL_DEFINITIONS.length);
    for (const item of listed) {
      expect(item.registered).toBe(true);
      expect(item.latestRevision).toMatchObject({ revision: "v1", status: "proposed", validationStatus: "not-run", contentHash: item.expectedContentHash });
    }
  });

  it("requires exact content hash and owner approval before core guidance becomes active", async () => {
    const listed = await core.listCoreSkills(ownerId);
    const target = listed.find(item => item.skillId === "core-capability-inspection")!;
    const revisionId = target.latestRevision!.revisionId;
    const review = await core.reviewCoreSkillRevision(ownerId, revisionId);
    expect(review.instructionContent).toContain(core.CORE_SKILL_BOUNDARY);
    expect(createHash("sha256").update(review.instructionContent, "utf8").digest("hex")).toBe(target.expectedContentHash);

    const wrongHash = "f".repeat(64);
    await expect(core.validateCoreSkillRevision(ownerId, revisionId, wrongHash)).rejects.toThrow("exact proposed revision");
    await expect(core.activateCoreSkillRevision(ownerId, revisionId, target.expectedContentHash)).rejects.toThrow("approved declarative revision");
    const validated = await core.validateCoreSkillRevision(ownerId, revisionId, target.expectedContentHash);
    expect(validated).toMatchObject({ status: "validated", validationStatus: "passed" });
    await expect(core.approveCoreSkillRevision(ownerId, revisionId, wrongHash)).rejects.toThrow("exact validated revision");
    const approved = await core.approveCoreSkillRevision(ownerId, revisionId, target.expectedContentHash);
    expect(approved.status).toBe("approved");
    expect(approved.ownerApproval?.id).toMatch(/^skill_approval_/);
    const active = await core.activateCoreSkillRevision(ownerId, revisionId, target.expectedContentHash);
    expect(active.status).toBe("active");
    const guidance = await db.listActiveSkillGuidance(ownerId);
    expect(guidance.find(item => item.skillId === "core-capability-inspection")).toMatchObject({ contentHash: target.expectedContentHash });
  });

  it("keeps core skill IDs reserved from catalog and capability-gap creation paths", async () => {
    await expect(governance.createSkillCatalogProposal(ownerId, "ecc", "ecc:skills:skills/accessibility/skill.md")).resolves.toMatchObject({ tier: "evolving" });
    const listed = await core.listCoreSkills(ownerId);
    const target = listed.find(item => item.skillId === "core-backup-verification")!;
    await expect(core.reviewCoreSkillRevision(ownerId, "skill_rev_missing000000000")).rejects.toThrow("not found");
    expect(target.registered).toBe(true);
    const shadowContent = "Shadow guidance text for a core skill id.";
    await expect(db.createSkillRegistryRevision(ownerId, {
      skillId: "core-backup-verification", name: "Shadow", description: "Attempt to shadow a core skill id.",
      sourceCatalog: "ecc", sourceItemId: "ecc:fake", sourceVersion: "v1", sourceHash: "a".repeat(64),
      activationMode: "declarative", instructionContent: shadowContent,
      contentHash: createHash("sha256").update(shadowContent, "utf8").digest("hex"),
      permissions: ["L0_READ"], dependencies: [], inputContract: {}, outputContract: {},
    })).rejects.toThrow("reserved for a protected core skill");

    const catalogProposals = (await db.listSkillRegistryRevisions(ownerId)).filter(row => row.sourceCatalog === "ecc");
    expect(catalogProposals.length).toBe(1);
    await expect(core.reviewCoreSkillRevision(ownerId, catalogProposals[0]!.id)).rejects.toThrow("Core skill revision was not found");
    await expect(core.validateCoreSkillRevision(ownerId, catalogProposals[0]!.id, catalogProposals[0]!.contentHash)).rejects.toThrow("Core skill revision was not found");
  });

  it("keeps core skills owner-scoped and supports definition updates, rollback, and disable", async () => {
    await db.upsertUser({ openId: "core-skills-other", name: "other", loginMethod: "local-password", role: "user" });
    const other = (await db.getUserByOpenId("core-skills-other"))!;
    const listed = await core.listCoreSkills(ownerId);
    const target = listed.find(item => item.skillId === "core-owner-notification")!;
    expect((await core.listCoreSkills(other.id)).every(item => !item.registered)).toBe(true);
    await expect(core.reviewCoreSkillRevision(other.id, target.latestRevision!.revisionId)).rejects.toThrow("not found");

    // Bring v1 to active, then register a changed definition to create v2.
    await core.validateCoreSkillRevision(ownerId, target.latestRevision!.revisionId, target.expectedContentHash);
    await core.approveCoreSkillRevision(ownerId, target.latestRevision!.revisionId, target.expectedContentHash);
    await core.activateCoreSkillRevision(ownerId, target.latestRevision!.revisionId, target.expectedContentHash);

    const updatedDefinitions = core.CORE_SKILL_DEFINITIONS.map(definition => definition.skillId === "core-owner-notification"
      ? { ...definition, guidance: `${definition.guidance} Mention the delivery timestamp when it is known.` }
      : definition);
    const updated = await core.registerCoreSkills(ownerId, updatedDefinitions);
    expect(updated.created).toBe(1);
    const v2 = updated.registered.find(item => item.skillId === "core-owner-notification")!;
    expect(v2).toMatchObject({ revision: "v2", status: "proposed", outcome: "created" });
    const v2Review = await core.reviewCoreSkillRevision(ownerId, v2.revisionId);
    await core.validateCoreSkillRevision(ownerId, v2.revisionId, v2Review.contentHash);
    await core.approveCoreSkillRevision(ownerId, v2.revisionId, v2Review.contentHash);
    await core.activateCoreSkillRevision(ownerId, v2.revisionId, v2Review.contentHash);
    expect((await db.getSkillRegistryRevision(ownerId, target.latestRevision!.revisionId))?.status).toBe("monitored");

    const rolledBack = await core.rollbackCoreSkill(ownerId, "core-owner-notification", "v1");
    expect(rolledBack).toEqual({ fromRevision: "v2", activeRevision: "v1" });
    const disabled = await core.disableCoreSkill(ownerId, "core-owner-notification");
    expect(disabled.status).toBe("disabled");
    await expect(core.disableCoreSkill(ownerId, "catalog-ecc-anything")).rejects.toThrow("not a registered core skill");
    await expect(core.rollbackCoreSkill(ownerId, "catalog-ecc-anything", "v1")).rejects.toThrow("not a registered core skill");
  });
});
