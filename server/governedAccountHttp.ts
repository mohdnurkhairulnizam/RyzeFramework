import { AccountServiceError } from "./governedAccountTypes";

export type AccountFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export function assertAccountTestSeam(injected: boolean): void {
  if (injected && process.env.VITEST !== "true") throw new AccountServiceError("test_seam_denied", "Test transport overrides are available only inside Vitest.");
}
export function accountHttpsUrl(baseUrl: string, allowedOrigins: readonly string[], relativePath: string): URL {
  const base = new URL(baseUrl);
  const testLoopback = process.env.VITEST === "true" && base.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname);
  if ((!testLoopback && base.protocol !== "https:") || base.username || base.password || base.search || base.hash || !allowedOrigins.includes(base.origin) || !relativePath.startsWith("/") || relativePath.includes("//") || relativePath.includes("\\") || /[\u0000\r\n]/.test(relativePath)) throw new AccountServiceError("origin_denied", "The provider origin is not allowlisted.");
  const url = new URL(relativePath.slice(1), `${base.origin}/`);
  if (url.origin !== base.origin || url.username || url.password || url.hash) throw new AccountServiceError("origin_denied", "The provider URL escaped its allowlisted origin.");
  return url;
}
export async function readBoundedResponseBody(response: Response, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > maxBytes) throw new AccountServiceError("response_too_large");
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  try {
    for (;;) {
      if (signal?.aborted) throw new AccountServiceError("timeout");
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new AccountServiceError("response_too_large");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
export async function accountJsonRequest<T>(input: {
  url: URL; method?: "GET" | "POST" | "PATCH"; token?: string; tokenScheme?: "Bearer" | "token";
  body?: URLSearchParams | Record<string, unknown>; signal?: AbortSignal; fetchImpl?: AccountFetch;
  timeoutMs?: number; maxResponseBytes?: number; provider: string; allowAnonymous?: boolean;
  basicAuth?: string;
}): Promise<{ value: T; headers: Headers }> {
  assertAccountTestSeam(Boolean(input.fetchImpl));
  const testLoopback = process.env.VITEST === "true" && input.url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(input.url.hostname);
  if ((!testLoopback && input.url.protocol !== "https:") || input.url.username || input.url.password || input.url.hash) throw new AccountServiceError("origin_denied");
  if (input.token && input.basicAuth) throw new AccountServiceError("credential_unavailable");
  if (!input.token && !input.basicAuth && !input.allowAnonymous) throw new AccountServiceError("credential_unavailable");
  const timeout = Math.min(Math.max(input.timeoutMs ?? 8_000, 250), 15_000);
  const maxBytes = Math.min(Math.max(input.maxResponseBytes ?? 128 * 1024, 1024), 512 * 1024);
  const controller = new AbortController(); let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
  const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal;
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "Ryze-Governed-Accounts/1" };
  if (input.token) headers.Authorization = `${input.tokenScheme ?? "Bearer"} ${input.token}`;
  if (input.basicAuth) headers.Authorization = `Basic ${Buffer.from(input.basicAuth, "utf8").toString("base64")}`;
  let body: string | undefined;
  if (input.body instanceof URLSearchParams) { headers["Content-Type"] = "application/x-www-form-urlencoded"; body = input.body.toString(); }
  else if (input.body) { headers["Content-Type"] = "application/json"; body = JSON.stringify(input.body); }
  try {
    const response = await (input.fetchImpl ?? fetch)(input.url, { method: input.method ?? "GET", headers, body, signal, redirect: "manual", cache: "no-store", referrerPolicy: "no-referrer" });
    if (response.status === 401) throw new AccountServiceError("needs_reauth");
    if (response.status === 404 || response.status === 410) throw new AccountServiceError("not_found", `${input.provider} resource was not found.`);
    if (response.status === 403 && (response.headers.has("x-ratelimit-remaining") || response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0")) throw new AccountServiceError("rate_limited", `${input.provider} rate limit reached; no automatic retry was attempted.`);
    if (response.status < 200 || response.status >= 300) throw new AccountServiceError(response.status === 429 ? "rate_limited" : "provider_rejected");
    if (response.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") throw new AccountServiceError("invalid_provider_response");
    const bytes = await readBoundedResponseBody(response, maxBytes, signal);
    let value: T;
    try { value = JSON.parse(Buffer.from(bytes).toString("utf8")) as T; }
    catch { throw new AccountServiceError("invalid_provider_response"); }
    return { value, headers: response.headers };
  } catch (error) {
    if (timedOut) throw new AccountServiceError("timeout", `${input.provider} request timed out; an uncertain external effect will not be replayed.`);
    throw error instanceof AccountServiceError ? error : new AccountServiceError("network_failed", `${input.provider} request failed safely.`);
  } finally { clearTimeout(timer); body = undefined; }
}
