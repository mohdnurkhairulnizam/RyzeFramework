import { createHash } from "node:crypto";
import { ENV } from "./_core/env";

type OpenCodeMessage = {
  id?: string;
  type?: string;
  role?: string;
  time?: { created?: number; completed?: number };
  finish?: string;
  outcome?: string;
  error?: { message?: string };
  content?: Array<Record<string, unknown>>;
  parts?: Array<Record<string, unknown>>;
};

type OpenCodeMessageListEntry = OpenCodeMessage & {
  info?: OpenCodeMessage;
};

export type OpenCodeToolEvidence = {
  callId: string | null;
  name: string | null;
  kind: "call" | "result";
  status: string | null;
  inputKeys: string[];
  resultKeys: string[];
  resultPreview?: string;
  verifiedResult: boolean;
};

export type OpenCodePromptResult = {
  text: string;
  toolEvidence: OpenCodeToolEvidence[];
};

type OpenCodeApiResponse = { data?: unknown } | unknown[];

export type IntegrationStatus = {
  localMode: boolean;
  openCode: "connected" | "unavailable" | "not_configured";
  freeLlmApi: "connected" | "unavailable" | "unauthorized" | "not_configured";
  chatReady: boolean;
};

export type BrowserUseMcpStatus = "connected" | "pending" | "disabled" | "failed" | "needs_auth" | "not_reported" | "unavailable" | "unknown";

export class OpenCodeError extends Error {
  readonly retryable: boolean;

  constructor(message: string, options: { retryable?: boolean } = {}) {
    super(message);
    this.name = "OpenCodeError";
    this.retryable = options.retryable ?? false;
  }
}

export class OpenCodeCancellationError extends OpenCodeError {
  constructor() {
    super("The OpenCode request was cancelled by the owner.");
    this.name = "OpenCodeCancellationError";
  }
}

export type OpenCodeFailureCategory = "provider_authentication" | "rate_limit" | "quota" | "model_unavailable" | "provider_error";

const modelFailureMessages: Record<OpenCodeFailureCategory, string> = {
  provider_authentication: "OpenCode reported a provider authentication failure.",
  rate_limit: "OpenCode reported a provider/model rate limit.",
  quota: "OpenCode reported a provider quota or billing limit.",
  model_unavailable: "OpenCode reported that the configured model is unavailable.",
  provider_error: "OpenCode reported a model/provider error.",
};

function classifyModelFailure(message: string) {
  const normalized = message.toLowerCase();
  if (/\b(401|403|unauthorized|authentication|invalid api.?key)\b/.test(normalized)) return "provider_authentication" as const;
  if (/\b(429|rate.?limit|too many requests)\b/.test(normalized)) return "rate_limit" as const;
  if (/\b(quota|billing|insufficient credit|payment required)\b/.test(normalized)) return "quota" as const;
  if (/\b(model.*(not found|unavailable|unsupported)|unknown model)\b/.test(normalized)) return "model_unavailable" as const;
  return "provider_error" as const;
}

export class OpenCodeModelError extends OpenCodeError {
  readonly failureCategory: OpenCodeFailureCategory;
  readonly toolEvidence: OpenCodeToolEvidence[];

  constructor(failureCategory: OpenCodeFailureCategory, toolEvidence: OpenCodeToolEvidence[]) {
    super(modelFailureMessages[failureCategory]);
    this.name = "OpenCodeModelError";
    this.failureCategory = failureCategory;
    this.toolEvidence = toolEvidence.slice(-40);
  }
}

export const OPEN_CODE_NO_PROGRESS_TIMEOUT_MS = 10 * 60_000;

export class OpenCodeNoProgressError extends OpenCodeError {
  readonly sessionId: string;
  readonly inactivityMs: number;

  constructor(sessionId: string, inactivityMs: number) {
    const inactiveMinutes = Math.floor(inactivityMs / 60_000);
    super(`OpenCode showed no assistant or tool-message progress for ${inactiveMinutes} minutes. This run may be stalled; execution is not confirmed stopped. Inspect it before retrying.`);
    this.name = "OpenCodeNoProgressError";
    this.sessionId = sessionId;
    this.inactivityMs = inactivityMs;
  }
}

