import { createHash, randomUUID } from "node:crypto";
import { cpus, freemem, totalmem } from "node:os";
import { normalizeKoboldCppBaseUrl } from "./modelProviderConfig";

export const LOCAL_AI_BENCHMARK_TASK_IDS = [
  "instruction_following",
  "english_comprehension",
  "malay_comprehension",
  "summarisation",
  "json",
  "basic_reasoning",
  "coding_assistance",
  "error_explanation",
  "response_consistency",
  "context_retention",
] as const;
export type LocalAiBenchmarkTaskId = (typeof LOCAL_AI_BENCHMARK_TASK_IDS)[number];

export type LocalAiBenchmarkStatus = "completed" | "partial" | "failed" | "aborted" | "timed_out" | "busy" | "invalid_configuration";
export type LocalAiBenchmarkFailureClass = "unauthorized" | "rate_limited" | "invalid_request" | "server_error" | "unavailable" | "invalid_response" | "response_too_large" | "output_limit" | "timeout" | "aborted" | "empty_output" | "quality_check_failed";

export interface LocalAiBenchmarkTaskResult {
  taskId: LocalAiBenchmarkTaskId;
  category: string;
  status: "passed" | "failed";
  reason: string;
  /** SHA-256 of the generated output (or concatenated consistency outputs); raw content is never included. */
  rawOutputSha256: string | null;
  requestStatus: "completed" | "failed" | "skipped";
  failureClass: LocalAiBenchmarkFailureClass | null;
  checkIds: string[];
  passedCheckIds: string[];
  firstContentLatencyMs: number | null;
  outputChars: number;
  /** Present only when a task with visible output did not pass. Prompts are fixed and synthetic, so no user text is sent. */
  diagnostic: LocalAiBenchmarkDiagnostic | null;
}

export interface LocalAiBenchmarkDiagnostic {
  classification: "token_limit_reached" | "expected_text_with_extra_content" | "expected_text_altered" | "expected_text_absent" | "objective_checks_missed";
  /** JSON-escaped, so whitespace and control tokens are visible. Bounded to LOCAL_AI_BENCHMARK_PREVIEW_CHARS before escaping. */
  preview: string;
  previewTruncated: boolean;
  finishReason: string | null;
}

export const LOCAL_AI_BENCHMARK_PREVIEW_CHARS = 200;

const EXACT_CODES: Partial<Record<LocalAiBenchmarkTaskId, string>> = {
  instruction_following: "BLUE-ORBIT-17",
  response_consistency: "CONSISTENT-LIME-29",
};

function diagnose(taskId: LocalAiBenchmarkTaskId, replies: ReadonlyArray<{ output: string; finishReason: string | null }>): LocalAiBenchmarkDiagnostic | null {
  const expected = EXACT_CODES[taskId];
  // For repeated probes, show the reply that differs from the expected code.
  const reply = replies.find(item => item.output.trim() !== expected) ?? replies[0];
  if (!reply) return null;
  const letters = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const classification: LocalAiBenchmarkDiagnostic["classification"] =
    reply.finishReason === "length" ? "token_limit_reached"
    : !expected ? "objective_checks_missed"
    : reply.output.includes(expected) ? "expected_text_with_extra_content"
    : letters(reply.output).includes(letters(expected)) ? "expected_text_altered"
    : "expected_text_absent";
  const characters = Array.from(reply.output);
  return {
    classification,
    preview: JSON.stringify(characters.slice(0, LOCAL_AI_BENCHMARK_PREVIEW_CHARS).join("")).slice(1, -1),
    previewTruncated: characters.length > LOCAL_AI_BENCHMARK_PREVIEW_CHARS,
    finishReason: reply.finishReason,
  };
}

export interface LocalAiHostResourceSample {
  availableMemoryBytes: number;
  totalMemoryBytes: number;
  cpuIdleTicks: number;
  cpuTotalTicks: number;
}

export interface LocalAiBenchmarkResourceEvidence {
  scope: "host_not_koboldcpp_process";
  samplingSource: "node:os freemem/totalmem snapshots and os.cpus cumulative tick deltas" | "injected sampler (test only)" | "unavailable";
  idle: {
    availableMemoryBytes: number | null;
    totalMemoryBytes: number | null;
    capturedAt: string | null;
  };
  during: {
    minimumAvailableMemoryBytes: number | null;
    maximumAvailableMemoryBytes: number | null;
    totalMemoryBytes: number | null;
    hostCpuUtilizationPercent: number | null;
    cpuIntervalMs: number | null;
  };
  limitations: string[];
}

export interface LocalAiBenchmarkResult {
  resultVersion: 1;
  benchmarkId: string;
  status: LocalAiBenchmarkStatus;
  measurementSource: "loopback_http_runtime" | "test_only_injected_transport";
  /** Always false here. Passing unit tests or local deterministic checks is not runtime verification. */
  verified: false;
  startedAt: string;
  completedAt: string;
  configuration: {
    provider: "koboldcpp";
    endpointOrigin: string | null;
    endpointPath: "/v1/chat/completions";
    configuredModelId: string | null;
    requestModelField: "koboldcpp";
    taskIds: LocalAiBenchmarkTaskId[];
    taskCount: number;
    requestCount: number;
    maxOutputCharsPerRequest: number;
    maxOutputTokensPerRequest: number;
    perRequestTimeoutMs: number;
    totalTimeoutMs: number;
    responseByteLimit: number;
    authorization: "none";
    concurrency: 1;
    automaticRetries: 0;
  };
  runtime: {
    httpStatus: number | null;
    runtimeModelId: string | null;
    systemFingerprint: string | null;
    responseContentType: string | null;
    usage: { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null };
  };
  metrics: {
    totalWallClockMs: number;
    firstNonEmptyStreamedContentLatencyMs: number | null;
    completionTokensPerSecond: number | null;
    charsPerSecond: number | null;
    qualityScore: number | null;
    checksPassed: number;
    checksTotal: number;
  };
  reliability: {
    completedTasks: number;
    failedTasks: number;
    taskSuccessRate: number | null;
    evidence: "measured from this run's HTTP stream outcomes; not independent runtime verification";
    failureClasses: LocalAiBenchmarkFailureClass[];
  };
  tasks: LocalAiBenchmarkTaskResult[];
  resources: LocalAiBenchmarkResourceEvidence;
  rubricLimitations: string[];
  limitations: string[];
}

