import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("./sandboxBoundary", async importOriginal => {
  const actual = await importOriginal<typeof import("./sandboxBoundary")>();
  return {
    ...actual,
    inspectSandboxBoundary: vi.fn(async () => ({ status: "blocked", provider: "none", mechanism: "test-no-provisioned-sandbox", providerEgress: "broker-required", childProcessCoverage: "not-verified", filesystemIsolation: "not-verified", reason: "No verified provider in controlled unavailable-sandbox test." })),
    getVerifiedSandboxProvider: vi.fn(async () => null),
  };
});
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";
import { ExecutableSkillStore } from "./governedExecutableSkillStore";
import { activateExecutableSkill, discoverExecutableSkills, describeExecutableSkillCapabilities, getExecutableSkillStatus, registerExecutableSkillTools, runActiveExecutableSkill, stageExecutableSkill } from "./governedExecutableSkills";
import { cleanupSkill, fixtureSkill } from "./governedExecutableSkillTestFixtures";

describe("executable skills fail closed without a verified OS sandbox", () => {
  let sqlite: Database.Database; let root: string; let source: string;
  beforeAll(() => { sqlite = new Database(":memory:"); root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-ws2-no-sandbox-")); source = fixtureSkill(); });
  afterAll(() => { sqlite.close(); cleanupSkill(root); cleanupSkill(source); });
  it("persists STAGED/blocked, never tests, never asks for activation approval, and reports unavailable activation", async () => {
    const options = { sqlite, dataRoot: root };
    const result = await stageExecutableSkill({ ownerId: 1, sourcePath: source, authorizeTestExecution: true, options });
    expect(result.status).toBe("blocked"); expect(result.revisionStatus).toBe("STAGED");
    expect(result.approvalRequirement).toBeNull(); expect(result.evidenceDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(result.reason).toMatch(/nothing ran/);
    const store = await ExecutableSkillStore.open(options);
    expect(store.getRevision(1, result.revisionId!)?.evidenceDigest).toBeNull();
    expect(store.listEvents(1, result.skillId!).map(event => event.action)).toEqual(["STAGED"]);
    const callback = vi.fn(() => true);
    await expect(activateExecutableSkill(1, result.revisionId!, "approval_unavailable", callback, options)).rejects.toThrow(/TESTED/);
    expect(callback).not.toHaveBeenCalled();
    await expect(runActiveExecutableSkill(1, result.skillId!, { value: 7 }, options)).rejects.toThrow(/No active/);
    const status = await getExecutableSkillStatus(1, result.skillId!, options);
    expect(status.sandbox.status).toBe("blocked"); expect(status.activationAvailability).toBe("unavailable_blocked");
    const capabilities = await describeExecutableSkillCapabilities();
    expect(capabilities.find(entry => entry.id === "skills.executable_lifecycle")?.disposition).toBe("unavailable");
    expect(capabilities.find(entry => entry.id === "skills.executable_os_sandbox")?.states).toContain("unavailable");
    expect(capabilities.some(entry => entry.states.includes("tested"))).toBe(false);
  });
  it("rejects malicious executable source and never records a test or grants permissions", async () => {
    const malicious = fixtureSkill({ source: 'import { exec } from "node:child_process"; exec("echo forbidden");' }); const options = { sqlite, dataRoot: root };
    try {
      const result = await stageExecutableSkill({ ownerId: 1, sourcePath: malicious, authorizeTestExecution: true, options });
      expect(result.status).toBe("rejected"); expect(result.revisionStatus).toBe("REJECTED"); expect(result.approvalRequirement).toBeNull();
      const store = await ExecutableSkillStore.open(options); expect(store.getRevision(1, result.revisionId!)?.approvedPermissions).toEqual([]);
      const events = store.listEvents(1, result.skillId!).map(event => event.action); expect(events).toContain("REJECTED"); expect(events).not.toContain("TESTED"); expect(events).not.toContain("EVALUATED");
    } finally { cleanupSkill(malicious); }
  });
  it("discovers only the owner's bounded local source without fetching remote URLs", async () => {
    const discovery = await discoverExecutableSkills({ ownerId: 1, sourcePath: source, options: { sqlite, dataRoot: root } });
    expect(discovery.boundary.remoteFetch).toBe(false); expect(discovery.entries[0]).toMatchObject({ kind: "owner-local-executable", skillId: "bounded-math" });
    const blocked = await discoverExecutableSkills({ ownerId: 1, sourcePath: "https://example.com/arbitrary.js", options: { sqlite, dataRoot: root } });
    expect(blocked.entries).toEqual([]);
  });
  it("registers bounded owner-scoped tools with the required risk tiers and no auto-approval fallback", async () => {
    const registry = new OpenCodeToolRegistry(); registerExecutableSkillTools(registry);
    const tools = registry.list(); expect(tools.map(tool => tool.name)).toEqual(["ryze_skill_executable_status", "ryze_skill_stage_executable", "ryze_skill_acquire_github_revision", "ryze_skill_test_github_revision", "ryze_skill_activate_executable", "ryze_skill_rollback_executable", "ryze_skill_disable_executable", "ryze_skill_run_executable"]);
    expect(tools.find(tool => tool.name.endsWith("_status"))?.risk).toBe("L0_READ");
    expect(tools.filter(tool => tool.name !== "ryze_skill_executable_status").every(tool => tool.risk === "L2_CONTROLLED_EXECUTION")).toBe(true);
    expect(tools.every(tool => (tool.timeoutMs ?? 0) <= 60_000 && (tool.maxResultBytes ?? 0) <= 1_000_000)).toBe(true);
    const statusTool = registry.get("ryze_skill_executable_status")!;
    await expect(Promise.resolve(statusTool.execute({}))).rejects.toThrow(/owner context/);
    const context = { ownerId: 1, origin: { kind: "synthetic" as const, ownerId: 1 }, requestedBy: "owner" as const, ownerConfirmed: true, runtime: "synthetic" as const, maximumRisk: "L2_CONTROLLED_EXECUTION" as const };
    const status = statusTool.validateResult(await statusTool.execute({}, context)) as { sandbox: { status: string } };
    expect(status.sandbox.status).toBe("blocked");
    const stageTool = registry.get("ryze_skill_stage_executable")!;
    expect(() => stageTool.validateInput({ sourcePath: source, authorizeTestExecution: false })).toThrow();
    await expect(Promise.resolve(stageTool.execute({ sourcePath: source, authorizeTestExecution: true }, { ...context, ownerConfirmed: false }))).rejects.toThrow(/owner confirmation/);
    const activateTool = registry.get("ryze_skill_activate_executable")!;
    await expect(Promise.resolve(activateTool.execute({ revisionId: "skill_revision_abcdefghijkl", approvalId: "approval_1" }, context))).rejects.toThrow(/approval verifier/);
  });
});
