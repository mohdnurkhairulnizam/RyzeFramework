import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Provider-specific research egress broker (Stage 3 WS6).
 *
 * A sandboxed researcher process has no network access (AppContainer without
 * capabilities on Windows; empty network namespace on Linux). When the owner
 * allows specific research providers, the researcher asks the broker by
 * writing a bounded request file into a mailbox directory that is the only
 * writable path granted to it:
 *
 *   <broker>/requests/<requestId>.json   { requestId, method: "GET", url }
 *   <broker>/responses/<requestId>.json  { requestId, status, httpStatus?, contentType?, bodyBase64?, truncated?, error?, digest }
 *
 * The broker runs in the Ryze parent process, outside the sandbox, and performs
 * only HTTPS GET requests whose exact origin is allowlisted. It never follows
 * redirects off an allowlisted origin, never sends credentials, bounds request
 * count, concurrency, response bytes and timeouts, and is idempotent per
 * request digest (a repeated request file returns the recorded response without
 * another network call).
 */

export type EgressBrokerPolicy = {
  allowlist: string[];
  maxRequests: number;
  maxResponseBytes: number;
  maxTotalBytes: number;
  timeoutMs: number;
  maxConcurrent: number;
  testOnlyInsecureLoopback?: boolean;
};

export type EgressEvent = {
  requestId: string;
  decision: "served" | "denied" | "replayed";
  urlOrigin: string | null;
  reason?: string;
  bytes?: number;
  httpStatus?: number;
  at: string;
};

export type EgressBrokerSummary = {
  directory: string;
  startedAt: string;
  stoppedAt: string | null;
  requestsSeen: number;
  served: number;
  denied: number;
  replayed: number;
  totalBytes: number;
  events: EgressEvent[];
  policyDigest: string;
};

const REQUEST_ID = /^[a-f0-9]{16,64}$/;
const MAX_REQUEST_BYTES = 4096;
const MAX_EVENTS = 200;

export function egressPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): EgressBrokerPolicy {
  const allowlist = (env.RYZE_RESEARCH_EGRESS_ALLOWLIST ?? "")
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean)
    .flatMap(value => {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.username || url.password) return [];
        return [url.origin];
      } catch { return []; }
    });
  return { allowlist: Array.from(new Set(allowlist)).sort(), maxRequests: 32, maxResponseBytes: 256 * 1024, maxTotalBytes: 2 * 1024 * 1024, timeoutMs: 15_000, maxConcurrent: 2 };
}

export function egressPolicyDigest(policy: EgressBrokerPolicy) {
  return crypto.createHash("sha256").update(JSON.stringify({ allowlist: [...policy.allowlist].sort(), maxRequests: policy.maxRequests, maxResponseBytes: policy.maxResponseBytes, maxTotalBytes: policy.maxTotalBytes, timeoutMs: policy.timeoutMs, maxConcurrent: policy.maxConcurrent, testOnlyInsecureLoopback: policy.testOnlyInsecureLoopback === true })).digest("hex");
}

function isLoopbackTestAllowed(policy: EgressBrokerPolicy) {
  return policy.testOnlyInsecureLoopback === true && Boolean(process.env.VITEST_WORKER_ID);
}

type ParsedRequest = { requestId: string; url: URL };

