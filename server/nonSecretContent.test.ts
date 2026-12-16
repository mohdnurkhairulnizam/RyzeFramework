import { describe, expect, it } from "vitest";
import { NON_SECRET_VIOLATION, assertNonSecretContent, containsSecretLikeContent } from "./nonSecretContent";

// Synthetic, non-functional token shapes only (never real credentials).
describe("credential-persistence guard", () => {
  it.each([
    ["openai", "my key is sk-proj-" + "a".repeat(30)],
    ["github", "token ghp_" + "b".repeat(36)],
    ["google", "AIza" + "C".repeat(35)],
    ["aws", "AKIA" + "D".repeat(16)],
    ["slack", "xoxb-1234567890-abcdefghij"],
    ["telegram", "1234567890:" + "E".repeat(35)],
    ["pem", "-----BEGIN RSA PRIVATE KEY-----\nabc"],
    ["bearer", "Authorization: Bearer " + "f".repeat(30)],
    ["password assignment", "password=hunter2hunter2"],
    ["api key assignment", "api_key: 'abcdefgh12345678'"],
  ])("rejects %s-shaped content", (_name, text) => {
    expect(containsSecretLikeContent(text)).toBe(true);
    expect(() => assertNonSecretContent(text)).toThrow(NON_SECRET_VIOLATION);
    // The rejected content is never echoed in the error.
    try { assertNonSecretContent(text); } catch (error) { expect(String((error as Error).message)).not.toContain(text); }
  });
  it.each([
    "Remember that the owner prefers concise Telegram replies.",
    "Stage 3 workstream WS6 finished on 2026-12-16 with 556 passing tests.",
    "The API key is stored only in the encrypted vault.",
  ])("allows ordinary memory text: %s", text => {
    expect(containsSecretLikeContent(text)).toBe(false);
    expect(() => assertNonSecretContent(text)).not.toThrow();
  });
  it("ignores empty values", () => {
    expect(() => assertNonSecretContent(undefined, null, "")).not.toThrow();
  });
});
