import { describe, expect, it, vi } from "vitest";
import { createModelProvider, describeModelProvider, ModelProviderError, type ModelProviderSettings } from "./modelProvider";
import { normalizeKoboldCppBaseUrl, normalizeOllamaBaseUrl, parseModelProviderId } from "./modelProviderConfig";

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
const koboldCppSettings: ModelProviderSettings = { ...freeSettings, selected: "koboldcpp", freeLlmApiKey: "", koboldCppBaseUrl: "http://127.0.0.1:5001/v1", koboldCppModel: "" };

describe("model provider configuration", () => {
  it("accepts only known provider IDs", () => {
    expect(parseModelProviderId("OLLAMA")).toBe("ollama");
    expect(parseModelProviderId("KoboldCpp")).toBe("koboldcpp");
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

  it("restricts KoboldCpp to an HTTP loopback origin and normalizes its optional /v1 path", () => {
    expect(normalizeKoboldCppBaseUrl("http://127.0.0.1:5001")).toBe("http://127.0.0.1:5001/v1");
    expect(normalizeKoboldCppBaseUrl("http://localhost:5001/v1/")).toBe("http://localhost:5001/v1");
    expect(normalizeKoboldCppBaseUrl("http://[::1]:5001/v1")).toBe("http://[::1]:5001/v1");
    for (const url of ["https://localhost:5001", "http://192.168.1.2:5001", "http://127.0.0.1:5001/api", "http://user:pass@localhost:5001", "http://localhost:5001/v1?key=secret", "http://localhost:5001/v1#fragment"]) {
      expect(() => normalizeKoboldCppBaseUrl(url)).toThrow();
    }
  });

  it("reports privacy, authorization, and capabilities without exposing credentials", () => {
    expect(describeModelProvider(freeSettings)).toMatchObject({ id: "freellmapi", privacy: "hosted_external", authorization: "configured_credential", capabilities: { chat: true, structuredJson: true, toolCalling: false } });
    expect(describeModelProvider(ollamaSettings)).toMatchObject({ id: "ollama", privacy: "local_loopback", authorization: "none_required" });
    expect(describeModelProvider(koboldCppSettings)).toMatchObject({ id: "koboldcpp", privacy: "local_loopback", authorization: "none_required", model: null, capabilities: { chat: true, structuredJson: false, toolCalling: false } });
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

  it("uses KoboldCpp's local OpenAI-compatible chat endpoint without cloud credentials", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("http://127.0.0.1:5001/v1/chat/completions");
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBeNull();
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ model: "koboldcpp", temperature: 0, max_tokens: 1800, stream: false });
      expect(body.messages).toEqual([{ role: "system", content: "rules" }, { role: "user", content: "task" }]);
      expect(init?.redirect).toBe("error");
      return jsonResponse({ choices: [{ message: { content: JSON.stringify({ local: true }) } }] });
    }) as typeof fetch;
    const provider = createModelProvider(koboldCppSettings, fetcher);
    expect(provider.profile.capabilities.toolCalling).toBe(false);
    await expect(provider.completeStructured({ system: "rules", user: "task" })).resolves.toBe("{\"local\":true}");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("checks KoboldCpp's /v1/models catalog and reports an unloaded or malformed runtime honestly", async () => {
    const healthy = createModelProvider(koboldCppSettings, (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("http://127.0.0.1:5001/v1/models");
      expect(init?.method).toBe("GET");
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
      return jsonResponse({ data: [{ id: "qwen3-1.7b-q4_k_m" }] });
    }) as typeof fetch);
    await expect(healthy.health()).resolves.toBe("connected");

    const unloaded = createModelProvider(koboldCppSettings, (async () => jsonResponse({ data: [] })) as typeof fetch);
    await expect(unloaded.health()).resolves.toBe("unavailable");

    const malformed = createModelProvider(koboldCppSettings, (async () => jsonResponse({ data: [{ object: "model" }] })) as typeof fetch);
    await expect(malformed.health()).resolves.toBe("invalid_response");
  });

  it("does not make a network request when KoboldCpp is configured with a non-loopback URL", async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    const provider = createModelProvider({ ...koboldCppSettings, koboldCppBaseUrl: "http://192.168.1.2:5001/v1" }, fetcher);
    await expect(provider.completeStructured({ system: "rules", user: "task" })).rejects.toMatchObject({ category: "unavailable" });
    expect(fetcher).not.toHaveBeenCalled();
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

  it("accepts a valid large FreeLLMAPI model catalog without enlarging chat-response limits", async () => {
    const catalog = Array.from({ length: 3_000 }, (_, index) => ({ id: `model-${index}`, object: "model" }));
    const payload = { object: "list", data: catalog };
    expect(Buffer.byteLength(JSON.stringify(payload), "utf8")).toBeGreaterThan(64 * 1024);
    const response = jsonResponse(payload);
    const provider = createModelProvider(freeSettings, (async () => response.clone()) as typeof fetch);
    await expect(provider.health()).resolves.toBe("connected");
  });
});
