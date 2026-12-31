import { createHash } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ENV } from "./_core/env";
import { addTaskLog, updateTask } from "./db";
import { createHybridInferenceRouter, type HybridInferenceResult } from "./hybridInferenceRouter";
import { createModelProvider, modelProviderSettingsFromEnvironment, type ModelProviderHealth } from "./modelProvider";
import { normalizeKoboldCppBaseUrl } from "./modelProviderConfig";
import { createLocalAiRouteEventStore, LocalAiRouteEventStore } from "./localAiRouteEvents";
import { createLocalAiBenchmarkRecorder, createLocalAiStore, LocalAiStore, type LocalAiPreferencesPatch, type LocalAiSelectionProfile } from "./localAiStore";
import { recommendLocalAiModel, type LocalAiBenchmarkRecord, type LocalAiRecommendationResult } from "./localAiScoring";
import { runKoboldCppManager } from "./windowsKoboldCppManager";
import { runLocalAiBenchmark } from "./localAiBenchmark";

const MAX_CATALOG_BYTES = 64 * 1024;
const RUNTIME_TIMEOUT_MS = 5_000;

type ManagerStatus = {
  running: boolean;
  health: string;
  activeModel: string | null;
  selectedModel: string | null;
  runtimeInstalled: boolean;
  runtimeSha256: string | null;
  runtimeVersion: string | null;
  models: Array<{ name: string; bytes: number; sha256: string }>;
};

type CatalogResult = { status: ModelProviderHealth; modelIds: string[] };

function requireLocalMode() {
  if (!ENV.localMode) throw new Error("Local AI control is available only in the authenticated local Ryze deployment.");
}

async function ensureStore(): Promise<LocalAiStore | null> {
  requireLocalMode();
  if (!ENV.koboldCppModelsDirectory) return null;
  await mkdir(ENV.koboldCppModelsDirectory, { recursive: true });
  return createLocalAiStore(ENV.koboldCppModelsDirectory);
}

function parseCatalog(value: unknown): string[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const root = value as Record<string, unknown>;
  const entries = Array.isArray(root.data) ? root.data : Array.isArray(root.models) ? root.models : null;
  if (!entries || entries.length > 256) return null;
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const record = entry as Record<string, unknown>;
    const id = [record.id, record.name, record.model].find((candidate): candidate is string => typeof candidate === "string" && candidate.trim().length > 0);
    if (!id || id.length > 240) return null;
    ids.push(id.trim());
  }
  return ids;
}

async function koboldCatalog(): Promise<CatalogResult> {
  if (!ENV.localMode || !ENV.koboldCppBaseUrl) return { status: "not_configured", modelIds: [] };
  let url: string;
  try {
    const base = normalizeKoboldCppBaseUrl(ENV.koboldCppBaseUrl);
    url = new URL("models", `${base.replace(/\/+$/, "")}/`).toString();
  } catch { return { status: "not_configured", modelIds: [] }; }
  let response: Response;
  try {
    response = await fetch(url, { method: "GET", redirect: "error", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(RUNTIME_TIMEOUT_MS) });
  } catch { return { status: "unavailable", modelIds: [] }; }
  if (response.status === 401 || response.status === 403) return { status: "unauthorized", modelIds: [] };
  if (!response.ok) return { status: "unavailable", modelIds: [] };
  try {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > MAX_CATALOG_BYTES) return { status: "invalid_response", modelIds: [] };
    const catalog = parseCatalog(JSON.parse(text));
    if (!catalog) return { status: "invalid_response", modelIds: [] };
    return { status: catalog.length > 0 ? "connected" : "unavailable", modelIds: catalog };
  } catch { return { status: "invalid_response", modelIds: [] }; }
}

async function freeLlmHealth(): Promise<ModelProviderHealth> {
  if (!ENV.localMode) return "not_configured";
  return createModelProvider({ ...modelProviderSettingsFromEnvironment(), selected: "freellmapi" }).health();
}

