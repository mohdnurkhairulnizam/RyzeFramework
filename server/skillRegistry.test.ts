import { describe, expect, it } from "vitest";
import {
  assertImmutableApprovedFields,
  assertSkillStatusTransition,
  assertValidRollbackPointer,
  canTransitionSkillStatus,
  redactSkillRegistryRevision,
  validateSkillRegistryRevision,
  type SkillRegistryRevision,
} from "./skillRegistry";

const baseRevision = (): SkillRegistryRevision => ({
  id: "registry_demo_1",
  userId: 1,
  ownerScope: "owner:1",
  skillId: "memory-inspection",
  name: "Memory Inspection",
  tier: "evolving",
  revision: "1",
  status: "proposed",
  description: "Read-only metadata inspection fixture.",
  permissions: ["L0_READ"],
  dependencies: ["ryze-core@1"],
  inputContract: { type: "object" },
  outputContract: { type: "object" },
  contentHash: "a".repeat(64),
  previousRevision: null,
  validationStatus: "not-run",
  validationEvidence: null,
  ownerApprovalId: null,
  ownerApprovalAt: null,
  createdAt: new Date("2026-11-29T00:00:00Z"),
  updatedAt: new Date("2026-11-29T00:00:00Z"),
});

describe("WP-1 protected skill registry validators", () => {
  it("accepts a fixture through validated without activating or executing it", () => {
    const fixture = { ...baseRevision(), status: "validated" as const, validationStatus: "passed" as const, validationEvidence: "fixture:wp1:validated" };
    expect(validateSkillRegistryRevision(fixture)).toEqual({ valid: true, issues: [] });
    expect(canTransitionSkillStatus("isolated", "validated")).toBe(true);
    expect(canTransitionSkillStatus("validated", "active")).toBe(false);
  });

  it("rejects active records without exact approval and passed validation", () => {
    const result = validateSkillRegistryRevision({ ...baseRevision(), status: "active" });
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(expect.arrayContaining([
      "active or monitored revisions require passed validation.",
      "active or monitored revisions require exact owner approval.",
    ]));
  });

  it("rejects invalid lifecycle transitions", () => {
    expect(() => assertSkillStatusTransition("proposed", "active")).toThrow("not permitted");
    expect(() => assertSkillStatusTransition("validated", "active")).toThrow("not permitted");
    expect(() => assertSkillStatusTransition("retired", "proposed")).toThrow("not permitted");
  });

  it("rejects approved-field mutation", () => {
    const approved = { ...baseRevision(), status: "approved" as const, validationStatus: "passed" as const, ownerApprovalId: "approval_1", ownerApprovalAt: new Date() };
    expect(() => assertImmutableApprovedFields(approved, { ...approved, contentHash: "b".repeat(64) })).toThrow("contentHash is immutable");
    expect(() => assertImmutableApprovedFields(approved, { ...approved, permissions: ["L1_LOCAL_WRITE"] })).toThrow("permissions is immutable");
  });

  it("accepts only a same-owner, same-skill, known-good prior rollback target", () => {
    const current = { ...baseRevision(), revision: "2" as const };
    const target = { ...baseRevision(), status: "monitored" as const, validationStatus: "passed" as const, ownerApprovalId: "approval_1", ownerApprovalAt: new Date() };
    expect(() => assertValidRollbackPointer(current, target)).not.toThrow();
    expect(() => assertValidRollbackPointer(current, { ...target, userId: 2 })).toThrow("same owner");
    expect(() => assertValidRollbackPointer(current, { ...target, skillId: "other-skill" })).toThrow("same owner");
    expect(() => assertValidRollbackPointer(current, { ...target, status: "validated" })).toThrow("known-good");
  });

  it("redacts owner identity and preserves metadata-only boundary labels", () => {
    const redacted = redactSkillRegistryRevision({ ...baseRevision(), validationEvidence: "fixture:wp1:validated" });
    expect(redacted).not.toHaveProperty("userId");
    expect(redacted).not.toHaveProperty("content");
    expect(redacted.boundary).toEqual({ metadataOnly: true, executable: false, promotionEnabled: false });
  });

  it("rejects and redacts nested secrets and executable payload fields", () => {
    const unsafe = {
      ...baseRevision(),
      inputContract: { properties: { token: { type: "string" } }, nested: { command: "node private.js" } },
      outputContract: { properties: { result: { type: "string" } }, secret: "do-not-export" },
    };
    const result = validateSkillRegistryRevision(unsafe);
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(expect.arrayContaining([
      "inputContract must be bounded metadata without forbidden payload fields.",
      "outputContract must be bounded metadata without forbidden payload fields.",
    ]));
    const redacted = redactSkillRegistryRevision(unsafe);
    const serialized = JSON.stringify(redacted);
    expect(serialized).not.toContain("private.js");
    expect(serialized).not.toContain("do-not-export");
    expect(serialized).not.toContain("token");
    expect(serialized).not.toContain("command");
  });
});
