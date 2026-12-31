import type Database from "better-sqlite3";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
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
  CREATE INDEX IF NOT EXISTS ryze_executable_skill_events_owner_action_idx ON ryze_executable_skill_events(ownerId, action, createdAt);
  CREATE TABLE IF NOT EXISTS ryze_executable_skill_runtimes (
    ownerId INTEGER PRIMARY KEY NOT NULL,
    ownerScope TEXT NOT NULL,
    processId INTEGER NOT NULL,
    processInstanceDigest TEXT NOT NULL,
    runtimeInstanceId TEXT NOT NULL,
    heartbeatAt INTEGER NOT NULL
  );`);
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

type ProcessInstance = { processId: number; digest: string };
type RuntimeRecord = ProcessInstance & { runtimeInstanceId: string; heartbeatAt: number };
const activeJournalIds = new Set<string>();
let processInstanceCache: ProcessInstance | null | undefined;

function readLinuxProcessIdentity(processId: number): ProcessInstance | null {
  try {
    const stat = fs.readFileSync(`/proc/${processId}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
    const startTicks = fields[19];
    if (!/^[0-9]+$/.test(startTicks)) return null;
    const bootId = fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    if (!/^[A-Za-z0-9-]{8,64}$/.test(bootId)) return null;
    return { processId, digest: crypto.createHash("sha256").update(`linux|${bootId}|${processId}|${startTicks}`).digest("hex") };
  } catch { return null; }
}

function inspectWindowsProcess(processId: number): ProcessInstance | "absent" | null {
  const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const source = 'try { $p=[System.Diagnostics.Process]::GetProcessById([int]$args[0]); Write-Output ("RYZE_PROCESS_INSTANCE:{0}:{1}" -f $p.Id, $p.StartTime.ToUniversalTime().ToFileTimeUtc()) } catch [System.ArgumentException] { Write-Output "RYZE_PROCESS_ABSENT" } catch { Write-Output "RYZE_PROCESS_UNKNOWN" }';
  try {
    const output = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", source, String(processId)], { encoding: "utf8", timeout: 10_000, maxBuffer: 4096, windowsHide: true });
    if (/RYZE_PROCESS_ABSENT/.test(output)) return "absent";
    const match = output.match(/RYZE_PROCESS_INSTANCE:(\d+):(\d+)/);
    if (!match || Number(match[1]) !== processId) return null;
    return { processId, digest: crypto.createHash("sha256").update(`win32|${processId}|${match[2]}`).digest("hex") };
  } catch { return null; }
}

function currentProcessInstance(): ProcessInstance | null {
  if (processInstanceCache !== undefined) return processInstanceCache;
  const processId = process.pid;
  processInstanceCache = process.platform === "linux"
    ? readLinuxProcessIdentity(processId)
    : process.platform === "win32" ? (() => { const value = inspectWindowsProcess(processId); return value === "absent" || value === null ? null : value; })()
      : { processId, digest: crypto.createHash("sha256").update(`${process.platform}|${processId}|${Math.floor(Date.now() - process.uptime() * 1000)}`).digest("hex") };
  return processInstanceCache;
}

