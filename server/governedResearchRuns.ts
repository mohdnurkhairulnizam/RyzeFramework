import crypto from "node:crypto";
import { z } from "zod";
import type Database from "better-sqlite3";
import { getSqliteDatabase } from "./db";
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";
import { runSandboxedResearchOperation, sandboxTmpRoot } from "./governedSandboxedResearch";
import type { EgressBrokerSummary, ResearchEgressBroker } from "./governedEgressBroker";
import fs from "node:fs";
import path from "node:path";

/**
 * Durable research-run records and the research tool registry (Stage 3 WS6).
 *
 * A governed research OpenCode process is bound to exactly one durable run. The
 * generated per-run plugin sends a random run token with every bridge request;
 * the bridge resolves the token to this record, binds the first OpenCode
 * session id to it, enforces per-run call limits and expiry, and executes only
 * ryze_research_* tools through the verified OS sandbox.
 */

export const RESEARCH_RUN_STATES = ["RUNNING", "COMPLETED", "FAILED", "CANCELLED", "INTERRUPTED"] as const;
export type ResearchRunState = (typeof RESEARCH_RUN_STATES)[number];
export const MAX_RESEARCH_TOOL_CALLS = 80;

export type ResearchRun = {
  runId: string;
  ownerId: number;
  parentTaskId: string;
  workspaceRoot: string;
  allowedPaths: string[];
  egressPolicyDigest: string;
  opencodeSessionId: string | null;
  state: ResearchRunState;
  toolCalls: number;
  createdAt: string;
  expiresAt: string;
  completedAt: string | null;
  summary: string | null;
};

type Row = {
  runId: string; ownerId: number; parentTaskId: string; workspaceRoot: string; allowedPaths: string; egressPolicyDigest: string;
  tokenHash: string; opencodeSessionId: string | null; state: ResearchRunState; toolCalls: number; createdAt: string; expiresAt: string;
  completedAt: string | null; summary: string | null;
};

function toRun(row: Row): ResearchRun {
  return { runId: row.runId, ownerId: row.ownerId, parentTaskId: row.parentTaskId, workspaceRoot: row.workspaceRoot, allowedPaths: JSON.parse(row.allowedPaths) as string[], egressPolicyDigest: row.egressPolicyDigest, opencodeSessionId: row.opencodeSessionId, state: row.state, toolCalls: row.toolCalls, createdAt: row.createdAt, expiresAt: row.expiresAt, completedAt: row.completedAt, summary: row.summary };
}

