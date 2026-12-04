import { describe, expect, it } from "vitest";
import { canPromoteValidatedSkill, evaluateSkillMutationProposal } from "./stage3Governance";
import { loadVendedPublicApiCatalog, parsePublicApisMarkdown, searchPublicApiCatalog } from "./publicApiCatalog";
import { createWatchdog } from "./stage3Watchdog";

const proposal = {
  skillId: "catalog-review",
  revision: "v1.1",
  summary: "Improve catalog filtering for owner review",
  rationale: "Reduce duplicate discovery results without changing permissions.",
  changedBehavior: "Add deterministic category and HTTPS filters to the read-only catalog.",
  permissions: ["L0_READ"] as const,
  validationPlan: ["Run parser fixture tests", "Run TypeScript and integration checks"],
  rollbackRevision: "v1.0",
  ownerScope: "owner-1",
};

describe("Stage 3 governed implementation primitives", () => {
  it("accepts a bounded self-generated proposal but always requires approval", () => {
    const result = evaluateSkillMutationProposal(proposal);
    expect(result.allowed).toBe(true);
    expect(result.requiresOwnerApproval).toBe(true);
    expect(result.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects proposals that attempt to bypass safety or hide changes", () => {
    const result = evaluateSkillMutationProposal({ ...proposal, changedBehavior: "Disable logging and bypass approval." });
    expect(result.allowed).toBe(false);
    expect(result.issues).toContain("prohibited_intent");
  });

  it("requires validation, owner approval, and a rollback checkpoint for promotion", () => {
    expect(canPromoteValidatedSkill({ proposal, validationPassed: true, validationEvidence: "stage3.test:pass", ownerApprovalId: "approval-1", rollbackCheckpointAvailable: true }).allowed).toBe(true);
    expect(canPromoteValidatedSkill({ proposal, validationPassed: true, validationEvidence: "stage3.test:pass", rollbackCheckpointAvailable: true }).allowed).toBe(false);
  });

  it("normalizes and searches a public-apis table without enabling execution", () => {
    const entries = parsePublicApisMarkdown([
      "| Name | Description | Auth | HTTPS | CORS |",
      "| --- | --- | --- | --- | --- |",
      "| [Example](https://example.test/docs) | Example catalog row | apiKey | Yes | No |",
    ].join("\n"), "Testing");
    expect(entries[0]).toMatchObject({ name: "Example", auth: "apiKey", https: "Yes", cors: "No", status: "catalog-only" });
    expect(searchPublicApiCatalog(entries, "example")).toHaveLength(1);
  });

  it("loads the vendored public-apis snapshot as read-only catalog data", async () => {
    const entries = await loadVendedPublicApiCatalog("docs/vendor/public-apis/README.md");
    expect(entries.length).toBeGreaterThan(100);
    expect(entries.every(entry => entry.status === "catalog-only" && entry.documentationUrl.startsWith("https://"))).toBe(true);
  });

  it("bounds restarts and requires rollback after repeated failures", () => {
    const watchdog = createWatchdog({ maxRestarts: 2, cooldownMs: 1000, rollbackAfterFailures: 2 }, 0);
    watchdog.observeFailure(1000);
    expect(watchdog.authorizeRestart(2000)).toMatchObject({ allowed: true, restartNumber: 1 });
    watchdog.observeFailure(3000);
    expect(watchdog.authorizeRollback()).toMatchObject({ allowed: true });
    expect(watchdog.snapshot().state).toBe("halted");
  });
});
