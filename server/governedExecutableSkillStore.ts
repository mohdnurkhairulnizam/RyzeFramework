import type Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getSqliteDatabase } from "./db";
import { ENV } from "./_core/env";
import {
  assertOwnerId, assertSkillId, canonicalJson, digest, sha256, skillFindingsDigest,
  type ExecutableSkillInspection, type ExecutableSkillManifest,
} from "./governedExecutableSkillInspection";

export const EXECUTABLE_SKILL_STATUSES = ["STAGED", "EVALUATED", "TESTED", "AWAITING_APPROVAL", "APPROVED", "ACTIVE", "REJECTED", "FAILED", "ROLLED_BACK"] as const;
export type ExecutableSkillStatus = (typeof EXECUTABLE_SKILL_STATUSES)[number];
export type ExecutableSkillOptions = { sqlite?: Database.Database; dataRoot?: string };
export type ExecutableSkillRevision = {
  revisionId: string;
  ownerId: number;
  ownerScope: string;
  skillId: string;
  revisionLabel: string;
  stageId: string;
  status: ExecutableSkillStatus;
  manifest: ExecutableSkillManifest;
  manifestDigest: string;
  contentDigest: string;
  permissionsDigest: string;
  findingsDigest: string;
  declaredPermissions: string[];
  approvedPermissions: string[];
  evidenceDigest: string | null;
  evidenceFileDigest: string | null;
  testEvidenceDigest: string | null;
  riskVerdict: "allowed" | "rejected";
  findings: Array<Record<string, unknown>>;
  provenance: Record<string, unknown>;
  fileListing: Array<{ path: string; size: number; sha256: string }>;
  sourceLabel: string;
  stagedDir: string;
  approvalId: string | null;
  approvalAt: string | null;
  permissionScopeApprovalId: string | null;
  permissionScopeApprovedAt: string | null;
  permissionsEscalation: boolean;
  previousActiveRevisionId: string | null;
  sandboxProvider: string | null;
  sandboxLauncherDigest: string | null;
  sandboxProbeDigest: string | null;
  /** Set only for run-bundle worker providers (Hyper-V VM worker): identity and test bundle digests. */
  sandboxWorkerIdentityDigest: string | null;
  sandboxBundleDigest: string | null;
  createdAt: number;
  updatedAt: number;
};
export type ExecutableSkillRecord = {
  ownerId: number; ownerScope: string; skillId: string;
  activeRevisionId: string | null; stableRevisionId: string | null;
  approvedPermissions: string[];
  createdAt: number; updatedAt: number;
};
export type ExecutableSkillEvent = {
  eventId: string; ownerId: number; skillId: string; revisionId: string | null;
  action: string; detail: Record<string, unknown>; createdAt: number;
};