export interface LocalAiBenchmarkOptions {
  baseUrl: string;
  /** Informational identifier from the caller; it is not used to switch the loaded runtime model. */
  configuredModelId?: string | null;
  taskIds?: readonly LocalAiBenchmarkTaskId[];
  maxOutputCharsPerRequest?: number;
  maxOutputTokensPerRequest?: number;
  perRequestTimeoutMs?: number;
  totalTimeoutMs?: number;
  signal?: AbortSignal;
  /** Test seam. Injected samplers are clearly marked as test-only evidence. */
  dependencies?: {
    fetcher?: typeof fetch;
    now?: () => number;
    sampleResources?: (() => LocalAiHostResourceSample | null) | null;
    testOnly?: true;
  };
}

export const LOCAL_AI_BENCHMARK_LIMITS = Object.freeze({
  maxTasks: LOCAL_AI_BENCHMARK_TASK_IDS.length,
  maxOutputCharsPerRequest: 4_096,
  defaultOutputCharsPerRequest: 1_200,
  maxOutputTokensPerRequest: 256,
  defaultOutputTokensPerRequest: 64,
  minOutputTokensPerRequest: 16,
  maxResponseBytes: 128 * 1024,
  maxSseEventChars: 16 * 1024,
  maxPerRequestTimeoutMs: 180_000,
  defaultPerRequestTimeoutMs: 120_000,
  maxTotalTimeoutMs: 900_000,
  defaultTotalTimeoutMs: 600_000,
});

interface BenchmarkTaskDefinition {
  id: LocalAiBenchmarkTaskId;
  category: string;
  prompt: string;
  consistencyRepeat?: boolean;
  check: (outputs: readonly string[]) => { passedCheckIds: string[]; checkIds: string[]; reason: string };
  limitation: string;
}

function compact(value: string): string {
  return value.toLocaleLowerCase("en-US").replace(/[^a-z0-9_]+/g, " ").trim().replace(/\s+/g, " ");
}

function matchesExactCodeOrFence(output: string, expected: string): boolean {
  const visible = output.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const trimmed = visible;
  if (trimmed === expected) return true;
  const fenced = trimmed.match(/^```(?:[a-z0-9_+-]+)?\s*\n([\s\S]*?)\n?```$/i);
  return fenced?.[1].trim() === expected;
}

