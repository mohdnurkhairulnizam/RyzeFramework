import {
  createModelProvider,
  modelProviderSettingsFromEnvironment,
  ModelProviderError,
  type ModelProvider,
  type ModelProviderCompletionInput,
  type ModelProviderHealth,
  type ModelProviderId,
} from "./modelProvider";

export type HybridInferenceRoute = {
  providerId: ModelProviderId;
  fallbackFrom: ModelProviderId | null;
  fallbackReason: "primary_unavailable" | null;
};

export type HybridInferenceResult = HybridInferenceRoute & { text: string };

export class HybridInferenceRoutingError extends Error {
  constructor(readonly providerId: ModelProviderId, readonly health: ModelProviderHealth) {
    super(`The ${providerId} inference route is ${health}; no eligible fallback completed.`);
    this.name = "HybridInferenceRoutingError";
  }
}

/**
 * Text-only provider routing. This deliberately does not implement ModelProvider,
 * so it cannot be passed into the planner or mistaken for governed OpenCode execution.
 * The online provider is preferred, but any primary-provider health or completion
 * failure permits the local fallback. The route event keeps the existing
 * `primary_unavailable` value as the compatibility-safe meaning "primary did not
 * complete"; it does not claim that the primary transport specifically refused
 * the connection.
 */
export class HybridInferenceRouter {
  constructor(private readonly online: ModelProvider, private readonly local: ModelProvider) {
    if (online.profile.id !== "freellmapi" || local.profile.id !== "koboldcpp") {
      throw new Error("Hybrid text routing requires FreeLLMAPI as online primary and KoboldCpp as local fallback.");
    }
  }

  async complete(input: ModelProviderCompletionInput): Promise<HybridInferenceResult> {
    const primaryHealth = await this.online.health();
    if (primaryHealth === "connected") {
      try {
        const text = await this.online.completeStructured(input);
        return { text, providerId: "freellmapi", fallbackFrom: null, fallbackReason: null };
      } catch { return this.completeLocal(input, "primary_unavailable"); }
    }
    return this.completeLocal(input, "primary_unavailable");
  }

  private async completeLocal(input: ModelProviderCompletionInput, reason: "primary_unavailable"): Promise<HybridInferenceResult> {
    const localHealth = await this.local.health();
    if (localHealth !== "connected") throw new HybridInferenceRoutingError("koboldcpp", localHealth);
    const text = await this.local.completeStructured(input);
    return { text, providerId: "koboldcpp", fallbackFrom: "freellmapi", fallbackReason: reason };
  }
}

export function createHybridInferenceRouter(fetcher: typeof fetch = fetch) {
  const settings = modelProviderSettingsFromEnvironment();
  const online = createModelProvider({ ...settings, selected: "freellmapi" }, fetcher);
  const local = createModelProvider({ ...settings, selected: "koboldcpp" }, fetcher);
  return new HybridInferenceRouter(online, local);
}
