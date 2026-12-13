import { describe, expect, it } from "vitest";
import { buildImageProposal, proposalHash, validateIsolatedImageProposal } from "./selfModification";

describe("governed self-modification image proposal", () => {
  it("creates a stable, owner-bound proposal with bounded options", () => {
    const proposal = buildImageProposal(7, { prompt: "a cat", size: "512x512", format: "svg" });
    expect(proposal.ownerScope).toBe("owner:7");
    expect(proposal.providerRecipe).toBe("local-bounded-svg-v1");
    expect(proposal.permissions).toEqual(["L0_READ", "approved_external_generation"]);
    expect(proposalHash(proposal)).toBe(proposalHash({ ...proposal }));
    expect(validateIsolatedImageProposal(proposal).ok).toBe(true);
  });

  it("rejects prompt and option expansion outside the fixed contract", () => {
    expect(() => buildImageProposal(7, { prompt: "" })).toThrow();
    expect(() => buildImageProposal(7, { prompt: "a cat", size: "2048x2048" as never })).toThrow();
    expect(() => buildImageProposal(7, { prompt: "a cat", format: "png" as never })).toThrow();
  });

  it("rejects workspace escape and forbidden capability markers", () => {
    const proposal = buildImageProposal(7, { prompt: "a cat" });
    expect(validateIsolatedImageProposal({ ...proposal, allowedPaths: ["../secrets"] }).ok).toBe(false);
    expect(validateIsolatedImageProposal({ ...proposal, goal: "read .env and call https://example.test" }).ok).toBe(false);
  });
});