const TASKS: readonly BenchmarkTaskDefinition[] = [
  {
    id: "instruction_following", category: "Instruction following",
    prompt: "Reply with exactly this literal text and nothing else. Do not write Python, do not use print(), and do not use a Markdown code fence: BLUE-ORBIT-17",
    check(outputs) { const ok = matchesExactCodeOrFence(outputs[0] ?? "", "BLUE-ORBIT-17"); return { checkIds: ["exact_required_code"], passedCheckIds: ok ? ["exact_required_code"] : [], reason: ok ? "Visible output matched the required code after removing a bounded reasoning block and allowing a Markdown code fence wrapper." : "Visible output did not contain only the required code after removing a bounded reasoning block and Markdown code fence wrapper." }; },
    limitation: "A single exact-string instruction does not measure broad instruction-following ability.",
  },
  {
    id: "english_comprehension", category: "English comprehension",
    prompt: "Read this sentence: 'Mina put three red books on the upper shelf before lunch.' How many books did Mina put on the shelf? Answer with the number of books only.",
    check(outputs) { const ok = /^(?:3|three)$/.test(compact(outputs[0] ?? "")); return { checkIds: ["expected_answer_three"], passedCheckIds: ok ? ["expected_answer_three"] : [], reason: ok ? "The answer represented three books." : "The answer did not represent three books exactly." }; },
    limitation: "One short English fact-retrieval item is not a general language-comprehension assessment.",
  },
  {
    id: "malay_comprehension", category: "Malay comprehension",
    prompt: "Baca ayat ini: 'Ali mempunyai dua ekor kucing.' Berapa ekor kucing yang Ali ada? Jawab dengan nombor atau perkataan sahaja.",
    check(outputs) { const ok = /^(?:2|dua)$/.test(compact(outputs[0] ?? "")); return { checkIds: ["expected_answer_dua"], passedCheckIds: ok ? ["expected_answer_dua"] : [], reason: ok ? "Jawapan menunjukkan dua ekor kucing." : "Jawapan tidak menunjukkan dua ekor kucing dengan tepat." }; },
    limitation: "This is one basic Malay fact-retrieval item; it does not represent dialect or proficiency coverage.",
  },
  {
    id: "summarisation", category: "Summarisation",
    prompt: "Summarise this passage in one short sentence and include all three facts: who planted flowers, that the garden attracts bees, and that students will water the garden every morning. Passage: 'On Saturday, the community planted native flowers in the school garden. The flowers are intended to attract bees and butterflies. Students will water the garden every morning.'",
    check(outputs) { const text = compact(outputs[0] ?? ""); const checks = ["garden", "bees", "water"].filter(word => text.includes(word)); return { checkIds: ["mentions_garden", "mentions_bees", "mentions_watering"], passedCheckIds: checks.map(word => ({ garden: "mentions_garden", bees: "mentions_bees", water: "mentions_watering" })[word]!), reason: checks.length === 3 ? "The summary retained all three rubric facts." : `The summary retained ${checks.length} of 3 required facts.` }; },
    limitation: "Keyword coverage rewards required facts but does not judge fluency, fidelity beyond those facts, or concise wording.",
  },
  {
    id: "json", category: "JSON generation",
    prompt: "Return only a JSON object with exactly two keys: \"ok\" whose value is true, and \"count\" whose value is the number 3. Do not use markdown fences.",
    check(outputs) { let passed: string[] = []; try { const value: unknown = JSON.parse(outputs[0] ?? ""); if (value && typeof value === "object" && !Array.isArray(value)) { const record = value as Record<string, unknown>; const keys = Object.keys(record).sort(); if (keys.length === 2 && keys[0] === "count" && keys[1] === "ok" && record.ok === true && record.count === 3) passed = ["valid_json", "exact_keys", "expected_values"]; } } catch { /* malformed output fails the objective check */ } const ids = ["valid_json", "exact_keys", "expected_values"]; return { checkIds: ids, passedCheckIds: passed, reason: passed.length === ids.length ? "Valid JSON had exactly the required keys and values." : "JSON did not parse to the exact required object." }; },
    limitation: "This fixed two-field JSON check does not measure general schema adherence or robustness to complex schemas.",
  },
  {
    id: "basic_reasoning", category: "Basic reasoning",
    prompt: "A box contains 8 pencils. You add 7 more pencils. How many pencils are in the box now? Answer with the number only.",
    check(outputs) { const ok = /^(?:15|fifteen)$/.test(compact(outputs[0] ?? "")); return { checkIds: ["expected_sum_15"], passedCheckIds: ok ? ["expected_sum_15"] : [], reason: ok ? "The answer was 15." : "The answer was not 15." }; },
    limitation: "One elementary addition item cannot establish general reasoning competence.",
  },
  {
    id: "coding_assistance", category: "Coding assistance",
    prompt: "Write a Python function named square that takes n and returns n multiplied by itself. Return only the function code.",
    check(outputs) { const text = (outputs[0] ?? "").toLowerCase(); const hasDefinition = /def\s+square\s*\(\s*n\s*\)/.test(text); const hasReturn = /return\s+n\s*\*\s*n/.test(text); return { checkIds: ["defines_square", "returns_n_times_n"], passedCheckIds: [hasDefinition ? "defines_square" : "", hasReturn ? "returns_n_times_n" : ""].filter(Boolean), reason: hasDefinition && hasReturn ? "Output contains the expected function signature and multiplication return." : "Output did not contain both required code patterns." }; },
    limitation: "Pattern matching does not execute the code or verify all equivalent implementations, syntax, or safety.",
  },
  {
    id: "error_explanation", category: "Error explanation",
    prompt: "Explain this Python error in one sentence. State what object is None, which attribute access failed, and one likely cause: AttributeError: 'NoneType' object has no attribute 'name'.",
    check(outputs) { const text = compact(outputs[0] ?? ""); const hasNone = text.includes("none") || text.includes("null"); const hasAttribute = text.includes("attribute") || text.includes("name"); const hasCause = text.includes("initializ") || text.includes("assigned") || text.includes("value"); const passed = [hasNone && hasAttribute ? "explains_none_attribute" : "", hasCause ? "mentions_missing_value_cause" : ""].filter(Boolean); return { checkIds: ["explains_none_attribute", "mentions_missing_value_cause"], passedCheckIds: passed, reason: passed.length === 2 ? "Explanation covers a missing/null value and the attribute access cause." : `Explanation met ${passed.length} of 2 deterministic phrase checks.` }; },
    limitation: "Phrase checks can miss correct explanations phrased differently and cannot assess full technical accuracy.",
  },
  {
    id: "response_consistency", category: "Response consistency",
    prompt: "For a consistency check, reply with exactly this code and nothing else: CONSISTENT-LIME-29",
    consistencyRepeat: true,
    check(outputs) { const expected = outputs.length === 2 && outputs.every(output => output.trim() === "CONSISTENT-LIME-29"); const identical = outputs.length === 2 && outputs[0].trim() === outputs[1].trim(); return { checkIds: ["both_replies_match_code", "replies_identical"], passedCheckIds: [expected ? "both_replies_match_code" : "", identical ? "replies_identical" : ""].filter(Boolean), reason: expected && identical ? "Both explicitly requested replies exactly matched and agreed." : "The two explicit consistency probes did not both match the required code." }; },
    limitation: "Two adjacent calls to one identical prompt are only a narrow repeatability probe, not a statistical consistency estimate.",
  },
  {
    id: "context_retention", category: "Context retention",
    prompt: "Remember this fact for the question: the expedition's silver canoe is number 12. What colour is the canoe, and what is its number? Answer with the colour and number.",
    check(outputs) { const text = compact(outputs[0] ?? ""); const hasColour = text.includes("silver"); const hasNumber = /(?:^|\s)12(?:$|\s)/.test(text) || text.includes("twelve"); return { checkIds: ["recalls_silver", "recalls_number_12"], passedCheckIds: [hasColour ? "recalls_silver" : "", hasNumber ? "recalls_number_12" : ""].filter(Boolean), reason: hasColour && hasNumber ? "The response retained both supplied facts." : `The response retained ${Number(hasColour) + Number(hasNumber)} of 2 supplied facts.` }; },
    limitation: "The fact and question share one prompt; this does not test multi-turn or long-context retention.",
  },
];

const TASK_BY_ID = new Map(TASKS.map(task => [task.id, task]));
const RUBRIC_LIMITATIONS = TASKS.map(task => `${task.category}: ${task.limitation}`);
const GENERAL_LIMITATIONS = [
  "This deterministic micro-suite is not an independent quality certification and cannot establish general model capability.",
  "No LLM judge is used. Passing checks reflect only the listed objective checks; semantic equivalence may be missed.",
  "The benchmark does not load, select, switch, or manage a model/runtime process, and it never retries a failed request automatically.",
  "Injected test transports and deterministic unit tests do not establish real KoboldCpp runtime behavior or identity.",
];

type SseUsage = { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null };
interface StreamReadResult { output: string; firstContentAtMs: number | null; modelId: string | null; systemFingerprint: string | null; usage: SseUsage; bytesRead: number; contentType: string | null; finishReason: string | null }

export class LocalAiBenchmarkError extends Error {
  constructor(readonly failureClass: LocalAiBenchmarkFailureClass, message: string, readonly httpStatus: number | null = null) { super(message); this.name = "LocalAiBenchmarkError"; }
}

function validTokenCount(value: unknown): number | null { return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null; }

function parseUsage(value: unknown, current: SseUsage): SseUsage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return current;
  const usage = value as Record<string, unknown>;
  const promptTokens = validTokenCount(usage.prompt_tokens);
  const completionTokens = validTokenCount(usage.completion_tokens);
  const totalTokens = validTokenCount(usage.total_tokens);
  return {
    promptTokens: promptTokens ?? current.promptTokens,
    completionTokens: completionTokens ?? current.completionTokens,
    totalTokens: totalTokens ?? current.totalTokens,
  };
}

