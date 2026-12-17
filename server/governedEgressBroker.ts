import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";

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

function parseIpv6Words(input: string): number[] | null {
  if (input.includes("%")) return null;
  let value = input.toLowerCase();
  if (value.includes(".")) {
    const split = value.lastIndexOf(":");
    if (split < 0) return null;
    const ipv4 = value.slice(split + 1);
    if (isIP(ipv4) !== 4) return null;
    const octets = ipv4.split(".").map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    value = value.slice(0, split + 1) + high + ":" + low;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const groups = halves.length === 1 ? left : [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map(group => Number.parseInt(group, 16));
}

export type EgressResolvedAddress = { address: string; family: number };

/** Conservative destination screening for a broker running outside the sandbox. */
export function isPublicEgressAddress(input: string): boolean {
  const address = input.startsWith("[") && input.endsWith("]") ? input.slice(1, -1) : input;
  const family = isIP(address);
  if (family === 4) {
    const octets = address.split(".").map(Number);
    if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // shared address space
    if (a === 169 && b === 254) return false; // link local / metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && c <= 2) || (b === 88 && c === 99))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (family === 6) {
    const words = parseIpv6Words(address);
    if (!words) return false;
    const first = words[0];
    const second = words[1];
    // Conservatively allow only selected global-unicast space. This excludes
    // special-purpose, documentation, transition and IPv4-mapped forms.
    if (first < 0x2000 || first > 0x3fff || first === 0x2000 || first === 0x3ffe || first === 0x3fff) return false;
    if (first === 0x2001 && second <= 0x01ff) return false;
    if (first === 0x2001 && second === 0x0db8) return false;
    if (first === 0x2002) return false;
    if (words.slice(0, 5).every(word => word === 0) && words[5] === 0xffff) return false;
    return true;
  }
  return false;
}

export function selectPinnedEgressAddress(records: EgressResolvedAddress[]): EgressResolvedAddress {
  if (!Array.isArray(records) || records.length === 0) throw new Error("destination-dns-empty");
  // Reject the entire DNS answer if any address is private/reserved. Picking only
  // the public member of a mixed answer would make policy depend on resolver order.
  if (records.some(record => !record || !isPublicEgressAddress(record.address) || (record.family !== 4 && record.family !== 6))) {
    throw new Error("destination-ip-not-public");
  }
  return records[0];
}

export async function resolvePinnedEgressAddress(
  hostname: string,
  lookupImpl: typeof dnsLookup = dnsLookup,
): Promise<EgressResolvedAddress> {
  if (isIP(hostname)) {
    if (!isPublicEgressAddress(hostname)) throw new Error("destination-ip-not-public");
    return { address: hostname, family: isIP(hostname) };
  }
  const records = await lookupImpl(hostname, { all: true, verbatim: true });
  return selectPinnedEgressAddress(records);
}

/** HTTPS transport pins the validated DNS result at socket creation, preventing DNS rebinding. */
export async function fetchPinnedEgressHttps(url: URL, options: RequestInit): Promise<Response> {
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error("invalid-egress-url");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const signal = options.signal ?? undefined;
  if (signal?.aborted) throw new Error("egress-aborted");
  let abortListener: (() => void) | undefined;
  const abortPromise = signal ? new Promise<never>((_resolve, reject) => {
    abortListener = () => reject(new Error("egress-aborted"));
    signal.addEventListener("abort", abortListener, { once: true });
  }) : null;
  let pinned: EgressResolvedAddress;
  try {
    pinned = await (abortPromise
      ? Promise.race([resolvePinnedEgressAddress(hostname), abortPromise])
      : resolvePinnedEgressAddress(hostname));
  } finally {
    if (signal && abortListener) signal.removeEventListener("abort", abortListener);
  }
  if (signal?.aborted) throw new Error("egress-aborted");
  const headers = new Headers(options.headers);
  return await new Promise<Response>((resolve, reject) => {
    const request = httpsRequest({
      protocol: "https:",
      hostname,
      port: url.port ? Number(url.port) : 443,
      method: "GET",
      path: url.pathname + url.search,
      headers: Object.fromEntries(headers.entries()),
      servername: isIP(hostname) ? undefined : hostname,
      signal: options.signal ?? undefined,
      lookup: (_name, lookupOptions, callback) => {
        if (typeof lookupOptions === "object" && lookupOptions !== null && "all" in lookupOptions && lookupOptions.all) {
          callback(null, [pinned]);
        } else {
          callback(null, pinned.address, pinned.family);
        }
      },
    }, response => {
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(response.headers)) {
        if (Array.isArray(value)) responseHeaders.set(key, value.join(", "));
        else if (typeof value === "string") responseHeaders.set(key, value);
      }
      const status = response.statusCode && response.statusCode >= 200 && response.statusCode <= 599 ? response.statusCode : 502;
      // These statuses are bodyless. Destroy any unexpected payload rather than
      // attaching an unread stream that could accumulate bytes outside the broker cap.
      if ([204, 205, 304].includes(status)) {
        response.destroy();
        resolve(new Response(null, { status, statusText: response.statusMessage, headers: responseHeaders }));
        return;
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          let settled = false;
          response.on("data", chunk => {
            if (settled) return;
            try {
              controller.enqueue(new Uint8Array(Buffer.from(chunk)));
              // Keep the native socket paused while the consumer processes the
              // current bounded chunk; resume only from the stream pull callback.
              if ((controller.desiredSize ?? 0) <= 0) response.pause();
            } catch {
              settled = true;
              response.destroy();
            }
          });
          response.on("end", () => { if (!settled) { settled = true; controller.close(); } });
          response.on("error", error => { if (!settled) { settled = true; controller.error(error); } });
          response.on("aborted", () => { if (!settled) { settled = true; controller.error(new Error("egress-response-aborted")); } });
          response.pause();
        },
        pull() { response.resume(); },
        cancel() { response.destroy(); },
      });
      resolve(new Response(stream, { status, statusText: response.statusMessage, headers: responseHeaders }));
    });
    request.once("error", reject);
    request.end();
  });
}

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

