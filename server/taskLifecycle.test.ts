import { describe, expect, it } from "vitest";
import { isIncompleteModelResponse, responseEvidence, taskEvidence } from "./taskLifecycle";

describe("durable task lifecycle outcome semantics", () => {
  it("does not treat a progress-only model reply as completion evidence", () => {
    expect(isIncompleteModelResponse("Let me check my actual runtime state.")).toBe(true);
    expect(responseEvidence("Let me check", "opencode-model").verified).toBe(false);
  });

  it("requires structured evidence for a completed objective", () => {
    const evidence = taskEvidence("Fresh structured capability inspection delivered.", "capability-inspection");
    expect(evidence.kind).toBe("task");
    expect(evidence.verified).toBe(true);
    expect(evidence.source).toBe("capability-inspection");
  });
});
