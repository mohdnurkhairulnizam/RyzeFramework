import { createCatalogAdapterProposal, createCatalogAdapterRegistry, type CatalogAdapterProposal, type CatalogAdapterRegistry, type CatalogAdapterExecutionContext, type ProviderAdapterRecipe } from "./catalogAdapterEvolution";
import type { PublicApiCatalogEntry } from "./publicApiCatalog";

export const BROWSER_BRIDGE_PROVIDER_KEY = "ryze-browser-bridge";
export const BROWSER_BRIDGE_ORIGIN = "http://127.0.0.1:8000";
export const BROWSER_BRIDGE_PATH = "/browse";
export const BROWSER_BRIDGE_HEALTH_PATH = "/health";
export const BROWSER_BRIDGE_HEALTH_CONTRACT = "ryze-browser-bridge-v1";
export const BROWSER_BRIDGE_RECIPE_KEY = "ryze-browser-bridge-v1";
export const BROWSER_BRIDGE_MAX_URL_CHARS = 2_048;
export const BROWSER_BRIDGE_MAX_RESPONSE_BYTES = 256 * 1024;
export const BROWSER_BRIDGE_MAX_MARKDOWN_CHARS = 128 * 1024;
export const BROWSER_BRIDGE_MAX_ERROR_CHARS = 1_000;
/** Matches the 15 s request timeout declared in the fixed proposal boundary. */
export const BROWSER_BRIDGE_REQUEST_TIMEOUT_MS = 15_000;
export const BROWSER_BRIDGE_ENDPOINT = `${BROWSER_BRIDGE_ORIGIN}${BROWSER_BRIDGE_PATH}`;
export const BROWSER_BRIDGE_HEALTH_URL = `${BROWSER_BRIDGE_ORIGIN}${BROWSER_BRIDGE_HEALTH_PATH}`;

export type BrowserBridgeInput = { url: string };
export type BrowserBridgeResult = { success: boolean; url: string; markdown: string; error: string };

function isPrivateOrReservedHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/[.]$/, "");
  if (normalized === "localhost" || normalized.endsWith(".localhost") || normalized.endsWith(".local")) return true;
  if (normalized === "::1" || normalized === "0.0.0.0" || normalized === "127.0.0.1") return true;
  if (/^(?:10|127)\./.test(normalized) || /^192\.168\./.test(normalized) || /^169\.254\./.test(normalized)) return true;
  const private172 = normalized.match(/^172\.(\d+)\./);
  return Boolean(private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31);
}

export function validateBrowserBridgeInput(input: unknown): BrowserBridgeInput {
  if (!input || typeof input !== "object" || Array.isArray(input) || typeof (input as { url?: unknown }).url !== "string") {
    throw new Error("Browser Bridge input must contain one url string.");
  }
  const url = (input as { url: string }).url.trim();
  if (!url || url.length > BROWSER_BRIDGE_MAX_URL_CHARS) throw new Error("Browser Bridge URL is empty or too long.");
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("Browser Bridge accepts only a valid public HTTPS URL."); }
  if (parsed.protocol !== "https:") throw new Error("Browser Bridge accepts only HTTPS URLs.");
  if (parsed.username || parsed.password) throw new Error("Browser Bridge URLs may not contain credentials.");
  if (parsed.port && parsed.port !== "443") throw new Error("Browser Bridge HTTPS URLs may not use a custom port.");
  if (isPrivateOrReservedHost(parsed.hostname)) throw new Error("Browser Bridge rejects private, loopback, and reserved destinations.");
  return { url: parsed.toString() };
}

export function isFixedBrowserBridgeProposal(candidate: Pick<CatalogAdapterProposal, "boundary" | "recipeKey">): boolean {
  return candidate.recipeKey === BROWSER_BRIDGE_RECIPE_KEY
    && candidate.boundary.providerKey === BROWSER_BRIDGE_PROVIDER_KEY
    && candidate.boundary.allowedOrigins.length === 1
    && candidate.boundary.allowedOrigins[0] === BROWSER_BRIDGE_ORIGIN
    && candidate.boundary.allowedPaths.length === 1
    && candidate.boundary.allowedPaths[0] === BROWSER_BRIDGE_PATH
    && candidate.boundary.method === "POST"
    && candidate.boundary.authMode === "none";
}

/**
 * The packaged sidecar reports a successful crawl as `error: null`, because the
 * Python response model has no optional-string field. The adapter therefore
 * accepts a null error and normalizes it to an empty string; it still rejects
 * any other non-string error value. The returned URL must still resolve to the
 * exact normalized destination that was requested, so a redirect to another
 * origin cannot be reported as a successful bounded read.
 */
