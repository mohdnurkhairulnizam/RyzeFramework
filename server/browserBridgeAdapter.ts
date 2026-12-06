import { createCatalogAdapterProposal, type CatalogAdapterProposal } from "./catalogAdapterEvolution";
import type { PublicApiCatalogEntry } from "./publicApiCatalog";

export const BROWSER_BRIDGE_PROVIDER_KEY = "ryze-browser-bridge";
export const BROWSER_BRIDGE_ORIGIN = "http://127.0.0.1:8000";
export const BROWSER_BRIDGE_PATH = "/browse";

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
    recipeKey: "ryze-browser-bridge-v1",
  });
}

export function browserBridgeAdapterReference() {
  return {
    providerKey: BROWSER_BRIDGE_PROVIDER_KEY,
    origin: BROWSER_BRIDGE_ORIGIN,
    path: BROWSER_BRIDGE_PATH,
    method: "POST" as const,
    authMode: "none" as const,
    setup: "Install Python 3.12, Crawl4AI, Playwright Chromium, and run browser_bridge.py locally.",
    status: "proposal-only" as const,
  };
}
