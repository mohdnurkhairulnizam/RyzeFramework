import { validateConsultantResult, type ConsultationContract, type ConsultantResult } from "./governedExternalConsultation";

const MAX_GOAL_BYTES = 16 * 1024;
const MAX_RESPONSE_BYTES = 128 * 1024;
const MAX_TIMEOUT_MS = 30_000;
const secretLike = /(api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret|credential|authorization|bearer)\s*[:=]/i;

type ProviderPayload = {
  answer?: unknown;
  limitations?: unknown;
  sources?: unknown;
};

function fail(message: string): never { throw new Error(`Governed external consultation: ${message}`); }

function boundedString(value: unknown, maxBytes: number, label: string) {
  if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value, "utf8") > maxBytes) fail(`${label} is missing or exceeds the limit.`);
  return value.trim();
}

function normalizeSources(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).map((source) => {
    if (!source || typeof source !== "object") fail("provider returned an invalid source.");
    const item = source as Record<string, unknown>;
    return {
      title: boundedString(item.title, 240, "source title"),
      locator: boundedString(item.locator, 500, "source locator"),
      retrievedAt: boundedString(item.retrievedAt, 80, "source timestamp"),
    };
  });
}

export async function consultGovernedExternalProvider(input: {
  contract: ConsultationContract;
  consultantId: string;
  endpoint: string;
  allowedOrigins: string[];
  bearerToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ConsultantResult> {
  if (!input.contract.allowedConsultants.includes(input.consultantId)) fail("consultant is not allowlisted by the owner-bound contract.");
  if (!input.bearerToken || secretLike.test(input.contract.goal)) fail("provider credentials or goal content are invalid.");
  let endpoint: URL;
  try { endpoint = new URL(input.endpoint); } catch { fail("provider endpoint is invalid."); }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) fail("provider endpoint must be HTTPS without credentials, query, or fragment data.");
  if (!input.allowedOrigins.includes(endpoint.origin)) fail("provider origin is outside the approved allowlist.");
  const timeoutMs = input.timeoutMs ?? 15_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) fail("provider timeout is outside the bounded limit.");
  const goal = boundedString(input.contract.goal, MAX_GOAL_BYTES, "consultation goal");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(endpoint, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", authorization: `Bearer ${input.bearerToken}` },
      body: JSON.stringify({ consultantId: input.consultantId, goal, goalDigest: input.contract.goalDigest, permissions: input.contract.permissions }),
      signal: controller.signal,
      redirect: "error",
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") fail("provider request timed out.");
    fail("provider request failed without exposing provider details.");
  } finally { clearTimeout(timeout); }
  if (!response.ok) fail(`provider request failed with HTTP ${response.status}.`);
  let payload: ProviderPayload;
  try {
    const raw = await response.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_RESPONSE_BYTES) fail("provider response exceeds the limit.");
    payload = JSON.parse(raw) as ProviderPayload;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Governed external consultation:")) throw error;
    fail("provider response was not valid JSON.");
  }
  const answer = boundedString(payload.answer, 8_000, "provider answer");
  const limitations = Array.isArray(payload.limitations) ? payload.limitations.map(value => boundedString(value, 500, "provider limitation")) : ["Provider response was bounded by Ryze; independent verification remains required."];
  try {
    return validateConsultantResult(input.contract, { ownerScope: input.contract.ownerScope, parentTaskId: input.contract.parentTaskId, consultantId: input.consultantId, goalDigest: input.contract.goalDigest, answer, limitations, sources: normalizeSources(payload.sources) });
  } catch { fail("provider result failed the immutable contract validation."); }
}
