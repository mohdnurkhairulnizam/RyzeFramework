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

  it("falls back after an online completion transport/service failure, but not other errors", async () => {
    const online = provider("freellmapi", "connected", new ModelProviderError("freellmapi", "unavailable"));
    const local = provider("koboldcpp", "connected", "fallback answer");
    await expect(new HybridInferenceRouter(online, local).complete({ system: "text only", user: "hello" })).resolves.toMatchObject({ providerId: "koboldcpp", text: "fallback answer" });

    const invalid = provider("freellmapi", "connected", new ModelProviderError("freellmapi", "invalid_response"));
    const fallback = provider("koboldcpp", "connected", "must not be used");
    await expect(new HybridInferenceRouter(invalid, fallback).complete({ system: "text only", user: "hello" })).rejects.toMatchObject({ category: "invalid_response" });
    expect(fallback.health).not.toHaveBeenCalled();

    const unknown = provider("freellmapi", "connected", new Error("unknown failure"));
    await expect(new HybridInferenceRouter(unknown, fallback).complete({ system: "text only", user: "hello" })).rejects.toThrow("unknown failure");
  });

  it.each(["unauthorized", "not_configured", "invalid_response"] as const)("does not mask primary %s health as offline fallback", async health => {
    const online = provider("freellmapi", health, "unused");
    const local = provider("koboldcpp", "connected", "must not be used");
    await expect(new HybridInferenceRouter(online, local).complete({ system: "text only", user: "hello" })).rejects.toBeInstanceOf(HybridInferenceRoutingError);
    expect(local.health).not.toHaveBeenCalled();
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
