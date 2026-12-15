import crypto from "node:crypto";

const MAX_PROMPT_BYTES = 16 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 15 * 1024 * 1024;
const MAX_MODEL_BYTES = 256;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const ALLOWED_QUALITY = new Set(["medium", "high"]);
const secretLike = /(api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret|credential|authorization|bearer)\s*[:=]/i;

type ForgeResponse = { image?: { b64Json?: unknown; mimeType?: unknown } };

export type GovernedProviderArtifact = {
  bytes: number;
  digest: string;
  mediaType: string;
  content: Buffer;
  ownerFile: { suggestedPath: string; mediaType: string; bytes: number; digest: string };
};

function safeError(message: string): never { throw new Error(`Governed image provider: ${message}`); }
function decodeBase64(value: unknown) {
  if (typeof value !== "string" || !value || value.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 16) safeError("response image bytes are missing or exceed the limit.");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) safeError("response image encoding is invalid.");
  const decoded = Buffer.from(value, "base64");
  if (!decoded.length || decoded.length > MAX_IMAGE_BYTES) safeError("response image bytes exceed the limit.");
  if (decoded.toString("base64") !== value) safeError("response image encoding is invalid.");
  return decoded;
}

function validateImageSignature(content: Buffer, mimeType: string) {
  const png = content.length >= 8 && content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = content.length >= 3 && content.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  const webp = content.length >= 12 && content.subarray(0, 4).toString("ascii") === "RIFF" && content.subarray(8, 12).toString("ascii") === "WEBP";
  if ((mimeType === "image/png" && !png) || (mimeType === "image/jpeg" && !jpeg) || (mimeType === "image/webp" && !webp)) safeError("response bytes do not match the declared media type.");
}

export async function generateGovernedImageArtifact(input: {
  endpoint: string;
  allowedOrigins: string[];
  bearerToken: string;
  prompt: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  model?: string;
  quality?: string;
}): Promise<GovernedProviderArtifact> {
  if (!input.endpoint || !input.bearerToken) safeError("provider configuration is unavailable.");
  let endpoint: URL;
  try { endpoint = new URL(input.endpoint); } catch { safeError("provider endpoint is invalid."); }
  if (endpoint.protocol !== "https:") safeError("provider endpoint must use HTTPS.");
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) safeError("provider endpoint contains unsupported authority or query data.");
  if (!input.allowedOrigins.length || !input.allowedOrigins.includes(endpoint.origin)) safeError("provider endpoint is outside the approved origin allowlist.");
  const prompt = input.prompt.trim();
  if (!prompt || Buffer.byteLength(prompt, "utf8") > MAX_PROMPT_BYTES) safeError("prompt is empty or exceeds the limit.");
  if (secretLike.test(prompt)) safeError("prompt appears to contain a credential or secret.");
  if (input.model !== undefined && (!input.model || Buffer.byteLength(input.model, "utf8") > MAX_MODEL_BYTES)) safeError("model identifier is invalid or exceeds the limit.");
  if (input.quality !== undefined && !ALLOWED_QUALITY.has(input.quality)) safeError("image quality is not allowlisted.");
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) safeError("provider timeout is outside the bounded limit.");
  const fetchImpl = input.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(endpoint, { method: "POST", headers: { accept: "application/json", "content-type": "application/json", "connect-protocol-version": "1", authorization: `Bearer ${input.bearerToken}` }, body: JSON.stringify({ prompt, model: input.model ?? "MODEL_GPT_IMAGE_2", ...(input.quality ? { quality: input.quality } : {}) }), signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") safeError("provider request timed out.");
    safeError("request failed without exposing provider details.");
  } finally { clearTimeout(timeout); }
  if (!response.ok) safeError(`request failed with HTTP ${response.status}.`);
  let payload: ForgeResponse;
  try {
    const raw = await response.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_RESPONSE_BYTES) safeError("provider response exceeds the limit.");
    payload = JSON.parse(raw) as ForgeResponse;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Governed image provider:")) throw error;
    safeError("provider response was not valid JSON.");
  }
  const mimeType = payload.image?.mimeType;
  if (typeof mimeType !== "string" || !ALLOWED_MIME.has(mimeType)) safeError("provider returned a disallowed media type.");
  const content = decodeBase64(payload.image?.b64Json);
  validateImageSignature(content, mimeType);
  const digest = crypto.createHash("sha256").update(content).digest("hex");
  const extension = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
  return { bytes: content.length, digest, mediaType: mimeType, content, ownerFile: { suggestedPath: `artifacts/provider-image.${extension}`, mediaType: mimeType, bytes: content.length, digest } };
}
