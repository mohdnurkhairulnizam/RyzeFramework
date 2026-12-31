import { ENV } from "./_core/env";
import { normalizeFreeLlmApiBaseUrl } from "./freeLlmApiUrl";
import { normalizeKoboldCppBaseUrl, normalizeOllamaBaseUrl, type ModelProviderId } from "./modelProviderConfig";

export { MODEL_PROVIDER_IDS, parseModelProviderId, normalizeKoboldCppBaseUrl, normalizeOllamaBaseUrl } from "./modelProviderConfig";
export type { ModelProviderId } from "./modelProviderConfig";
export type ModelProviderHealth = "connected" | "unavailable" | "unauthorized" | "not_configured" | "invalid_response";
export type ModelPrivacyClass = "hosted_external" | "local_loopback";

export type ModelProviderProfile = {
  id: ModelProviderId;
  displayName: string;
  apiCompatibility: "openai-chat-completions" | "ollama-native-chat";
  model: string | null;
  privacy: ModelPrivacyClass;
  configured: boolean;
  authorization: "configured_credential" | "none_required" | "needs_setup";
  capabilities: { chat: boolean; structuredJson: boolean; toolCalling: boolean };
};

export type ModelProviderSettings = {
  selected: ModelProviderId;
  freeLlmApiBaseUrl: string;
  freeLlmApiKey: string;
  freeLlmApiModel: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  koboldCppBaseUrl?: string;
  koboldCppModel?: string;
};

