import { describe, expect, it } from "vitest";
import { detectOwnerApproval, detectOwnerCorrection, detectOwnerRejection } from "./conversationalTeaching";

describe("conversational teaching intent detection", () => {
  it("detects an explicit owner correction", () => {
    const result = detectOwnerCorrection("The previous answer was wrong. Telegram was not the problem; the task was misunderstood.");
    expect(result?.type).toBe("safety_boundary_lesson");
    expect(result?.lesson).toContain("Telegram was not the problem");
  });

  it("classifies an explicit missing capability as a capability gap", () => {
    expect(detectOwnerCorrection("Correction: Ryze cannot select the correct artifact; this is a missing capability.")?.type).toBe("capability_gap");
  });

  it("does not classify an ordinary prompt as a correction", () => {
    expect(detectOwnerCorrection("Create a briefing note about the uploaded document.")).toBeNull();
  });

  it("recognizes only short explicit approval and rejection replies", () => {
    expect(detectOwnerApproval("yes")).toBe(true);
    expect(detectOwnerApproval("save this")).toBe(true);
    expect(detectOwnerApproval("yes, and also change Telegram")).toBe(false);
    expect(detectOwnerRejection("not now")).toBe(true);
    expect(detectOwnerRejection("no, keep working")).toBe(false);
  });
});
