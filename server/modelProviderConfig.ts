export const MODEL_PROVIDER_IDS = ["freellmapi", "ollama"] as const;
export type ModelProviderId = (typeof MODEL_PROVIDER_IDS)[number];

const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function parseModelProviderId(value: string | undefined): ModelProviderId {
  const normalized = (value || "freellmapi").trim().toLowerCase();
  if (normalized === "freellmapi" || normalized === "ollama") return normalized;
  throw new Error("RYZE_MODEL_PROVIDER must be 'freellmapi' or 'ollama'.");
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
