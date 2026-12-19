import { describe, expect, it, vi } from "vitest";
import { createModelProvider, describeModelProvider, ModelProviderError, type ModelProviderSettings } from "./modelProvider";
import { normalizeOllamaBaseUrl, parseModelProviderId } from "./modelProviderConfig";

const freeSettings: ModelProviderSettings = {
  selected: "freellmapi",
  freeLlmApiBaseUrl: "https://models.example/v1",
  freeLlmApiKey: "private-token-do-not-disclose",
  freeLlmApiModel: "model-a",
  ollamaBaseUrl: "http://127.0.0.1:11434",
  ollamaModel: "qwen2.5",
};

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

const ollamaSettings: ModelProviderSettings = { ...freeSettings, selected: "ollama", freeLlmApiKey: "", ollamaModel: "qwen2.5" };

describe("model provider configuration", () => {
  it("accepts only known provider IDs", () => {
    expect(parseModelProviderId("OLLAMA")).toBe("ollama");
    expect(parseModelProviderId(undefined)).toBe("freellmapi");
    expect(() => parseModelProviderId("remote-openai")).toThrow(/RYZE_MODEL_PROVIDER/);
  });

  it("restricts Ollama to a plain HTTP loopback origin", () => {
    expect(normalizeOllamaBaseUrl("http://localhost:11434/")).toBe("http://localhost:11434");
    expect(normalizeOllamaBaseUrl("http://[::1]:11434")).toBe("http://[::1]:11434");
    for (const url of ["https://localhost:11434", "http://192.168.1.2:11434", "http://127.0.0.1:11434/api", "http://user:pass@localhost:11434", "http://localhost:11434?x=1"]) {
      expect(() => normalizeOllamaBaseUrl(url)).toThrow();
    }
  });

  it("reports privacy, authorization, and capabilities without exposing credentials", () => {
    expect(describeModelProvider(freeSettings)).toMatchObject({ id: "freellmapi", privacy: "hosted_external", authorization: "configured_credential", capabilities: { chat: true, structuredJson: true, toolCalling: false } });
    expect(describeModelProvider(ollamaSettings)).toMatchObject({ id: "ollama", privacy: "local_loopback", authorization: "none_required" });
    expect(JSON.stringify(describeModelProvider(freeSettings))).not.toContain(freeSettings.freeLlmApiKey);
  });
});

describe("model provider adapter", () => {
  it("calls the selected FreeLLMAPI chat-completions endpoint with a bounded structured request", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://models.example/v1/chat/completions");
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${freeSettings.freeLlmApiKey}`);
      const body = JSON.parse(String(init?.body));
      expect(body.response_format).toEqual({ type: "json_object" });
      return jsonResponse({ choices: [{ message: { content: "{\"ok\":true}" } }] });
    }) as typeof fetch;
    const provider = createModelProvider(freeSettings, fetcher);
    await expect(provider.completeStructured({ system: "rules", user: "task", maxOutputChars: 1000 })).resolves.toBe("{\"ok\":true}");
  });

  it("calls only the loopback Ollama native endpoint and reports a matching local model as healthy", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/api/chat")) {
        expect(JSON.parse(String(init?.body)).format).toBe("json");
        return jsonResponse({ message: { content: "{\"local\":true}" } });
      }
      return jsonResponse({ models: [{ name: "qwen2.5" }] });
    }) as typeof fetch;
    const provider = createModelProvider(ollamaSettings, fetcher);
    await expect(provider.completeStructured({ system: "rules", user: "task" })).resolves.toBe("{\"local\":true}");
    await expect(provider.health()).resolves.toBe("connected");
    expect(fetcher.mock.calls.every(call => String(call[0]).startsWith("http://127.0.0.1:11434/"))).toBe(true);
  });

  it("maps authorization failures to sanitized errors", async () => {
    const provider = createModelProvider(freeSettings, (async () => jsonResponse({}, 401)) as typeof fetch);
    await expect(provider.completeStructured({ system: "rules", user: "task" })).rejects.toMatchObject({ category: "unauthorized" });
    try { await provider.completeStructured({ system: "rules", user: "task" }); } catch (error) {
      expect(error).toBeInstanceOf(ModelProviderError);
      expect((error as Error).message).not.toContain(freeSettings.freeLlmApiKey);
    }
  });

  it("rejects oversized, malformed, and missing model content instead of treating it as structured output", async () => {
    const oversized = new Response("{}", { headers: { "content-length": "70000" } });
    const oversizedProvider = createModelProvider(freeSettings, (async () => oversized) as typeof fetch);
    await expect(oversizedProvider.completeStructured({ system: "rules", user: "task" })).rejects.toMatchObject({ category: "invalid_response" });

    const malformedProvider = createModelProvider(freeSettings, (async () => new Response("not-json")) as typeof fetch);
    await expect(malformedProvider.completeStructured({ system: "rules", user: "task" })).rejects.toMatchObject({ category: "invalid_response" });

    const emptyProvider = createModelProvider(freeSettings, (async () => jsonResponse({ choices: [{ message: { content: "" } }] })) as typeof fetch);
    await expect(emptyProvider.completeStructured({ system: "rules", user: "task" })).rejects.toMatchObject({ category: "invalid_response" });
  });

  it("bounds returned content and normalizes provider health errors", async () => {
    const longContent = "x".repeat(900);
    const contentProvider = createModelProvider(freeSettings, (async () => jsonResponse({ choices: [{ message: { content: longContent } }] })) as typeof fetch);
    expect((await contentProvider.completeStructured({ system: "rules", user: "task", maxOutputChars: 300 })).length).toBe(300);

    const badHealth = createModelProvider(freeSettings, (async () => new Response("broken")) as typeof fetch);
    await expect(badHealth.health()).resolves.toBe("invalid_response");
  });

  it("validates the bounded FreeLLMAPI model catalog without treating auto selection as inference evidence", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://models.example/v1/models");
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${freeSettings.freeLlmApiKey}`);
      return jsonResponse({ object: "list", data: [{ id: "model-a", object: "model" }] });
    }) as typeof fetch;
    const provider = createModelProvider({ ...freeSettings, freeLlmApiModel: "" }, fetcher);
    await expect(provider.health()).resolves.toBe("connected");
    expect(fetcher).toHaveBeenCalledTimes(1);

    const malformed = createModelProvider(freeSettings, (async () => jsonResponse({ object: "list", data: "not-an-array" })) as typeof fetch);
    await expect(malformed.health()).resolves.toBe("invalid_response");

    const unavailable = createModelProvider(freeSettings, (async () => { throw new Error("network down"); }) as typeof fetch);
    await expect(unavailable.health()).resolves.toBe("unavailable");
  });
});