function readContentDelta(value: unknown): { text: string; modelId: string | null; systemFingerprint: string | null; usage: unknown; finishReason: string | null } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalAiBenchmarkError("invalid_response", "Malformed SSE data object.");
  const root = value as Record<string, unknown>;
  if (root.error !== undefined) throw new LocalAiBenchmarkError("invalid_response", "Runtime streamed an error event.");
  let text = "";
  let finishReason: string | null = null;
  if (root.choices !== undefined) {
    if (!Array.isArray(root.choices)) throw new LocalAiBenchmarkError("invalid_response", "Malformed streamed choices.");
    for (const item of root.choices) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new LocalAiBenchmarkError("invalid_response", "Malformed streamed choice.");
      const choice = item as Record<string, unknown>;
      if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason.slice(0, 32);
      const delta = choice.delta;
      if (delta === undefined) continue;
      if (!delta || typeof delta !== "object" || Array.isArray(delta)) throw new LocalAiBenchmarkError("invalid_response", "Malformed streamed delta.");
      const content = (delta as Record<string, unknown>).content;
      if (content !== undefined && typeof content !== "string") throw new LocalAiBenchmarkError("invalid_response", "Streamed content was not text.");
      if (typeof content === "string") text += content;
    }
  }
  return {
    text,
    modelId: typeof root.model === "string" && root.model.trim() ? root.model.slice(0, 256) : null,
    systemFingerprint: typeof root.system_fingerprint === "string" && root.system_fingerprint.trim() ? root.system_fingerprint.slice(0, 256) : null,
    usage: root.usage,
    finishReason,
  };
}

function classifyHttpError(status: number): LocalAiBenchmarkError {
  if (status === 401 || status === 403) return new LocalAiBenchmarkError("unauthorized", "KoboldCpp rejected the local request.", status);
  if (status === 429) return new LocalAiBenchmarkError("rate_limited", "KoboldCpp rate-limited the benchmark request.", status);
  if (status >= 500) return new LocalAiBenchmarkError("server_error", "KoboldCpp returned a server error.", status);
  if (status >= 400) return new LocalAiBenchmarkError("invalid_request", "KoboldCpp rejected the benchmark request.", status);
  return new LocalAiBenchmarkError("invalid_response", "KoboldCpp returned an unexpected HTTP status.", status);
}

/** Stream and parse bounded OpenAI-compatible SSE without retaining raw response bodies. */
export async function readBoundedOpenAiSse(
  response: Response,
  options: { maxResponseBytes?: number; maxOutputChars?: number; maxEventChars?: number; now?: () => number; onHostSample?: () => void } = {},
): Promise<StreamReadResult> {
  const maxBytes = options.maxResponseBytes ?? LOCAL_AI_BENCHMARK_LIMITS.maxResponseBytes;
  const maxChars = options.maxOutputChars ?? LOCAL_AI_BENCHMARK_LIMITS.defaultOutputCharsPerRequest;
  const maxEventChars = options.maxEventChars ?? LOCAL_AI_BENCHMARK_LIMITS.maxSseEventChars;
  const declaredBytes = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) throw new LocalAiBenchmarkError("response_too_large", "SSE response exceeds the configured byte limit.", response.status);
  if (!response.body) throw new LocalAiBenchmarkError("invalid_response", "SSE response has no body.", response.status);
  const now = options.now ?? (() => performance.now());
  const startedAt = now();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const reader = response.body.getReader();
  let bytesRead = 0;
  let output = "";
  let firstContentAtMs: number | null = null;
  let modelId: string | null = null;
  let systemFingerprint: string | null = null;
  let finishReason: string | null = null;
  let usage: SseUsage = { promptTokens: null, completionTokens: null, totalTokens: null };
  let line = "";
  let dataLines: string[] = [];
  let pendingCR = false;
  let doneMarker = false;

  const dispatch = () => {
    if (dataLines.length === 0) return;
    const data = dataLines.join("\n");
    dataLines = [];
    if (data === "[DONE]") { doneMarker = true; return; }
    let parsed: unknown;
    try { parsed = JSON.parse(data); } catch { throw new LocalAiBenchmarkError("invalid_response", "KoboldCpp emitted malformed SSE JSON.", response.status); }
    const event = readContentDelta(parsed);
    usage = parseUsage(event.usage, usage);
    modelId = event.modelId ?? modelId;
    systemFingerprint = event.systemFingerprint ?? systemFingerprint;
    finishReason = event.finishReason ?? finishReason;
    if (event.text.length > 0) {
      if (firstContentAtMs === null) firstContentAtMs = Math.max(0, now() - startedAt);
      if (output.length + event.text.length > maxChars) throw new LocalAiBenchmarkError("output_limit", "Generated content exceeded the configured character limit.", response.status);
      output += event.text;
    }
  };

  const acceptDecoded = (decoded: string, final = false) => {
    let text = decoded;
    if (pendingCR) { text = `\r${text}`; pendingCR = false; }
    if (!final && text.endsWith("\r")) { text = text.slice(0, -1); pendingCR = true; }
    text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    for (const char of text) {
      if (char === "\n") {
        if (line.length === 0) dispatch();
        else if (!line.startsWith(":")) {
          const colon = line.indexOf(":");
          const field = colon < 0 ? line : line.slice(0, colon);
          let fieldValue = colon < 0 ? "" : line.slice(colon + 1);
          if (fieldValue.startsWith(" ")) fieldValue = fieldValue.slice(1);
          if (field === "data") {
            dataLines.push(fieldValue);
            const eventSize = dataLines.reduce((sum, part) => sum + part.length + 1, 0);
            if (eventSize > maxEventChars) throw new LocalAiBenchmarkError("response_too_large", "An SSE event exceeded the configured limit.", response.status);
          }
        }
        line = "";
      } else {
        line += char;
        if (line.length > maxEventChars) throw new LocalAiBenchmarkError("response_too_large", "An SSE line exceeded the configured limit.", response.status);
      }
    }
    if (final) {
      if (line.length > 0) {
        if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
        line = "";
      }
      dispatch();
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > maxBytes) throw new LocalAiBenchmarkError("response_too_large", "SSE response exceeds the configured byte limit.", response.status);
      options.onHostSample?.();
      let decoded: string;
      try { decoded = decoder.decode(value, { stream: true }); } catch { throw new LocalAiBenchmarkError("invalid_response", "KoboldCpp emitted invalid UTF-8 SSE.", response.status); }
      acceptDecoded(decoded);
    }
    try { acceptDecoded(decoder.decode(), true); } catch (error) {
      if (error instanceof LocalAiBenchmarkError) throw error;
      throw new LocalAiBenchmarkError("invalid_response", "KoboldCpp emitted an invalid final SSE fragment.", response.status);
    }
    if (output.length === 0) throw new LocalAiBenchmarkError("empty_output", "KoboldCpp completed without non-empty streamed content.", response.status);
    return { output, firstContentAtMs, modelId, systemFingerprint, usage, bytesRead, contentType: response.headers.get("content-type"), finishReason };
  } catch (error) {
    try { await reader.cancel(); } catch { /* best-effort cancellation after a bounded-read failure */ }
    if (error instanceof LocalAiBenchmarkError) throw error;
    throw new LocalAiBenchmarkError("invalid_response", "KoboldCpp stream could not be read safely.", response.status);
  } finally {
    reader.releaseLock();
  }
}

