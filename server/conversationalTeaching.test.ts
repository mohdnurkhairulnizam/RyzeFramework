import { describe, expect, it } from "vitest";
import { detectOwnerApproval, detectOwnerCorrection, detectOwnerRejection } from "./conversationalTeaching";

describe("conversational teaching intent detection", () => {
  it("detects an explicit owner correction at the start of a message", () => {
    const result = detectOwnerCorrection("The previous answer was wrong. Telegram was not the problem; the task was misunderstood.");
    expect(result?.type).toBe("safety_boundary_lesson");
    expect(result?.lesson).toContain("Telegram was not the problem");
  });

  it("detects a direct correction lead that identifies the previous answer", () => {
    const result = detectOwnerCorrection("Correction: your previous response was incorrect. The task was about the existing installation.");
    expect(result?.type).toBe("interpretation_error");
    expect(result?.lesson).toContain("Correction: your previous response was incorrect");
  });

  it("detects a conversational no-prefixed correction", () => {
    expect(detectOwnerCorrection("No, I was asking about my memory system, not previous files.")?.type).toBe("interpretation_error");
    expect(detectOwnerCorrection("You answered a different question than the one I asked.")?.type).toBe("interpretation_error");
  });

  it("classifies an explicit missing capability correction", () => {
    expect(detectOwnerCorrection("Correction: Ryze cannot select the correct artifact; this is a missing capability.")?.type).toBe("capability_gap");
  });

  it("does not classify an ordinary prompt as a correction", () => {
    expect(detectOwnerCorrection("Create a briefing note about the uploaded document.")).toBeNull();
  });

  it("does not classify a new task because it mentions corrections or denies being a correction", () => {
    const prompt = [
      "NEW TASK — RYZE POST-UPDATE SMOKE TEST 001",
      "This is a new, independent diagnostic request, not a correction or continuation of any previous task.",
      "Inspect the runtime, report the installed revision, and identify whether the correction classifier is working.",
      "Do not create files, modify configuration, change memory, or execute external actions.",
      "Return one complete report after the inspection is finished.",
    ].join("\n");
    expect(detectOwnerCorrection(prompt)).toBeNull();
  });

  it("does not classify a regression report that discusses the correction router", () => {
    const prompt = [
      "POST-UPDATE REGRESSION — INTENT CLASSIFICATION",
      "The new independent task was again classified as a correction to an old task.",
      "Please investigate why the correction classifier routes new tasks into the correction workflow.",
      "Fix the underlying classification and routing behaviour; do not create another memory lesson.",
    ].join("\n");
    expect(detectOwnerCorrection(prompt)).toBeNull();
  });

  it("does not classify correction language embedded after an operational lead", () => {
    expect(detectOwnerCorrection("Please investigate the correction classifier and report its actual routing decisions.")).toBeNull();
    expect(detectOwnerCorrection("Run a new test. The previous answer was wrong only in the quoted test fixture.")).toBeNull();
  });

  it("does not convert a long operational prompt into a memory lesson", () => {
    const prompt = "Correction: your previous response was incorrect.\n\n" + "Investigate the routing defect and report evidence. ".repeat(40);
    expect(prompt.length).toBeGreaterThan(1200);
    expect(detectOwnerCorrection(prompt)).toBeNull();
  });

  it("recognizes only short explicit approval and rejection replies", () => {
    expect(detectOwnerApproval("yes")).toBe(true);
    expect(detectOwnerApproval("save this")).toBe(true);
    expect(detectOwnerApproval("yes, and also change Telegram")).toBe(false);
    expect(detectOwnerRejection("not now")).toBe(true);
    expect(detectOwnerRejection("no, keep working")).toBe(false);
  });
});