/** Alive requires matching OS PID/start identity; a reused PID is not the old run owner. */
function inspectPriorProcess(record: RuntimeRecord): "alive" | "absent" | "unknown" {
  if (!Number.isSafeInteger(record.processId) || record.processId < 1 || !/^[a-f0-9]{64}$/.test(record.digest)) return "unknown";
  const current = currentProcessInstance();
  if (current?.processId === record.processId && current.digest === record.digest) return "alive";
  if (process.platform === "linux" && !fs.existsSync(`/proc/${record.processId}/stat`)) return "absent";
  const observed = process.platform === "linux" ? readLinuxProcessIdentity(record.processId)
    : process.platform === "win32" ? inspectWindowsProcess(record.processId) : null;
  if (observed === "absent") return "absent";
  if (observed === null) return "unknown";
  return observed.digest === record.digest ? "alive" : "absent";
}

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

  private runtimeRecord(ownerId: number): RuntimeRecord | null {
    const row = this.sqlite.prepare("SELECT * FROM ryze_executable_skill_runtimes WHERE ownerId = ?").get(ownerId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (Number(row.ownerId) !== ownerId || row.ownerScope !== ownerScope(ownerId)) throw new Error("Executable skill runtime evidence has foreign owner scope.");
    const record = { processId: Number(row.processId), digest: String(row.processInstanceDigest), runtimeInstanceId: String(row.runtimeInstanceId), heartbeatAt: Number(row.heartbeatAt) };
    if (!/^[a-f0-9]{64}$/.test(record.digest) || !/^[A-Za-z0-9_-]{16,128}$/.test(record.runtimeInstanceId) || !Number.isFinite(record.heartbeatAt)) throw new Error("Executable skill runtime evidence is malformed; recovery is blocked.");
    return record;
  }

  private saveRuntime(ownerId: number, instance: ProcessInstance) {
    const runtimeInstanceId = `runtime_${crypto.randomBytes(16).toString("hex")}`;
    this.sqlite.prepare("INSERT OR REPLACE INTO ryze_executable_skill_runtimes (ownerId, ownerScope, processId, processInstanceDigest, runtimeInstanceId, heartbeatAt) VALUES (?,?,?,?,?,?)").run(ownerId, ownerScope(ownerId), instance.processId, instance.digest, runtimeInstanceId, Date.now());
  }

  /** Atomic owner-wide journal claim. No stale journal is ever silently replaced. */
  claimRunJournal(ownerId: number, skillId: string, revisionId: string, detail: Record<string, unknown> = {}) {
    assertOwnerId(ownerId);
    assertSkillId(skillId);
    const instance = currentProcessInstance();
    if (!instance) throw new Error("Executable skill process instance cannot be verified; journal ownership is uncertain and execution is blocked.");
    const event = this.sqlite.transaction(() => {
      const runtime = this.runtimeRecord(ownerId);
      if (runtime && (runtime.processId !== instance.processId || runtime.digest !== instance.digest)) throw new Error("Executable skill runtime ownership changed or the previous process ended uncertainly; explicit startup recovery is required. No live journal was changed.");
      const rows = this.sqlite.prepare("SELECT eventId FROM ryze_executable_skill_events WHERE ownerId = ? AND action = 'RUN_STARTED' ORDER BY createdAt ASC LIMIT 100").all(ownerId) as Array<{ eventId: string }>;
      if (rows.length) throw new Error("An executable skill run journal is already RUN_STARTED for this owner. A concurrent or uncertain live run is refused; no journal was reconciled or replayed.");
      if (!runtime) this.saveRuntime(ownerId, instance);
      return this.event(ownerId, skillId, revisionId, "RUN_STARTED", { ...detail, runtimeInstanceId: runtime?.runtimeInstanceId ?? this.runtimeRecord(ownerId)!.runtimeInstanceId, ownerProcessId: instance.processId, noReplay: true });
    }).immediate();
    activeJournalIds.add(event.eventId);
    return event;
  }

  heartbeatRunning(ownerId: number) {
    assertOwnerId(ownerId);
    const instance = currentProcessInstance();
    if (!instance) throw new Error("Executable skill runtime heartbeat cannot be verified.");
    const result = this.sqlite.prepare("UPDATE ryze_executable_skill_runtimes SET heartbeatAt = ? WHERE ownerId = ? AND ownerScope = ? AND processId = ? AND processInstanceDigest = ?").run(Date.now(), ownerId, ownerScope(ownerId), instance.processId, instance.digest);
    if (result.changes !== 1) throw new Error("Executable skill live runtime heartbeat lost its owner/process binding.");
  }

  finishRunJournal(ownerId: number, eventId: string, action: string, detail: Record<string, unknown>) {
    this.updateEvent(ownerId, eventId, action, detail);
    activeJournalIds.delete(eventId);
  }

  /** Startup/recovery only. Routine status/stage/run must never call this. */
  reconcileRunning(ownerId: number, options: { startup: true }) {
    assertOwnerId(ownerId);
    if (options?.startup !== true) throw new Error("Executable skill journal reconciliation is startup/recovery-only. Routine lifecycle and status reads must not interrupt live runs.");
    const instance = currentProcessInstance();
    if (!instance) throw new Error("Executable skill runtime instance is unknown; recovery is refused.");
    const previous = this.runtimeRecord(ownerId);
    const rows = this.sqlite.prepare("SELECT * FROM ryze_executable_skill_events WHERE ownerId = ? AND action = 'RUN_STARTED' ORDER BY createdAt ASC LIMIT 101").all(ownerId) as Array<Record<string, unknown>>;
    if (rows.length > 100) throw new Error("Executable skill recovery has more than the bounded 100 live journal entries; recovery is blocked.");
    if (rows.some(row => activeJournalIds.has(String(row.eventId)))) throw new Error("An executable skill run is active in this process; live journal recovery is refused.");
    if (rows.length && !previous) throw new Error("Executable skill journals lack prior process-instance evidence. Ownership is uncertain; automatic reconciliation is refused.");
    if (previous && inspectPriorProcess(previous) !== "absent") throw new Error("The executable skill journal owner process is live or its termination cannot be proven. Uncertain journals remain RUN_STARTED and block replacement runs; no replay is permitted.");
    return this.sqlite.transaction(() => {
      const now = this.runtimeRecord(ownerId);
      if ((now?.digest ?? null) !== (previous?.digest ?? null) || (now?.processId ?? null) !== (previous?.processId ?? null)) throw new Error("Executable skill runtime ownership changed during recovery; recovery is refused.");
      const journalRows = this.sqlite.prepare("SELECT * FROM ryze_executable_skill_events WHERE ownerId = ? AND action = 'RUN_STARTED' ORDER BY createdAt ASC LIMIT 101").all(ownerId) as Array<Record<string, unknown>>;
      if (journalRows.length > 100) throw new Error("Executable skill recovery exceeds its bounded journal count.");
      if (!previous) {
        if (journalRows.length) throw new Error("Executable skill recovery lacks prior runtime evidence; no journal was changed.");
        this.saveRuntime(ownerId, instance);
        return [];
      }
      this.saveRuntime(ownerId, instance);
      const interrupted: string[] = [];
      for (const row of journalRows) {
        if (Number(row.ownerId) !== ownerId || !row.revisionId) throw new Error("Executable skill journal ownership mismatch.");
        const revision = this.getRevision(ownerId, String(row.revisionId));
        if (!revision) throw new Error("Executable skill journal references an unknown revision.");
        const detail = json<Record<string, unknown>>(row.detail);
        this.updateEvent(ownerId, String(row.eventId), "RUN_INTERRUPTED", { ...detail, reason: "Restart reconciliation: process outcome is uncertain; no automatic replay." });
        activeJournalIds.delete(String(row.eventId));
        interrupted.push(String(row.eventId));
      }
      return interrupted;
    }).immediate();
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