function openCodeAuthHeader() {
  if (!ENV.openCodeServerPassword) throw new OpenCodeError("The local OpenCode password is missing. Preserve the local data folder and .env before repairing the installation.");
  const token = Buffer.from(`${ENV.openCodeServerUsername}:${ENV.openCodeServerPassword}`, "utf8").toString("base64");
  return `Basic ${token}`;
}

function timedSignal(timeoutMs: number) {
  return AbortSignal.timeout(timeoutMs);
}

async function openCodeRequest(path: string, init: RequestInit = {}, timeoutMs = 8_000) {
  const base = ENV.openCodeBaseUrl.replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: openCodeAuthHeader(),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      signal: init.signal ? AbortSignal.any([init.signal, timedSignal(timeoutMs)]) : timedSignal(timeoutMs),
    });
  } catch {
    if (init.signal?.aborted) throw new OpenCodeCancellationError();
    throw new OpenCodeError("The local OpenCode service is unavailable. Start Ryze again and check opencode-error.log.", { retryable: true });
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new OpenCodeError("The local OpenCode service rejected its private credential. Stop and restart Ryze.");
    if (response.status >= 500) throw new OpenCodeError("OpenCode could not complete the request. Check the FreeLLMAPI URL, selected model, gateway key, and OpenCode logs.", { retryable: true });
    const message = response.status >= 500
      ? "OpenCode could not complete the request. Check the FreeLLMAPI URL, selected model, gateway key, and OpenCode logs."
      : `OpenCode rejected the request (HTTP ${response.status}).`;
    throw new OpenCodeError(message);
  }
  if (response.status === 204) return null;
  try { return await response.json() as any; }
  catch { throw new OpenCodeError("OpenCode returned an unreadable response."); }
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Parse only the fixed Browser Use server state; never expose OpenCode's raw MCP error text. */
export function parseBrowserUseMcpStatus(response: unknown): BrowserUseMcpStatus {
  const envelope = objectRecord(response);
  const payload = envelope && "data" in envelope ? envelope.data : response;
  const data = objectRecord(payload);
  let server: Record<string, unknown> | null = null;
  if (Array.isArray(payload)) {
    server = payload.map(objectRecord).find(entry => entry?.name === "browser_use" || entry?.name === "browser-use") ?? null;
  } else if (data) {
    const direct = objectRecord(data.browser_use) ?? objectRecord(data["browser-use"]);
    if (direct) server = direct;
    else if (Array.isArray(data.servers)) server = data.servers.map(objectRecord).find(entry => entry?.name === "browser_use" || entry?.name === "browser-use") ?? null;
  }
  if (!server) return "not_reported";
  const statusValue = server.status;
  const statusObject = objectRecord(statusValue);
  const status = typeof statusValue === "string" ? statusValue : statusObject?.status;
  switch (status) {
    case "connected":
    case "pending":
    case "disabled":
    case "failed":
    case "needs_auth":
      return status;
    default:
      return "unknown";
  }
}

/** Read OpenCode's live MCP registry, not the generated profile declaration. */
export async function getBrowserUseMcpStatus(): Promise<BrowserUseMcpStatus> {
  if (!ENV.localMode) return "not_reported";
  try {
    return parseBrowserUseMcpStatus(await openCodeRequest("/api/mcp", {}, 4_000));
  } catch {
    return "unavailable";
  }
}