function parseManagerStatus(text: string): ManagerStatus | null {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    if (!value || typeof value !== "object" || typeof value.running !== "boolean" || typeof value.health !== "string") return null;
    const models = Array.isArray(value.models) ? value.models.slice(0, 100).flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const model = item as Record<string, unknown>;
      if (typeof model.name !== "string" || typeof model.bytes !== "number" || !Number.isSafeInteger(model.bytes) || typeof model.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(model.sha256)) return [];
      return [{ name: model.name, bytes: model.bytes, sha256: model.sha256 }];
    }) : [];
    return {
      running: value.running,
      health: value.health,
      activeModel: typeof value.activeModel === "string" ? value.activeModel : null,
      selectedModel: typeof value.selectedModel === "string" ? value.selectedModel : null,
      runtimeInstalled: value.runtimeInstalled === true,
      runtimeSha256: typeof value.runtimeSha256 === "string" && /^[a-f0-9]{64}$/.test(value.runtimeSha256) ? value.runtimeSha256 : null,
      runtimeVersion: typeof value.runtimeVersion === "string" && value.runtimeVersion.trim().length > 0 ? value.runtimeVersion.slice(0, 120) : null,
      models,
    };
  } catch { return null; }
}

async function readManagerStatus(): Promise<{ status: ManagerStatus | null; error: string | null }> {
  if (process.platform !== "win32") return { status: null, error: "Windows process lifecycle status is not available on this platform." };
  try {
    const raw = await runKoboldCppManager("Status");
    const status = parseManagerStatus(raw);
    return status ? { status, error: null } : { status: null, error: "The KoboldCpp manager returned malformed status JSON." };
  } catch (error) {
    return { status: null, error: error instanceof Error ? error.message.slice(0, 500) : "KoboldCpp manager status is unavailable." };
  }
}

export async function getLocalAiControlSnapshot(ownerId: number) {
  requireLocalMode();
  const [store, catalog, onlineHealth, manager, routeStore] = await Promise.all([
    ensureStore(), koboldCatalog(), freeLlmHealth(), readManagerStatus(), createLocalAiRouteEventStore(),
  ]);
  const models = store?.listModels(ownerId, 100) ?? [];
  const runs = store?.listBenchmarkRuns(ownerId, { limit: 100 }) ?? [];
  const preferences = store?.getPreferences(ownerId) ?? null;
  const routeEvents = routeStore.list(ownerId, 20);
  const managerStatus = manager.status;
  const activeModel = managerStatus?.running && managerStatus.health === "healthy"
    ? managerStatus.activeModel
    : catalog.status === "connected" && catalog.modelIds.length === 1 ? catalog.modelIds[0] : null;
  return {
    enabled: ENV.localMode,
    provider: {
      online: { id: "freellmapi" as const, health: onlineHealth },
      local: { id: "koboldcpp" as const, health: catalog.status, modelIds: catalog.modelIds },
      hybridConfigured: Boolean(ENV.freeLlmApiBaseUrl && ENV.freeLlmApiKey && ENV.koboldCppBaseUrl),
      lastActualProvider: routeEvents[0]?.actualProvider ?? null,
      lastRoute: routeEvents[0] ?? null,
    },
    runtime: {
      engine: "KoboldCpp" as const,
      status: catalog.status === "connected" ? (managerStatus?.running === false ? "unmanaged-api-online" : "online") : catalog.status,
      apiBase: ENV.koboldCppBaseUrl || null,
      loopbackOnly: true as const,
      activeModel,
      managerAvailable: process.platform === "win32" && managerStatus !== null,
      managerError: manager.error,
      runtimeInstalled: managerStatus?.runtimeInstalled ?? null,
      runtimeSha256: managerStatus?.runtimeSha256 ?? null,
      runtimeVersion: managerStatus?.runtimeVersion ?? null,
      cpuOnly: managerStatus ? true : null,
    },
    resources: {
      totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
      freeRamMb: Math.round(os.freemem() / (1024 * 1024)),
      cpuCount: os.cpus().length,
      source: "Node.js host operating system snapshot; not a KoboldCpp process measurement",
    },
    managedDirectoryConfigured: Boolean(ENV.koboldCppModelsDirectory),
    models,
    benchmarkRuns: runs,
    preferences,
    routeEvents,
  };
}