function sampleHostResources(): LocalAiHostResourceSample | null {
  try {
    const cpu = cpus();
    if (!cpu.length) return null;
    let idle = 0;
    let total = 0;
    for (const core of cpu) {
      const times = core.times;
      idle += times.idle;
      total += times.user + times.nice + times.sys + times.idle + times.irq;
    }
    return { availableMemoryBytes: freemem(), totalMemoryBytes: totalmem(), cpuIdleTicks: idle, cpuTotalTicks: total };
  } catch { return null; }
}

function validSample(value: LocalAiHostResourceSample | null | undefined): value is LocalAiHostResourceSample {
  return Boolean(value && Number.isFinite(value.availableMemoryBytes) && value.availableMemoryBytes >= 0 && Number.isFinite(value.totalMemoryBytes) && value.totalMemoryBytes > 0 && Number.isFinite(value.cpuIdleTicks) && Number.isFinite(value.cpuTotalTicks));
}

function buildResourceEvidence(
  idleSample: LocalAiHostResourceSample | null,
  duringSamples: LocalAiHostResourceSample[],
  cpuEnd: LocalAiHostResourceSample | null,
  cpuIntervalMs: number,
  idleCapturedAt: string | null,
  testSampler: boolean,
): LocalAiBenchmarkResourceEvidence {
  const validDuring = duringSamples.filter(sample => validSample(sample));
  const validIdle = validSample(idleSample) ? idleSample : null;
  const firstCpu = validIdle;
  const cpuDeltaTotal = firstCpu && validSample(cpuEnd) ? cpuEnd.cpuTotalTicks - firstCpu.cpuTotalTicks : 0;
  const cpuDeltaIdle = firstCpu && validSample(cpuEnd) ? cpuEnd.cpuIdleTicks - firstCpu.cpuIdleTicks : 0;
  const cpu = cpuDeltaTotal > 0 && cpuDeltaIdle >= 0 && cpuDeltaIdle <= cpuDeltaTotal ? Math.max(0, Math.min(100, ((cpuDeltaTotal - cpuDeltaIdle) / cpuDeltaTotal) * 100)) : null;
  const memorySamples = [...(validIdle ? [validIdle] : []), ...validDuring];
  const limitations = [
    "RAM and CPU evidence is host-level only; this portable sampler cannot attribute memory or CPU to the KoboldCpp process.",
    "Idle memory is one pre-run snapshot; during memory is the observed host available-memory range sampled when stream chunks arrive and at request boundaries, not continuous peak RSS.",
    "Host CPU utilization is a cumulative host-wide os.cpus tick delta across the benchmark interval and includes all host processes; it is not KoboldCpp CPU utilization.",
  ];
  if (!memorySamples.length) limitations.push("Resource sampling was unavailable; resource values are explicitly null.");
  if (cpu === null) limitations.push("Host CPU utilization could not be computed from valid increasing os.cpus tick counters.");
  return {
    scope: "host_not_koboldcpp_process",
    samplingSource: !memorySamples.length ? "unavailable" : testSampler ? "injected sampler (test only)" : "node:os freemem/totalmem snapshots and os.cpus cumulative tick deltas",
    idle: { availableMemoryBytes: validIdle?.availableMemoryBytes ?? null, totalMemoryBytes: validIdle?.totalMemoryBytes ?? null, capturedAt: validIdle ? idleCapturedAt : null },
    during: {
      minimumAvailableMemoryBytes: validDuring.length ? Math.min(...validDuring.map(sample => sample.availableMemoryBytes)) : null,
      maximumAvailableMemoryBytes: validDuring.length ? Math.max(...validDuring.map(sample => sample.availableMemoryBytes)) : null,
      totalMemoryBytes: validDuring.length ? validDuring[validDuring.length - 1].totalMemoryBytes : null,
      hostCpuUtilizationPercent: cpu,
      cpuIntervalMs: cpu === null ? null : Math.max(0, cpuIntervalMs),
    },
    limitations,
  };
}

function sha256Output(outputs: readonly string[]): string | null {
  if (!outputs.length) return null;
  return createHash("sha256").update(outputs.join("\n--- repeated prompt response ---\n"), "utf8").digest("hex");
}

