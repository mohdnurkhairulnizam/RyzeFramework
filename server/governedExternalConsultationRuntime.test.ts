import { describe, expect, it } from "vitest";
import { createConsultationContract, validateConsultantResult } from "./governedExternalConsultation";
import { independentlyVerify } from "./governedExternalConsultationRuntime";

function contract() {
  return createConsultationContract({ consultationId: "consultation_verify_1", ownerScope: "owner:1", parentTaskId: "task_verify_1", goal: "Assess the bounded verification approach", allowedConsultants: ["approved-provider"] });
}

describe("independent external consultation verifier", () => {
  it("rejects prose without structured claim, disagreement, and test/source evidence", async () => {
    const current = contract();
    const result = validateConsultantResult(current, { ownerScope: current.ownerScope, parentTaskId: current.parentTaskId, consultantId: "approved-provider", goalDigest: current.goalDigest, answer: "Use a staged migration.", limitations: ["Synthetic limitation."], sources: [] });
    await expect(independentlyVerify({ contract: current, result, round: 1 })).resolves.toMatchObject({ accepted: false });
  });

  it("accepts structured claims, disagreements, and test/source/CI evidence", async () => {
    const current = contract();
    const result = validateConsultantResult(current, {
      ownerScope: current.ownerScope, parentTaskId: current.parentTaskId, consultantId: "approved-provider", goalDigest: current.goalDigest,
      answer: "Use a staged migration.", claims: ["Rollback scope is bounded."], disagreements: ["Production latency remains unverified."], limitations: ["Synthetic evidence only."],
      evidence: [
        { kind: "claim", summary: "Rollback scope is bounded." },
        { kind: "test", summary: "Migration tests passed.", locator: "https://ci.example/run/1" },
        { kind: "ci", summary: "CI run was green.", locator: "https://ci.example/run/1" },
        { kind: "source", summary: "Design note.", locator: "https://example.com/design" },
      ],
      sources: [{ title: "Design note", locator: "https://example.com/design", retrievedAt: "2026-12-16T00:00:00Z" }],
    });
    await expect(independentlyVerify({ contract: current, result, round: 1 })).resolves.toMatchObject({ accepted: true });
  });
});
