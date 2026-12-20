import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalJson, digest, permissionsDigest, sha256, skillFindingsDigest, type ExecutableSkillInspection } from "./governedExecutableSkillInspection";
import { persistInspection, type ExecutableSkillRevision } from "./governedExecutableSkillStore";

export const benignEntrySource = `import * as fs from "node:fs";
const input = JSON.parse(fs.readFileSync("input.json", "utf8"));
let sum = input.value * 2;
if (input.value === 999) { while (true) {} }
const output = { sum };
fs.writeFileSync("output.json", JSON.stringify(output), "utf8");
`;
export const benignTestSource = `import * as fs from "node:fs";
const input = JSON.parse(fs.readFileSync("input.json", "utf8"));
if (input.value * 2 !== 14) { throw new Error("fixture output assertion failed"); }
const output = { sum: input.value * 2 };
fs.writeFileSync("output.json", JSON.stringify(output), "utf8");
if (JSON.parse(fs.readFileSync("output.json", "utf8")).sum !== 14) { throw new Error("fixture output readback failed"); }
`;
export function benignManifest(version = "1.0.0") {
  return {
    schemaVersion: 1, name: "bounded-math", version, entrypoint: "./index.mjs", testCommand: ["node", "./test.mjs"],
    permissions: ["L0_READ", "L1_LOCAL_WRITE", "L2_EXECUTE_SANDBOXED"], dependencies: [],
    author: "Owner-provided synthetic fixture", licence: "MIT", origin: "local test fixture; no remote source",
    readPaths: ["input.json", "output.json"], writePaths: ["output.json"], outputFile: "output.json",
    inputSchema: { type: "object", properties: { value: { type: "integer", minimum: -1000, maximum: 1000 } }, required: ["value"], additionalProperties: false },
    outputSchema: { type: "object", properties: { sum: { type: "integer" } }, required: ["sum"], additionalProperties: false },
  };
}
export function fixtureSkill(options: { source?: string; testSource?: string; manifest?: Record<string, unknown>; extraFiles?: Record<string, string> } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-executable-skill-fixture-"));
  fs.writeFileSync(path.join(dir, "skill.json"), `${JSON.stringify(options.manifest ?? benignManifest(), null, 2)}\n`);
  fs.writeFileSync(path.join(dir, "index.mjs"), options.source ?? benignEntrySource);
  fs.writeFileSync(path.join(dir, "test.mjs"), options.testSource ?? benignTestSource);
  for (const [name, content] of Object.entries(options.extraFiles ?? {})) fs.writeFileSync(path.join(dir, name), content);
  return dir;
}
export function seedRevision(input: {
  ownerId: number; skillId: string; root: string; id: string; permissions: string[]; manifest?: Record<string, unknown>;
}): ExecutableSkillRevision {
  const inspection: ExecutableSkillInspection = {
    sourceRoot: "/synthetic-owner-source", sourceLabel: "owner-local:synthetic-fixture",
    manifest: (input.manifest ?? benignManifest()) as unknown as ExecutableSkillInspection["manifest"],
    files: [{ path: "index.mjs", bytes: Buffer.from(benignEntrySource), size: Buffer.byteLength(benignEntrySource), sha256: sha256(benignEntrySource) }],
    fileListing: [{ path: "index.mjs", size: Buffer.byteLength(benignEntrySource), sha256: sha256(benignEntrySource) }],
    contentDigest: "", manifestDigest: "", permissionsDigest: "", findings: [{ code: "synthetic_metadata_only", severity: "info", message: "Synthetic metadata fixture, never treated as tested execution." }], findingsDigest: "", riskVerdict: "allowed", provenance: { kind: "synthetic-test-fixture" },
  };
  inspection.manifest = { ...inspection.manifest, permissions: input.permissions as ExecutableSkillInspection["manifest"]["permissions"] };
  inspection.contentDigest = digest(inspection.fileListing);
  inspection.manifestDigest = digest(inspection.manifest);
  inspection.permissionsDigest = permissionsDigest(input.permissions);
  inspection.findingsDigest = skillFindingsDigest(inspection.contentDigest, inspection.manifestDigest, inspection.findings, inspection.provenance);
  const stagedDir = persistInspection(input.id, input.root, inspection);
  return { revisionId: `skill_revision_${input.id.slice(-24)}`, ownerId: input.ownerId, ownerScope: `owner:${input.ownerId}`, skillId: input.skillId,
    revisionLabel: "1.0.0+synthetic", stageId: input.id, status: "TESTED", manifest: inspection.manifest,
    manifestDigest: inspection.manifestDigest, contentDigest: inspection.contentDigest, permissionsDigest: inspection.permissionsDigest,
    findingsDigest: inspection.findingsDigest, declaredPermissions: input.permissions, approvedPermissions: input.permissions,
    evidenceDigest: null, evidenceFileDigest: null, testEvidenceDigest: null, riskVerdict: "allowed", findings: inspection.findings,
    provenance: inspection.provenance, fileListing: inspection.fileListing, sourceLabel: inspection.sourceLabel, stagedDir,
    approvalId: null, approvalAt: null, permissionScopeApprovalId: null, permissionScopeApprovedAt: null,
    permissionsEscalation: false, previousActiveRevisionId: null, sandboxProvider: null, sandboxLauncherDigest: null, sandboxProbeDigest: null, sandboxWorkerIdentityDigest: null, sandboxBundleDigest: null,
    createdAt: Date.now(), updatedAt: Date.now() };
}
export function cleanupSkill(dir: string) {
  const visit = (target: string) => {
    if (!fs.existsSync(target)) return;
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) { fs.rmSync(target, { force: true }); return; }
    try { fs.chmodSync(target, 0o700); } catch { /* best effort */ }
    if (stat.isDirectory()) for (const name of fs.readdirSync(target)) visit(path.join(target, name));
  };
  visit(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}