/** Additive bootstrap; no changes to the shared drizzle schema or migrations. */
export function ensureExecutableSkillsSchema(sqlite: Database.Database) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_executable_skills (
    ownerId INTEGER NOT NULL,
    ownerScope TEXT NOT NULL,
    skillId TEXT NOT NULL,
    activeRevisionId TEXT,
    stableRevisionId TEXT,
    approvedPermissions TEXT NOT NULL DEFAULT '[]',
    createdAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updatedAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    PRIMARY KEY (ownerId, skillId)
  );
  CREATE TABLE IF NOT EXISTS ryze_executable_skill_revisions (
    revisionId TEXT PRIMARY KEY NOT NULL,
    ownerId INTEGER NOT NULL,
    ownerScope TEXT NOT NULL,
    skillId TEXT NOT NULL,
    revisionLabel TEXT NOT NULL,
    stageId TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('STAGED','EVALUATED','TESTED','AWAITING_APPROVAL','APPROVED','ACTIVE','REJECTED','FAILED','ROLLED_BACK')),
    manifest TEXT NOT NULL,
    manifestDigest TEXT NOT NULL,
    contentDigest TEXT NOT NULL,
    permissionsDigest TEXT NOT NULL,
    findingsDigest TEXT NOT NULL,
    declaredPermissions TEXT NOT NULL,
    approvedPermissions TEXT NOT NULL,
    evidenceDigest TEXT,
    evidenceFileDigest TEXT,
    testEvidenceDigest TEXT,
    riskVerdict TEXT NOT NULL CHECK (riskVerdict IN ('allowed','rejected')),
    findings TEXT NOT NULL,
    provenance TEXT NOT NULL,
    fileListing TEXT NOT NULL,
    sourceLabel TEXT NOT NULL,
    stagedDir TEXT NOT NULL,
    approvalId TEXT,
    approvalAt TEXT,
    permissionScopeApprovalId TEXT,
    permissionScopeApprovedAt TEXT,
    permissionsEscalation INTEGER NOT NULL DEFAULT 0,
    previousActiveRevisionId TEXT,
    sandboxProvider TEXT,
    sandboxLauncherDigest TEXT,
    sandboxProbeDigest TEXT,
    sandboxWorkerIdentityDigest TEXT,
    sandboxBundleDigest TEXT,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updatedAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    FOREIGN KEY (ownerId, skillId) REFERENCES ryze_executable_skills(ownerId, skillId)
  );
  CREATE INDEX IF NOT EXISTS ryze_executable_skill_revisions_owner_skill_idx ON ryze_executable_skill_revisions(ownerId, skillId, createdAt);
  CREATE TABLE IF NOT EXISTS ryze_executable_skill_events (
    eventId TEXT PRIMARY KEY NOT NULL,
    ownerId INTEGER NOT NULL,
    skillId TEXT NOT NULL,
    revisionId TEXT,
    action TEXT NOT NULL,
    detail TEXT NOT NULL,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    FOREIGN KEY (ownerId, skillId) REFERENCES ryze_executable_skills(ownerId, skillId)
  );
  CREATE INDEX IF NOT EXISTS ryze_executable_skill_events_owner_skill_idx ON ryze_executable_skill_events(ownerId, skillId, createdAt);
  CREATE INDEX IF NOT EXISTS ryze_executable_skill_events_owner_action_idx ON ryze_executable_skill_events(ownerId, action, createdAt);`);
  const required: Record<string, Array<[string, string]>> = {
    ryze_executable_skills: [
      ["ownerScope", "TEXT NOT NULL DEFAULT ''"], ["activeRevisionId", "TEXT"], ["stableRevisionId", "TEXT"],
      ["approvedPermissions", "TEXT NOT NULL DEFAULT '[]'"], ["createdAt", "INTEGER NOT NULL DEFAULT 0"], ["updatedAt", "INTEGER NOT NULL DEFAULT 0"],
    ],
    ryze_executable_skill_revisions: [
      ["permissionsEscalation", "INTEGER NOT NULL DEFAULT 0"], ["permissionScopeApprovalId", "TEXT"], ["permissionScopeApprovedAt", "TEXT"],
      ["evidenceFileDigest", "TEXT"], ["testEvidenceDigest", "TEXT"], ["sandboxProvider", "TEXT"], ["sandboxLauncherDigest", "TEXT"], ["sandboxProbeDigest", "TEXT"], ["sandboxWorkerIdentityDigest", "TEXT"], ["sandboxBundleDigest", "TEXT"],
      ["previousActiveRevisionId", "TEXT"], ["approvalId", "TEXT"], ["approvalAt", "TEXT"],
    ],
  };
  for (const [table, columns] of Object.entries(required)) {
    const existing = new Set((sqlite.pragma(`table_info('${table}')`) as Array<{ name: string }>).map(row => row.name));
    for (const [column, definition] of columns) if (!existing.has(column)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
export function ensureExecutableSkillSchema(sqlite: Database.Database) { ensureExecutableSkillsSchema(sqlite); }

function json<T>(value: unknown): T { return JSON.parse(String(value)) as T; }
function ownerScope(ownerId: number) { return `owner:${ownerId}`; }
export function executableSkillsDataRoot(options: ExecutableSkillOptions = {}) { return path.resolve(options.dataRoot ?? ENV.localDataDir); }
export async function getExecutableSkillDatabase(options: ExecutableSkillOptions = {}) {
  const sqlite = options.sqlite ?? await getSqliteDatabase();
  ensureExecutableSkillsSchema(sqlite);
  return sqlite;
}
function parseRevision(row: Record<string, unknown>, ownerId: number): ExecutableSkillRevision {
  if (Number(row.ownerId) !== ownerId || row.ownerScope !== ownerScope(ownerId)) throw new Error("Executable skill revision is not bound to the authenticated owner.");
  assertSkillId(String(row.skillId));
  const manifest = json<ExecutableSkillManifest>(row.manifest);
  const record: ExecutableSkillRevision = {
    revisionId: String(row.revisionId), ownerId, ownerScope: String(row.ownerScope), skillId: String(row.skillId),
    revisionLabel: String(row.revisionLabel), stageId: String(row.stageId), status: String(row.status) as ExecutableSkillStatus,
    manifest, manifestDigest: String(row.manifestDigest), contentDigest: String(row.contentDigest),
    permissionsDigest: String(row.permissionsDigest), findingsDigest: String(row.findingsDigest),
    declaredPermissions: json<string[]>(row.declaredPermissions), approvedPermissions: json<string[]>(row.approvedPermissions),
    evidenceDigest: row.evidenceDigest ? String(row.evidenceDigest) : null,
    evidenceFileDigest: row.evidenceFileDigest ? String(row.evidenceFileDigest) : null,
    testEvidenceDigest: row.testEvidenceDigest ? String(row.testEvidenceDigest) : null,
    riskVerdict: String(row.riskVerdict) as "allowed" | "rejected", findings: json<Array<Record<string, unknown>>>(row.findings),
    provenance: json<Record<string, unknown>>(row.provenance), fileListing: json<ExecutableSkillRevision["fileListing"]>(row.fileListing),
    sourceLabel: String(row.sourceLabel), stagedDir: String(row.stagedDir),
    approvalId: row.approvalId ? String(row.approvalId) : null, approvalAt: row.approvalAt ? String(row.approvalAt) : null,
    permissionScopeApprovalId: row.permissionScopeApprovalId ? String(row.permissionScopeApprovalId) : null,
    permissionScopeApprovedAt: row.permissionScopeApprovedAt ? String(row.permissionScopeApprovedAt) : null,
    permissionsEscalation: Boolean(row.permissionsEscalation), previousActiveRevisionId: row.previousActiveRevisionId ? String(row.previousActiveRevisionId) : null,
    sandboxProvider: row.sandboxProvider ? String(row.sandboxProvider) : null, sandboxLauncherDigest: row.sandboxLauncherDigest ? String(row.sandboxLauncherDigest) : null,
    sandboxProbeDigest: row.sandboxProbeDigest ? String(row.sandboxProbeDigest) : null,
    sandboxWorkerIdentityDigest: row.sandboxWorkerIdentityDigest ? String(row.sandboxWorkerIdentityDigest) : null,
    sandboxBundleDigest: row.sandboxBundleDigest ? String(row.sandboxBundleDigest) : null,
    createdAt: Number(row.createdAt), updatedAt: Number(row.updatedAt),
  };
  if (manifestDigest(manifest) !== record.manifestDigest || digest(record.fileListing) !== record.contentDigest || record.findingsDigest !== skillFindingsDigest(record.contentDigest, record.manifestDigest, record.findings as unknown as import("./governedExecutableSkillInspection").ExecutableSkillFinding[], record.provenance)) throw new Error("Executable skill stored digest does not match its immutable metadata/provenance.");
  if (!EXECUTABLE_SKILL_STATUSES.includes(record.status)) throw new Error("Executable skill revision has an invalid lifecycle state.");
  return record;
}
export function manifestDigest(manifest: ExecutableSkillManifest) { return digest(manifest); }
export function createSkillRecord(ownerId: number, skillId: string): ExecutableSkillRecord {
  assertOwnerId(ownerId); assertSkillId(skillId);
  return { ownerId, ownerScope: ownerScope(ownerId), skillId, activeRevisionId: null, stableRevisionId: null, approvedPermissions: [], createdAt: Date.now(), updatedAt: Date.now() };
}

export class ExecutableSkillStore {
  readonly sqlite: Database.Database;
  constructor(sqlite: Database.Database) { this.sqlite = sqlite; ensureExecutableSkillsSchema(sqlite); }
  static async open(options: ExecutableSkillOptions = {}) { return new ExecutableSkillStore(await getExecutableSkillDatabase(options)); }
  getSkill(ownerId: number, skillId: string, create = false) {
    assertOwnerId(ownerId); assertSkillId(skillId);
    let row = this.sqlite.prepare("SELECT * FROM ryze_executable_skills WHERE ownerId = ? AND skillId = ?").get(ownerId, skillId) as Record<string, unknown> | undefined;
    if (!row && create) {
      const value = createSkillRecord(ownerId, skillId);
      this.sqlite.prepare("INSERT OR IGNORE INTO ryze_executable_skills (ownerId, ownerScope, skillId, activeRevisionId, stableRevisionId, approvedPermissions, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?)").run(value.ownerId, value.ownerScope, value.skillId, null, null, "[]", value.createdAt, value.updatedAt);
      row = this.sqlite.prepare("SELECT * FROM ryze_executable_skills WHERE ownerId = ? AND skillId = ?").get(ownerId, skillId) as Record<string, unknown>;
    }
    if (!row) return null;
    if (Number(row.ownerId) !== ownerId || row.ownerScope !== ownerScope(ownerId) || row.skillId !== skillId) throw new Error("Executable skill record ownership mismatch.");
    return { ownerId, ownerScope: String(row.ownerScope), skillId, activeRevisionId: row.activeRevisionId ? String(row.activeRevisionId) : null, stableRevisionId: row.stableRevisionId ? String(row.stableRevisionId) : null, approvedPermissions: json<string[]>(row.approvedPermissions), createdAt: Number(row.createdAt), updatedAt: Number(row.updatedAt) } as ExecutableSkillRecord;
  }
  listSkills(ownerId: number, limit = 30) {
    assertOwnerId(ownerId);
    const rows = this.sqlite.prepare("SELECT * FROM ryze_executable_skills WHERE ownerId = ? ORDER BY updatedAt DESC LIMIT ?").all(ownerId, Math.min(Math.max(limit, 1), 50)) as Array<{ skillId: string }>;
    return rows.map(row => this.getSkill(ownerId, row.skillId)!);
  }
  getRevision(ownerId: number, revisionId: string) {
    assertOwnerId(ownerId);
    if (!/^skill_revision_[A-Za-z0-9_-]{8,80}$/.test(revisionId)) throw new Error("Executable skill revision id is invalid.");
    const row = this.sqlite.prepare("SELECT * FROM ryze_executable_skill_revisions WHERE revisionId = ? AND ownerId = ?").get(revisionId, ownerId) as Record<string, unknown> | undefined;
    return row ? parseRevision(row, ownerId) : null;
  }
  listRevisions(ownerId: number, skillId: string, limit = 100) {
    assertOwnerId(ownerId); assertSkillId(skillId);
    const rows = this.sqlite.prepare("SELECT * FROM ryze_executable_skill_revisions WHERE ownerId = ? AND skillId = ? ORDER BY createdAt ASC LIMIT ?").all(ownerId, skillId, Math.min(Math.max(limit, 1), 100)) as Array<Record<string, unknown>>;
    return rows.map(row => parseRevision(row, ownerId));
  }
  saveRevision(revision: ExecutableSkillRevision) {
    assertOwnerId(revision.ownerId); assertSkillId(revision.skillId);
    if (revision.ownerScope !== ownerScope(revision.ownerId) || !revision.stagedDir || revision.manifestDigest !== manifestDigest(revision.manifest) || revision.contentDigest !== digest(revision.fileListing) || revision.permissionsDigest !== digest(Array.from(new Set(revision.declaredPermissions)).sort())) throw new Error("Executable skill revision binding or digest is invalid.");
    this.getSkill(revision.ownerId, revision.skillId, true);
    this.sqlite.prepare(`INSERT INTO ryze_executable_skill_revisions
      (revisionId,ownerId,ownerScope,skillId,revisionLabel,stageId,status,manifest,manifestDigest,contentDigest,permissionsDigest,findingsDigest,declaredPermissions,approvedPermissions,evidenceDigest,evidenceFileDigest,testEvidenceDigest,riskVerdict,findings,provenance,fileListing,sourceLabel,stagedDir,approvalId,approvalAt,permissionScopeApprovalId,permissionScopeApprovedAt,permissionsEscalation,previousActiveRevisionId,sandboxProvider,sandboxLauncherDigest,sandboxProbeDigest,createdAt,updatedAt)
      VALUES (@revisionId,@ownerId,@ownerScope,@skillId,@revisionLabel,@stageId,@status,@manifest,@manifestDigest,@contentDigest,@permissionsDigest,@findingsDigest,@declaredPermissions,@approvedPermissions,@evidenceDigest,@evidenceFileDigest,@testEvidenceDigest,@riskVerdict,@findings,@provenance,@fileListing,@sourceLabel,@stagedDir,@approvalId,@approvalAt,@permissionScopeApprovalId,@permissionScopeApprovedAt,@permissionsEscalation,@previousActiveRevisionId,@sandboxProvider,@sandboxLauncherDigest,@sandboxProbeDigest,@createdAt,@updatedAt)`).run({
      ...revision,
      manifest: canonicalJson(revision.manifest), findings: canonicalJson(revision.findings), provenance: canonicalJson(revision.provenance), fileListing: canonicalJson(revision.fileListing),
      declaredPermissions: canonicalJson(revision.declaredPermissions), approvedPermissions: canonicalJson(revision.approvedPermissions), permissionsEscalation: revision.permissionsEscalation ? 1 : 0,
    });
  }
  updateRevision(ownerId: number, revisionId: string, patch: Partial<ExecutableSkillRevision>, expected?: ExecutableSkillStatus[]) {
    return this.sqlite.transaction(() => {
      const existing = this.getRevision(ownerId, revisionId);
      if (!existing) throw new Error("Executable skill revision does not exist for this owner.");
      if (expected && !expected.includes(existing.status)) throw new Error("Executable skill lifecycle state changed; refusing stale update.");
      const next = { ...existing, ...patch, ownerId: existing.ownerId, ownerScope: existing.ownerScope, skillId: existing.skillId, revisionId: existing.revisionId, updatedAt: Date.now() };
      if (next.contentDigest !== existing.contentDigest || next.manifestDigest !== existing.manifestDigest || next.permissionsDigest !== existing.permissionsDigest || next.findingsDigest !== existing.findingsDigest || next.stagedDir !== existing.stagedDir || canonicalJson(next.manifest) !== canonicalJson(existing.manifest)) throw new Error("Executable skill immutable fields cannot be changed.");
      const columns = Object.keys(patch).filter(key => key in existing && !["ownerId", "ownerScope", "skillId", "revisionId", "createdAt", "updatedAt"].includes(key));
      if (!columns.length) return existing;
      const assignments = [...columns, "updatedAt"].map(key => `${key} = @${key}`).join(", ");
      const result = this.sqlite.prepare(`UPDATE ryze_executable_skill_revisions SET ${assignments} WHERE revisionId = @revisionId AND ownerId = @ownerId AND ownerScope = @ownerScope AND status = @expectedStatus`).run({
        ...next, updatedAt: next.updatedAt, revisionId, ownerId, ownerScope: ownerScope(ownerId), expectedStatus: existing.status,
        ...Object.fromEntries(Object.entries(next).map(([key, value]) => [key, typeof value === "object" && value !== null ? canonicalJson(value) : typeof value === "boolean" ? Number(value) : value])),
      });
      if (result.changes !== 1) throw new Error("Executable skill revision update lost its ownership/state race.");
      return this.getRevision(ownerId, revisionId)!;
    })();
  }
  updateSkill(record: ExecutableSkillRecord) {
    assertOwnerId(record.ownerId); assertSkillId(record.skillId);
    if (record.ownerScope !== ownerScope(record.ownerId)) throw new Error("Executable skill pointer ownership mismatch.");
    record.updatedAt = Date.now();
    const result = this.sqlite.prepare("UPDATE ryze_executable_skills SET activeRevisionId = ?, stableRevisionId = ?, approvedPermissions = ?, updatedAt = ? WHERE ownerId = ? AND skillId = ? AND ownerScope = ?").run(record.activeRevisionId, record.stableRevisionId, canonicalJson(record.approvedPermissions), record.updatedAt, record.ownerId, record.skillId, record.ownerScope);
    if (result.changes !== 1) throw new Error("Executable skill pointer update failed its owner binding.");
    return this.getSkill(record.ownerId, record.skillId)!;
  }
  event(ownerId: number, skillId: string, revisionId: string | null, action: string, detail: Record<string, unknown> = {}) {
    assertOwnerId(ownerId); assertSkillId(skillId);
    if (!/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(action)) throw new Error("Executable skill event action is invalid.");
    this.getSkill(ownerId, skillId, true);
    const event: ExecutableSkillEvent = { eventId: `skill_event_${crypto.randomBytes(12).toString("base64url")}`, ownerId, skillId, revisionId, action, detail, createdAt: Date.now() };
    this.sqlite.prepare("INSERT INTO ryze_executable_skill_events (eventId, ownerId, skillId, revisionId, action, detail, createdAt) VALUES (?,?,?,?,?,?,?)").run(event.eventId, ownerId, skillId, revisionId, action, canonicalJson(detail), event.createdAt);
    return event;
  }
  updateEvent(ownerId: number, eventId: string, action: string, detail: Record<string, unknown>) {
    const result = this.sqlite.prepare("UPDATE ryze_executable_skill_events SET action = ?, detail = ? WHERE eventId = ? AND ownerId = ? AND action = 'RUN_STARTED'").run(action, canonicalJson(detail), eventId, ownerId);
    if (result.changes !== 1) throw new Error("Executable skill run journal is missing, foreign, or already terminal.");
  }
  listEvents(ownerId: number, skillId?: string, limit = 50) {
    assertOwnerId(ownerId);
    const rows = skillId ? this.sqlite.prepare("SELECT * FROM ryze_executable_skill_events WHERE ownerId = ? AND skillId = ? ORDER BY createdAt DESC LIMIT ?").all(ownerId, skillId, Math.min(limit, 100)) : this.sqlite.prepare("SELECT * FROM ryze_executable_skill_events WHERE ownerId = ? ORDER BY createdAt DESC LIMIT ?").all(ownerId, Math.min(limit, 100));
    return (rows as Array<Record<string, unknown>>).map(row => {
      if (Number(row.ownerId) !== ownerId) throw new Error("Executable skill event ownership mismatch.");
      return { eventId: String(row.eventId), ownerId, skillId: String(row.skillId), revisionId: row.revisionId ? String(row.revisionId) : null, action: String(row.action), detail: json<Record<string, unknown>>(row.detail), createdAt: Number(row.createdAt) } as ExecutableSkillEvent;
    });
  }
  reconcileRunning(ownerId: number) {
    assertOwnerId(ownerId);
    const rows = this.sqlite.prepare("SELECT * FROM ryze_executable_skill_events WHERE ownerId = ? AND action = 'RUN_STARTED' ORDER BY createdAt ASC LIMIT 100").all(ownerId) as Array<Record<string, unknown>>;
    return this.sqlite.transaction(() => {
      const interrupted: string[] = [];
      for (const row of rows) {
        if (Number(row.ownerId) !== ownerId || !row.revisionId) throw new Error("Executable skill journal ownership mismatch.");
        const revision = this.getRevision(ownerId, String(row.revisionId));
        if (!revision) throw new Error("Executable skill journal references an unknown revision.");
        const detail = json<Record<string, unknown>>(row.detail);
        this.updateEvent(ownerId, String(row.eventId), "RUN_INTERRUPTED", { ...detail, reason: "Restart reconciliation: process outcome is uncertain; no automatic replay." });
        interrupted.push(String(row.eventId));
      }
      return interrupted;
    })();
  }
}

export function assertStagingRoot(root: string) {
  if (!path.isAbsolute(root) || root.length > 4096) throw new Error("Executable skill data root must be an absolute bounded local path.");
  if (fs.existsSync(root)) {
    if (fs.lstatSync(root).isSymbolicLink() || !fs.statSync(root).isDirectory()) throw new Error("Executable skill data root must be a real directory, not a symlink.");
  }
  const skills = path.join(root, "governed-workspaces", "skills");
  for (const dir of [root, path.dirname(skills), skills]) {
    if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw new Error("Executable skill workspace ancestors must not be symlinks.");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.statSync(dir).isDirectory()) throw new Error("Executable skill workspace is not a directory.");
  }
  return skills;
}
export function persistInspection(stageId: string, root: string, inspection: ExecutableSkillInspection) {
  const stagedDir = path.join(assertStagingRoot(root), stageId);
  fs.mkdirSync(stagedDir, { recursive: false, mode: 0o700 });
  for (const file of inspection.files) {
    const dest = path.join(stagedDir, file.path);
    const parent = path.dirname(dest);
    if (parent !== stagedDir) fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    fs.writeFileSync(dest, file.bytes, { flag: "wx", mode: 0o400 });
  }
  const metadata = {
    "manifest.json": canonicalJson(inspection.manifest), "file-listing.json": canonicalJson(inspection.fileListing),
    "findings.json": canonicalJson(inspection.findings), "provenance.json": canonicalJson(inspection.provenance),
  };
  for (const [name, content] of Object.entries(metadata)) fs.writeFileSync(path.join(stagedDir, name), content, { flag: "wx", mode: 0o400 });
  freezeTree(stagedDir);
  return stagedDir;
}
export function freezeTree(dir: string) {
  for (const name of fs.readdirSync(dir)) {
    const target = path.join(dir, name);
    if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Executable skill tree contains a forbidden symlink.");
    if (fs.statSync(target).isDirectory()) freezeTree(target);
    else fs.chmodSync(target, 0o400);
  }
  fs.chmodSync(dir, 0o500);
}
export function unfreezeTree(dir: string) {
  if (!fs.existsSync(dir)) return;
  fs.chmodSync(dir, 0o700);
  for (const name of fs.readdirSync(dir)) {
    const target = path.join(dir, name);
    if (fs.lstatSync(target).isSymbolicLink()) continue;
    if (fs.statSync(target).isDirectory()) unfreezeTree(target);
    else fs.chmodSync(target, 0o600);
  }
}
export function verifyStagedFiles(revision: ExecutableSkillRevision, dataRoot: string) {
  const expectedRoot = path.join(assertStagingRoot(dataRoot), revision.stageId);
  // Never trust a stored absolute path outside the configured workspace root.
  if (path.resolve(revision.stagedDir) !== path.resolve(expectedRoot) || fs.realpathSync(revision.stagedDir) !== path.resolve(revision.stagedDir)) throw new Error("Executable skill staged path is outside its owner-managed workspace root.");
  for (const file of revision.fileListing) {
    assertSafeRevisionPath(file.path);
    const target = path.join(revision.stagedDir, file.path);
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== file.size) throw new Error("Executable skill staged content changed; execution blocked.");
    const bytes = fs.readFileSync(target);
    if (bytes.length > 256 * 1024 || sha256(bytes) !== file.sha256) throw new Error("Executable skill tamper detected: staged file digest mismatch.");
  }
  const manifestBytes = fs.readFileSync(path.join(revision.stagedDir, "manifest.json"), "utf8");
  if (manifestBytes !== canonicalJson(revision.manifest) || manifestDigest(JSON.parse(manifestBytes) as ExecutableSkillManifest) !== revision.manifestDigest) throw new Error("Executable skill manifest tamper detected.");
  const currentFiles = collectStagedFiles(revision.stagedDir);
  if (digest(currentFiles) !== revision.contentDigest) throw new Error("Executable skill staged file listing changed; execution blocked.");
}
export function assertSafeRevisionPath(value: string) {
  if (!value || value.length > 180 || path.posix.isAbsolute(value) || value.includes("\\") || value.split("/").some(segment => !segment || segment === ".." || segment === ".")) throw new Error("Executable skill file path is invalid.");
}
export function collectStagedFiles(root: string, relative = ""): Array<{ path: string; size: number; sha256: string }> {
  const listing: Array<{ path: string; size: number; sha256: string }> = [];
  let total = 0;
  function walk(rel: string, depth: number) {
    if (depth > 16) throw new Error("Executable skill staged nesting exceeds limit.");
    for (const name of fs.readdirSync(path.join(root, rel)).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      if (child.endsWith(".json") && (child === "manifest.json" || child === "file-listing.json" || child === "findings.json" || child === "provenance.json" || child === "evidence.json" || child.startsWith(".ryze-"))) continue;
      assertSafeRevisionPath(child);
      const target = path.join(root, child);
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) throw new Error("Executable skill staged tree contains a symlink.");
      if (stat.isDirectory()) { walk(child, depth + 1); continue; }
      if (!stat.isFile() || stat.size > 256 * 1024) throw new Error("Executable skill staged tree contains an invalid file.");
      total += stat.size;
      if (total > 8 * 1024 * 1024 || listing.length >= 256) throw new Error("Executable skill staged tree exceeds bounds.");
      const bytes = fs.readFileSync(target);
      if (bytes.length !== stat.size) throw new Error("Executable skill staged file changed during verification.");
      listing.push({ path: child, size: bytes.length, sha256: sha256(bytes) });
    }
  }
  walk(relative, 0);
  return listing;
}
