import { describe, expect, it } from "vitest";
import { GROUP_LISTENING_MAX_MINUTES, GROUP_LISTENING_PROMPT, parseGroupListeningDuration } from "./groupListening";

describe("group listening duration parser", () => {
  it("accepts the standard choices and explicit custom minutes", () => {
    expect(parseGroupListeningDuration("5min")).toBe(5);
    expect(parseGroupListeningDuration("15 min")).toBe(15);
    expect(parseGroupListeningDuration("30minutes")).toBe(30);
    expect(parseGroupListeningDuration("45min")).toBe(45);
    expect(parseGroupListeningDuration("60min")).toBe(60);
  });

  it("rejects ambiguous, zero, negative, fractional, and excessive durations", () => {
    expect(parseGroupListeningDuration("custom")).toBeNull();
    expect(parseGroupListeningDuration("5")).toBeNull();
    expect(parseGroupListeningDuration("0min")).toBeNull();
    expect(parseGroupListeningDuration("-5min")).toBeNull();
    expect(parseGroupListeningDuration("1.5min")).toBeNull();
    expect(parseGroupListeningDuration(`${GROUP_LISTENING_MAX_MINUTES + 1}min`)).toBeNull();
  });

  it("states the exact activation choices", () => {
    expect(GROUP_LISTENING_PROMPT).toContain("5min");
    expect(GROUP_LISTENING_PROMPT).toContain("15min");
    expect(GROUP_LISTENING_PROMPT).toContain("30min");
    expect(GROUP_LISTENING_PROMPT).toContain("45min");
  });
});
