import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { mkdtempSync, rmSync } from "node:fs";
import { nanoid } from "nanoid";
import os from "node:os";
import path from "node:path";
import { ryzeSkillRegistryEvents, ryzeSkillRegistryRevisions } from "../drizzle/schema";

const dataRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-stage3-skill-transactions-"));
vi.stubEnv("RYZE_DATA_DIR", dataRoot);
vi.stubEnv("RYZE_LOCAL_OWNER_OPEN_ID", "stage3-skill-transactions-owner");

const db = await import("./db");
const registry = await import("./skillRegistry");
let ownerSequence = 0;

beforeAll(async () => {
  await db.ensureLocalOwner();
  expect(db.getSqlite().pragma("foreign_keys", { simple: true })).toBe(1);
});

afterAll(async () => {
  await db.closeDb();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

async function freshOwner() {
  ownerSequence += 1;
  const openId = `stage3-skill-owner-${ownerSequence}-${nanoid(10)}`;
  await db.upsertUser({ openId, name: "Registry test owner", loginMethod: "local-password", role: "user" });
  return (await db.getUserByOpenId(openId))!.id;
}

function sha256(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function createRevision(userId: number, skillSuffix: string, revisionSuffix = skillSuffix, input: { activationMode?: "declarative" | "adapter_required"; permissions?: string[] } = {}) {
  const instructionContent = `Read only registry guidance for ${revisionSuffix}. Never change permissions or execute tools.`;
  return db.createSkillRegistryRevision(userId, {
    skillId: `stage3-test-${skillSuffix}`.toLowerCase().replaceAll("_", "-"),
    name: `Stage 3 ${revisionSuffix}`,
    description: "Synthetic registry transaction regression guidance.",
    sourceCatalog: "ecc", sourceItemId: `synthetic:${revisionSuffix}`, sourceVersion: "v1", sourceHash: sha256(revisionSuffix),
    activationMode: input.activationMode ?? "declarative", instructionContent, contentHash: sha256(instructionContent),
    permissions: input.permissions ?? ["L0_READ"], dependencies: [],
    inputContract: { origin: "synthetic-transaction-test" }, outputContract: { effects: "none" },
  });
}

async function createValidated(userId: number, skillSuffix: string, revisionSuffix = skillSuffix) {
  const draft = await createRevision(userId, skillSuffix, revisionSuffix);
  const validated = await db.validateStoredSkillRegistryRevision(userId, draft.id, draft.contentHash);
  return { draft, validated };
}

async function createApproved(userId: number, skillSuffix: string, revisionSuffix = skillSuffix, input: { activationMode?: "declarative" | "adapter_required"; permissions?: string[] } = {}) {
  const draft = await createRevision(userId, skillSuffix, revisionSuffix, input);
  const validated = await db.validateStoredSkillRegistryRevision(userId, draft.id, draft.contentHash);
  const approved = await db.approveSkillRegistryRevision(userId, draft.id, draft.contentHash);
  return { draft, validated, approved };
}

async function createActive(userId: number, skillSuffix: string, revisionSuffix = skillSuffix) {
  const fixture = await createApproved(userId, skillSuffix, revisionSuffix);
  const active = await db.activateSkillRegistryRevision(userId, fixture.draft.id, fixture.draft.contentHash);
  return { ...fixture, active };
}

function rawRows(userId: number) {
  return db.getSqlite().prepare("SELECT * FROM ryze_skill_registry_revisions WHERE userId = ? AND ownerScope = ? ORDER BY skillId, revision")
    .all(userId, `owner:${userId}`);
}

async function eventActions(userId: number, skillId: string) {
  return (await db.listSkillRegistryEvents(userId, skillId)).map(event => event.action);
}

async function withTrigger(name: string, sql: string, action: () => Promise<void>) {
  const sqlite = db.getSqlite();
  sqlite.exec(sql);
  expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name)).toEqual({ name });
  try {
    await action();
  } finally {
    sqlite.exec(`DROP TRIGGER IF EXISTS ${name}`);
  }
}

describe("Stage 3 atomic declarative registry transactions", () => {
  it("allows one concurrent validator, approver, activator, and disabler with one audit event per success", async () => {
    const ownerId = await freshOwner();
    const draft = await createRevision(ownerId, "concurrent");
    const validation = await Promise.allSettled([
      db.validateStoredSkillRegistryRevision(ownerId, draft.id, draft.contentHash),
      db.validateStoredSkillRegistryRevision(ownerId, draft.id, draft.contentHash),
    ]);
    expect(validation.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(validation.filter(result => result.status === "rejected")).toHaveLength(1);
    const approval = await Promise.allSettled([
      db.approveSkillRegistryRevision(ownerId, draft.id, draft.contentHash),
      db.approveSkillRegistryRevision(ownerId, draft.id, draft.contentHash),
    ]);
    expect(approval.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(approval.filter(result => result.status === "rejected")).toHaveLength(1);
    const activation = await Promise.allSettled([
      db.activateSkillRegistryRevision(ownerId, draft.id, draft.contentHash),
      db.activateSkillRegistryRevision(ownerId, draft.id, draft.contentHash),
    ]);
    expect(activation.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(activation.filter(result => result.status === "rejected")).toHaveLength(1);
    const disabled = await Promise.allSettled([
      db.disableSkillRegistrySkill(ownerId, draft.skillId),
      db.disableSkillRegistrySkill(ownerId, draft.skillId),
    ]);
    expect(disabled.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(disabled.filter(result => result.status === "rejected")).toHaveLength(1);
    expect((await eventActions(ownerId, draft.skillId)).sort()).toEqual(["proposed", "validated", "approved", "activated", "disabled"].sort());
    expect(await db.listActiveSkillGuidance(ownerId)).toEqual([]);
    expect(rawRows(ownerId)).toHaveLength(1);
  });

  it("rejects every foreign-owner lifecycle operation without changing revisions or appending audit events", async () => {
    const ownerId = await freshOwner();
    const foreignOwnerId = await freshOwner();
    const draft = await createRevision(ownerId, "foreign-draft");
    const { draft: validated } = await createValidated(ownerId, "foreign-validated");
    const { draft: approved } = await createApproved(ownerId, "foreign-approved");
    const before = rawRows(ownerId);
    const actionsBefore = await eventActions(ownerId, draft.skillId);
    await expect(db.validateStoredSkillRegistryRevision(foreignOwnerId, draft.id, draft.contentHash)).rejects.toThrow("not owned");
    await expect(db.approveSkillRegistryRevision(foreignOwnerId, validated.id, validated.contentHash)).rejects.toThrow("not owned");
    await expect(db.activateSkillRegistryRevision(foreignOwnerId, approved.id, approved.contentHash)).rejects.toThrow("not owned");
    await expect(db.disableSkillRegistrySkill(foreignOwnerId, draft.skillId)).rejects.toThrow("No active owner-scoped skill");
    await expect(db.rollbackSkillRegistrySkill(foreignOwnerId, draft.skillId, "v1")).rejects.toThrow("No active owner-scoped revision");
    expect(rawRows(ownerId)).toEqual(before);
    expect(rawRows(foreignOwnerId)).toEqual([]);
    expect(await eventActions(ownerId, draft.skillId)).toEqual(actionsBefore);
    expect(await eventActions(foreignOwnerId, draft.skillId)).toEqual([]);
  });

  it("rejects mismatched expected hashes at validation, approval, and activation without side effects", async () => {
    const ownerId = await freshOwner();
    const draft = await createRevision(ownerId, "wrong-expected-draft");
    const { draft: validated } = await createValidated(ownerId, "wrong-expected-validated");
    const { draft: approved } = await createApproved(ownerId, "wrong-expected-approved");
    const before = rawRows(ownerId);
    const eventsBefore = db.getSqlite().prepare("SELECT count(*) AS count FROM ryze_skill_registry_events WHERE userId = ?").get(ownerId);
    const wrongHash = "0".repeat(64);
    await expect(db.validateStoredSkillRegistryRevision(ownerId, draft.id, wrongHash)).rejects.toThrow("exact proposed revision");
    await expect(db.approveSkillRegistryRevision(ownerId, validated.id, wrongHash)).rejects.toThrow("exact validated revision");
    await expect(db.activateSkillRegistryRevision(ownerId, approved.id, wrongHash)).rejects.toThrow("approved declarative revision");
    expect(rawRows(ownerId)).toEqual(before);
    expect(db.getSqlite().prepare("SELECT count(*) AS count FROM ryze_skill_registry_events WHERE userId = ?").get(ownerId)).toEqual(eventsBefore);
  });

  it("rejects stored-content tampering and illegal state transitions without auto-approval or audit writes", async () => {
    const ownerId = await freshOwner();
    const draft = await createRevision(ownerId, "tampered-draft");
    db.getSqlite().prepare("UPDATE ryze_skill_registry_revisions SET instructionContent = ? WHERE id = ? AND userId = ?")
      .run("Tampered guidance with no matching content digest.", draft.id, ownerId);
    await expect(db.validateStoredSkillRegistryRevision(ownerId, draft.id, draft.contentHash)).rejects.toThrow("bounded integrity");
    const { draft: validated } = await createValidated(ownerId, "tampered-validated");
    db.getSqlite().prepare("UPDATE ryze_skill_registry_revisions SET instructionContent = ? WHERE id = ? AND userId = ?")
      .run("Tampered guidance with no matching content digest.", validated.id, ownerId);
    await expect(db.approveSkillRegistryRevision(ownerId, validated.id, validated.contentHash)).rejects.toThrow("bounded integrity");
    const { draft: approved } = await createApproved(ownerId, "tampered-approved");
    db.getSqlite().prepare("UPDATE ryze_skill_registry_revisions SET instructionContent = ? WHERE id = ? AND userId = ?")
      .run("Tampered guidance with no matching content digest.", approved.id, ownerId);
    await expect(db.activateSkillRegistryRevision(ownerId, approved.id, approved.contentHash)).rejects.toThrow("bounded integrity");
    expect((await db.getSkillRegistryRevision(ownerId, validated.id))?.ownerApproval).toBeNull();
    expect((await eventActions(ownerId, approved.skillId)).sort()).toEqual(["proposed", "validated", "approved"].sort());
    const adapter = await createApproved(ownerId, "adapter-not-activatable", "adapter", { activationMode: "adapter_required", permissions: ["L2_EXTERNAL_SEND"] });
    await expect(db.activateSkillRegistryRevision(ownerId, adapter.draft.id, adapter.draft.contentHash)).rejects.toThrow("adapter-required");
    await expect(db.disableSkillRegistrySkill(ownerId, draft.skillId)).rejects.toThrow("No active owner-scoped skill");
    expect(await db.listActiveSkillGuidance(ownerId)).toEqual([]);
  });

  it("rolls back activation, disable, and rollback when their exact CAS update matches zero rows", async () => {
    const ownerId = await freshOwner();
    const first = await createActive(ownerId, "history", "v1");
    const second = await createApproved(ownerId, "history", "v2");
    await db.activateSkillRegistryRevision(ownerId, second.draft.id, second.draft.contentHash);
    const third = await createApproved(ownerId, "history", "v3");
    const actionsBefore = await eventActions(ownerId, first.draft.skillId);
    expect((await db.getSkillRegistryRevision(ownerId, first.draft.id))?.status).toBe("monitored");
    expect((await db.getSkillRegistryRevision(ownerId, second.draft.id))?.status).toBe("active");
    expect((await db.getSkillRegistryRevision(ownerId, third.draft.id))?.status).toBe("approved");
    const before = rawRows(ownerId);
    await withTrigger(`stage3_zero_activation_${ownerId}`, `CREATE TRIGGER stage3_zero_activation_${ownerId}
      BEFORE UPDATE ON ryze_skill_registry_revisions
      WHEN OLD.id = '${third.draft.id}' AND NEW.status = 'active'
      BEGIN SELECT RAISE(IGNORE); END;`, async () => {
      await expect(db.activateSkillRegistryRevision(ownerId, third.draft.id, third.draft.contentHash)).rejects.toThrow("Activation changed concurrently");
    });
    await withTrigger(`stage3_zero_disable_${ownerId}`, `CREATE TRIGGER stage3_zero_disable_${ownerId}
      BEFORE UPDATE ON ryze_skill_registry_revisions
      WHEN OLD.id = '${second.draft.id}' AND NEW.status = 'disabled'
      BEGIN SELECT RAISE(IGNORE); END;`, async () => {
      await expect(db.disableSkillRegistrySkill(ownerId, first.draft.skillId)).rejects.toThrow("Disable changed concurrently");
    });
    await withTrigger(`stage3_zero_rollback_${ownerId}`, `CREATE TRIGGER stage3_zero_rollback_${ownerId}
      BEFORE UPDATE ON ryze_skill_registry_revisions
      WHEN OLD.id = '${first.draft.id}' AND NEW.status = 'active'
      BEGIN SELECT RAISE(IGNORE); END;`, async () => {
      await expect(db.rollbackSkillRegistrySkill(ownerId, first.draft.skillId, "v1")).rejects.toThrow("rollback target changed concurrently");
    });
    expect(rawRows(ownerId)).toEqual(before);
    expect(await eventActions(ownerId, first.draft.skillId)).toEqual(actionsBefore);
    const target = await db.getSkillRegistryRevision(ownerId, first.draft.id);
    const current = await db.getSkillRegistryRevision(ownerId, second.draft.id);
    expect(target?.status).toBe("monitored");
    expect(current?.status).toBe("active");
    expect(target?.ownerApproval?.id).toBe(first.approved.ownerApproval?.id);
    expect(current?.ownerApproval?.id).toBe(second.approved.ownerApproval?.id);
    expect(target?.contentHash).toBe(first.draft.contentHash);
    expect(current?.contentHash).toBe(second.draft.contentHash);
  });

  it("rolls back the approval update and explicit owner approval when the subsequent audit insertion fails", async () => {
    const ownerId = await freshOwner();
    const { draft } = await createValidated(ownerId, "audit-approval");
    const beforeCount = await eventActions(ownerId, draft.skillId);
    const name = `stage3_approval_audit_${ownerId}`;
    await withTrigger(name, `CREATE TRIGGER ${name} BEFORE INSERT ON ryze_skill_registry_events
      BEGIN SELECT RAISE(ABORT, 'stage3 approval audit failure'); END;`, async () => {
      await expect(db.approveSkillRegistryRevision(ownerId, draft.id, draft.contentHash)).rejects.toThrow("stage3 approval audit failure");
    });
    expect((await db.getSkillRegistryRevision(ownerId, draft.id))?.status).toBe("validated");
    expect((await db.getSkillRegistryRevision(ownerId, draft.id))?.ownerApproval).toBeNull();
    expect(await eventActions(ownerId, draft.skillId)).toEqual(beforeCount);
  });

  it("rolls back both activation updates when the subsequent audit insertion fails", async () => {
    const ownerId = await freshOwner();
    const first = await createActive(ownerId, "audit-activation", "v1");
    const second = await createApproved(ownerId, "audit-activation", "v2");
    const before = rawRows(ownerId);
    const eventsBefore = await eventActions(ownerId, first.draft.skillId);
    const name = `stage3_activation_audit_${ownerId}`;
    await withTrigger(name, `CREATE TRIGGER ${name} BEFORE INSERT ON ryze_skill_registry_events
      BEGIN SELECT RAISE(ABORT, 'stage3 activation audit failure'); END;`, async () => {
      await expect(db.activateSkillRegistryRevision(ownerId, second.draft.id, second.draft.contentHash)).rejects.toThrow("stage3 activation audit failure");
    });
    expect(rawRows(ownerId)).toEqual(before);
    expect(await eventActions(ownerId, first.draft.skillId)).toEqual(eventsBefore);
  });

  it("rolls back the disabled status when the subsequent audit insertion fails", async () => {
    const ownerId = await freshOwner();
    const active = await createActive(ownerId, "audit-disable");
    const before = rawRows(ownerId);
    const eventsBefore = await eventActions(ownerId, active.draft.skillId);
    const name = `stage3_disable_audit_${ownerId}`;
    await withTrigger(name, `CREATE TRIGGER ${name} BEFORE INSERT ON ryze_skill_registry_events
      BEGIN SELECT RAISE(ABORT, 'stage3 disable audit failure'); END;`, async () => {
      await expect(db.disableSkillRegistrySkill(ownerId, active.draft.skillId)).rejects.toThrow("stage3 disable audit failure");
    });
    expect(rawRows(ownerId)).toEqual(before);
    expect(await eventActions(ownerId, active.draft.skillId)).toEqual(eventsBefore);
  });

  it("retains immutable approved revisions and audit history through rollback, then disables without deletion", async () => {
    const ownerId = await freshOwner();
    const first = await createActive(ownerId, "retained", "v1");
    const second = await createApproved(ownerId, "retained", "v2");
    await db.activateSkillRegistryRevision(ownerId, second.draft.id, second.draft.contentHash);
    const firstBefore = await db.getSkillRegistryRevision(ownerId, first.draft.id);
    const secondBefore = await db.getSkillRegistryRevision(ownerId, second.draft.id);
    const immutableBefore = rawRows(ownerId).map(row => {
      const { status, updatedAt, validationStatus, validationEvidence, ...immutable } = row as Record<string, unknown>;
      return immutable;
    });
    const name = `stage3_rollback_audit_${ownerId}`;
    await withTrigger(name, `CREATE TRIGGER ${name} BEFORE INSERT ON ryze_skill_registry_events
      BEGIN SELECT RAISE(ABORT, 'stage3 rollback audit failure'); END;`, async () => {
      await expect(db.rollbackSkillRegistrySkill(ownerId, first.draft.skillId, "v1")).rejects.toThrow("stage3 rollback audit failure");
    });
    expect((await db.getSkillRegistryRevision(ownerId, first.draft.id))?.status).toBe("monitored");
    expect((await db.getSkillRegistryRevision(ownerId, second.draft.id))?.status).toBe("active");
    expect(await db.rollbackSkillRegistrySkill(ownerId, first.draft.skillId, "v1")).toEqual({ fromRevision: "v2", activeRevision: "v1" });
    const firstAfter = await db.getSkillRegistryRevision(ownerId, first.draft.id);
    const secondAfter = await db.getSkillRegistryRevision(ownerId, second.draft.id);
    expect(firstAfter).toMatchObject({ status: "active", contentHash: firstBefore!.contentHash, ownerApproval: firstBefore!.ownerApproval });
    expect(secondAfter).toMatchObject({ status: "rolled_back", contentHash: secondBefore!.contentHash, ownerApproval: secondBefore!.ownerApproval });
    expect(await db.disableSkillRegistrySkill(ownerId, first.draft.skillId)).toMatchObject({ status: "disabled" });
    expect(rawRows(ownerId)).toHaveLength(2);
    const immutableAfter = rawRows(ownerId).map(row => {
      const { status, updatedAt, validationStatus, validationEvidence, ...immutable } = row as Record<string, unknown>;
      return immutable;
    });
    expect(immutableAfter).toEqual(immutableBefore);
    expect(await db.listActiveSkillGuidance(ownerId)).toEqual([]);
    expect((await eventActions(ownerId, first.draft.skillId)).sort()).toEqual([
      "proposed", "validated", "approved", "activated", "proposed", "validated", "approved", "activated", "rollback", "disabled",
    ].sort());
  });
});