function makeEmptyResult(args: {
  id: string; status: LocalAiBenchmarkStatus; startedAt: string; completedAt: string; endpointOrigin: string | null; modelId: string | null; measurementSource: LocalAiBenchmarkResult["measurementSource"];
  taskIds: LocalAiBenchmarkTaskId[]; maxChars: number; maxTokens: number; requestTimeout: number; totalTimeout: number; reason: string;
}): LocalAiBenchmarkResult {
  const tasks: LocalAiBenchmarkTaskResult[] = args.taskIds.map(taskId => {
    const definition = TASK_BY_ID.get(taskId)!;
    return { taskId, category: definition.category, status: "failed", reason: args.reason, rawOutputSha256: null, requestStatus: "skipped", failureClass: args.status === "timed_out" ? "timeout" : args.status === "aborted" ? "aborted" : null, checkIds: [], passedCheckIds: [], firstContentLatencyMs: null, outputChars: 0, diagnostic: null };
  });
  return {
    resultVersion: 1, benchmarkId: args.id, status: args.status, measurementSource: args.measurementSource, verified: false, startedAt: args.startedAt, completedAt: args.completedAt,
    configuration: { provider: "koboldcpp", endpointOrigin: args.endpointOrigin, endpointPath: "/v1/chat/completions", configuredModelId: args.modelId, requestModelField: "koboldcpp", taskIds: args.taskIds, taskCount: args.taskIds.length, requestCount: args.taskIds.reduce((sum, id) => sum + (id === "response_consistency" ? 2 : 1), 0), maxOutputCharsPerRequest: args.maxChars, maxOutputTokensPerRequest: args.maxTokens, perRequestTimeoutMs: args.requestTimeout, totalTimeoutMs: args.totalTimeout, responseByteLimit: LOCAL_AI_BENCHMARK_LIMITS.maxResponseBytes, authorization: "none", concurrency: 1, automaticRetries: 0 },
    runtime: { httpStatus: null, runtimeModelId: null, systemFingerprint: null, responseContentType: null, usage: { promptTokens: null, completionTokens: null, totalTokens: null } },
    metrics: { totalWallClockMs: 0, firstNonEmptyStreamedContentLatencyMs: null, completionTokensPerSecond: null, charsPerSecond: null, qualityScore: null, checksPassed: 0, checksTotal: 0 },
    reliability: { completedTasks: 0, failedTasks: 0, taskSuccessRate: args.taskIds.length ? 0 : null, evidence: "measured from this run's HTTP stream outcomes; not independent runtime verification", failureClasses: [] },
    tasks,
    resources: { scope: "host_not_koboldcpp_process", samplingSource: "unavailable", idle: { availableMemoryBytes: null, totalMemoryBytes: null, capturedAt: null }, during: { minimumAvailableMemoryBytes: null, maximumAvailableMemoryBytes: null, totalMemoryBytes: null, hostCpuUtilizationPercent: null, cpuIntervalMs: null }, limitations: ["No runtime/resource sampling was performed before the benchmark could start.", "This runner does not measure KoboldCpp process RAM or CPU."] },
    rubricLimitations: RUBRIC_LIMITATIONS,
    limitations: [...GENERAL_LIMITATIONS, args.reason],
  };
}

let benchmarkInFlight = false;

