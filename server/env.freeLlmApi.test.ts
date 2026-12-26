import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function loadEnv() {
  vi.resetModules();
  return (await import("./_core/env")).ENV;
}

describe("FreeLLMAPI endpoint validation", () => {
  it("accepts a hosted HTTPS API base URL", async () => {
    vi.stubEnv("RYZE_LOCAL_MODE", "true");
    vi.stubEnv("RYZE_FREELLMAPI_BASE_URL", "https://gateway.example/v1");
    expect((await loadEnv()).freeLlmApiBaseUrl).toBe("https://gateway.example/v1");
  });

  it("accepts HTTP only for a loopback gateway", async () => {
    vi.stubEnv("RYZE_LOCAL_MODE", "true");
    vi.stubEnv("RYZE_FREELLMAPI_BASE_URL", "http://127.0.0.1:3001/v1");
    expect((await loadEnv()).freeLlmApiBaseUrl).toBe("http://127.0.0.1:3001/v1");
  });

  it("adds the OpenAI-compatible /v1 path when a loopback root is supplied", async () => {
    vi.stubEnv("RYZE_LOCAL_MODE", "true");
    vi.stubEnv("RYZE_FREELLMAPI_BASE_URL", "http://127.0.0.1:31415");
    expect((await loadEnv()).freeLlmApiBaseUrl).toBe("http://127.0.0.1:31415/v1");
  });

  it.each([
    "http://gateway.example/v1",
    "https://user:pass@gateway.example/v1",
    "https://gateway.example/v1?key=secret",
    "https://gateway.example/v1#fragment",
    "not-a-url",
  ])("rejects unsafe or malformed endpoint %s", async (baseUrl) => {
    vi.stubEnv("RYZE_LOCAL_MODE", "true");
    vi.stubEnv("RYZE_FREELLMAPI_BASE_URL", baseUrl);
    await expect(loadEnv()).rejects.toThrow();
  });

  it("does not use a hosted endpoint in non-local mode", async () => {
    vi.stubEnv("RYZE_LOCAL_MODE", "false");
    vi.stubEnv("RYZE_FREELLMAPI_BASE_URL", "https://gateway.example/v1");
    expect((await loadEnv()).freeLlmApiBaseUrl).toBe("");
  });
});

describe("KoboldCpp endpoint validation", () => {
  it("defaults to the loopback API and accepts KoboldCpp as a local provider", async () => {
    vi.stubEnv("RYZE_LOCAL_MODE", "true");
    vi.stubEnv("RYZE_MODEL_PROVIDER", "koboldcpp");
    const env = await loadEnv();
    expect(env.ryzeModelProvider).toBe("koboldcpp");
    expect(env.koboldCppBaseUrl).toBe("http://127.0.0.1:5001/v1");
    expect(env.koboldCppModel).toBe("");
    expect(env.koboldCppModelsDirectory).toBe("");
  });

  it("accepts loopback root or /v1 only and rejects remote or credential-bearing URLs", async () => {
    vi.stubEnv("RYZE_LOCAL_MODE", "true");
    vi.stubEnv("RYZE_KOBOLDCPP_BASE_URL", "http://localhost:5001");
    expect((await loadEnv()).koboldCppBaseUrl).toBe("http://localhost:5001/v1");

    for (const url of ["http://192.168.1.2:5001/v1", "https://127.0.0.1:5001/v1", "http://user:pass@127.0.0.1:5001/v1", "http://127.0.0.1:5001/v1?token=x", "http://127.0.0.1:5001/anything"]) {
      vi.stubEnv("RYZE_KOBOLDCPP_BASE_URL", url);
      await expect(loadEnv()).rejects.toThrow(/loopback/);
    }
  });

  it("does not enable the local KoboldCpp endpoint outside local mode", async () => {
    vi.stubEnv("RYZE_LOCAL_MODE", "false");
    vi.stubEnv("RYZE_MODEL_PROVIDER", "koboldcpp");
    vi.stubEnv("RYZE_KOBOLDCPP_BASE_URL", "http://127.0.0.1:5001/v1");
    vi.stubEnv("RYZE_KOBOLDCPP_MODELS_DIR", "/tmp/ignored");
    const env = await loadEnv();
    expect(env.ryzeModelProvider).toBe("freellmapi");
    expect(env.koboldCppBaseUrl).toBe("");
    expect(env.koboldCppModelsDirectory).toBe("");
  });

  it("accepts only an explicitly configured absolute managed model directory in local mode", async () => {
    vi.stubEnv("RYZE_LOCAL_MODE", "true");
    vi.stubEnv("RYZE_KOBOLDCPP_MODELS_DIR", "/tmp/ryze-models");
    expect((await loadEnv()).koboldCppModelsDirectory).toBe("/tmp/ryze-models");
    vi.stubEnv("RYZE_KOBOLDCPP_MODELS_DIR", "relative/models");
    await expect(loadEnv()).rejects.toThrow(/absolute local directory/);
  });
});
