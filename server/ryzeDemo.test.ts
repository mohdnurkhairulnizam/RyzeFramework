import { describe, expect, it } from "vitest";
import { boundedDemoAttempts, determineDemoAction, makeGeneratedNote, memoryQuery } from "./ryzeDemo";

const smokeTestPrompt = `Create a new directory: %TEMP%\\Ryze-Test-002.
Inside it, create a new text file named: ryze-live-test-002.txt and verify its contents exactly.
\`\`\`text
RYZE LIVE SMOKE TEST 002
Revision: 20d3279
Task: Standalone task execution
File creation: SUCCESS
Telegram delivery: PENDING
\`\`\``;

describe("safe Ryze → Nerd demo action routing", () => {
  it("routes supported memory and document actions", () => {
    expect(determineDemoAction("remember that the dashboard is dark")).toBe("remember");
    expect(determineDemoAction("recall dashboard preferences")).toBe("recall");
    expect(determineDemoAction("inspect uploaded document")).toBe("inspect_upload");
    expect(determineDemoAction("create an image of a cat")).toBe("create_image");
    expect(determineDemoAction("create a realistic cat image playing in the cat cafe with his friends")).toBe("create_image");
    expect(determineDemoAction("an image showing three cats playing in a cafe")).toBe("create_image");
    expect(determineDemoAction("create a briefing note")).toBe("generate_note");
    expect(determineDemoAction("Create a Markdown file and send it through Telegram")).toBe("generate_note");
    expect(determineDemoAction(smokeTestPrompt)).toBe("create_temp_text_file");
  });

  it("routes explicit owner requests to governed chat instead of pre-blocking by keywords", () => {
    expect(determineDemoAction("run a bash shell command")).toBe("safe_analysis");
    expect(determineDemoAction("send email to a client")).toBe("safe_analysis");
    expect(determineDemoAction("save my API key")).toBe("safe_analysis");
    expect(determineDemoAction("create a Facebook account and check Gmail for its confirmation email")).toBe("safe_analysis");
  });

  it("generates a portable, deterministic note", () => {
    const note = makeGeneratedNote("Create a sandbox note", "task_123");
    expect(note).toContain("task_123");
    expect(note).toContain("No external model");
    expect(memoryQuery("recall testing choices")).toBe("testing choices");
  });

  it("models bounded recoverable retries without exceeding the configured attempt limit", () => {
    const retries = boundedDemoAttempts("retry_demo", 3);
    expect(retries).toHaveLength(2);
    expect(retries[0]).toMatchObject({ attempt: 1, outcome: "recoverable" });
    expect(retries[1]).toMatchObject({ attempt: 2, outcome: "success" });
    expect(boundedDemoAttempts("retry_demo", 1)).toHaveLength(1);
    expect(boundedDemoAttempts("remember", 3)).toEqual([{ attempt: 1, outcome: "success", message: "Allowlisted step completed on the first attempt." }]);
  });
});