export type ModelProviderCompletionInput = { system: string; user: string; maxOutputChars?: number };
export type ModelProvider = {
  profile: ModelProviderProfile;
  completeStructured(input: ModelProviderCompletionInput): Promise<string>;
  health(): Promise<ModelProviderHealth>;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const KOBOLDCPP_COMPLETION_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_HEALTH_CATALOG_BYTES = 512 * 1024;
const DEFAULT_MAX_OUTPUT_CHARS = 16_000;
export function modelProviderSettingsFromEnvironment(): ModelProviderSettings {
  const env = ENV as typeof ENV & { ryzeModelProvider?: ModelProviderId; ollamaBaseUrl?: string; ollamaModel?: string; koboldCppBaseUrl?: string; koboldCppModel?: string };
  return {
    selected: env.ryzeModelProvider ?? "freellmapi",
    freeLlmApiBaseUrl: env.freeLlmApiBaseUrl,
    freeLlmApiKey: env.freeLlmApiKey,
    freeLlmApiModel: env.freeLlmApiModel,
    ollamaBaseUrl: env.ollamaBaseUrl ?? "",
    ollamaModel: env.ollamaModel ?? "",
    koboldCppBaseUrl: env.koboldCppBaseUrl ?? "",
    koboldCppModel: env.koboldCppModel ?? "",
  };
}

export function describeModelProvider(settings: ModelProviderSettings): ModelProviderProfile {
  if (settings.selected === "freellmapi") {
    const configured = Boolean(settings.freeLlmApiBaseUrl && settings.freeLlmApiKey);
    return {
      id: "freellmapi",
      displayName: "FreeLLMAPI",
      apiCompatibility: "openai-chat-completions",
      model: settings.freeLlmApiModel.trim() || null,
      privacy: "hosted_external",
      configured,
      authorization: configured ? "configured_credential" : "needs_setup",
      capabilities: { chat: configured, structuredJson: configured, toolCalling: false },
    };
  }
  if (settings.selected === "koboldcpp") {
    const configured = Boolean(settings.koboldCppBaseUrl);
    return {
      id: "koboldcpp",
      displayName: "KoboldCpp (local loopback)",
      apiCompatibility: "openai-chat-completions",
      model: settings.koboldCppModel?.trim() || null,
      privacy: "local_loopback",
      configured,
      authorization: configured ? "none_required" : "needs_setup",
      capabilities: { chat: configured, structuredJson: false, toolCalling: false },
    };
  }
  const configured = Boolean(settings.ollamaBaseUrl && settings.ollamaModel.trim());
  return {
    id: "ollama",
    displayName: "Ollama (local loopback)",
    apiCompatibility: "ollama-native-chat",
    model: settings.ollamaModel.trim() || null,
    privacy: "local_loopback",
    configured,
    authorization: configured ? "none_required" : "needs_setup",
    capabilities: { chat: configured, structuredJson: configured, toolCalling: false },
  };
}

function urlFor(settings: ModelProviderSettings, path: string) {
  if (settings.selected === "freellmapi") {
    const base = normalizeFreeLlmApiBaseUrl(settings.freeLlmApiBaseUrl);
    return new URL(path.replace(/^\//, ""), `${base.replace(/\/+$/, "")}/`).toString();
  }
  if (settings.selected === "koboldcpp") {
    const base = normalizeKoboldCppBaseUrl(settings.koboldCppBaseUrl ?? "");
    return new URL(path.replace(/^\//, ""), `${base.replace(/\/+$/, "")}/`).toString();
  }
  const base = normalizeOllamaBaseUrl(settings.ollamaBaseUrl);
  return new URL(path.replace(/^\//, ""), `${base}/`).toString();
}

async function readBoundedJson(response: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<unknown> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error("The model provider response exceeded the configured limit.");
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) throw new Error("The model provider response exceeded the configured limit.");
    return JSON.parse(text);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("The model provider response exceeded the configured limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(joined));
}

function extractStructuredText(value: unknown, provider: ModelProviderId, maxChars: number) {
  let content: unknown;
  if (provider === "freellmapi" || provider === "koboldcpp") {
    const root = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const choices = Array.isArray(root.choices) ? root.choices : [];
    const choice = choices[0] && typeof choices[0] === "object" ? choices[0] as Record<string, unknown> : {};
    const message = choice.message && typeof choice.message === "object" ? choice.message as Record<string, unknown> : {};
    content = message.content;
  } else {
    const root = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const message = root.message && typeof root.message === "object" ? root.message as Record<string, unknown> : {};
    content = message.content;
  }
  if (typeof content !== "string" || !content.trim()) throw new Error("The selected model provider returned no structured content.");
  return content.trim().slice(0, maxChars);
}

export class ModelProviderError extends Error {
  constructor(readonly providerId: ModelProviderId, readonly category: "not_configured" | "unauthorized" | "unavailable" | "invalid_response") {
    super(category === "not_configured" ? "The selected planning provider needs configuration." : category === "unauthorized" ? "The selected planning provider rejected its configured credential." : category === "invalid_response" ? "The selected planning provider returned an invalid response." : "The selected planning provider is unavailable.");
    this.name = "ModelProviderError";
  }
}

export function createModelProvider(settings = modelProviderSettingsFromEnvironment(), fetcher: typeof fetch = fetch): ModelProvider {
  const profile = describeModelProvider(settings);
  async function request(path: string, init: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (!profile.configured) throw new ModelProviderError(profile.id, "not_configured");
    try {
      return await fetcher(urlFor(settings, path), { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new ModelProviderError(profile.id, "unavailable");
    }
  }
  return {
    profile,
    async completeStructured(input) {
      if (!profile.configured || (profile.id !== "koboldcpp" && !profile.model)) throw new ModelProviderError(profile.id, "not_configured");
      const maxOutputChars = Math.min(Math.max(input.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS, 256), DEFAULT_MAX_OUTPUT_CHARS);
      const openAiCompatible = settings.selected === "freellmapi" || settings.selected === "koboldcpp";
      const url = openAiCompatible ? "/chat/completions" : "/api/chat";
      const messages = [{ role: "system", content: input.system }, { role: "user", content: input.user }];
      const body = settings.selected === "freellmapi"
        ? { model: profile.model, temperature: 0, max_tokens: 1800, response_format: { type: "json_object" }, messages }
        : settings.selected === "koboldcpp"
          ? { model: profile.model || "koboldcpp", temperature: 0, max_tokens: 1800, stream: false, messages }
          : { model: profile.model, stream: false, format: "json", options: { temperature: 0, num_predict: 1800 }, messages };
      const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
      if (settings.selected === "freellmapi") headers.set("Authorization", `Bearer ${settings.freeLlmApiKey}`);
      const completionTimeout = settings.selected === "koboldcpp" ? KOBOLDCPP_COMPLETION_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
      const response = await request(url, { method: "POST", headers, body: JSON.stringify(body) }, completionTimeout);
      if (response.status === 401 || response.status === 403) throw new ModelProviderError(profile.id, "unauthorized");
      if (!response.ok) throw new ModelProviderError(profile.id, "unavailable");
      let parsed: unknown;
      try { parsed = await readBoundedJson(response); }
      catch (error) {
        if (error instanceof ModelProviderError) throw error;
        throw new ModelProviderError(profile.id, "invalid_response");
      }
      try { return extractStructuredText(parsed, profile.id, maxOutputChars); }
      catch { throw new ModelProviderError(profile.id, "invalid_response"); }
    },
    async health() {
      if (!profile.configured) return "not_configured";
      const openAiCompatible = settings.selected === "freellmapi" || settings.selected === "koboldcpp";
      const path = openAiCompatible ? "/models" : "/api/tags";
      const response = await request(path, { method: "GET", headers: settings.selected === "freellmapi" ? { Authorization: `Bearer ${settings.freeLlmApiKey}` } : undefined }, 5_000).catch(error => error);
      if (response instanceof ModelProviderError) return response.category === "unauthorized" ? "unauthorized" : response.category === "not_configured" ? "not_configured" : "unavailable";
      if (response.status === 401 || response.status === 403) return "unauthorized";
      if (!response.ok) return "unavailable";
      try {
        const parsed = await readBoundedJson(response, MAX_HEALTH_CATALOG_BYTES) as Record<string, unknown>;
        if (profile.id === "ollama" && profile.model) {
          const models = Array.isArray(parsed.models) ? parsed.models : [];
          const found = models.some(model => model && typeof model === "object" && ((model as Record<string, unknown>).name === profile.model || (model as Record<string, unknown>).model === profile.model));
          return found ? "connected" : "unavailable";
        }
        const catalog = Array.isArray(parsed.data) ? parsed.data : Array.isArray(parsed.models) ? parsed.models : null;
        if (!catalog || catalog.some(model => !model || typeof model !== "object" || !["id", "name", "model"].some(key => typeof (model as Record<string, unknown>)[key] === "string"))) return "invalid_response";
        if (profile.id === "koboldcpp" && catalog.length === 0) return "unavailable";
        return "connected";
      } catch { return "invalid_response"; }
    },
  };
}

export async function getSelectedModelProviderHealth() {
  return createModelProvider().health();
}
