import { describe, expect, it } from "vitest";
import {
  browserVerificationHandoff,
  continuationInputDigest,
  isContinuationExpired,
  isOwnerResumeSignal,
  validateContinuationText,
} from "./ownerContinuation";

describe("durable owner continuation", () => {
  it("accepts bounded browser checkpoints and rejects credential-bearing state", () => {
    const handoff = browserVerificationHandoff({
      checkpoint: "github-browser-consent",
      ownerPrompt: "Open the authorized GitHub browser flow and complete the owner verification.",
    });
    expect(handoff.kind).toBe("browser_verification");
    expect(handoff.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(() => validateContinuationText("store the API key here", "checkpoint")).toThrow(/credentials/);
    expect(() => validateContinuationText("captcha answer: 1234", "ownerPrompt")).toThrow(/credentials/);
  });

  it("recognizes only short owner resume confirmations", () => {
    expect(isOwnerResumeSignal("verification complete")).toBe(true);
    expect(isOwnerResumeSignal("Done.")).toBe(true);
    expect(isOwnerResumeSignal("continue")).toBe(true);
    expect(isOwnerResumeSignal("please send me the password")).toBe(false);
    expect(isOwnerResumeSignal("verification complete and merge main")).toBe(false);
  });

  it("treats expiry as closed at the exact boundary", () => {
    const expiry = new Date("2026-12-06T14:00:00.000Z");
    expect(isContinuationExpired(expiry, expiry.getTime() - 1)).toBe(false);
    expect(isContinuationExpired(expiry, expiry.getTime())).toBe(true);
  });

  it("uses a stable digest without retaining the resume text", () => {
    expect(continuationInputDigest("owner-resume-confirmation-v1")).toHaveLength(64);
    expect(continuationInputDigest("owner-resume-confirmation-v1")).toBe(continuationInputDigest("owner-resume-confirmation-v1"));
  });
});
