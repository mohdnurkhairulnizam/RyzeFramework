import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inspectExecutableSkillSource, permissionSubset } from "./governedExecutableSkillInspection";
import { ensureExecutableSkillsSchema, ExecutableSkillStore } from "./governedExecutableSkillStore";
import { stageExecutableSkill, getExecutableSkillStatus } from "./governedExecutableSkills";
import { parseExecutableSkillTelegramCommand, isExecutableSkillTelegramCommand, handleExecutableSkillTelegramCommand } from "./governedExecutableSkillsTelegram";
import { benignManifest, cleanupSkill, fixtureSkill, seedRevision } from "./governedExecutableSkillTestFixtures";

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
    ["dynamic import", 'import("https://example.com/skill.js");', "dependency_rejected"],
    ["remote static import", 'import fs from "https://example.com/skill.js";', "dependency_rejected"],
    ["network import", 'import net from "node:net";', "dangerous_capability_rejected"],
    ["fetch", 'fetch("https://example.com");', "dangerous_capability_rejected"],
    ["WebSocket", 'new WebSocket("wss://example.com");', "dangerous_capability_rejected"],
    ["environment access", 'const token = process.env.API_TOKEN;', "environment_access_rejected"],
    ["absolute filesystem", 'import * as fs from "node:fs"; fs.readFileSync("/etc/passwd", "utf8");', "dynamic_filesystem_path_rejected"],
    ["workspace traversal", 'import * as fs from "node:fs"; import * as path from "node:path"; fs.readFileSync(path.join(__dirname, "../secret"), "utf8");', "dynamic_filesystem_path_rejected"],
    ["dynamic path", 'import * as fs from "node:fs"; fs.readFileSync(name, "utf8");', "dynamic_filesystem_path_rejected"],
    ["long encoded payload", `const payload = "${"A".repeat(600)}";`, "obfuscated_payload"],
    ["template obfuscation", "const name = `pro${'cess'}${'env'}`;", "source_parse_rejected"],
    ["unicode escape obfuscation", 'const name = "pro\\x63ess";', "source_parse_rejected"],
    ["character construction", "const name = String.fromCharCode(102,101,116,99,104);", "obfuscation_rejected"],
    ["filesystem alias", 'const fs = { readFileSync: fake }; fs.readFileSync("input.json", "utf8");', "alias_access_rejected"],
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
    expect(rejected('import * as fs from "node:fs"; fs.writeFileSync("output.json", "{}", "utf8");', manifest).findings.map(finding => finding.code)).toContain("write_permission_missing");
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
      const dir = fixture(); const staged = await stageExecutableSkill({ ownerId: 1, sourcePath: dir, authorizeTestExecution: true, options: { sqlite, dataRoot: root } });
      expect(staged.status).toBe("blocked"); expect(staged.revisionStatus).toBe("AWAITING_APPROVAL");
      expect(store.getRevision(1, staged.revisionId!)?.permissionsEscalation).toBe(true);
      expect(store.listEvents(1, revision.skillId).some(event => event.action === "TESTED")).toBe(false);
      await expect(getExecutableSkillStatus(2, revision.skillId, { sqlite, dataRoot: root })).rejects.toThrow();
      expect(store.getRevision(1, staged.revisionId!)?.status).toBe("AWAITING_APPROVAL");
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
