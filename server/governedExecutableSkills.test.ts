import { afterEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inspectExecutableSkillSource, permissionSubset, skillFindingsDigest } from "./governedExecutableSkillInspection";
import { ensureExecutableSkillsSchema, ExecutableSkillStore } from "./governedExecutableSkillStore";
import { stageExecutableSkill, getExecutableSkillStatus, acquireGitHubExecutableSkill, disableExecutableSkill, testAcquiredGitHubExecutableSkill } from "./governedExecutableSkills";
import { parseExecutableSkillTelegramCommand, isExecutableSkillTelegramCommand, handleExecutableSkillTelegramCommand } from "./governedExecutableSkillsTelegram";
import { benignManifest, cleanupSkill, fixtureSkill, seedRevision } from "./governedExecutableSkillTestFixtures";
import { getVerifiedSandboxProvider } from "./sandboxBoundary";

const dirs: string[] = [];
function fixture(options: Parameters<typeof fixtureSkill>[0] = {}) { const dir = fixtureSkill(options); dirs.push(dir); return dir; }
afterEach(() => { for (const dir of dirs.splice(0)) cleanupSkill(dir); });
function rejected(source: string, manifest: Record<string, unknown> = benignManifest()) {
  return inspectExecutableSkillSource(fixture({ source, manifest }));
}
describe("deterministic executable skill security evaluation", () => {
  it("accepts only the constrained benign filesystem skill contract", () => {
    const inspection = inspectExecutableSkillSource(fixture());
    expect(inspection.riskVerdict).toBe("allowed");
    expect(inspection.contentDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(inspection.fileListing.map(file => file.path)).toEqual(["index.mjs", "skill.json", "test.mjs"]);
    expect(inspection.findings.some(finding => finding.code === "static_analysis_v1")).toBe(true);
    expect(inspection.provenance.author).toMatchObject({ verified: false });
  });
  it.each([
    ["child process", 'import { exec } from "node:child_process"; exec("echo nope");', "dangerous_capability_rejected"],
    ["eval", 'eval("1+1");', "dangerous_capability_rejected"],
    ["Function", 'new Function("return 1")();', "dangerous_capability_rejected"],
    ["dynamic require", 'require("node:fs");', "dangerous_capability_rejected"],
    ["dynamic import", 'import("https://example.com/skill.js");', "dynamic_import_rejected"],
    ["remote static import", 'import fs from "https://example.com/skill.js";', "dependency_rejected"],
    ["network import", 'import net from "node:net";', "dangerous_capability_rejected"],
    ["fetch", 'fetch("https://example.com");', "dangerous_capability_rejected"],
    ["WebSocket", 'new WebSocket("wss://example.com");', "dangerous_capability_rejected"],
    ["environment access", 'const token = process.env.API_TOKEN;', "environment_access_rejected"],
    ["absolute filesystem", 'import * as fs from "node:fs"; fs.readFileSync("/etc/passwd", "utf8");', "dynamic_filesystem_path_rejected"],
    ["workspace traversal", 'import * as fs from "node:fs"; import * as path from "node:path"; fs.readFileSync(path.join(__dirname, "../secret"), "utf8");', "dynamic_filesystem_path_rejected"],
    ["dynamic path", 'import * as fs from "node:fs"; fs.readFileSync(name, "utf8");', "dynamic_filesystem_path_rejected"],
    ["long encoded payload", `const payload = "${"A".repeat(600)}";`, "obfuscated_or_secret_payload"],
    ["template obfuscation", "const name = `pro${'cess'}${'env'}`;", "source_parse_rejected"],
    ["unicode escape obfuscation", 'const name = "pro\\x63ess";', "source_parse_rejected"],
    ["character construction", "const name = String.fromCharCode(102,101,116,99,104);", "obfuscation_rejected"],
    ["filesystem alias", 'import { readFileSync } from "node:fs"; readFileSync("/etc/passwd", "utf8");', "import_binding_rejected"],
    ["default filesystem alias", 'import fs from "node:fs"; fs.readFileSync("/etc/passwd", "utf8");', "import_binding_rejected"],
    ["namespace alias bypass", 'import * as fsx from "node:fs"; fsx.readFileSync("/etc/passwd", "utf8");', "dynamic_filesystem_path_rejected"],
    ["dynamic local import", 'import("./test.mjs");', "dynamic_import_rejected"],
    ["import meta", 'const location = import.meta.url;', "dynamic_import_rejected"],
    ["regex quote parser bypass", 'const expression = /["\x27]/; process.env.API_TOKEN;', "source_parse_rejected"],
    ["concatenated encoded payload", 'const payload = "' + "A".repeat(40) + '" + "' + "B".repeat(40) + '";', "obfuscation_rejected"],
    ["array join obfuscation", 'const name = ["f", "e", "t", "c", "h"].join("");', "obfuscation_rejected"],
  ])("rejects %s", (_label, source, code) => {
    const inspection = rejected(source);
    expect(inspection.riskVerdict).toBe("rejected");
    expect(inspection.findings.map(finding => finding.code)).toContain(code);
  });
  it("rejects oversized files before parsing/executing them", () => {
    expect(() => fixture({ source: `const value = "${"a".repeat(300_000)}";` })).not.toThrow();
    const dir = dirs.at(-1)!;
    expect(() => inspectExecutableSkillSource(dir)).toThrow(/oversized/);
  });
  it("rejects symlink escapes", () => {
    const dir = fixture();
    fs.symlinkSync("/etc/passwd", path.join(dir, "linked.txt"));
    expect(() => inspectExecutableSkillSource(dir)).toThrow(/symlinks/);
  });
  it("rejects external dependency installation and missing sandbox permission", () => {
    const manifest = { ...benignManifest(), dependencies: ["left-pad@1.3.0"], permissions: ["L0_READ", "L1_LOCAL_WRITE"] };
    const inspection = inspectExecutableSkillSource(fixture({ manifest }));
    expect(inspection.riskVerdict).toBe("rejected");
    expect(inspection.findings.map(finding => finding.code)).toContain("execution_permission_missing");
    expect(inspection.findings.map(finding => finding.code)).toContain("dependency_installation_required");
  });
  it("rejects excessive/unsupported permissions and missing output schema", () => {
    expect(() => inspectExecutableSkillSource(fixture({ manifest: { ...benignManifest(), permissions: ["L3_ADMINISTRATIVE"] } }))).toThrow(/permissions/);
    const manifest = benignManifest(); delete (manifest as Record<string, unknown>).outputSchema;
    expect(() => inspectExecutableSkillSource(fixture({ manifest }))).toThrow(/outputSchema/);
  });
  it("rejects package install hooks", () => {
    const inspection = inspectExecutableSkillSource(fixture({ extraFiles: { "package.json": JSON.stringify({ scripts: { postinstall: "node bad.js" } }) } }));
    expect(inspection.riskVerdict).toBe("rejected");
    expect(inspection.findings.map(finding => finding.code)).toContain("package_install_hook_rejected");
  });
  it("rejects writes outside the declared output path or without L1", () => {
    const inspection = rejected('import * as fs from "node:fs"; fs.writeFileSync("input.json", "{}", "utf8");');
    expect(inspection.findings.map(finding => finding.code)).toContain("filesystem_path_outside_workspace");
    const manifest = { ...benignManifest(), permissions: ["L0_READ", "L2_EXECUTE_SANDBOXED"] };
    expect(() => rejected('import * as fs from "node:fs"; fs.writeFileSync("output.json", "{}", "utf8");', manifest)).toThrow(/explicit L1_LOCAL_WRITE/);
  });
});

describe("durable executable skill schema and no silent scope escalation", () => {
  it("is idempotent, owner-bound, and rejects declared permissions above the approved baseline", async () => {
    const sqlite = new Database(":memory:"); const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-skill-store-test-")); dirs.push(root);
    try {
      ensureExecutableSkillsSchema(sqlite); ensureExecutableSkillsSchema(sqlite);
      const store = new ExecutableSkillStore(sqlite);
      const revision = seedRevision({ ownerId: 1, skillId: "bounded-math", root, id: "skill_stage_escalation0000000000", permissions: ["L2_EXECUTE_SANDBOXED"] });
      store.saveRevision(revision); store.getSkill(1, revision.skillId, true); const skill = store.getSkill(1, revision.skillId)!; skill.approvedPermissions = ["L2_EXECUTE_SANDBOXED"]; store.updateSkill(skill);
      expect(permissionSubset(["L2_EXECUTE_SANDBOXED"], ["L0_READ", "L1_LOCAL_WRITE", "L2_EXECUTE_SANDBOXED"])).toBe(true);
      expect(permissionSubset(["L2_EXECUTE_SANDBOXED", "L1_LOCAL_WRITE"], ["L2_EXECUTE_SANDBOXED"])).toBe(false);
      expect(store.getSkill(2, revision.skillId)).toBeNull();
      expect(store.getRevision(2, revision.revisionId)).toBeNull();
      const dir = fixture();
      const sandboxAvailable = Boolean(await getVerifiedSandboxProvider());
      const staged = await stageExecutableSkill({ ownerId: 1, sourcePath: dir, authorizeTestExecution: true, options: { sqlite, dataRoot: root } });
      expect(staged.status).toBe("blocked");
      // A missing provider must leave the revision STAGED; an available provider
      // may evaluate the source and then require a separate permission approval.
      const expectedRevisionStatus = sandboxAvailable ? "AWAITING_APPROVAL" : "STAGED";
      expect(staged.revisionStatus).toBe(expectedRevisionStatus);
      expect(store.getRevision(1, staged.revisionId!)?.permissionsEscalation).toBe(true);
      expect(store.listEvents(1, revision.skillId).some(event => event.action === "TESTED")).toBe(false);
      await expect(getExecutableSkillStatus(2, revision.skillId, { sqlite, dataRoot: root })).rejects.toThrow();
      expect(store.getRevision(1, staged.revisionId!)?.status).toBe(expectedRevisionStatus);
      if (!sandboxAvailable) {
        expect(staged.reason).toMatch(/no verified OS sandbox provider/i);
        expect(store.listEvents(1, revision.skillId).some(event => event.action === "EVALUATED")).toBe(false);
      }
    } finally { sqlite.close(); }
  });
  it("does not trust a stored revision if its manifest/content digest is changed", () => {
    const sqlite = new Database(":memory:"); const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-skill-store-tamper-")); dirs.push(root);
    try {
      const store = new ExecutableSkillStore(sqlite); const revision = seedRevision({ ownerId: 1, skillId: "bounded-math", root, id: "skill_stage_digest000000000000", permissions: ["L0_READ", "L1_LOCAL_WRITE", "L2_EXECUTE_SANDBOXED"] }); store.saveRevision(revision);
      sqlite.prepare("UPDATE ryze_executable_skill_revisions SET contentDigest = ? WHERE revisionId = ?").run("a".repeat(64), revision.revisionId);
      expect(() => store.getRevision(1, revision.revisionId)).toThrow(/digest/);
    } finally { sqlite.close(); }
  });
});
describe("executable capability disable and retention", () => {
  it("clears only the active pointer, retains the approved revision, and records the disable event", async () => {
    const sqlite = new Database(":memory:"); const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-skill-disable-test-")); dirs.push(root);
    try {
      const store = new ExecutableSkillStore(sqlite);
      const revision = seedRevision({ ownerId: 1, skillId: "bounded-math", root, id: "skill_stage_disable00000000000", permissions: ["L2_EXECUTE_SANDBOXED"] });
      revision.status = "ACTIVE"; revision.approvalId = "approval-disable-test";
      store.saveRevision(revision);
      const skill = store.getSkill(1, revision.skillId)!; skill.activeRevisionId = revision.revisionId; store.updateSkill(skill);

      await expect(disableExecutableSkill(1, revision.skillId, { sqlite, dataRoot: root })).resolves.toMatchObject({ status: "DISABLED", disabledRevisionId: revision.revisionId });
      expect(store.getSkill(1, revision.skillId)?.activeRevisionId).toBeNull();
      expect(store.getRevision(1, revision.revisionId)?.status).toBe("APPROVED");
      expect(store.listEvents(1, revision.skillId).map(event => event.action)).toContain("DISABLED");
    } finally { sqlite.close(); }
  });
});
  it("retains revisions and events in a real SQLite file across reopen", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-skill-persistent-test-")); dirs.push(root); const dbPath = path.join(root, "skills.sqlite");
    let sqlite: Database.Database | undefined;
    try {
      sqlite = new Database(dbPath); const revision = seedRevision({ ownerId: 1, skillId: "bounded-math", root, id: "skill_stage_persistent00000000", permissions: ["L2_EXECUTE_SANDBOXED"] });
      const store = new ExecutableSkillStore(sqlite); store.saveRevision(revision); store.event(1, revision.skillId, revision.revisionId, "STAGED", { contentDigest: revision.contentDigest });
      sqlite.close(); sqlite = new Database(dbPath); const reopened = new ExecutableSkillStore(sqlite);
      expect(reopened.getRevision(1, revision.revisionId)?.contentDigest).toBe(revision.contentDigest);
      expect(reopened.listSkills(1)).toHaveLength(1); expect(reopened.listRevisions(1, revision.skillId)).toHaveLength(1);
      expect(reopened.listEvents(1, revision.skillId).map(event => event.action)).toContain("STAGED");
      expect(reopened.getSkill(2, revision.skillId)).toBeNull(); expect(reopened.getRevision(2, revision.revisionId)).toBeNull();
    } finally { sqlite?.close(); }
});
describe("exact GitHub executable acquisition identity validation", () => {
  it("rejects non-GitHub sources, ambiguous refs and non-full commit IDs before network access", async () => {
    await expect(acquireGitHubExecutableSkill({ ownerId: 1, repository: "https://example.com/org/repo", ref: "refs/heads/main", commit: "a".repeat(40) })).rejects.toThrow(/canonical github.com/);
    await expect(acquireGitHubExecutableSkill({ ownerId: 1, repository: "https://github.com/org/repo", ref: "main", commit: "a".repeat(40) })).rejects.toThrow(/fully qualified exact branch\/tag ref/);
    await expect(acquireGitHubExecutableSkill({ ownerId: 1, repository: "https://github.com/org/repo", ref: "refs/tags/v1.2.3", commit: "deadbeef" })).rejects.toThrow(/full 40-character commit SHA/);
  });
  it("records a rejected exact-content test approval and never runs the acquired revision", async () => {
    const sqlite = new Database(":memory:"); const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-github-denied-test-")); dirs.push(root);
    try {
      const store = new ExecutableSkillStore(sqlite);
      const revision = seedRevision({ ownerId: 1, skillId: "github-math", root, id: "skill_github_denied00000000000", permissions: ["L2_EXECUTE_SANDBOXED"] });
      revision.status = "EVALUATED";
      revision.provenance = { kind: "github-exact-commit", github: { repository: "https://github.com/example/math.git", ref: "refs/tags/v1.0.0", commit: "a".repeat(40), tree: "b".repeat(40) } };
      revision.findingsDigest = skillFindingsDigest(revision.contentDigest, revision.manifestDigest, revision.findings, revision.provenance);
      store.saveRevision(revision);
      const verifyApproval = vi.fn(async () => false);

      await expect(testAcquiredGitHubExecutableSkill(1, revision.revisionId, "approval-github-denied", verifyApproval, { sqlite, dataRoot: root })).rejects.toThrow(/rejected; no test ran/);
      expect(verifyApproval).toHaveBeenCalledWith(expect.objectContaining({ ownerId: 1, skillId: "github-math", revisionId: revision.revisionId, contentDigest: revision.contentDigest, permissionsDigest: revision.permissionsDigest, findingsDigest: revision.findingsDigest, approvalId: "approval-github-denied" }));
      expect(store.getRevision(1, revision.revisionId)?.status).toBe("EVALUATED");
      const rejectionEvent = store.listEvents(1, revision.skillId).find(event => event.action === "TEST_APPROVAL_REJECTED");
      expect(rejectionEvent).toMatchObject({
        ownerId: 1,
        skillId: "github-math",
        revisionId: revision.revisionId,
        action: "TEST_APPROVAL_REJECTED",
        detail: {
          approvalId: "approval-github-denied",
          github: revision.provenance.github,
          contentDigest: revision.contentDigest,
          manifestDigest: revision.manifestDigest,
          permissionsDigest: revision.permissionsDigest,
          findingsDigest: revision.findingsDigest,
          noExecution: true,
        },
      });
      if (process.env.RYZE_TEST_VERBOSE_AUDIT === "1") console.info("[verbose-audit] rejected GitHub revision approval:", JSON.stringify(rejectionEvent));
      expect(store.listEvents(1, revision.skillId).map(event => event.action)).not.toContain("TESTED");
    } finally { sqlite.close(); }
  });
});
describe("owner-private executable skill Telegram syntax", () => {
  it("parses exactly the requested commands without executing anything", () => {
    expect(parseExecutableSkillTelegramCommand("/skills executable status")).toEqual({ action: "status" });
    expect(parseExecutableSkillTelegramCommand('/skills executable stage "C:\\Owner Folder\\my-skill"')).toMatchObject({ action: "stage", sourcePath: "C:\\Owner Folder\\my-skill" });
    expect(parseExecutableSkillTelegramCommand("/skills executable stage /tmp/skill --catalog ecc --item ecc:agents:agents/test.md")).toMatchObject({ action: "stage", catalogSource: "ecc" });
    expect(parseExecutableSkillTelegramCommand("/skills executable activate skill_revision_abcdefghijk approval_1")).toEqual({ action: "activate", revisionId: "skill_revision_abcdefghijk", approvalId: "approval_1" });
    expect(parseExecutableSkillTelegramCommand("/skills executable rollback")).toEqual({ action: "rollback" });
    expect(parseExecutableSkillTelegramCommand('/skills executable run bounded-math --input \'{"value":7}\'')).toEqual({ action: "run", skillId: "bounded-math", input: { value: 7 } });
    expect(isExecutableSkillTelegramCommand("/skills executable status")).toBe(true);
  });
  it("rejects groups, foreign scope, shell-like args, URL stage paths and malformed activation ids", async () => {
    expect(parseExecutableSkillTelegramCommand("/skills executable stage https://example.com/code")).toBeNull();
    await expect(handleExecutableSkillTelegramCommand({ userId: 1, ownerScope: "group:1", text: "/skills executable status" })).rejects.toThrow(/owner/);
    expect(parseExecutableSkillTelegramCommand("/skills executable activate invalid missing")).toBeNull();
    expect(parseExecutableSkillTelegramCommand('/skills executable run bounded-math --input "not-json"')).toBeNull();
    expect(parseExecutableSkillTelegramCommand("/skills executable stage /tmp/a --shell yes")).toBeNull();
    expect(parseExecutableSkillTelegramCommand("/skills executable stage /tmp/a;rm invalid")).toBeNull();
  });
  it("bounds replies and never calls a provider when activation approval is unavailable", async () => {
    const sqlite = new Database(":memory:"); const root = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-skill-tg-test-")); dirs.push(root);
    try {
      const result = await handleExecutableSkillTelegramCommand({ userId: 1, ownerScope: "owner:1", text: "/skills executable status", options: { sqlite, dataRoot: root } });
      expect(result.reply.length).toBeLessThanOrEqual(3500);
      expect(result.status).toBe("completed");
      const blocked = await handleExecutableSkillTelegramCommand({ userId: 1, ownerScope: "owner:1", text: "/skills executable activate skill_revision_abcdefghijk approval_1", options: { sqlite, dataRoot: root } });
      expect(blocked.status).toBe("blocked"); expect(blocked.reply).toContain("No auto-approval");
    } finally { sqlite.close(); }
  });
});