export async function discoverLocalAiModels(ownerId: number) {
  const store = await ensureStore();
  if (!store || !ENV.koboldCppModelsDirectory) throw new Error("Set an absolute RYZE_KOBOLDCPP_MODELS_DIR or use the Windows default managed model folder before discovery.");
  const entries = await readdir(ENV.koboldCppModelsDirectory, { withFileTypes: true });
  const files = entries.filter(entry => entry.isFile() && path.extname(entry.name).toLowerCase() === ".gguf").map(entry => entry.name).sort((a, b) => a.localeCompare(b));
  const registered: string[] = [];
  const rejected: Array<{ file: string; reason: string }> = [];
  for (const file of files.slice(0, 100)) {
    try {
      const model = await store.registerModel(ownerId, {
        modelPath: path.join(ENV.koboldCppModelsDirectory, file),
        displayName: path.basename(file, path.extname(file)).slice(0, 120),
        knownLimitations: ["Metadata beyond filename, file size, and SHA-256 has not been parsed or independently verified."],
      });
      registered.push(model.modelId);
    } catch (error) {
      rejected.push({ file: file.slice(0, 160), reason: error instanceof Error ? error.message.slice(0, 400) : "Model file could not be registered." });
    }
  }
  return { scanned: Math.min(files.length, 100), truncated: files.length > 100, registered, rejected };
}

export async function renameLocalAiModel(ownerId: number, modelId: string, filename: string) {
  const store = await ensureStore();
  if (!store) throw new Error("The managed model directory is not configured.");
  const model = store.getModel(ownerId, modelId);
  const manager = (await readManagerStatus()).status;
  if (model && manager?.running && manager.health === "healthy" && manager.activeModel?.toLowerCase() === path.basename(model.modelPath).toLowerCase()) throw new Error("The active model cannot be renamed. Stop or activate another model first.");
  return store.renameModel(ownerId, modelId, filename);
}

export async function deleteLocalAiModel(ownerId: number, modelId: string) {
  const store = await ensureStore();
  if (!store) throw new Error("The managed model directory is not configured.");
  const model = store.getModel(ownerId, modelId);
  const manager = (await readManagerStatus()).status;
  if (model && manager?.running && manager.health === "healthy" && manager.activeModel?.toLowerCase() === path.basename(model.modelPath).toLowerCase()) throw new Error("The active model cannot be deleted. Stop or activate another model first.");
  return store.deleteModel(ownerId, modelId);
}

function parseMetrics(value: unknown): LocalAiBenchmarkRecord["metrics"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  return {
    qualityScore: typeof candidate.qualityScore === "number" ? candidate.qualityScore : null,
    firstTokenLatencyMs: typeof candidate.firstTokenLatencyMs === "number" ? candidate.firstTokenLatencyMs : null,
    tokensPerSecond: typeof candidate.tokensPerSecond === "number" ? candidate.tokensPerSecond : null,
    peakRamMb: typeof candidate.peakRamMb === "number" ? candidate.peakRamMb : null,
    cpuUtilizationPercent: typeof candidate.cpuUtilizationPercent === "number" ? candidate.cpuUtilizationPercent : null,
    reliabilityScore: typeof candidate.reliabilityScore === "number" ? candidate.reliabilityScore : null,
    startupDurationMs: typeof candidate.startupDurationMs === "number" ? candidate.startupDurationMs : null,
  };
}

function latestEvidence(ownerId: number, store: LocalAiStore): LocalAiBenchmarkRecord[] {
  const models = store.listModels(ownerId, 100);
  const latestByModel = new Map<string, ReturnType<LocalAiStore["listBenchmarkRuns"]>[number]>();
  for (const run of store.listBenchmarkRuns(ownerId, { limit: 100 })) {
    if (!latestByModel.has(run.modelId) && run.status === "SUCCESS" && run.verified) latestByModel.set(run.modelId, run);
  }
  return models.flatMap(model => {
    const run = latestByModel.get(model.modelId);
    if (!run || run.modelFileSha256 !== model.fileSha256) return [];
    return [{
      modelId: model.modelId, benchmarkId: run.benchmarkId, status: "success", verified: run.verified,
      compatible: model.compatibilityStatus === "compatible",
      metrics: parseMetrics(run.metrics),
    }];
  });
}

