import { describe, expect, it, vi } from "vitest";
import { HybridInferenceRouter, HybridInferenceRoutingError } from "./hybridInferenceRouter";
import { ModelProviderError, type ModelProvider, type ModelProviderHealth, type ModelProviderId } from "./modelProvider";

function provider(id: ModelProviderId, health: ModelProviderHealth, completion: string | Error): ModelProvider {
  return {
    profile: {
      id,
      displayName: id,
      apiCompatibility: id === "ollama" ? "ollama-native-chat" : "openai-chat-completions",
      model: id === "freellmapi" ? "auto" : null,
      privacy: id === "freellmapi" ? "hosted_external" : "local_loopback",
      configured: true,
      authorization: id === "freellmapi" ? "configured_credential" : "none_required",
      capabilities: { chat: true, structuredJson: false, toolCalling: false },
    },
    health: vi.fn(async () => health),
    completeStructured: vi.fn(async () => {
      if (completion instanceof Error) throw completion;
      return completion;
    }),
  };
}

describe("HybridInferenceRouter", () => {
  it("prefers a healthy FreeLLMAPI primary and records the provider used", async () => {
    const online = provider("freellmapi", "connected", "online answer");
    const local = provider("koboldcpp", "connected", "local answer");
    const result = await new HybridInferenceRouter(online, local).complete({ system: "text only", user: "hello" });
    expect(result).toEqual({ text: "online answer", providerId: "freellmapi", fallbackFrom: null, fallbackReason: null });
    expect(online.completeStructured).toHaveBeenCalledTimes(1);
    expect(local.health).not.toHaveBeenCalled();
    expect(local.completeStructured).not.toHaveBeenCalled();
  });

  it("falls back once to KoboldCpp only when primary health reports unavailable", async () => {
    const online = provider("freellmapi", "unavailable", "unused");
    const local = provider("koboldcpp", "connected", "offline answer");
    const result = await new HybridInferenceRouter(online, local).complete({ system: "text only", user: "hello" });
    expect(result).toEqual({ text: "offline answer", providerId: "koboldcpp", fallbackFrom: "freellmapi", fallbackReason: "primary_unavailable" });
    expect(online.completeStructured).not.toHaveBeenCalled();
    expect(local.completeStructured).toHaveBeenCalledTimes(1);
  });

  it("falls back after any online completion failure", async () => {
    const online = provider("freellmapi", "connected", new ModelProviderError("freellmapi", "unavailable"));
    const local = provider("koboldcpp", "connected", "fallback answer");
    await expect(new HybridInferenceRouter(online, local).complete({ system: "text only", user: "hello" })).resolves.toMatchObject({ providerId: "koboldcpp", text: "fallback answer" });

    const invalid = provider("freellmapi", "connected", new ModelProviderError("freellmapi", "invalid_response"));
    const invalidFallback = provider("koboldcpp", "connected", "invalid-response fallback answer");
    await expect(new HybridInferenceRouter(invalid, invalidFallback).complete({ system: "text only", user: "hello" })).resolves.toMatchObject({ providerId: "koboldcpp", text: "invalid-response fallback answer" });

    const unknown = provider("freellmapi", "connected", new Error("unknown failure"));
    const unknownFallback = provider("koboldcpp", "connected", "unknown-error fallback answer");
    await expect(new HybridInferenceRouter(unknown, unknownFallback).complete({ system: "text only", user: "hello" })).resolves.toMatchObject({ providerId: "koboldcpp", text: "unknown-error fallback answer" });
  });

  it.each(["unauthorized", "not_configured", "invalid_response"] as const)("falls back when primary health is %s", async health => {
    const online = provider("freellmapi", health, "unused");
    const local = provider("koboldcpp", "connected", `${health} fallback answer`);
    await expect(new HybridInferenceRouter(online, local).complete({ system: "text only", user: "hello" })).resolves.toMatchObject({ providerId: "koboldcpp", text: `${health} fallback answer` });
    expect(local.completeStructured).toHaveBeenCalledTimes(1);
  });

  it("reports local-runtime failure and never retries the online call indefinitely", async () => {
    const online = provider("freellmapi", "unavailable", "unused");
    const local = provider("koboldcpp", "unavailable", "unused");
    await expect(new HybridInferenceRouter(online, local).complete({ system: "text only", user: "hello" })).rejects.toMatchObject({ providerId: "koboldcpp", health: "unavailable" });
    expect(online.health).toHaveBeenCalledTimes(1);
    expect(local.health).toHaveBeenCalledTimes(1);
    expect(local.completeStructured).not.toHaveBeenCalled();
  });

  it("rejects provider IDs that would blur online and local routing roles", () => {
    expect(() => new HybridInferenceRouter(provider("ollama", "connected", "x"), provider("koboldcpp", "connected", "y"))).toThrow(/requires FreeLLMAPI/);
    expect(() => new HybridInferenceRouter(provider("freellmapi", "connected", "x"), provider("ollama", "connected", "y"))).toThrow(/requires FreeLLMAPI/);
  });
});