function assertEgressPolicy(policy: EgressBrokerPolicy) {
  const integerInRange = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
  if (!Array.isArray(policy.allowlist) || policy.allowlist.length > 32) throw new Error("invalid-egress-allowlist");
  for (const origin of policy.allowlist) {
    let parsed: URL;
    try { parsed = new URL(origin); } catch { throw new Error("invalid-egress-allowlist"); }
    if (parsed.protocol !== "https:" || parsed.origin !== origin || parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username || parsed.password) {
      throw new Error("invalid-egress-allowlist");
    }
  }
  if (!integerInRange(policy.maxRequests, 1, 80)
    || !integerInRange(policy.maxResponseBytes, 1, 2 * 1024 * 1024)
    || !integerInRange(policy.maxTotalBytes, 1, 2 * 1024 * 1024)
    || !integerInRange(policy.timeoutMs, 100, 60_000)
    || !integerInRange(policy.maxConcurrent, 1, 4)) {
    throw new Error("invalid-egress-policy-limits");
  }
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
  assertEgressPolicy(policy);
  const fetchImpl = input.fetchImpl ?? fetchPinnedEgressHttps;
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
      // Even an injected/custom transport must not turn this broker into a
      // redirect-following proxy. Every hop would require a separate policy check.
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel().catch(() => undefined);
        return deny(parsed.requestId, "redirect-not-followed", origin);
      }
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

  const scan = (drain = false) => {
    if (stopped && !drain) return;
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
      const requestDigest = crypto.createHash("sha256").update(raw).digest("hex");
      const task = handle(file, raw).catch(() => {
        // Do not let a local filesystem failure create an unbounded drain loop.
        // The caller will time out safely if no response could be persisted.
        handled.set(requestId, requestDigest);
        summary.denied += 1;
        record({ requestId, decision: "denied", reason: "broker-internal-error", urlOrigin: null });
      }).finally(() => inflight.delete(task));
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
      // Drain already-queued requests in bounded batches. The former scan()
      // call was a no-op after setting stopped=true, leaving requests pending
      // until the tool timeout and omitting them from the final evidence.
      let drainCycles = 0;
      const maxDrainCycles = policy.maxRequests + 2;
      while (drainCycles < maxDrainCycles) {
        drainCycles += 1;
        scan(true);
        const batch = Array.from(inflight);
        if (batch.length) await Promise.allSettled(batch);
        let pending = false;
        try {
          pending = fs.readdirSync(requestsDir).some(entry => {
            if (!entry.endsWith(".json")) return false;
            const requestId = entry.slice(0, -5);
            if (!REQUEST_ID.test(requestId)) return false;
            try {
              const raw = fs.readFileSync(path.join(requestsDir, entry), "utf8");
              return handled.get(requestId) !== crypto.createHash("sha256").update(raw).digest("hex");
            } catch { return false; }
          });
        } catch { pending = false; }
        if (!pending && inflight.size === 0) break;
        if (batch.length === 0 && inflight.size === 0) break;
      }
      summary.stoppedAt = (input.now?.() ?? new Date()).toISOString();
      return this.summary();
    },
  };
}

export type ResearchEgressBroker = ReturnType<typeof createResearchEgressBroker>;

/** Sandbox-side helper contract for a research fetch (used by the research helper script). */
export type ResearchFetchResult = { status: "ok" | "denied"; httpStatus?: number; contentType?: string; text?: string; truncated?: boolean; error?: string; bytes?: number };