/** Run the fixed deterministic micro-suite against the local KoboldCpp SSE endpoint. */
export async function runLocalAiBenchmark(options: LocalAiBenchmarkOptions): Promise<LocalAiBenchmarkResult> {
  const id = randomUUID();
  const wallNow = options.dependencies?.now ?? (() => performance.now());
  const startWall = wallNow();
  const startedAt = new Date().toISOString();
  const modelId = typeof options.configuredModelId === "string" && options.configuredModelId.trim() ? options.configuredModelId.trim().slice(0, 256) : null;
  const requestedIds = options.taskIds ?? LOCAL_AI_BENCHMARK_TASK_IDS;
  const taskIds = Array.isArray(requestedIds) ? [...requestedIds] : [];
  const maxChars = options.maxOutputCharsPerRequest ?? LOCAL_AI_BENCHMARK_LIMITS.defaultOutputCharsPerRequest;
  const maxTokens = options.maxOutputTokensPerRequest ?? LOCAL_AI_BENCHMARK_LIMITS.defaultOutputTokensPerRequest;
  const requestTimeout = options.perRequestTimeoutMs ?? LOCAL_AI_BENCHMARK_LIMITS.defaultPerRequestTimeoutMs;
  const totalTimeout = options.totalTimeoutMs ?? LOCAL_AI_BENCHMARK_LIMITS.defaultTotalTimeoutMs;
  const measurementSource: LocalAiBenchmarkResult["measurementSource"] = options.dependencies?.fetcher ? "test_only_injected_transport" : "loopback_http_runtime";
  let normalizedUrl: string;
  try {
    normalizedUrl = normalizeKoboldCppBaseUrl(options.baseUrl);
    if (!taskIds.length || taskIds.length > LOCAL_AI_BENCHMARK_LIMITS.maxTasks || new Set(taskIds).size !== taskIds.length || taskIds.some(taskId => !TASK_BY_ID.has(taskId))) throw new Error("Select 1 to 10 unique fixed benchmark tasks.");
    if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > LOCAL_AI_BENCHMARK_LIMITS.maxOutputCharsPerRequest) throw new Error("maxOutputCharsPerRequest must be an integer from 1 to 4096.");
    if (!Number.isInteger(maxTokens) || maxTokens < LOCAL_AI_BENCHMARK_LIMITS.minOutputTokensPerRequest || maxTokens > LOCAL_AI_BENCHMARK_LIMITS.maxOutputTokensPerRequest) throw new Error("maxOutputTokensPerRequest must be an integer from 16 to 256.");
    if (!Number.isInteger(requestTimeout) || requestTimeout < 1 || requestTimeout > LOCAL_AI_BENCHMARK_LIMITS.maxPerRequestTimeoutMs) throw new Error("perRequestTimeoutMs must be an integer from 1 to 180000.");
    if (!Number.isInteger(totalTimeout) || totalTimeout < 1 || totalTimeout > LOCAL_AI_BENCHMARK_LIMITS.maxTotalTimeoutMs) throw new Error("totalTimeoutMs must be an integer from 1 to 900000.");
  } catch (error) {
    return makeEmptyResult({ id, status: "invalid_configuration", startedAt, completedAt: new Date().toISOString(), endpointOrigin: null, modelId, measurementSource, taskIds: taskIds.filter(taskId => TASK_BY_ID.has(taskId)).slice(0, LOCAL_AI_BENCHMARK_LIMITS.maxTasks), maxChars, maxTokens, requestTimeout, totalTimeout, reason: error instanceof Error ? error.message : "Invalid benchmark configuration." });
  }
  if (benchmarkInFlight) return makeEmptyResult({ id, status: "busy", startedAt, completedAt: new Date().toISOString(), endpointOrigin: new URL(normalizedUrl).origin, modelId, measurementSource, taskIds, maxChars, maxTokens, requestTimeout, totalTimeout, reason: "Another benchmark is already running; concurrent benchmark execution is disabled." });
  benchmarkInFlight = true;

  const dependencies = options.dependencies;
  const fetcher = dependencies?.fetcher ?? fetch;
  const sampler = dependencies?.sampleResources === undefined ? sampleHostResources : dependencies.sampleResources;
  const testSampler = dependencies?.sampleResources !== undefined;
  const sample = (): LocalAiHostResourceSample | null => { try { return sampler?.() ?? null; } catch { return null; } };
  const idleSample = sample();
  const cpuStart = validSample(idleSample) ? idleSample : null;
  const duringSamples: LocalAiHostResourceSample[] = [];
  const captureDuring = () => { const value = sample(); if (validSample(value)) duringSamples.push(value); };
  const idleCapturedAt = cpuStart ? new Date().toISOString() : null;
  const tasks: LocalAiBenchmarkTaskResult[] = [];
  const allOutputs: string[] = [];
  const failureClasses = new Set<LocalAiBenchmarkFailureClass>();
  let firstContentLatency: number | null = null;
  let runtimeModelId: string | null = null;
  let systemFingerprint: string | null = null;
  let httpStatus: number | null = null;
  let contentType: string | null = null;
  const usageSums = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  const usageCounts = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let successfulRequests = 0;
  const expectedRequestCount = taskIds.reduce((sum, taskId) => sum + (taskId === "response_consistency" ? 2 : 1), 0);
  const startedMono = wallNow();
  const overallDeadline = startedMono + totalTimeout;
  let interruptedStatus: "aborted" | "timed_out" | null = options.signal?.aborted ? "aborted" : null;

  const requestOne = async (prompt: string): Promise<{ output: string; latency: number | null; finishReason: string | null }> => {
    if (options.signal?.aborted) throw new LocalAiBenchmarkError("aborted", "Benchmark was cancelled by the caller.");
    const remaining = overallDeadline - wallNow();
    if (remaining <= 0) throw new LocalAiBenchmarkError("timeout", "Total benchmark timeout elapsed.");
    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = Math.max(1, Math.min(requestTimeout, remaining));
    const requestStartedAt = wallNow();
    const onExternalAbort = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      let response: Response;
      try {
        response = await fetcher(`${normalizedUrl}/chat/completions`, {
          method: "POST", redirect: "error", signal: controller.signal,
          headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify({ model: "koboldcpp", temperature: 0, max_tokens: maxTokens, stream: true, stream_options: { include_usage: true }, chat_template_kwargs: { enable_thinking: false }, messages: [
            { role: "system", content: "Follow the user request exactly. Do not call tools. Keep the answer within the requested format and length." },
            { role: "user", content: prompt },
          ] }),
        });
      } catch {
        if (options.signal?.aborted) throw new LocalAiBenchmarkError("aborted", "Benchmark was cancelled by the caller.");
        if (timedOut) throw new LocalAiBenchmarkError("timeout", "KoboldCpp request timed out.");
        throw new LocalAiBenchmarkError("unavailable", "KoboldCpp loopback request could not be completed.");
      }
      httpStatus = response.status;
      contentType = response.headers.get("content-type");
      if (!response.ok) throw classifyHttpError(response.status);
      if (contentType && !/text\/event-stream/i.test(contentType)) throw new LocalAiBenchmarkError("invalid_response", "KoboldCpp response was not server-sent events.", response.status);
      const streamStartedAt = wallNow();
      const streamed = await readBoundedOpenAiSse(response, {
        maxResponseBytes: LOCAL_AI_BENCHMARK_LIMITS.maxResponseBytes,
        maxOutputChars: maxChars,
        maxEventChars: LOCAL_AI_BENCHMARK_LIMITS.maxSseEventChars,
        now: wallNow,
        onHostSample: captureDuring,
      });
      captureDuring();
      successfulRequests++;
      runtimeModelId = streamed.modelId ?? runtimeModelId;
      systemFingerprint = streamed.systemFingerprint ?? systemFingerprint;
      for (const field of ["promptTokens", "completionTokens", "totalTokens"] as const) {
        const count = streamed.usage[field];
        if (count !== null) { usageSums[field] += count; usageCounts[field]++; }
      }
      const requestToFirstContentMs = streamed.firstContentAtMs === null ? null : Math.max(0, streamStartedAt - requestStartedAt + streamed.firstContentAtMs);
      const benchmarkToFirstContentMs = requestToFirstContentMs === null ? null : Math.max(0, requestStartedAt - startedMono + requestToFirstContentMs);
      if (firstContentLatency === null && benchmarkToFirstContentMs !== null) firstContentLatency = benchmarkToFirstContentMs;
      return { output: streamed.output, latency: requestToFirstContentMs, finishReason: streamed.finishReason };
    } catch (error) {
      if (options.signal?.aborted) throw new LocalAiBenchmarkError("aborted", "Benchmark was cancelled by the caller.");
      if (timedOut) throw new LocalAiBenchmarkError("timeout", "KoboldCpp request timed out.");
      if (error instanceof LocalAiBenchmarkError) throw error;
      throw new LocalAiBenchmarkError("invalid_response", "KoboldCpp response could not be processed safely.");
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onExternalAbort);
    }
  };

  try {
    for (const taskId of taskIds) {
      const definition = TASK_BY_ID.get(taskId)!;
      const outputs: string[] = [];
      const replies: Array<{ output: string; finishReason: string | null }> = [];
      let taskFirstContentLatencyMs: number | null = null;
      let taskFailure: LocalAiBenchmarkError | null = null;
      const repeatCount = definition.consistencyRepeat ? 2 : 1;
      for (let repeat = 0; repeat < repeatCount; repeat++) {
        try {
          const result = await requestOne(definition.prompt);
          outputs.push(result.output);
          replies.push(result);
          allOutputs.push(result.output);
          if (taskFirstContentLatencyMs === null) taskFirstContentLatencyMs = result.latency;
        } catch (error) {
          taskFailure = error instanceof LocalAiBenchmarkError ? error : new LocalAiBenchmarkError("invalid_response", "Benchmark request failed safely.");
          failureClasses.add(taskFailure.failureClass);
          if (taskFailure.failureClass === "timeout") interruptedStatus = "timed_out";
          if (taskFailure.failureClass === "aborted") interruptedStatus = "aborted";
          break;
        }
      }
      const checked = definition.check(outputs);
      const outputHash = sha256Output(outputs);
      const passed = !taskFailure && checked.checkIds.length > 0 && checked.passedCheckIds.length === checked.checkIds.length;
      tasks.push({
        taskId, category: definition.category, status: passed ? "passed" : "failed",
        reason: taskFailure ? `${checked.reason} Request failed: ${taskFailure.message}` : checked.reason,
        rawOutputSha256: outputHash,
        requestStatus: taskFailure ? "failed" : "completed",
        failureClass: taskFailure?.failureClass ?? (passed ? null : "quality_check_failed"),
        checkIds: checked.checkIds, passedCheckIds: checked.passedCheckIds,
        firstContentLatencyMs: taskFirstContentLatencyMs, outputChars: outputs.reduce((sum, output) => sum + output.length, 0),
        diagnostic: taskFailure || passed ? null : diagnose(taskId, replies),
      });
      if (!taskFailure && !passed) failureClasses.add("quality_check_failed");
      if (interruptedStatus) {
        for (const remainingId of taskIds.slice(tasks.length)) {
          const remainingTask = TASK_BY_ID.get(remainingId)!;
          const skippedChecks = remainingTask.check([]);
          tasks.push({ taskId: remainingId, category: remainingTask.category, status: "failed", reason: interruptedStatus === "aborted" ? "Not run because the benchmark was cancelled." : "Not run because the total benchmark timeout elapsed.", rawOutputSha256: null, requestStatus: "skipped", failureClass: interruptedStatus === "aborted" ? "aborted" : "timeout", checkIds: skippedChecks.checkIds, passedCheckIds: [], firstContentLatencyMs: null, outputChars: 0, diagnostic: null });
        }
        break;
      }
    }
  } finally {
    captureDuring();
    benchmarkInFlight = false;
  }

  const endWall = wallNow();
  const elapsed = Math.max(0, endWall - startWall);
  const cpuEnd = sample();
  const resources = buildResourceEvidence(idleSample, duringSamples, validSample(cpuEnd) ? cpuEnd : null, endWall - startedMono, idleCapturedAt, testSampler);
  const checksPassed = tasks.reduce((sum, task) => sum + task.passedCheckIds.length, 0);
  const checksTotal = tasks.reduce((sum, task) => sum + task.checkIds.length, 0);
  const qualityScore = checksTotal ? (checksPassed / checksTotal) * 100 : null;
  const outputCharacters = allOutputs.reduce((sum, output) => sum + output.length, 0);
  const measuredUsage: SseUsage = {
    promptTokens: successfulRequests === expectedRequestCount && usageCounts.promptTokens === expectedRequestCount ? usageSums.promptTokens : null,
    completionTokens: successfulRequests === expectedRequestCount && usageCounts.completionTokens === expectedRequestCount ? usageSums.completionTokens : null,
    totalTokens: successfulRequests === expectedRequestCount && usageCounts.totalTokens === expectedRequestCount ? usageSums.totalTokens : null,
  };
  const totalTokens = measuredUsage.completionTokens;
  const completionTokensPerSecond = totalTokens !== null && totalTokens > 0 && elapsed > 0 ? totalTokens / (elapsed / 1_000) : null;
  const charsPerSecond = outputCharacters > 0 && elapsed > 0 ? outputCharacters / (elapsed / 1_000) : null;
  const failedRequests = tasks.filter(task => task.requestStatus === "failed").length;
  const status: LocalAiBenchmarkStatus = interruptedStatus ?? (tasks.every(task => task.requestStatus === "completed") ? "completed" : failedRequests === taskIds.length ? "failed" : "partial");
  const result: LocalAiBenchmarkResult = {
    resultVersion: 1, benchmarkId: id, status, measurementSource, verified: false, startedAt, completedAt: new Date().toISOString(),
    configuration: { provider: "koboldcpp", endpointOrigin: new URL(normalizedUrl).origin, endpointPath: "/v1/chat/completions", configuredModelId: modelId, requestModelField: "koboldcpp", taskIds, taskCount: taskIds.length, requestCount: taskIds.reduce((sum, taskId) => sum + (taskId === "response_consistency" ? 2 : 1), 0), maxOutputCharsPerRequest: maxChars, maxOutputTokensPerRequest: maxTokens, perRequestTimeoutMs: requestTimeout, totalTimeoutMs: totalTimeout, responseByteLimit: LOCAL_AI_BENCHMARK_LIMITS.maxResponseBytes, authorization: "none", concurrency: 1, automaticRetries: 0 },
    runtime: { httpStatus, runtimeModelId, systemFingerprint, responseContentType: contentType, usage: measuredUsage },
    metrics: { totalWallClockMs: elapsed, firstNonEmptyStreamedContentLatencyMs: firstContentLatency, completionTokensPerSecond, charsPerSecond, qualityScore, checksPassed, checksTotal },
    reliability: { completedTasks: tasks.filter(task => task.requestStatus === "completed").length, failedTasks: tasks.filter(task => task.requestStatus === "failed").length, taskSuccessRate: taskIds.length ? tasks.filter(task => task.requestStatus === "completed").length / taskIds.length : null, evidence: "measured from this run's HTTP stream outcomes; not independent runtime verification", failureClasses: Array.from(failureClasses) },
    tasks, resources, rubricLimitations: RUBRIC_LIMITATIONS, limitations: GENERAL_LIMITATIONS,
  };
  benchmarkInFlight = false;
  return result;
}

/** Exposed pure rubric seam for focused deterministic tests; makes no runtime claim. */
export function evaluateLocalAiBenchmarkTask(taskId: LocalAiBenchmarkTaskId, outputs: readonly string[]): { checkIds: string[]; passedCheckIds: string[]; reason: string } {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new TypeError("Unknown fixed benchmark task.");
  return task.check(outputs);
}