function parseRequest(raw: string): ParsedRequest {
  if (Buffer.byteLength(raw, "utf8") > MAX_REQUEST_BYTES) throw new Error("request-too-large");
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("invalid-json"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid-shape");
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  if (keys !== "method,requestId,url" && keys !== "requestId,url") throw new Error("unexpected-fields");
  if (record.method !== undefined && record.method !== "GET") throw new Error("method-not-allowed");
  if (typeof record.requestId !== "string" || !REQUEST_ID.test(record.requestId)) throw new Error("invalid-request-id");
  if (typeof record.url !== "string" || record.url.length > 2048) throw new Error("invalid-url");
  const url = new URL(record.url);
  if (url.username || url.password) throw new Error("url-credentials-rejected");
  if (url.hash) throw new Error("url-fragment-rejected");
  return { requestId: record.requestId, url };
}

export function createResearchEgressBroker(input: {
  directory: string;
  policy: EgressBrokerPolicy;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  now?: () => Date;
}) {
  const policy = input.policy;
  const fetchImpl = input.fetchImpl ?? fetch;
  const requestsDir = path.join(input.directory, "requests");
  const responsesDir = path.join(input.directory, "responses");
  fs.mkdirSync(requestsDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(responsesDir, { recursive: true, mode: 0o700 });
  const summary: EgressBrokerSummary = { directory: input.directory, startedAt: (input.now?.() ?? new Date()).toISOString(), stoppedAt: null, requestsSeen: 0, served: 0, denied: 0, replayed: 0, totalBytes: 0, events: [], policyDigest: egressPolicyDigest(policy) };
  const handled = new Map<string, string>(); // requestId -> request digest
  const inflight = new Set<Promise<void>>();
  let reservedBytes = 0;
  let stopped = false;

  const record = (event: Omit<EgressEvent, "at">) => {
    if (summary.events.length < MAX_EVENTS) summary.events.push({ ...event, at: (input.now?.() ?? new Date()).toISOString() });
  };

  const writeResponse = (requestId: string, body: Record<string, unknown>) => {
    const digest = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
    const file = path.join(responsesDir, `${requestId}.json`);
    const tmp = `${file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ ...body, digest })}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
  };

  const deny = (requestId: string, reason: string, origin: string | null) => {
    summary.denied += 1;
    record({ requestId, decision: "denied", reason, urlOrigin: origin });
    writeResponse(requestId, { requestId, status: "denied", error: reason });
  };

  const handle = async (file: string, raw: string) => {
    const digest = crypto.createHash("sha256").update(raw).digest("hex");
    let parsed: ParsedRequest;
    try { parsed = parseRequest(raw); } catch (error) {
      const requestId = path.basename(file, ".json");
      if (REQUEST_ID.test(requestId)) { deny(requestId, error instanceof Error ? error.message : "invalid-request", null); handled.set(requestId, digest); }
      return;
    }
    const existing = handled.get(parsed.requestId);
    if (existing) {
      if (existing !== digest) { deny(parsed.requestId, "request-id-conflict", parsed.url.origin); handled.set(parsed.requestId, digest); }
      else { summary.replayed += 1; record({ requestId: parsed.requestId, decision: "replayed", urlOrigin: parsed.url.origin }); }
      return;
    }
    handled.set(parsed.requestId, digest);
    summary.requestsSeen += 1;
    const origin = parsed.url.origin.toLowerCase();
    const loopbackTest = isLoopbackTestAllowed(policy) && /^(https?:)$/.test(parsed.url.protocol) && ["127.0.0.1", "localhost"].includes(parsed.url.hostname) && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin);
    if (!loopbackTest && parsed.url.protocol !== "https:") return deny(parsed.requestId, "https-required", origin);
    if (!loopbackTest && !policy.allowlist.includes(origin)) return deny(parsed.requestId, "origin-not-allowlisted", origin);
    if (summary.requestsSeen > policy.maxRequests) return deny(parsed.requestId, "request-budget-exhausted", origin);
    const byteLimit = Math.min(policy.maxResponseBytes, policy.maxTotalBytes - summary.totalBytes - reservedBytes);
    if (byteLimit <= 0) return deny(parsed.requestId, "byte-budget-exhausted", origin);
    // Reserve the remaining aggregate budget before awaiting the network. Without
    // reservations, concurrent responses can each consume the same remaining bytes.
    reservedBytes += byteLimit;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), policy.timeoutMs);
    try {
      const response = await fetchImpl(parsed.url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "accept": "text/html,application/json,text/plain;q=0.9", "user-agent": "RyzeResearchEgressBroker/1.0" },
      });
      // Stream into a bounded buffer. Reading the complete response before
      // truncation lets an allowlisted endpoint exhaust parent-process memory.
      const chunks: Buffer[] = [];
      let received = 0;
      let truncated = false;
      if (response.body) {
        const reader = response.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value);
            const room = byteLimit - received;
            if (room <= 0) {
              truncated = true;
              await reader.cancel().catch(() => undefined);
              break;
            }
            if (chunk.length > room) {
              chunks.push(chunk.subarray(0, room));
              received += room;
              truncated = true;
              await reader.cancel().catch(() => undefined);
              break;
            }
            chunks.push(chunk);
            received += chunk.length;
            if (received >= byteLimit) {
              truncated = true;
              await reader.cancel().catch(() => undefined);
              break;
            }
          }
        } finally {
          reader.releaseLock();
        }
      }
      const body = Buffer.concat(chunks, received);
      summary.totalBytes += body.length;
      summary.served += 1;
      record({ requestId: parsed.requestId, decision: "served", urlOrigin: origin, bytes: body.length, httpStatus: response.status });
      writeResponse(parsed.requestId, {
        requestId: parsed.requestId,
        status: "ok",
        httpStatus: response.status,
        contentType: (response.headers.get("content-type") ?? "").slice(0, 120),
        bodyBase64: body.toString("base64"),
        truncated,
      });
    } catch {
      deny(parsed.requestId, controller.signal.aborted ? "timeout" : "fetch-failed", origin);
    } finally {
      reservedBytes = Math.max(0, reservedBytes - byteLimit);
      clearTimeout(timer);
    }
  };

  const scan = () => {
    if (stopped) return;
    let entries: string[];
    try { entries = fs.readdirSync(requestsDir); } catch { return; }
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      if (inflight.size >= policy.maxConcurrent) break;
      const requestId = entry.slice(0, -5);
      if (!REQUEST_ID.test(requestId)) continue;
      const file = path.join(requestsDir, entry);
      let raw: string;
      try { raw = fs.readFileSync(file, "utf8"); } catch { continue; }
      // Idempotency: an unchanged request file that was already handled is ignored
      // without another network call; a changed file with a used id is a conflict.
      const already = handled.get(requestId);
      if (already !== undefined && already === crypto.createHash("sha256").update(raw).digest("hex")) continue;
      const task = handle(file, raw).finally(() => inflight.delete(task));
      inflight.add(task);
    }
  };

  const interval = setInterval(scan, input.pollMs ?? 250);
  interval.unref();
  scan();

  return {
    summary: (): EgressBrokerSummary => ({ ...summary, events: [...summary.events] }),
    async stop(): Promise<EgressBrokerSummary> {
      stopped = true;
      clearInterval(interval);
      scan();
      await Promise.allSettled(Array.from(inflight));
      summary.stoppedAt = (input.now?.() ?? new Date()).toISOString();
      return this.summary();
    },
  };
}

export type ResearchEgressBroker = ReturnType<typeof createResearchEgressBroker>;

/** Sandbox-side helper contract for a research fetch (used by the research helper script). */
export type ResearchFetchResult = { status: "ok" | "denied"; httpStatus?: number; contentType?: string; text?: string; truncated?: boolean; error?: string; bytes?: number };
