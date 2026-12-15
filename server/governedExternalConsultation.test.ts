import { describe, expect, it } from "vitest";
import { createConsultationContract, validateConsultantResult } from "./governedExternalConsultation";

describe("governed WS7 adviser consultation", () => {
  const base = {
    consultationId: "consultation_1234",
    ownerScope: "owner:73",
    parentTaskId: "task_parent_1234",
    goal: "Compare two bounded implementation approaches.",
    allowedConsultants: ["research-adviser"],
  };

  it("creates an immutable read-only contract with no approval or promotion powers", () => {
    const contract = createConsultationContract(base);
    expect(contract).toMatchObject({ version: "ws7-adviser-contract-v1", permissions: ["L0_READ"], externalSideEffects: false, mayExecute: false, mayApprove: false, mayPromote: false });
    expect(contract.goalDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("accepts only an owner-bound, goal-bound allowlisted result with provenance", () => {
    const contract = createConsultationContract(base);
    const result = validateConsultantResult(contract, {
      ownerScope: base.ownerScope,
      parentTaskId: base.parentTaskId,
      consultantId: "research-adviser",
      goalDigest: contract.goalDigest,
      answer: "Approach A is safer within the stated scope.",
      limitations: ["Adviser output is non-authoritative."],
      sources: [{ title: "Design note", locator: "owner-file://design-note", retrievedAt: new Date().toISOString() }],
    });
    expect(result).toMatchObject({ consultantId: "research-adviser", externalSideEffects: false });
    expect(result.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects foreign owners, stale goals, and unallowlisted consultants", () => {
    const contract = createConsultationContract(base);
    const input = { ownerScope: base.ownerScope, parentTaskId: base.parentTaskId, consultantId: "research-adviser", goalDigest: contract.goalDigest, answer: "bounded", limitations: [] };
    expect(() => validateConsultantResult(contract, { ...input, ownerScope: "owner:74" })).toThrow(/binding/);
    expect(() => validateConsultantResult(contract, { ...input, goalDigest: "0".repeat(64) })).toThrow(/digest/);
    expect(() => validateConsultantResult(contract, { ...input, consultantId: "executor" })).toThrow(/allowlisted/);
  });
});
