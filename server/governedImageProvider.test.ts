import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { generateGovernedImageArtifact } from "./governedImageProvider";

const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 115, 97, 102, 101, 45, 105, 109, 97, 103, 101]);
const b64 = bytes.toString("base64");
const fetchResponse = (body: unknown, init: Partial<Response> = {}) => ({ ok: true, status: 200, text: async () => typeof body === "string" ? body : JSON.stringify(body), ...init }) as Response;
const call = (response: Response) => generateGovernedImageArtifact({ endpoint: "https://forge.invalid/images", allowedOrigins: ["https://forge.invalid"], bearerToken: "secret-token", prompt: "bounded", fetchImpl: async () => response });

describe("governed image provider boundary", () => {
  it("converts a valid Forge response into exact artifact evidence and owner-file metadata", async () => {
    const result = await call(fetchResponse({ image: { b64Json: b64, mimeType: "image/png" } }));
    const digest = crypto.createHash("sha256").update(bytes).digest("hex");
    expect(result).toMatchObject({ bytes: bytes.length, digest, mediaType: "image/png", ownerFile: { suggestedPath: "artifacts/provider-image.png", bytes: bytes.length, digest } });
    expect(result.content).toEqual(bytes);
  });

  it("redacts provider response details on HTTP errors", async () => {
    await expect(call(fetchResponse("private-api-key=do-not-leak", { ok: false, status: 502, statusText: "Bad Gateway" }))).rejects.toThrow("HTTP 502");
    await expect(call(fetchResponse("private-api-key=do-not-leak", { ok: false, status: 502 }))).rejects.not.toThrow("do-not-leak");
  });

  it("enforces an HTTPS endpoint, bounded prompt, and secret-free prompt contract", async () => {
    await expect(generateGovernedImageArtifact({ endpoint: "http://forge.invalid/images", allowedOrigins: ["http://forge.invalid"], bearerToken: "secret-token", prompt: "bounded", fetchImpl: async () => fetchResponse({}) })).rejects.toThrow(/HTTPS/);
    await expect(generateGovernedImageArtifact({ endpoint: "https://forge.invalid/images?token=secret", allowedOrigins: ["https://forge.invalid"], bearerToken: "secret-token", prompt: "bounded", fetchImpl: async () => fetchResponse({}) })).rejects.toThrow(/query/);
    await expect(generateGovernedImageArtifact({ endpoint: "https://other.invalid/images", allowedOrigins: ["https://forge.invalid"], bearerToken: "secret-token", prompt: "bounded", fetchImpl: async () => fetchResponse({}) })).rejects.toThrow(/origin allowlist/);
    await expect(generateGovernedImageArtifact({ endpoint: "https://forge.invalid/images", allowedOrigins: ["https://forge.invalid"], bearerToken: "secret-token", prompt: "use api-key: leaked", fetchImpl: async () => fetchResponse({}) })).rejects.toThrow(/credential or secret/);
    await expect(generateGovernedImageArtifact({ endpoint: "https://forge.invalid/images", allowedOrigins: ["https://forge.invalid"], bearerToken: "secret-token", prompt: "bounded", quality: "ultra", fetchImpl: async () => fetchResponse({}) })).rejects.toThrow(/not allowlisted/);
  });

  it("rejects malformed JSON and malformed base64", async () => {
    await expect(call({ ok: true, status: 200, text: async () => "{bad" } as Response)).rejects.toThrow(/valid JSON/);
    await expect(call(fetchResponse({ image: { b64Json: "not-base64!", mimeType: "image/png" } }))).rejects.toThrow(/encoding is invalid/);
  });

  it("enforces the MIME allowlist and bounded image bytes", async () => {
    await expect(call(fetchResponse({ image: { b64Json: b64, mimeType: "text/html" } }))).rejects.toThrow(/disallowed/);
    const huge = Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64");
    await expect(call(fetchResponse({ image: { b64Json: huge, mimeType: "image/png" } }))).rejects.toThrow(/exceed the limit/);
  });

  it("rejects oversized response bodies before parsing image data", async () => {
    const oversized = "{" + "x".repeat(15 * 1024 * 1024) + "}";
    await expect(call(fetchResponse(oversized))).rejects.toThrow(/response exceeds the limit/);
  });

  it("sends authorization only as a request header and never includes it in the result or errors", async () => {
    let request: RequestInfo | undefined;
    let init: RequestInit | undefined;
    const result = await generateGovernedImageArtifact({ endpoint: "https://forge.invalid/images", allowedOrigins: ["https://forge.invalid"], bearerToken: "secret-token", prompt: "bounded", fetchImpl: async (url, options) => { request = url; init = options; return fetchResponse({ image: { b64Json: b64, mimeType: "image/png" } }); } });
    expect(String(request)).toBe("https://forge.invalid/images");
    expect((init?.headers as Record<string, string>).authorization).toBe("Bearer secret-token");
    expect(JSON.stringify(result)).not.toContain("secret-token");
  });

  it("passes an abort signal and reports bounded timeouts without provider details", async () => {
    await expect(generateGovernedImageArtifact({ endpoint: "https://forge.invalid/images", allowedOrigins: ["https://forge.invalid"], bearerToken: "secret-token", prompt: "bounded", timeoutMs: 5, fetchImpl: async (_url, options) => await new Promise<Response>((_resolve, reject) => { options?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))); }) })).rejects.toThrow(/timed out/);
  });

  it("rejects bytes whose signature does not match the declared MIME type", async () => {
    await expect(call(fetchResponse({ image: { b64Json: Buffer.from("not-png").toString("base64"), mimeType: "image/png" } }))).rejects.toThrow(/match the declared media type/);
  });
});