async function probeFreeLlmApi(): Promise<IntegrationStatus["freeLlmApi"]> {
  if (!ENV.localMode || !ENV.freeLlmApiKey || !ENV.freeLlmApiBaseUrl) return "not_configured";
  try {
    const base = ENV.freeLlmApiBaseUrl.replace(/\/+$/, "");
    const response = await fetch(`${base}/models`, {
      headers: { Authorization: `Bearer ${ENV.freeLlmApiKey}` },
      signal: timedSignal(5_000),
      redirect: "error",
    });
    if (response.status === 401 || response.status === 403) return "unauthorized";
    return response.ok ? "connected" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function getIntegrationStatus(): Promise<IntegrationStatus> {
  if (!ENV.localMode) return { localMode: false, openCode: "not_configured", freeLlmApi: "not_configured", chatReady: false };
  const [openCodeResponse, freeLlmApi] = await Promise.all([
    openCodeRequest("/api/info").then(() => true).catch(() => false),
    probeFreeLlmApi(),
  ]);
  const openCode = openCodeResponse ? "connected" : "unavailable";
  return { localMode: true, openCode, freeLlmApi, chatReady: openCode === "connected" && freeLlmApi === "connected" };
}

async function createOpenCodeSession(title: string) {
  const model = ENV.freeLlmApiModel;
  const response = await openCodeRequest("/api/session", {
    method: "POST",
    body: JSON.stringify({
      title: title.slice(0, 80),
      agent: "ryze-agent",
      ...(ENV.freeLlmApiBaseUrl && ENV.freeLlmApiKey
        ? { model: { providerID: "freellmapi", id: "selected" } }
        : {}),
    }),
  });
  const sessionId = response?.data?.id ?? response?.id;
  if (typeof sessionId !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(sessionId)) {
    throw new OpenCodeError("OpenCode did not return a valid conversation ID.");
  }
  return sessionId;
}

export async function createOpenCodeConversation(title: string) {
  return createOpenCodeSession(title);
}

export async function interruptOpenCodeSession(sessionId: string): Promise<{ interrupted: boolean }> {
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(sessionId)) throw new OpenCodeError("The saved OpenCode conversation ID is invalid.");
  const response = await openCodeRequest(`/api/session/${encodeURIComponent(sessionId)}/interrupt`, { method: "POST" }, 8_000);
  const interrupted = response?.data?.interrupted ?? response?.interrupted;
  if (typeof interrupted !== "boolean") throw new OpenCodeError("OpenCode returned an unreadable interruption result.");
  return { interrupted };
}

function extractText(message: OpenCodeMessage) {
  const content = message.content ?? message.parts ?? [];
  return content
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

function containsToolPart(message: OpenCodeMessage) {
  const content = message.content ?? message.parts ?? [];
  return content.some((part) => typeof part.type === "string" && /^(tool|tool[-_]call|tool[-_]use|tool[-_]result)$/i.test(part.type));
}

function isToolMessage(message: OpenCodeMessage) {
  return typeof message.type === "string" && /^(tool|tool[-_]call|tool[-_]use|tool[-_]result)$/i.test(message.type);
}

function boundedKeys(value: unknown): string[] {
  if (typeof value === "string" && value.length < 200_000) {
    try { const parsed: unknown = JSON.parse(value); if (parsed && typeof parsed === "object") value = parsed; } catch { /* not JSON */ }
  }
  if (Array.isArray(value) && value.length > 0 && typeof value[0] === "object") {
    const first = value.find(item => item && typeof item === "object") as Record<string, unknown> | undefined;
    if (first && typeof first.text === "string") { try { const parsed: unknown = JSON.parse(first.text); if (parsed && typeof parsed === "object") value = parsed; } catch { /* not JSON */ } }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>).sort().slice(0, 40);
}

function sanitizeEvidenceValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[depth limited]";
  if (typeof value === "string") return value.slice(0, 300)
    .replace(/\b(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|cookie|private[_-]?key)\b["']?\s*[:=]\s*["']?[^,;\s"'}`]+/gi, "$1=[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}\b/gi, "[redacted-token]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted-jwt]");
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 8).map(item => sanitizeEvidenceValue(item, depth + 1));
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
      result[key.slice(0, 80)] = /authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|cookie|private[_-]?key/i.test(key)
        ? "[redacted]"
        : sanitizeEvidenceValue(item, depth + 1);
    }
    return result;
  }
  return "[unsupported value]";
}

function boundedResultPreview(value: unknown) {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { /* keep bounded text */ }
  }
  if (Array.isArray(value) && value.length > 0 && typeof value[0] === "object") {
    const first = value.find(item => item && typeof item === "object") as Record<string, unknown> | undefined;
    if (first && typeof first.text === "string") { try { value = JSON.parse(first.text); } catch { value = first.text; } }
  }
  const serialized = JSON.stringify(sanitizeEvidenceValue(value));
  return serialized.length > 1500 ? `${serialized.slice(0, 1490)}…[truncated]` : serialized;
}

function progressFingerprint(messages: OpenCodeMessage[]) {
  const summary = messages.map(message => ({
    id: message.id,
    type: message.type,
    role: message.role,
    created: message.time?.created,
    completed: message.time?.completed,
    finish: message.finish,
    outcome: message.outcome,
    hasError: Boolean(message.error),
    parts: (message.content ?? message.parts ?? (isToolMessage(message) ? [message as unknown as Record<string, unknown>] : [])).map(part => {
      const state = part.state && typeof part.state === "object" && !Array.isArray(part.state)
        ? part.state as Record<string, unknown>
        : undefined;
      const text = typeof part.text === "string" ? part.text : undefined;
      const payload = part.output ?? part.result ?? part.value ?? state?.output ?? state?.result ?? state?.content;
      return {
        type: part.type,
        name: part.name ?? part.tool ?? state?.tool,
        callId: part.callID ?? part.callId ?? part.id ?? state?.callID ?? state?.callId,
        status: part.status ?? state?.status,
        textDigest: text === undefined ? null : createHash("sha256").update(text).digest("hex"),
        inputKeys: boundedKeys(part.input ?? part.arguments ?? state?.input),
        output: payload === undefined ? null : boundedResultPreview(payload),
      };
    }),
  }));
  return createHash("sha256").update(JSON.stringify(summary)).digest("hex");
}

function collectToolEvidence(messages: OpenCodeMessage[]): OpenCodeToolEvidence[] {
  const evidence: OpenCodeToolEvidence[] = [];
  for (const message of messages) {
    const parts = message.content ?? message.parts ?? (isToolMessage(message) ? [message as unknown as Record<string, unknown>] : []);
    for (const rawPart of parts) {
      const part = rawPart as Record<string, unknown>;
      const type = typeof part.type === "string" ? part.type.toLowerCase() : "";
      if (!/^(tool|tool[-_]call|tool[-_]use|tool[-_]result)$/.test(type)) continue;
      const state = part.state && typeof part.state === "object" && !Array.isArray(part.state) ? part.state as Record<string, unknown> : undefined;
      const name = typeof part.name === "string" ? part.name : typeof part.tool === "string" ? part.tool : typeof state?.tool === "string" ? state.tool : null;
      const status = typeof part.status === "string" ? part.status : typeof state?.status === "string" ? state.status : null;
      const callId = typeof part.callID === "string" ? part.callID : typeof part.callId === "string" ? part.callId : typeof part.id === "string" && type !== "tool-result" && type !== "tool_result" ? part.id : typeof state?.callID === "string" ? state.callID : typeof state?.callId === "string" ? state.callId : null;
      // OpenCode 2.3.0 tool parts carry input plus a completed state whose output is
      // state.content: [{type:"text", text:"<json>"}]. Older shapes used output/result/value.
      const payload = part.output ?? part.result ?? part.value ?? state?.output ?? state?.result ?? state?.content;
      const input = part.input ?? part.arguments ?? state?.input;
      const hasInput = input !== undefined && input !== null;
      const isResult = type === "tool-result" || type === "tool_result" || /result/.test(type) || Boolean(part.output || part.result || part.value || state?.output || state?.result || status === "completed" || status === "error" || status === "failed");
      const hasStructuredPayload = payload !== undefined && payload !== null;
      const verifiedResult = isResult && hasStructuredPayload && ["completed", "success"].includes(status?.trim().toLowerCase() ?? "");
      const base = { callId: callId?.slice(0, 120) ?? null, name: name?.slice(0, 80) ?? null, status: status?.slice(0, 40) ?? null };
      if (hasInput && !isResult) {
        evidence.push({ ...base, kind: "call", inputKeys: boundedKeys(input), resultKeys: [], verifiedResult: false });
        continue;
      } else if (hasInput && type === "tool" && !/result/.test(type)) {
        // A single OpenCode tool part holds both the call and its result.
        evidence.push({ ...base, kind: "call", inputKeys: boundedKeys(input), resultKeys: [], verifiedResult: false });
        evidence.push({ ...base, kind: "result", inputKeys: [], resultKeys: boundedKeys(payload), ...(hasStructuredPayload ? { resultPreview: boundedResultPreview(payload) } : {}), verifiedResult });
        continue;
      }
      evidence.push({
        ...base,
        kind: isResult ? "result" : "call",
        inputKeys: boundedKeys(input),
        resultKeys: boundedKeys(payload),
        ...(hasStructuredPayload ? { resultPreview: boundedResultPreview(payload) } : {}),
        verifiedResult,
      });
    }
  }

  return evidence.slice(-40);
}

function normalizeMessage(entry: OpenCodeMessageListEntry): OpenCodeMessage {
  // Current OpenCode returns { info: AssistantMessage, parts: Part[] } from
  // GET /api/session/{id}/message. Older releases returned the assistant
  // metadata and content as one flat object. Keep accepting both forms so a
  // server upgrade cannot turn a completed answer into a polling timeout.
  if (entry.info && typeof entry.info === "object") {
    return { ...entry.info, time: normalizeMessageTime(entry.info.time), parts: entry.parts ?? entry.info.parts };
  }
  return { ...entry, time: normalizeMessageTime(entry.time) };
}

function normalizeMessageTime(time: OpenCodeMessage["time"]): OpenCodeMessage["time"] {
  if (!time) return time;
  const normalize = (value: number | undefined) => value !== undefined && value > 0 && value < 10_000_000_000 ? value * 1000 : value;
  return { created: normalize(time.created), completed: normalize(time.completed) };
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new OpenCodeCancellationError();
}

function abortableDelay(ms: number, signal?: AbortSignal) {
  if (!signal) return new Promise<void>((resolve) => setTimeout(resolve, ms));
  const activeSignal = signal;
  throwIfAborted(activeSignal);
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(resolve), ms);
    const onAbort = () => finish(() => reject(new OpenCodeCancellationError()));
    function finish(callback: () => void) {
      clearTimeout(timer);
      activeSignal.removeEventListener("abort", onAbort);
      callback();
    }
    activeSignal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function sendOpenCodePromptDetailed(sessionId: string, prompt: string, options: { signal?: AbortSignal } = {}): Promise<OpenCodePromptResult> {
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(sessionId)) throw new OpenCodeError("The saved OpenCode conversation ID is invalid.");
  if (prompt.length > 32_000) throw new OpenCodeError("The Ryze/OpenCode prompt exceeded the bounded 32,000-character limit; no request was dispatched.");
  throwIfAborted(options.signal);
  const encodedId = encodeURIComponent(sessionId);
  const startedAt = Date.now();
  await openCodeRequest(`/api/session/${encodedId}/prompt`, {
    method: "POST",
    body: JSON.stringify({ text: prompt, resume: true }),
    ...(options.signal ? { signal: options.signal } : {}),
  }, 15_000);
  throwIfAborted(options.signal);

  // Total runtime is intentionally unbounded. Only sustained absence of new
  // assistant text/reasoning or tool-state/output changes is treated as a stall.
  let lastProgressAt = Date.now();
  let lastProgressFingerprint = progressFingerprint([]);
  let transientPollFailures = 0;
  while (true) {
    await abortableDelay(900, options.signal);
    let result: OpenCodeApiResponse;
    try {
      // Tool calls/results may be returned as separate entries. Filtering to
      // assistant messages here discards the evidence needed for verification.
      result = await openCodeRequest(`/api/session/${encodedId}/message?limit=40&order=desc`, options.signal ? { signal: options.signal } : {}, 8_000) as OpenCodeApiResponse;
      transientPollFailures = 0;
    } catch (error) {
      if (error instanceof OpenCodeCancellationError) throw error;
      if (!(error instanceof OpenCodeError) || !error.retryable || transientPollFailures >= 4) throw error;
      transientPollFailures += 1;
      await abortableDelay(Math.min(750 * 2 ** transientPollFailures, 4_000), options.signal);
      continue;
    }
    throwIfAborted(options.signal);
    const rawMessages = Array.isArray(result) ? result : result && typeof result === "object" && Array.isArray(result.data) ? result.data : [];
    const messages = (rawMessages as OpenCodeMessageListEntry[]).map(normalizeMessage);
    // Assistant timestamps may be second-based and therefore round down by up
    // to one second. Keep a small tolerance for response detection, but not for
    // tool evidence: old tools must not be attributed to this request.
    const candidates = messages.filter((message) =>
      (message.type === "assistant" || message.role === "assistant") &&
      typeof message.time?.created === "number" && message.time.created >= startedAt - 2_000
    );
    const currentTurnMessages = messages.filter((message) =>
      typeof message.time?.created === "number" && message.time.created >= startedAt
    );
    const currentCallIds = new Set(collectToolEvidence(currentTurnMessages)
      .filter((item) => item.kind === "call" && item.callId)
      .map((item) => item.callId!));
    // OpenCode reuses chat sessions and returns recent history. Never attribute
    // prior-turn tools to a new request; include an older/missing-timestamp tool
    // record only when its call ID matches a call observed in this prompt's turn.
    const recentMessages = messages.filter((message) => {
      if (currentTurnMessages.includes(message)) return true;
      if (!containsToolPart(message) && !isToolMessage(message)) return false;
      return collectToolEvidence([message]).some((item) => item.callId !== null && currentCallIds.has(item.callId));
    });
    const currentProgressFingerprint = progressFingerprint(recentMessages);
    if (currentProgressFingerprint !== lastProgressFingerprint) {
      lastProgressFingerprint = currentProgressFingerprint;
      lastProgressAt = Date.now();
    }
    const inactivityMs = Date.now() - lastProgressAt;
    if (inactivityMs >= OPEN_CODE_NO_PROGRESS_TIMEOUT_MS) throw new OpenCodeNoProgressError(sessionId, inactivityMs);
    const latest = candidates.find((message) => message.error || message.outcome === "failed" || message.finish || typeof message.time?.completed === "number") ?? candidates[0];
    if (!latest) continue;
    if (latest.error || latest.finish === "error" || latest.outcome === "failed") {
      const providerMessage = typeof latest.error?.message === "string" ? latest.error.message : "";
      throw new OpenCodeModelError(classifyModelFailure(providerMessage), collectToolEvidence(recentMessages));
    }
    if (typeof latest.time?.completed === "number" || latest.finish) {
      // OpenCode may include a human-facing preamble (for example, "Let me
      // check...") on the assistant turn that requests a tool. That turn is
      // not the final answer: returning its text would deliver the preamble
      // to Telegram and mark the task resumable before the tool result and
      // final model turn arrive.
      if (latest.finish === "tool-calls" || latest.finish === "tool_call") continue;
      const answer = extractText(latest);
      if (answer) {
        throwIfAborted(options.signal);
        return { text: answer.slice(0, 10_000), toolEvidence: collectToolEvidence(recentMessages) };
      }
      // A bounded Ryze tool call is an intermediate assistant message. OpenCode
      // may mark it complete before the model receives the tool result and emits
      // the user-visible answer. Keep polling instead of reporting a false
      // empty-response failure.
      if (containsToolPart(latest) || latest.finish === "tool-calls" || latest.finish === "tool_call") continue;
      throw new OpenCodeError("The model completed without a text reply. Check the FreeLLMAPI model configuration.");
    }
  }
}

export async function sendOpenCodePrompt(sessionId: string, prompt: string, options: { signal?: AbortSignal } = {}) {
  return (await sendOpenCodePromptDetailed(sessionId, prompt, options)).text;
}

// Structured evidence is returned for the authenticated live bridge to verify;
// authorization and execution remain in the bridge and live registry.
export { executeSyntheticOpenCodeToolRequest } from "./openCodeToolIntegration";
export type { OpenCodeToolRequest } from "./openCodeToolIntegration";
