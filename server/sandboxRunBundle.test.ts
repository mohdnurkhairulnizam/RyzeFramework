import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { seedRevision, cleanupSkill } from "./governedExecutableSkillTestFixtures";
import { createExecutableSkillRunBundle, executableSkillProviderSupports, verifyExecutableSkillRunBundle } from "./sandboxRunBundle";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) cleanupSkill(root); });

function approval(revision: ReturnType<typeof seedRevision>) {
  return {
    ownerId: revision.ownerId,
    skillId: revision.skillId,
    revisionId: revision.revisionId,
    contentDigest: revision.contentDigest,
    permissionsDigest: revision.permissionsDigest,
    findingsDigest: revision.findingsDigest,
    approvalId: "approval_test_001",
  };
}

describe("executable skill provider capability contract", () => {
  it("requires every capability before a provider can run governed JavaScript", () => {
    const complete = {
      supportsJavaScriptRuntime: true,
      supportsNetworkDeniedProbe: true,
      supportsReadOnlySource: true,
      supportsDedicatedWritableOutput: true,
      supportsCancellation: true,
    };
    expect(executableSkillProviderSupports(complete)).toBe(true);
    expect(executableSkillProviderSupports({ ...complete, supportsJavaScriptRuntime: false })).toBe(false);
    expect(executableSkillProviderSupports(undefined)).toBe(false);
    expect(executableSkillProviderSupports({})).toBe(false);
  });
});

describe("immutable executable skill run bundle", () => {
  it("binds source, input, approval and request to the exact revision", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-run-bundle-test-")); roots.push(root);
    const revision = seedRevision({ ownerId: 7, skillId: "bounded-math", root, id: "skill_stage_bundle000000000000", permissions: ["L0_READ", "L1_LOCAL_WRITE", "L2_EXECUTE_SANDBOXED"] });
    const bundle = createExecutableSkillRunBundle({ revision, phase: "run", input: { value: 7 }, approvalBinding: approval(revision), tempRoot: root });
    expect(bundle.bundleDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(fs.readFileSync(path.join(bundle.sourceDir, "index.mjs"), "utf8")).toContain("let sum = input.value * 2");
    expect(JSON.parse(fs.readFileSync(bundle.inputFile, "utf8"))).toEqual({ value: 7 });
    expect(JSON.parse(fs.readFileSync(bundle.approvalBindingFile, "utf8")).revisionId).toBe(revision.revisionId);
    expect(JSON.parse(fs.readFileSync(bundle.runRequestFile, "utf8"))).toMatchObject({
      protocolVersion: "ryze-executable-skill-run-bundle-v1",
      phase: "run",
      outputRoot: "output",
      outputFile: "output.json",
      bundleContentDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      inputDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(fs.statSync(bundle.outputDir).isDirectory()).toBe(true);
    expect((fs.statSync(bundle.outputDir).mode & 0o777)).toBe(0o700);
    expect(verifyExecutableSkillRunBundle(bundle)).toBe(true);
    expect((fs.statSync(bundle.sourceDir).mode & 0o777)).toBe(0o500);
    expect((fs.statSync(path.join(bundle.sourceDir, "index.mjs")).mode & 0o777)).toBe(0o400);
    bundle.cleanup();
    expect(fs.existsSync(bundle.root)).toBe(false);
  });

  it("rejects source or request tampering before a provider launch", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-run-bundle-tamper-")); roots.push(root);
    const revision = seedRevision({ ownerId: 7, skillId: "bounded-math", root, id: "skill_stage_bundle222222222222", permissions: ["L0_READ", "L1_LOCAL_WRITE", "L2_EXECUTE_SANDBOXED"] });
    const bundle = createExecutableSkillRunBundle({ revision, phase: "run", input: { value: 7 }, approvalBinding: approval(revision), tempRoot: root });
    fs.chmodSync(path.join(bundle.root, "run-request.json"), 0o600);
    fs.appendFileSync(path.join(bundle.root, "run-request.json"), "\n");
    expect(verifyExecutableSkillRunBundle(bundle)).toBe(false);
    bundle.cleanup();
  });

  it("rejects a mismatched approval binding and oversized input", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-run-bundle-reject-")); roots.push(root);
    const bundleParent = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-run-bundle-parent-")); roots.push(bundleParent);
    const revision = seedRevision({ ownerId: 7, skillId: "bounded-math", root, id: "skill_stage_bundle111111111111", permissions: ["L0_READ", "L1_LOCAL_WRITE", "L2_EXECUTE_SANDBOXED"] });
    expect(() => createExecutableSkillRunBundle({ revision, phase: "test", input: { value: 7 }, approvalBinding: { ...approval(revision), contentDigest: "0".repeat(64) }, tempRoot: bundleParent })).toThrow(/approval binding/);
    expect(() => createExecutableSkillRunBundle({ revision, phase: "test", input: { value: "x".repeat(20_000) }, approvalBinding: approval(revision), tempRoot: bundleParent })).toThrow(/bounded JSON size/);
    expect(fs.readdirSync(bundleParent)).toHaveLength(0);
  });
});