export function parseBrowserBridgeEnvelope(rawBody: string, expectedUrl: string): BrowserBridgeResult {
  if (Buffer.byteLength(rawBody, "utf8") > BROWSER_BRIDGE_MAX_RESPONSE_BYTES) throw new Error("Browser Bridge response exceeded the bounded size limit.");
  let parsed: unknown;
  try { parsed = JSON.parse(rawBody); } catch { throw new Error("Browser Bridge returned malformed JSON."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Browser Bridge returned an invalid response envelope.");
  const envelope = parsed as Record<string, unknown>;
  if (typeof envelope.success !== "boolean") throw new Error("Browser Bridge returned an invalid response envelope.");
  if (typeof envelope.url !== "string") throw new Error("Browser Bridge returned an invalid response envelope.");
  let returnedUrl: string;
  try { returnedUrl = new URL(envelope.url).toString(); } catch { throw new Error("Browser Bridge returned an invalid response envelope."); }
  if (returnedUrl !== expectedUrl) throw new Error("Browser Bridge returned a different destination than the requested URL.");
  if (typeof envelope.markdown !== "string") throw new Error("Browser Bridge returned an invalid response envelope.");
  if (envelope.error !== null && envelope.error !== undefined && typeof envelope.error !== "string") throw new Error("Browser Bridge returned an invalid response envelope.");
  const error = typeof envelope.error === "string" ? envelope.error.slice(0, BROWSER_BRIDGE_MAX_ERROR_CHARS) : "";
  return {
    success: envelope.success,
    url: expectedUrl,
    markdown: envelope.markdown.slice(0, BROWSER_BRIDGE_MAX_MARKDOWN_CHARS),
    error,
  };
}

export function createBrowserBridgeRecipe(): ProviderAdapterRecipe<BrowserBridgeInput, BrowserBridgeResult> {
  return {
    key: BROWSER_BRIDGE_RECIPE_KEY,
    providerKey: BROWSER_BRIDGE_PROVIDER_KEY,
    execute: async (rawInput: BrowserBridgeInput, _context: CatalogAdapterExecutionContext) => {
      const input = validateBrowserBridgeInput(rawInput);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), BROWSER_BRIDGE_REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(BROWSER_BRIDGE_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
          signal: controller.signal,
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`Browser Bridge returned HTTP ${response.status}.`);
        return parseBrowserBridgeEnvelope(body, input.url);
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

export function registerBrowserBridgeRecipe(registry: CatalogAdapterRegistry): void {
  registry.registerRecipe(createBrowserBridgeRecipe());
}

/** The recipe is registered at startup, but no proposal is active until approval and rollback gates pass. */
export const browserBridgeRecipeRegistry = createCatalogAdapterRegistry();
registerBrowserBridgeRecipe(browserBridgeRecipeRegistry);

const browserBridgeCatalogEntry: PublicApiCatalogEntry = {
  name: "Ryze Browser Bridge",
  description: "Owner-run loopback Crawl4AI browser bridge for bounded page retrieval.",
  auth: "No",
  https: "Yes",
  cors: "No",
  documentationUrl: "https://github.com/mohdnurkhairulnizam/RyzeFramework/blob/main/docs/windows-installation.md#governed-browser-bridge-adapter",
  category: "Browser Automation",
  status: "catalog-only",
};

/**
 * The bridge is a local sidecar, not a generic network tool. Its contract is
 * fixed to loopback, POST /browse, and a redacted response envelope.
 */
export function createBrowserBridgeAdapterProposal(ownerId: number): CatalogAdapterProposal {
  return createCatalogAdapterProposal({
    entry: browserBridgeCatalogEntry,
    ownerScope: `owner:${ownerId}`,
    revision: "2.0.0",
    rollbackRevision: "1.0.0",
    boundary: {
      providerKey: BROWSER_BRIDGE_PROVIDER_KEY,
      documentationUrl: browserBridgeCatalogEntry.documentationUrl,
      allowedOrigins: [BROWSER_BRIDGE_ORIGIN],
      allowedPaths: [BROWSER_BRIDGE_PATH],
      method: "POST",
      authMode: "none",
      inputContract: { url: "https-url-only", maxChars: 2048 },
      outputContract: { success: "boolean", markdown: "bounded-string", error: "redacted-string" },
      timeoutMs: 15_000,
      maxResponseBytes: 256 * 1024,
    },
    recipeKey: BROWSER_BRIDGE_RECIPE_KEY,
  });
}

export function browserBridgeAdapterReference() {
  return {
    providerKey: BROWSER_BRIDGE_PROVIDER_KEY,
    origin: BROWSER_BRIDGE_ORIGIN,
    path: BROWSER_BRIDGE_PATH,
    healthPath: BROWSER_BRIDGE_HEALTH_PATH,
    method: "POST" as const,
    authMode: "none" as const,
    setup: "Install Python 3.12, Crawl4AI, Playwright Chromium, and run browser_bridge.py locally.",
    status: "registered-recipe-awaiting-approval" as const,
  };
}
