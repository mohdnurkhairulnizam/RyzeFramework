import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BROWSER_BRIDGE_ENDPOINT,
  BROWSER_BRIDGE_MAX_MARKDOWN_CHARS,
  BROWSER_BRIDGE_REQUEST_TIMEOUT_MS,
  createBrowserBridgeRecipe,
  parseBrowserBridgeEnvelope,
  validateBrowserBridgeInput,
} from "./browserBridgeAdapter";

const requestedUrl = validateBrowserBridgeInput({ url: "https://example.com" }).url;

describe("Browser Bridge response envelope", () => {
  it("accepts the packaged sidecar's successful envelope, which reports a null error", () => {
    const body = JSON.stringify({ success: true, url: "https://example.com/", markdown: "# Example Domain", error: null });
    expect(parseBrowserBridgeEnvelope(body, requestedUrl)).toEqual({
      success: true,
      url: "https://example.com/",
      markdown: "# Example Domain",
      error: "",
    });
  });

  it("normalizes a returned destination that omits the trailing slash", () => {
    const body = JSON.stringify({ success: true, url: "https://example.com", markdown: "ok", error: "" });
    expect(parseBrowserBridgeEnvelope(body, requestedUrl).url).toBe("https://example.com/");
  });

  it("rejects a response for a different destination", () => {
    const body = JSON.stringify({ success: true, url: "https://evil.example/", markdown: "ok", error: "" });
    expect(() => parseBrowserBridgeEnvelope(body, requestedUrl)).toThrow(/different destination/);
  });

  it("rejects malformed, incomplete, or oversized responses", () => {
    expect(() => parseBrowserBridgeEnvelope("not json", requestedUrl)).toThrow(/malformed JSON/);
    expect(() => parseBrowserBridgeEnvelope(JSON.stringify({ success: true }), requestedUrl)).toThrow(/invalid response envelope/);
    expect(() => parseBrowserBridgeEnvelope(JSON.stringify({ success: true, url: requestedUrl, markdown: 1, error: "" }), requestedUrl)).toThrow(/invalid response envelope/);
    expect(() => parseBrowserBridgeEnvelope(JSON.stringify({ success: false, url: requestedUrl, markdown: "", error: 42 }), requestedUrl)).toThrow(/invalid response envelope/);
    expect(() => parseBrowserBridgeEnvelope("x".repeat(300 * 1024), requestedUrl)).toThrow(/bounded size limit/);
  });

  it("bounds a long markdown body instead of failing the whole read", () => {
    const body = JSON.stringify({ success: true, url: requestedUrl, markdown: "m".repeat(BROWSER_BRIDGE_MAX_MARKDOWN_CHARS + 500), error: "" });
    expect(parseBrowserBridgeEnvelope(body, requestedUrl).markdown).toHaveLength(BROWSER_BRIDGE_MAX_MARKDOWN_CHARS);
  });

  it("accepts a bounded failure envelope with a redacted error string", () => {
    const body = JSON.stringify({ success: false, url: requestedUrl, markdown: "", error: "The page could not be retrieved." });
    expect(parseBrowserBridgeEnvelope(body, requestedUrl)).toMatchObject({ success: false, error: "The page could not be retrieved." });
  });
});

describe("Browser Bridge recipe", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends exactly one bounded POST to the fixed endpoint and returns the parsed envelope", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, url: "https://example.com/", markdown: "Example Domain", error: null }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createBrowserBridgeRecipe().execute({ url: "https://example.com" }, { ownerId: 1, ownerScope: "owner:1" });
    expect(result).toEqual({ success: true, url: "https://example.com/", markdown: "Example Domain", error: "" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe(BROWSER_BRIDGE_ENDPOINT);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ url: "https://example.com/" });
    expect(BROWSER_BRIDGE_REQUEST_TIMEOUT_MS).toBe(15_000);
  });

  it("reports a bounded HTTP failure instead of a partial success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream failed", { status: 502 })));
    await expect(createBrowserBridgeRecipe().execute({ url: "https://example.com" }, { ownerId: 1, ownerScope: "owner:1" })).rejects.toThrow(/HTTP 502/);
  });

  it("refuses non-public or credential-bearing destinations before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const url of ["http://example.com", "https://127.0.0.1/", "https://user:pass@example.com/", "https://example.com:8443/"]) {
      await expect(createBrowserBridgeRecipe().execute({ url }, { ownerId: 1, ownerScope: "owner:1" })).rejects.toThrow();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
