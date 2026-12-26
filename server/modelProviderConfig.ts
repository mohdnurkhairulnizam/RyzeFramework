export const MODEL_PROVIDER_IDS = ["freellmapi", "ollama", "koboldcpp"] as const;
export type ModelProviderId = (typeof MODEL_PROVIDER_IDS)[number];

const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function parseModelProviderId(value: string | undefined): ModelProviderId {
  const normalized = (value || "freellmapi").trim().toLowerCase();
  if (normalized === "freellmapi" || normalized === "ollama" || normalized === "koboldcpp") return normalized;
  throw new Error("RYZE_MODEL_PROVIDER must be 'freellmapi', 'ollama', or 'koboldcpp'.");
}

export function normalizeOllamaBaseUrl(raw: string) {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new Error("RYZE_OLLAMA_BASE_URL must be a loopback HTTP URL."); }
  if (url.protocol !== "http:" || !LOOPBACK_NAMES.has(url.hostname.toLowerCase()) || url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error("Ollama is restricted to an HTTP loopback origin without credentials, paths, queries, or fragments.");
  }
  return url.origin;
}

/** KoboldCpp is restricted to the local OpenAI-compatible API, never a network listener. */
export function normalizeKoboldCppBaseUrl(raw: string) {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new Error("RYZE_KOBOLDCPP_BASE_URL must be a loopback HTTP URL."); }
  const path = url.pathname.replace(/\/+$/, "");
  if (url.protocol !== "http:" || !LOOPBACK_NAMES.has(url.hostname.toLowerCase()) || url.username || url.password || url.search || url.hash || (path !== "" && path !== "/v1")) {
    throw new Error("KoboldCpp is restricted to an HTTP loopback origin with an optional /v1 path and no credentials, query, or fragment.");
  }
  return `${url.origin}/v1`;
}