export async function getLocalAiRecommendation(ownerId: number): Promise<LocalAiRecommendationResult | null> {
  const store = await ensureStore();
  if (!store) return null;
  const preferences = store.getPreferences(ownerId);
  if (preferences.selectionProfile === "FAST" && (preferences.fastMinimumQualityScore === null || preferences.fastMinimumReliabilityScore === null)) {
    return {
      status: "no-eligible-models", profile: "FAST", recommendation: null, ranked: [], excluded: [],
      explanation: "FAST mode needs explicit minimum quality (0–100) and reliability (0–1) thresholds before it can recommend a model.",
    };
  }
  return recommendLocalAiModel(latestEvidence(ownerId, store), preferences.selectionProfile, {
    weights: preferences.scoringWeights,
    resourceLimits: {
      ...(preferences.maxPeakRamMb === null ? {} : { maxPeakRamMb: preferences.maxPeakRamMb }),
      ...(preferences.maxCpuUtilizationPercent === null ? {} : { maxCpuUtilizationPercent: preferences.maxCpuUtilizationPercent }),
    },
    ...(preferences.fastMinimumQualityScore === null ? {} : { minimumQualityScore: preferences.fastMinimumQualityScore }),
    ...(preferences.fastMinimumReliabilityScore === null ? {} : { minimumReliabilityScore: preferences.fastMinimumReliabilityScore }),
  });
}

export async function updateLocalAiPreferences(ownerId: number, patch: LocalAiPreferencesPatch) {
  const store = await ensureStore();
  if (!store) throw new Error("Local model registry is not configured.");
  if (patch.selectionProfile === "FAST") {
    const current = store.getPreferences(ownerId);
    if ((patch.fastMinimumQualityScore ?? current.fastMinimumQualityScore) === null || (patch.fastMinimumReliabilityScore ?? current.fastMinimumReliabilityScore) === null) {
      throw new Error("FAST profile requires explicit minimum quality and reliability thresholds.");
    }
  }
  return store.updatePreferences(ownerId, patch);
}

function localModelName(modelPath: string) {
  return path.basename(modelPath, path.extname(modelPath));
}

let activeLocalAiOperation: string | null = null;

export async function withLocalAiOperation<T>(name: string, operation: () => Promise<T>): Promise<T> {
  if (activeLocalAiOperation) throw new Error(`Local AI is busy with ${activeLocalAiOperation}; concurrent model lifecycle or benchmark work is disabled.`);
  activeLocalAiOperation = name;
  try { return await operation(); }
  finally { activeLocalAiOperation = null; }
}

function statusMatchesRegisteredModel(status: ManagerStatus | null, model: { modelPath: string; fileSha256: string; sizeBytes: number }) {
  if (!status?.running || status.health !== "healthy" || !status.activeModel || !status.runtimeSha256) return false;
  const name = localModelName(model.modelPath);
  if (status.activeModel.toLowerCase() !== name.toLowerCase()) return false;
  return status.models.some(item => item.name.toLowerCase() === name.toLowerCase() && item.sha256 === model.fileSha256 && item.bytes === model.sizeBytes);
}

async function requireManagedModelIdentity(model: { modelPath: string; fileSha256: string; sizeBytes: number }) {
  if (process.platform !== "win32") throw new Error("Verified managed model inference is currently supported only by the Windows KoboldCpp manager.");
  const manager = await readManagerStatus();
  if (!statusMatchesRegisteredModel(manager.status, model)) throw new Error(manager.error ?? "The Windows manager did not verify the active KoboldCpp process, runtime binary, model name, file size, and SHA-256 against the registered model.");
  return manager.status!;
}

async function boundedJsonResponse(response: Response, maximumBytes: number): Promise<unknown> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) throw new Error("KoboldCpp inference probe response exceeded its size limit.");
  if (!response.body) throw new Error("KoboldCpp inference probe returned no response body.");
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumBytes) throw new Error("KoboldCpp inference probe response exceeded its size limit.");
      chunks.push(Buffer.from(value));
    }
  } finally {
    if (bytes > maximumBytes) { try { await reader.cancel(); } catch { /* bounded best effort */ } }
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

async function proveActualInference(modelName: string): Promise<void> {
  if (!ENV.koboldCppBaseUrl) throw new Error("KoboldCpp loopback API is not configured.");
  const base = normalizeKoboldCppBaseUrl(ENV.koboldCppBaseUrl);
  const url = new URL("chat/completions", `${base.replace(/\/+$/, "")}/`).toString();
  const expected = "RYZE-LOCAL-INFERENCE-VERIFIED-31";
  const response = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ model: "koboldcpp", temperature: 0, max_tokens: 32, stream: false, chat_template_kwargs: { enable_thinking: false }, messages: [
      { role: "system", content: "Follow the user instruction exactly. Do not call tools." },
      { role: "user", content: `Reply with exactly this code and nothing else: ${expected}` },
    ] }),
  });
  if (!response.ok) throw new Error(`KoboldCpp inference probe failed with HTTP ${response.status}.`);
  const payload = await boundedJsonResponse(response, 64 * 1024);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("KoboldCpp inference probe returned malformed JSON.");
  const choices = (payload as Record<string, unknown>).choices;
  const first = Array.isArray(choices) ? choices[0] : null;
  const message = first && typeof first === "object" ? (first as Record<string, unknown>).message : null;
  const content = message && typeof message === "object" ? (message as Record<string, unknown>).content : null;
  if (typeof content !== "string" || content.length > 2_000 || !content.trim().includes(expected)) {
    throw new Error(`The active model ${modelName} did not return the inference verification code; compatibility remains unverified.`);
  }
}

