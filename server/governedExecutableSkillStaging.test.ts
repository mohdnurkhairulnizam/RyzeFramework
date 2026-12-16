import { describe, expect, it, vi } from "vitest";
import { stageExecutableSkill, type ExecutableSkillStageRequest } from "./governedExecutableSkillStaging";

const request: ExecutableSkillStageRequest = {
  ownerScope: "owner:1", skillId: "catalog-public-safe", revision: "1", contentHash: "a".repeat(64), requestedPermissions: ["L0_READ"], dependencies: [], sourceCatalog: "public", sourceItemId: "public:item", allowedPaths: ["README.md"],
};

describe("governed executable skill staging", () => {
  it("blocks evaluation when no independently verified OS sandbox is provisioned", async () => {
    const result = await stageExecutableSkill({ request });
    expect(result).toMatchObject({ status: "blocked", activation: "disabled" });
    expect(result.reason).toMatch(/sandbox/);
  });

  it("rejects permission widening before a sandbox evaluator is called", async () => {
    const evaluate = vi.fn();
    await expect(stageExecutableSkill({ request: { ...request, requestedPermissions: ["L1_LOCAL_WRITE"] }, sandbox: { mechanism: "broker", providerEgress: ["https://example.com"], descendantCoverage: "verified", filesystemIsolation: "verified", evaluate } })).rejects.toThrow(/cannot grant permissions/);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("evaluates only in the verified sandbox and never activates automatically", async () => {
    const result = await stageExecutableSkill({ request, sandbox: { mechanism: "broker", providerEgress: ["https://example.com"], descendantCoverage: "verified", filesystemIsolation: "verified", evaluate: async () => ({ passed: true, evidence: "synthetic sandbox evaluation passed" }) } });
    expect(result).toMatchObject({ status: "evaluated", activation: "disabled", execution: "sandboxed" });
  });
});