export function ensureResearchRunSchema(sqlite: Database.Database) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_research_runs (
    runId TEXT PRIMARY KEY,
    ownerId INTEGER NOT NULL,
    parentTaskId TEXT NOT NULL,
    workspaceRoot TEXT NOT NULL,
    allowedPaths TEXT NOT NULL,
    egressPolicyDigest TEXT NOT NULL,
    tokenHash TEXT NOT NULL UNIQUE,
    opencodeSessionId TEXT,
    state TEXT NOT NULL,
    toolCalls INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL,
    expiresAt TEXT NOT NULL,
    completedAt TEXT,
    summary TEXT
  )`);
  sqlite.exec("CREATE INDEX IF NOT EXISTS ryze_research_runs_owner_state ON ryze_research_runs(ownerId, state)");
}

async function sqlite() {
  return await getSqliteDatabase();
}

function tokenHash(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createResearchRun(input: { ownerId: number; parentTaskId: string; workspaceRoot: string; allowedPaths: string[]; egressPolicyDigest: string; ttlMs?: number }): Promise<{ run: ResearchRun; token: string }> {
  if (!Number.isInteger(input.ownerId) || input.ownerId <= 0) throw new Error("Research run requires an owner.");
  const db = await sqlite();
  const runId = `research_${crypto.randomBytes(12).toString("hex")}`;
  const token = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  const row: Row = { runId, ownerId: input.ownerId, parentTaskId: input.parentTaskId, workspaceRoot: path.resolve(input.workspaceRoot), allowedPaths: JSON.stringify(input.allowedPaths), egressPolicyDigest: input.egressPolicyDigest, tokenHash: tokenHash(token), opencodeSessionId: null, state: "RUNNING", toolCalls: 0, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + (input.ttlMs ?? 15 * 60 * 1000)).toISOString(), completedAt: null, summary: null };
  db.prepare("INSERT INTO ryze_research_runs (runId, ownerId, parentTaskId, workspaceRoot, allowedPaths, egressPolicyDigest, tokenHash, opencodeSessionId, state, toolCalls, createdAt, expiresAt) VALUES (@runId, @ownerId, @parentTaskId, @workspaceRoot, @allowedPaths, @egressPolicyDigest, @tokenHash, NULL, @state, 0, @createdAt, @expiresAt)").run(row);
  return { run: toRun(row), token };
}

export async function findActiveResearchRunByToken(ownerId: number, token: string): Promise<ResearchRun | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const db = await sqlite();
  const row = db.prepare("SELECT * FROM ryze_research_runs WHERE ownerId = ? AND tokenHash = ? AND state = 'RUNNING' LIMIT 1").get(ownerId, tokenHash(token)) as Row | undefined;
  if (!row) return null;
  if (new Date(row.expiresAt).getTime() <= Date.now()) return null;
  return toRun(row);
}

/** First call binds the OpenCode session id; later calls must use the same id. */
export async function bindResearchSession(runId: string, ownerId: number, opencodeSessionId: string): Promise<ResearchRun> {
  const db = await sqlite();
  const row = db.prepare("SELECT * FROM ryze_research_runs WHERE runId = ? AND ownerId = ?").get(runId, ownerId) as Row | undefined;
  if (!row) throw new Error("Research run not found.");
  if (row.state !== "RUNNING") throw new Error("Research run is not active.");
  if (row.opencodeSessionId && row.opencodeSessionId !== opencodeSessionId) throw new Error("Research run is already bound to a different OpenCode session.");
  if (!row.opencodeSessionId) db.prepare("UPDATE ryze_research_runs SET opencodeSessionId = ? WHERE runId = ? AND ownerId = ? AND opencodeSessionId IS NULL AND state = 'RUNNING'").run(opencodeSessionId, runId, ownerId);
  const bound = db.prepare("SELECT * FROM ryze_research_runs WHERE runId = ? AND ownerId = ?").get(runId, ownerId) as Row;
  if (bound.opencodeSessionId !== opencodeSessionId) throw new Error("Research run session binding conflict.");
  return toRun(bound);
}

export async function reserveResearchToolCall(runId: string, ownerId: number): Promise<boolean> {
  const db = await sqlite();
  const result = db.prepare(`UPDATE ryze_research_runs SET toolCalls = toolCalls + 1 WHERE runId = ? AND ownerId = ? AND state = 'RUNNING' AND toolCalls < ${MAX_RESEARCH_TOOL_CALLS}`).run(runId, ownerId);
  return result.changes === 1;
}

export async function completeResearchRun(runId: string, ownerId: number, state: Exclude<ResearchRunState, "RUNNING">, summary?: string) {
  const db = await sqlite();
  db.prepare("UPDATE ryze_research_runs SET state = ?, completedAt = ?, summary = ? WHERE runId = ? AND ownerId = ? AND state = 'RUNNING'").run(state, new Date().toISOString(), summary?.slice(0, 1000) ?? null, runId, ownerId);
}

/** Startup reconciliation: running runs are interrupted, never replayed. */
export async function reconcileResearchRuns(ownerId?: number): Promise<number> {
  const db = await sqlite();
  const result = ownerId === undefined
    ? db.prepare("UPDATE ryze_research_runs SET state = 'INTERRUPTED', completedAt = ?, summary = 'Application restarted while the research run was active; it was not replayed.' WHERE state = 'RUNNING'").run(new Date().toISOString())
    : db.prepare("UPDATE ryze_research_runs SET state = 'INTERRUPTED', completedAt = ?, summary = 'Application restarted while the research run was active; it was not replayed.' WHERE state = 'RUNNING' AND ownerId = ?").run(new Date().toISOString(), ownerId);
  return result.changes;
}

// ---------------------------------------------------------------------------
// In-process broker registry
// ---------------------------------------------------------------------------

const activeBrokers = new Map<string, ResearchEgressBroker>();
export function attachResearchBroker(runId: string, broker: ResearchEgressBroker) { activeBrokers.set(runId, broker); }
export function detachResearchBroker(runId: string): EgressBrokerSummary | null {
  const broker = activeBrokers.get(runId);
  if (!broker) return null;
  activeBrokers.delete(runId);
  return broker.summary();
}
export function researchBroker(runId: string) { return activeBrokers.get(runId) ?? null; }

// ---------------------------------------------------------------------------
// Research tool registry
// ---------------------------------------------------------------------------

const relativePath = z.string().trim().min(1).max(300);
const readInput = z.object({ path: relativePath, maxBytes: z.number().int().min(256).max(65536).optional() }).strict();
const listInput = z.object({ path: z.string().trim().max(300).optional() }).strict();
const grepInput = z.object({ pattern: z.string().min(1).max(200), path: z.string().trim().max(300).optional(), regex: z.boolean().optional(), maxResults: z.number().int().min(1).max(100).optional() }).strict();
const fetchInput = z.object({ url: z.string().url().max(2048) }).strict();

const readResult = z.object({ ok: z.boolean(), content: z.string().max(65536).optional(), bytes: z.number().int().optional(), truncated: z.boolean().optional(), error: z.string().max(200).optional() }).passthrough();
const listResult = z.object({ ok: z.boolean(), entries: z.array(z.object({ name: z.string().max(200), kind: z.string().max(10) })).max(500).optional(), error: z.string().max(200).optional() }).passthrough();
const grepResult = z.object({ ok: z.boolean(), matches: z.array(z.object({ file: z.string().max(400), line: z.number().int(), text: z.string().max(300) })).max(100).optional(), filesScanned: z.number().int().optional(), error: z.string().max(200).optional() }).passthrough();
const fetchResult = z.object({ ok: z.boolean(), status: z.number().int().optional(), contentType: z.string().max(120).optional(), text: z.string().max(65536).optional(), truncated: z.boolean().optional(), error: z.string().max(120).optional() }).passthrough();

// Windows PowerShell + AppContainer initialization can take longer on a cold
// hosted runner. The helper itself independently enforces the same 60-second cap.
const sandboxTimeout = 60_000;

export function createResearchToolRegistry(run: ResearchRun, broker: ResearchEgressBroker | null): OpenCodeToolRegistry {
  const registry = new OpenCodeToolRegistry();
  const ctx = () => ({ ownerScope: `owner:${run.ownerId}`, root: run.workspaceRoot, timeoutMs: sandboxTimeout });
  registry.register({
    name: "ryze_research_read_file",
    description: "Read one bounded UTF-8 text file from the immutable research snapshot. Executed inside the verified OS sandbox (no network, read-only snapshot).",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { path: { type: "string", maxLength: 300 }, maxBytes: { type: "integer", minimum: 256, maximum: 65536 } }, required: ["path"], additionalProperties: false },
    validateInput: value => readInput.parse(value),
    execute: async raw => runSandboxedResearchOperation({ op: "read_file", path: readInput.parse(raw).path, maxBytes: readInput.parse(raw).maxBytes }, ctx()),
    validateResult: value => readResult.parse(value),
    timeoutMs: sandboxTimeout,
    maxResultBytes: 120_000,
  });
  registry.register({
    name: "ryze_research_list_files",
    description: "List one bounded directory of the immutable research snapshot. Executed inside the verified OS sandbox.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { path: { type: "string", maxLength: 300 } }, additionalProperties: false },
    validateInput: value => listInput.parse(value),
    execute: async raw => runSandboxedResearchOperation({ op: "list_dir", path: listInput.parse(raw).path }, ctx()),
    validateResult: value => listResult.parse(value),
    timeoutMs: sandboxTimeout,
    maxResultBytes: 120_000,
  });
  registry.register({
    name: "ryze_research_search",
    description: "Search text in the immutable research snapshot (literal by default, optional regular expression). Bounded files/bytes/results. Executed inside the verified OS sandbox.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { pattern: { type: "string", minLength: 1, maxLength: 200 }, path: { type: "string", maxLength: 300 }, regex: { type: "boolean" }, maxResults: { type: "integer", minimum: 1, maximum: 100 } }, required: ["pattern"], additionalProperties: false },
    validateInput: value => grepInput.parse(value),
    execute: async raw => { const input = grepInput.parse(raw); return runSandboxedResearchOperation({ op: "grep", pattern: input.pattern, path: input.path, regex: input.regex, maxResults: input.maxResults }, ctx()); },
    validateResult: value => grepResult.parse(value),
    timeoutMs: sandboxTimeout,
    maxResultBytes: 120_000,
  });
  registry.register({
    name: "ryze_research_fetch",
    description: "Read one HTTPS URL through the Ryze provider-egress broker. Only origins the owner has allowlisted (RYZE_RESEARCH_EGRESS_ALLOWLIST) are reachable; the sandboxed researcher has no direct network access. Returns bounded text.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { url: { type: "string", format: "uri", maxLength: 2048 } }, required: ["url"], additionalProperties: false },
    validateInput: value => fetchInput.parse(value),
    execute: async raw => {
      const input = fetchInput.parse(raw);
      if (!broker) return { ok: false, error: "egress-broker-unavailable" };
      const directory = broker.summary().directory;
      const requestId = crypto.randomBytes(8).toString("hex");
      fs.mkdirSync(path.join(directory, "requests"), { recursive: true });
      fs.writeFileSync(path.join(directory, "requests", `${requestId}.json`), JSON.stringify({ requestId, method: "GET", url: input.url }), { mode: 0o600 });
      const responseFile = path.join(directory, "responses", `${requestId}.json`);
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        if (fs.existsSync(responseFile)) {
          const response = JSON.parse(fs.readFileSync(responseFile, "utf8")) as Record<string, unknown> & { digest?: string };
          const { digest, ...payload } = response;
          const expectedDigest = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
          if (payload.requestId !== requestId || typeof digest !== "string" || digest !== expectedDigest) {
            return { ok: false, error: "egress-response-integrity-failed" };
          }
          if (payload.status !== "ok") return { ok: false, error: String(payload.error ?? "denied").slice(0, 120) };
          if (typeof payload.bodyBase64 !== "string" || payload.bodyBase64.length > 3 * 1024 * 1024
            || (payload.bodyBase64.length > 0 && !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(payload.bodyBase64))) {
            return { ok: false, error: "egress-response-invalid-body" };
          }
          const body = Buffer.from(payload.bodyBase64, "base64");
          if (body.length > 2 * 1024 * 1024) return { ok: false, error: "egress-response-invalid-body" };
          const contentType = typeof payload.contentType === "string" ? payload.contentType.slice(0, 120) : "";
          const isText = /^(text\/|application\/(json|xml|xhtml\+xml|ld\+json|javascript|yaml))/.test(contentType || "text/plain");
          return { ok: true, status: typeof payload.httpStatus === "number" ? payload.httpStatus : 0, contentType, text: isText ? body.subarray(0, 65536).toString("utf8") : "[binary content omitted]", truncated: payload.truncated === true || body.length > 65536 };
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return { ok: false, error: "egress-timeout" };
    },
    validateResult: value => fetchResult.parse(value),
    timeoutMs: sandboxTimeout,
    maxResultBytes: 120_000,
  });
  return registry;
}

export function researchSandboxTmpBase() { return sandboxTmpRoot(); }