function fixedWindowsModelsDirectory() {
  const expectedDefault = process.env.LOCALAPPDATA ? path.resolve(process.env.LOCALAPPDATA, "RyzeFramework", "RyzeTools", "KoboldCpp", "models") : "";
  if (!expectedDefault || !ENV.koboldCppModelsDirectory || path.resolve(ENV.koboldCppModelsDirectory).toLowerCase() !== expectedDefault.toLowerCase()) {
    throw new Error("The Windows manager only activates models in its fixed per-user managed directory; custom model directories are not accepted for process lifecycle actions.");
  }
}

function parseModelVerification(text: string, expectedName: string, model: { fileSha256: string; sizeBytes: number }) {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    if (value.verified !== true || value.modelName !== expectedName || value.modelSha256 !== model.fileSha256 || value.modelBytes !== model.sizeBytes || typeof value.runtimeSha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.runtimeSha256)) return null;
    return {
      runtimeSha256: value.runtimeSha256,
      runtimeVersion: typeof value.runtimeVersion === "string" && value.runtimeVersion.trim().length > 0 ? value.runtimeVersion.slice(0, 120) : "Version metadata unavailable; identified by runtime SHA-256",
    };
  } catch { return null; }
}

export async function activateLocalAiModel(ownerId: number, modelId: string) {
  return withLocalAiOperation("model activation", async () => {
    const store = await ensureStore();
    if (!store) throw new Error("The managed model directory is not configured.");
    if (process.platform !== "win32") throw new Error("Validated model activation is currently available only through the Windows manager.");
    fixedWindowsModelsDirectory();
    const model = store.getModel(ownerId, modelId);
    if (!model) throw new Error("The selected model does not belong to this owner.");
    if (!(await store.verifyRegisteredModelFile(ownerId, modelId))) throw new Error("The registered GGUF file identity changed or is unavailable; model activation was not requested.");
    const name = localModelName(model.modelPath);
    const previous = (await readManagerStatus()).status;
    const output = await runKoboldCppManager("Activate", name);
    const activated = await requireManagedModelIdentity(model);
    try {
      await proveActualInference(name);
      const confirmed = await requireManagedModelIdentity(model);
      if (confirmed.runtimeSha256 !== activated.runtimeSha256 || confirmed.activeModel?.toLowerCase() !== name.toLowerCase()) throw new Error("KoboldCpp runtime/model identity changed during the inference probe.");
      if (!(await store.verifyRegisteredModelFile(ownerId, modelId))) throw new Error("Registered GGUF identity changed during the inference probe.");
      await store.recordCompatibilityAfterInference(ownerId, modelId, activated.runtimeVersion ?? "Version metadata unavailable; identified by runtime SHA-256", activated.runtimeSha256);
    } catch (error) {
      let rollback = "No previous managed model was available to restore.";
      try {
        if (previous?.running && previous.health === "healthy" && previous.activeModel) {
          if (previous.activeModel.toLowerCase() === name.toLowerCase()) {
            rollback = `Activation failed for ${name}: actual inference verification did not complete successfully. The previously active matching model was left running; rollback was not needed.`;
          } else {
            await runKoboldCppManager("Activate", previous.activeModel);
            rollback = "The previously active model was reactivated after inference verification failed.";
          }
        } else {
          await runKoboldCppManager("Stop");
          rollback = "The unverified model was stopped after inference verification failed.";
        }
      } catch (rollbackError) {
        rollback = `Rollback attempt failed: ${rollbackError instanceof Error ? rollbackError.message.slice(0, 240) : "unknown error"}`;
      }
      throw new Error(`${error instanceof Error ? error.message : "Actual inference verification failed."} ${rollback}`);
    }
    const preferences = store.updatePreferences(ownerId, { selectedModelId: model.modelId });
    return { modelId: model.modelId, modelName: name, managerOutput: output.slice(-2_000), preferences, compatibility: "compatible" as const, runtimeVersion: activated.runtimeVersion, runtimeBinarySha256: activated.runtimeSha256 };
  });
}

