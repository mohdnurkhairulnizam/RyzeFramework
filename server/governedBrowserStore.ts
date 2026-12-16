import crypto from "node:crypto";
import path from "node:path";
import type Database from "better-sqlite3";
import { browserDigest, canonicalBrowserValue, BROWSER_ACTION_ACTIONS, type BrowserActionKind } from "./governedBrowserPolicy";
export type BrowserSessionState = "CREATED" | "RUNNING" | "CLOSED" | "INTERRUPTED" | "FAILED";
export type BrowserActionState = "PREPARED" | "EXECUTING" | "SUCCEEDED" | "FAILED" | "INTERRUPTED" | "CANCELLED";
export type BrowserSessionBinding = { ownerId: number; taskId: string; chatId: string; senderId: string };
export type BrowserSessionRecord = BrowserSessionBinding & {
  sessionId: string; state: BrowserSessionState; profileDir: string; downloadDir: string; visible: boolean; pid: number | null;
  processIdentity: string | null; executable: string | null; currentUrl: string; targetId: string | null; screenshotFileId: string | null;
  createdAt: number; updatedAt: number; lastActivityAt: number; status: string; stopReason: string | null;
};
export type BrowserActionRecord = { ownerId: number; actionId: string; sessionId: string; actionDigest: string; kind: BrowserActionKind; state: BrowserActionState; payloadHash: string; summary: Record<string, unknown>; result: Record<string, unknown> | null; createdAt: number; expiresAt: number; startedAt: number | null; finishedAt: number | null; stopReason: string | null };
const idPattern = /^[A-Za-z0-9_-]{8,100}$/;
const active = new Set<BrowserSessionState>(["CREATED", "RUNNING"]);
const terminal = new Set<BrowserSessionState>(["CLOSED", "INTERRUPTED", "FAILED"]);
export function assertBrowserOwner(ownerId: number) { if (!Number.isSafeInteger(ownerId) || ownerId < 1) throw new Error("Browser requires an authenticated owner."); }
export function assertBrowserIdentifier(value: string, label: string) { if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new Error(`Browser ${label} binding is invalid.`); }
function clean(value: string, max = 500): string { return value.replace(/[\r\n\t\0]/g, " ").slice(0, max); }
function noSecret(value: unknown): void {
  if (typeof value === "string" && (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:Bearer\s+)[A-Za-z0-9._~+/=-]{16,}|(?:api[_ -]?key|password|secret|token)\s*[:=]\s*[^\s,;]{8,}/i.test(value))) throw new Error("Browser metadata contains secret-like content.");
  if (value && typeof value === "object") for (const child of Object.values(value)) noSecret(child);
}
function sanitizeSummary(summary: Record<string, unknown>): Record<string, unknown> {
  noSecret(summary);
  const parsed = JSON.parse(canonicalBrowserValue(summary));
  if (Buffer.byteLength(JSON.stringify(parsed), "utf8") > 4096) throw new Error("Browser action summary exceeds bounds.");
  return parsed;
}
/** Additive, idempotent bootstrap; no Drizzle or shared migration files are touched. */
export function ensureBrowserSchema(sqlite: Database.Database) {
  sqlite.pragma("recursive_triggers = ON");
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_browser_sessions (
    sessionId TEXT PRIMARY KEY NOT NULL, ownerId INTEGER NOT NULL, taskId TEXT NOT NULL,
    chatId TEXT NOT NULL, senderId TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('CREATED','RUNNING','CLOSED','INTERRUPTED','FAILED')),
    profileDir TEXT NOT NULL, downloadDir TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 0, pid INTEGER,
    processIdentity TEXT, executable TEXT, currentUrl TEXT NOT NULL DEFAULT 'about:blank', targetId TEXT,
    screenshotFileId TEXT, status TEXT NOT NULL DEFAULT '', stopReason TEXT, createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL, lastActivityAt INTEGER NOT NULL, UNIQUE(ownerId, taskId), UNIQUE(ownerId, sessionId)
  );
  CREATE INDEX IF NOT EXISTS ryze_browser_sessions_owner_state ON ryze_browser_sessions(ownerId,state,updatedAt);
  CREATE TABLE IF NOT EXISTS ryze_browser_actions (
    ownerId INTEGER NOT NULL, actionId TEXT NOT NULL, sessionId TEXT NOT NULL, actionDigest TEXT NOT NULL,
    kind TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('PREPARED','EXECUTING','SUCCEEDED','FAILED','INTERRUPTED','CANCELLED')),
    payloadHash TEXT NOT NULL, summary TEXT NOT NULL, result TEXT, createdAt INTEGER NOT NULL,
    expiresAt INTEGER NOT NULL, startedAt INTEGER, finishedAt INTEGER, stopReason TEXT,
    PRIMARY KEY(ownerId,actionId), UNIQUE(ownerId,actionDigest),
    FOREIGN KEY(ownerId,sessionId) REFERENCES ryze_browser_sessions(ownerId,sessionId) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS ryze_browser_actions_owner_session ON ryze_browser_actions(ownerId,sessionId,createdAt);`);
  const columns = sqlite.pragma("table_info('ryze_browser_sessions')") as Array<{ name: string }>;
  for (const name of ["processIdentity", "executable", "targetId", "screenshotFileId"]) if (!columns.some(column => column.name === name)) sqlite.exec(`ALTER TABLE ryze_browser_sessions ADD COLUMN ${name} TEXT`);
  sqlite.exec("CREATE TRIGGER IF NOT EXISTS ryze_browser_sessions_owner_guard BEFORE UPDATE ON ryze_browser_sessions WHEN OLD.ownerId != NEW.ownerId OR OLD.taskId != NEW.taskId OR OLD.sessionId != NEW.sessionId OR OLD.profileDir != NEW.profileDir OR OLD.downloadDir != NEW.downloadDir OR OLD.chatId != NEW.chatId OR OLD.senderId != NEW.senderId BEGIN SELECT RAISE(ABORT, 'browser session binding is immutable'); END;");
}
export class SQLiteBrowserSessionStore {
  constructor(readonly sqlite: Database.Database, private readonly maxConcurrent = 1, private readonly now: () => number = Date.now, private readonly ttlMs = 10 * 60_000) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 1) throw new Error("Browser concurrency must be exactly one per owner.");
    if (ttlMs < 60_000 || ttlMs > 30 * 60_000) throw new Error("Browser approval TTL is out of bounds.");
    ensureBrowserSchema(sqlite);
  }
  private parse(row: Record<string, any>): BrowserSessionRecord {
    return { sessionId: row.sessionId, ownerId: Number(row.ownerId), taskId: row.taskId, chatId: row.chatId, senderId: row.senderId,
      state: row.state, profileDir: row.profileDir, downloadDir: row.downloadDir, visible: row.visible === 1,
      pid: row.pid === null ? null : Number(row.pid), processIdentity: row.processIdentity ?? null, executable: row.executable ?? null,
      currentUrl: row.currentUrl, targetId: row.targetId ?? null, screenshotFileId: row.screenshotFileId ?? null,
      createdAt: Number(row.createdAt), updatedAt: Number(row.updatedAt), lastActivityAt: Number(row.lastActivityAt),
      status: clean(row.status, 500), stopReason: row.stopReason ? clean(row.stopReason, 500) : null };
  }
  private raw(ownerId: number, sessionId: string): Record<string, any> {
    assertBrowserOwner(ownerId); assertBrowserIdentifier(sessionId, "session");
    const row = this.sqlite.prepare("SELECT * FROM ryze_browser_sessions WHERE ownerId = ? AND sessionId = ?").get(ownerId, sessionId) as Record<string, any> | undefined;
    if (!row) throw new Error("Browser session was not found for this owner.");
    return row;
  }
  get(ownerId: number, sessionId: string): BrowserSessionRecord { return this.parse(this.raw(ownerId, sessionId)); }
  getForTask(ownerId: number, taskId: string): BrowserSessionRecord | null { assertBrowserOwner(ownerId); assertBrowserIdentifier(taskId, "task"); const row = this.sqlite.prepare("SELECT * FROM ryze_browser_sessions WHERE ownerId = ? AND taskId = ?").get(ownerId, taskId); return row ? this.parse(row as Record<string, any>) : null; }
  list(ownerId: number, includeTerminal = true): BrowserSessionRecord[] { assertBrowserOwner(ownerId); return (this.sqlite.prepare(`SELECT * FROM ryze_browser_sessions WHERE ownerId = ? ${includeTerminal ? "" : "AND state IN ('CREATED','RUNNING')"} ORDER BY updatedAt DESC LIMIT 20`).all(ownerId) as Array<Record<string, any>>).map(row => this.parse(row)); }
  create(input: BrowserSessionBinding & { profileDir: string; downloadDir: string; visible?: boolean }): BrowserSessionRecord {
    assertBrowserOwner(input.ownerId);
    for (const [key, value] of Object.entries({ taskId: input.taskId, chatId: input.chatId, senderId: input.senderId })) assertBrowserIdentifier(value, key);
    if (path.dirname(path.resolve(input.downloadDir)) !== path.resolve(input.profileDir)) throw new Error("Browser downloads must be inside the dedicated profile.");
    return this.sqlite.transaction(() => {
      const existing = this.sqlite.prepare("SELECT * FROM ryze_browser_sessions WHERE ownerId = ? AND taskId = ?").get(input.ownerId, input.taskId);
      if (existing) return this.parse(existing as Record<string, any>);
      const count = (this.sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_browser_sessions WHERE ownerId = ? AND state IN ('CREATED','RUNNING')").get(input.ownerId) as { count: number }).count;
      if (count >= this.maxConcurrent) throw new Error("The owner already has an active browser session; close it before opening another.");
      const now = this.now(); const sessionId = `browser_${crypto.randomBytes(12).toString("base64url")}`;
      this.sqlite.prepare("INSERT INTO ryze_browser_sessions(sessionId,ownerId,taskId,chatId,senderId,state,profileDir,downloadDir,visible,status,createdAt,updatedAt,lastActivityAt) VALUES(@sessionId,@ownerId,@taskId,@chatId,@senderId,'CREATED',@profileDir,@downloadDir,@visible,'Created',@now,@now,@now)").run({ ...input, sessionId, visible: input.visible ? 1 : 0, now });
      return this.get(input.ownerId, sessionId);
    })();
  }
  assertBinding(ownerId: number, sessionId: string, binding?: Pick<BrowserSessionBinding, "chatId" | "senderId">): BrowserSessionRecord {
    const row = this.get(ownerId, sessionId);
    if (binding && (row.chatId !== binding.chatId || row.senderId !== binding.senderId)) throw new Error("Browser session is bound to a different owner chat/sender.");
    return row;
  }
  transition(ownerId: number, sessionId: string, to: BrowserSessionState, status: string, stopReason?: string) {
    return this.sqlite.transaction(() => {
      const row = this.raw(ownerId, sessionId); const current = row.state as BrowserSessionState;
      if (terminal.has(current)) { if (current === to) return this.get(ownerId, sessionId); throw new Error("Browser session is already terminal."); }
      const valid = current === "CREATED" ? ["RUNNING", "CLOSED", "FAILED", "INTERRUPTED"].includes(to) : current === "RUNNING" ? ["CLOSED", "FAILED", "INTERRUPTED"].includes(to) : false;
      if (!valid) throw new Error(`Invalid browser session transition ${current} -> ${to}.`);
      const now = this.now();
      this.sqlite.prepare("UPDATE ryze_browser_sessions SET state=?,status=?,stopReason=?,updatedAt=?,lastActivityAt=? WHERE ownerId=? AND sessionId=? AND state=?").run(to, clean(status), stopReason ? clean(stopReason) : null, now, now, ownerId, sessionId, current);
      if (terminal.has(to)) this.sqlite.prepare("UPDATE ryze_browser_actions SET state='CANCELLED',finishedAt=?,stopReason='Browser session became terminal; no replay is permitted.' WHERE ownerId=? AND sessionId=? AND state='PREPARED'").run(now, ownerId, sessionId);
      return this.get(ownerId, sessionId);
    })();
  }
  update(ownerId: number, sessionId: string, patch: { pid?: number | null; processIdentity?: string | null; executable?: string | null; currentUrl?: string; targetId?: string | null; screenshotFileId?: string; status?: string }): BrowserSessionRecord {
    const row = this.assertBinding(ownerId, sessionId); if (terminal.has(row.state)) throw new Error("Browser session is terminal.");
    const fields: string[] = []; const params: Record<string, any> = { ownerId, sessionId };
    const allowed: Record<string, string> = { pid: "pid", processIdentity: "processIdentity", executable: "executable", currentUrl: "currentUrl", targetId: "targetId", screenshotFileId: "screenshotFileId", status: "status" };
    for (const [key, column] of Object.entries(allowed)) if (patch[key as keyof typeof patch] !== undefined) { fields.push(`${column}=@${key}`); params[key] = key === "status" || key === "executable" || key === "currentUrl" ? clean(String(patch[key as keyof typeof patch]), 1000) : patch[key as keyof typeof patch]; }
    if (!fields.length) return row;
    this.sqlite.prepare(`UPDATE ryze_browser_sessions SET ${fields.join(",")},updatedAt=@now,lastActivityAt=@now WHERE ownerId=@ownerId AND sessionId=@sessionId AND state IN ('CREATED','RUNNING')`).run({ ...params, now: this.now() });
    return this.get(ownerId, sessionId);
  }
  idleCandidates(idleMs: number) { const cutoff = this.now() - idleMs; return (this.sqlite.prepare("SELECT * FROM ryze_browser_sessions WHERE state IN ('CREATED','RUNNING') AND lastActivityAt <= ? LIMIT 20").all(cutoff) as Array<Record<string, any>>).map(row => this.parse(row)); }
  private action(row: Record<string, any>): BrowserActionRecord {
    return { ownerId: Number(row.ownerId), actionId: row.actionId, sessionId: row.sessionId, actionDigest: row.actionDigest, kind: row.kind, state: row.state, payloadHash: row.payloadHash, summary: JSON.parse(row.summary), result: row.result ? JSON.parse(row.result) : null, createdAt: Number(row.createdAt), expiresAt: Number(row.expiresAt), startedAt: row.startedAt ? Number(row.startedAt) : null, finishedAt: row.finishedAt ? Number(row.finishedAt) : null, stopReason: row.stopReason ?? null };
  }
  prepareAction(input: { ownerId: number; sessionId: string; kind: BrowserActionKind; actionDigest: string; payload: unknown; summary: Record<string, unknown> }): BrowserActionRecord {
    const session = this.assertBinding(input.ownerId, input.sessionId);
    if (session.state !== "RUNNING") throw new Error("Browser must be RUNNING before preparing an action.");
    if (!BROWSER_ACTION_ACTIONS.includes(input.kind) || !/^[a-f0-9]{64}$/.test(input.actionDigest)) throw new Error("Invalid browser action approval digest.");
    const summary = sanitizeSummary(input.summary); const payloadHash = browserDigest(input.payload);
    return this.sqlite.transaction(() => {
      const existing = this.sqlite.prepare("SELECT * FROM ryze_browser_actions WHERE ownerId=? AND actionDigest=?").get(input.ownerId, input.actionDigest) as Record<string, any> | undefined;
      if (existing) { const action = this.action(existing); if (action.sessionId !== input.sessionId || action.kind !== input.kind || action.payloadHash !== payloadHash) throw new Error("Browser action digest was already bound to different input."); return action; }
      const pending = (this.sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_browser_actions WHERE ownerId=? AND state IN ('PREPARED','EXECUTING')").get(input.ownerId) as { count: number }).count;
      if (pending >= 10) throw new Error("Browser approval queue is full.");
      const now = this.now(); const actionId = `action_${crypto.randomBytes(12).toString("base64url")}`;
      this.sqlite.prepare("INSERT INTO ryze_browser_actions(ownerId,actionId,sessionId,actionDigest,kind,state,payloadHash,summary,createdAt,expiresAt) VALUES(?,?,?,?,?,'PREPARED',?,?,?,?)").run(input.ownerId,actionId,input.sessionId,input.actionDigest,input.kind,payloadHash,JSON.stringify(summary),now,now+this.ttlMs);
      return this.getAction(input.ownerId, actionId);
    })();
  }
  getAction(ownerId: number, actionId: string): BrowserActionRecord { assertBrowserOwner(ownerId); assertBrowserIdentifier(actionId, "action"); const row = this.sqlite.prepare("SELECT * FROM ryze_browser_actions WHERE ownerId=? AND actionId=?").get(ownerId, actionId) as Record<string, any> | undefined; if (!row) throw new Error("Browser action was not found for this owner."); return this.action(row); }
  claimAction(input: { ownerId: number; sessionId: string; kind: BrowserActionKind; actionDigest: string; payload: unknown; ownerConfirmed: boolean }): { state: "EXECUTE" } | { state: "ALREADY_SUCCEEDED"; result: Record<string, unknown> } {
    if (!input.ownerConfirmed) throw new Error("Owner confirmation is required before a browser action can execute.");
    this.assertBinding(input.ownerId, input.sessionId);
    return this.sqlite.transaction(() => {
      const row = this.sqlite.prepare("SELECT * FROM ryze_browser_actions WHERE ownerId=? AND actionDigest=?").get(input.ownerId,input.actionDigest) as Record<string, any> | undefined;
      if (!row) throw new Error("Prepare this exact browser action before requesting execution.");
      const action = this.action(row);
      if (action.sessionId !== input.sessionId || action.kind !== input.kind || action.payloadHash !== browserDigest(input.payload)) throw new Error("Browser action digest/input binding mismatch.");
      if (action.state === "SUCCEEDED") { if (!action.result) throw new Error("Successful browser action has no durable result."); return { state: "ALREADY_SUCCEEDED" as const, result: action.result }; }
      if (action.state !== "PREPARED" || action.expiresAt <= this.now()) throw new Error("Browser action approval is expired, cancelled, interrupted, or already claimed; no replay is permitted.");
      const changed = this.sqlite.prepare("UPDATE ryze_browser_actions SET state='EXECUTING',startedAt=? WHERE ownerId=? AND actionId=? AND state='PREPARED' AND expiresAt>?").run(this.now(),input.ownerId,action.actionId,this.now());
      if (changed.changes !== 1) throw new Error("Browser action was already claimed.");
      return { state: "EXECUTE" as const };
    })();
  }
  finishAction(ownerId: number, actionId: string, result: Record<string, unknown> | null, error?: string): BrowserActionRecord {
    const action = this.getAction(ownerId, actionId); if (action.state !== "EXECUTING") throw new Error("Browser action is not executing.");
    noSecret(result); if (result && Buffer.byteLength(JSON.stringify(result),"utf8") > 10_000) throw new Error("Browser action result exceeds bounds.");
    this.sqlite.prepare("UPDATE ryze_browser_actions SET state=?,result=?,finishedAt=?,stopReason=? WHERE ownerId=? AND actionId=? AND state='EXECUTING'").run(error ? "FAILED" : "SUCCEEDED", result ? JSON.stringify(result) : null,this.now(),error ? clean(error) : null,ownerId,actionId);
    return this.getAction(ownerId,actionId);
  }
  cancelPending(ownerId: number, sessionId: string) { this.assertBinding(ownerId,sessionId); return this.sqlite.prepare("UPDATE ryze_browser_actions SET state='CANCELLED',finishedAt=?,stopReason='Owner cancellation or session close.' WHERE ownerId=? AND sessionId=? AND state IN ('PREPARED','EXECUTING')").run(this.now(),ownerId,sessionId).changes; }
  reconcile(ownerId: number) { assertBrowserOwner(ownerId); return this.sqlite.transaction(() => { const rows = this.list(ownerId).filter(row => active.has(row.state)); for (const row of rows) { this.sqlite.prepare("UPDATE ryze_browser_sessions SET state='INTERRUPTED',status='Interrupted after restart; orphan cleanup required.',stopReason='Application restart; no uncertain browser action may be replayed.',updatedAt=?,lastActivityAt=? WHERE ownerId=? AND sessionId=? AND state IN ('CREATED','RUNNING')").run(this.now(),this.now(),ownerId,row.sessionId); this.sqlite.prepare("UPDATE ryze_browser_actions SET state='INTERRUPTED',finishedAt=?,stopReason='Restart occurred during browser action; no automatic replay.' WHERE ownerId=? AND sessionId=? AND state IN ('PREPARED','EXECUTING')").run(this.now(),ownerId,row.sessionId); } return rows.map(row => this.parse(this.raw(ownerId,row.sessionId))); })(); }
}
