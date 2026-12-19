import { describe, expect, it } from "vitest";
import { hasNaturalLanguageTimerIntent, parseNaturalLanguageTimer } from "./timerIntent";

describe("parseNaturalLanguageTimer", () => {
  const now = new Date("2026-12-15T08:00:00");

  it("parses a bounded delay", () => {
    const result = parseNaturalLanguageTimer("remind me in 60 seconds to reply exactly: TIMER_RESTART_OK", now);
    expect(result?.prompt).toBe("reply exactly: TIMER_RESTART_OK");
    expect(result?.dueAt.getTime()).toBe(now.getTime() + 60_000);
  });

  it.each([
    ["say hello after 1min", "say hello", "1min"],
    ["remind me to say hello in 1min", "say hello", "1min"],
    ["remind me in 1 minute to check the report", "check the report", "1 minute"],
  ])("parses reminder form %s", (phrase, prompt, delay) => {
    const result = parseNaturalLanguageTimer(phrase, now);
    expect(result?.prompt).toBe(prompt);
    expect(result?.when).toEqual({ after: delay });
    expect(result?.dueAt.getTime()).toBe(now.getTime() + 60_000);
  });

  it("schedules the requested generic reminder without sending it to the chat model", () => {
    const result = parseNaturalLanguageTimer("set reminder for me for 5min", now);
    expect(result?.prompt).toBe("This is your reminder.");
    expect(result?.when).toEqual({ after: "5min" });
    expect(result?.dueAt.getTime()).toBe(now.getTime() + 5 * 60_000);
  });

  it("parses an explicit absolute local time", () => {
    const result = parseNaturalLanguageTimer("remind me at 8:30am to check the worker", now);
    expect(result?.prompt).toBe("check the worker");
    expect(result?.when).toEqual({ at: "8:30am" });
  });

  it("parses tomorrow", () => {
    const result = parseNaturalLanguageTimer("remind me tomorrow at 5:30pm to review the report", now);
    expect(result?.dueAt.getDate()).toBe(now.getDate() + 1);
    expect(result?.dueAt.getHours()).toBe(17);
    expect(result?.dueAt.getMinutes()).toBe(30);
  });

  it("rejects ambiguous or unsafe forms", () => {
    expect(parseNaturalLanguageTimer("remind me later to do this", now)).toBeNull();
    expect(parseNaturalLanguageTimer("remind me in 60 seconds", now)).toBeNull();
    expect(parseNaturalLanguageTimer(`remind me in 1 minute to ${"x".repeat(5001)}`, now)).toBeNull();
    expect(parseNaturalLanguageTimer("remind me in 0 minutes to check this", now)).toBeNull();
    expect(parseNaturalLanguageTimer("remind me in 31 days to check this", now)).toBeNull();
  });

  it("flags clear unsupported reminder requests for clarification without hijacking ordinary chat", () => {
    expect(hasNaturalLanguageTimerIntent("remind me later to check this")).toBe(true);
    expect(hasNaturalLanguageTimerIntent("set a timer when I get home")).toBe(true);
    expect(hasNaturalLanguageTimerIntent("say hello after lunch")).toBe(false);
    expect(hasNaturalLanguageTimerIntent("Could you explain the timer API?")).toBe(false);
  });
});