export async function runLocalAiBenchmarkForModel(ownerId: number, modelId: string) {
  return withLocalAiOperation("benchmark", async () => {
    const store = await ensureStore();
    if (!store || !ENV.koboldCppBaseUrl) throw new Error("The managed model directory and loopback KoboldCpp endpoint must be configured.");
    if (process.platform !== "win32") throw new Error("Verified model benchmarking is currently available only through the Windows manager.");
    fixedWindowsModelsDirectory();
    const model = store.getModel(ownerId, modelId);
    if (!model) throw new Error("The selected model does not belong to this owner.");
    if (model.compatibilityStatus !== "compatible") throw new Error("Run explicit activation and actual inference verification before benchmarking this model.");
    if (!(await store.verifyRegisteredModelFile(ownerId, modelId))) throw new Error("The registered GGUF file identity changed; benchmark execution was not started.");
    const recorder = await createLocalAiBenchmarkRecorder(ENV.koboldCppModelsDirectory);
    const result = await recorder.executeAndRecord(ownerId, modelId, async registered => {
      const before = await requireManagedModelIdentity(registered);
      const benchmark = await runLocalAiBenchmark({ baseUrl: ENV.koboldCppBaseUrl, configuredModelId: registered.modelId, maxOutputTokensPerRequest: 64, perRequestTimeoutMs: 120_000, totalTimeoutMs: 600_000 });
      const after = await requireManagedModelIdentity(registered);
      if (before.runtimeSha256 !== after.runtimeSha256 || before.activeModel?.toLowerCase() !== after.activeModel?.toLowerCase()) {
        throw new Error("KoboldCpp runtime or active model changed while benchmarking; no evidence was recorded.");
      }
      const allExpectedPassed = benchmark.status === "completed" && benchmark.tasks.length === 10 && benchmark.tasks.every(task => task.status === "passed" && task.requestStatus === "completed" && task.checkIds.length > 0 && task.checkIds.length === task.passedCheckIds.length);
      const startedAt = Date.parse(benchmark.startedAt);
      const completedAt = Date.parse(benchmark.completedAt);
      if (!Number.isFinite(startedAt) || !Number.isFinite(completedAt) || completedAt < startedAt) throw new Error("Benchmark runner returned invalid timestamps; no evidence was recorded.");
      const cpu = os.cpus();
      const status = allExpectedPassed ? "SUCCESS" as const : benchmark.status === "aborted" || benchmark.status === "timed_out" ? "CANCELLED" as const : "FAILED" as const;
      return {
        modelId: registered.modelId,
        modelFileSha256: registered.fileSha256,
        status,
        measurementSource: benchmark.measurementSource,
        endpointOrigin: benchmark.configuration.endpointOrigin,
        evidence: {
          requiredTaskIds: benchmark.configuration.taskIds,
          tasks: benchmark.tasks.map(task => ({ taskId: task.taskId, status: task.status, requestStatus: task.requestStatus, reason: task.reason, rawOutputSha256: task.rawOutputSha256, diagnostic: task.diagnostic, checkIds: task.checkIds, passedCheckIds: task.passedCheckIds })),
          configuredModelId: benchmark.configuration.configuredModelId,
          runtimeModelId: benchmark.runtime.runtimeModelId,
          runtimeSha256: after.runtimeSha256,
          activeModel: after.activeModel,
        },
        runtimeVersion: after.runtimeVersion ?? "Version metadata unavailable; identified by runtime SHA-256",
        runtimeBinarySha256: after.runtimeSha256,
        hardware: { platform: process.platform, architecture: os.arch(), cpuModel: cpu[0]?.model ?? null, logicalCpuCount: cpu.length, totalRamBytes: os.totalmem(), resourceScope: "Ryze host OS; not KoboldCpp process metrics" },
        config: { runner: benchmark.configuration, runtime: benchmark.runtime, resources: benchmark.resources, reliability: benchmark.reliability, limitations: benchmark.limitations },
        metrics: {
          qualityScore: benchmark.metrics.qualityScore,
          firstTokenLatencyMs: benchmark.metrics.firstNonEmptyStreamedContentLatencyMs,
          tokensPerSecond: benchmark.metrics.completionTokensPerSecond,
          peakRamMb: null,
          cpuUtilizationPercent: null,
          reliabilityScore: benchmark.reliability.taskSuccessRate,
          startupDurationMs: null,
        },
        taskResults: benchmark.tasks,
        overallScore: null,
        failureCategory: allExpectedPassed ? null : benchmark.reliability.failureClasses[0] ?? (benchmark.status === "completed" ? "quality_check_failed" : benchmark.status),
        startedAt,
        completedAt,
      };
    });
    return result;
  });
}

export async function stopLocalAiModel() {
  return withLocalAiOperation("runtime shutdown", async () => {
    requireLocalMode();
    if (process.platform !== "win32") throw new Error("KoboldCpp process stop is available only on Windows through the identity-checked manager.");
    const output = await runKoboldCppManager("Stop");
    const catalog = await koboldCatalog();
    if (catalog.status === "connected") throw new Error("The manager returned, but the KoboldCpp API is still responding; shutdown is not verified.");
    return { stopped: true, output: output.slice(-2_000), health: catalog.status };
  });
}

export async function runHybridInferenceTest(ownerId: number, prompt: string) {
  return withLocalAiOperation("hybrid inference test", async () => {
    requireLocalMode();
    const requestDigestInput = `You are Ryze's bounded local-AI text test. Answer the owner's prompt in plain text. Do not claim to perform actions.\n\n${prompt}`;
    const eventStore = await createLocalAiRouteEventStore();
    try {
      const input = {
        system: "You are a text-only assistant for an owner-requested inference test. Reply concisely, do not execute tools, and do not claim actions were performed.",
        user: prompt,
        maxOutputChars: 8_000,
      };
      const preferences = (await ensureStore())?.getPreferences(ownerId);
      const mode = preferences?.providerMode ?? "AUTO";
      let result: HybridInferenceResult;
      if (mode === "AUTO") {
        result = await createHybridInferenceRouter().complete(input);
      } else {
        const providerId = mode === "KOBOLDCPP" ? "koboldcpp" : "freellmapi";
        const provider = createModelProvider({ ...modelProviderSettingsFromEnvironment(), selected: providerId });
        const health = await provider.health();
        if (health !== "connected") throw new Error(`The selected ${providerId} provider is ${health}.`);
        const text = await provider.completeStructured(input);
        result = { text, providerId, fallbackFrom: null, fallbackReason: null };
      }
      const event = eventStore.recordSuccess(ownerId, requestDigestInput, result);
      return { ...result, routeEvent: event };
    } catch (error) {
      eventStore.recordFailure(ownerId, requestDigestInput, error);
      throw error;
    }
  });
}

/**
 * Direct dashboard conversation for KoboldCpp-only mode. This is deliberately
 * text-only: KoboldCpp is not passed through the OpenCode planner and is not
 * represented as a tool-calling or agent-execution provider.
 */
export async function runKoboldCppConversation(ownerId: number, task: { id: string; prompt: string }) {
  return withLocalAiOperation("KoboldCpp conversation", async () => {
    requireLocalMode();
    const store = await ensureStore();
    if (store?.getPreferences(ownerId).providerMode !== "KOBOLDCPP") return null;
    const provider = createModelProvider({ ...modelProviderSettingsFromEnvironment(), selected: "koboldcpp" });
    const health = await provider.health();
    if (health !== "connected") throw new Error(`The selected KoboldCpp provider is ${health}.`);
    const text = await provider.completeStructured({
      system: "You are Ryze's local text assistant. Answer the owner's message concisely. Do not execute tools, claim external actions, or pretend to be OpenCode.",
      user: task.prompt,
      maxOutputChars: 8_000,
    });
    await addTaskLog(ownerId, task.id, "system", "info", "KoboldCpp-only mode handled this conversation directly; OpenCode and planner execution were not invoked.");
    await addTaskLog(ownerId, task.id, "nerd", "success", `[KoboldCpp response] ${text.slice(0, 8_000)}`);
    await updateTask(ownerId, task.id, { status: "COMPLETED", summary: text, completedSteps: 1, totalSteps: 1, completedAt: new Date() });
    return { success: true as const, summary: text, provider: "koboldcpp" as const };
  });
}

export function routeEventRequestDigest(system: string, user: string) {
  return createHash("sha256").update(`${system}\n\n${user}`, "utf8").digest("hex");
}
