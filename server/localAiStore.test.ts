import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  LocalAiBenchmarkRecorder,
  LocalAiStore,
  LOCAL_AI_BENCHMARK_HISTORY_LIMIT,
  LOCAL_AI_MODEL_REGISTRY_LIMIT,
  type LocalAiBenchmarkExecutor,
  type LocalAiBenchmarkRunnerOutput,
} from "./localAiStore";

const tempRoot = mkdtempSync(path.join(os.tmpdir(), "ryze-local-ai-store-test-"));
const managedModels = path.join(tempRoot, "managed-models");
const externalModels = path.join(tempRoot, "outside");
mkdirSync(managedModels, { recursive: true });
mkdirSync(externalModels, { recursive: true });
const migrationSql = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0035_local_ai_registry_and_benchmarks.sql"), "utf8")
  .replace(/^--> statement-breakpoint\s*$/gm, "");
const providerModeMigrationSql = readFileSync(path.resolve(process.cwd(), "drizzle/sqlite/0039_local_ai_provider_mode.sql"), "utf8");
const sqlite = new Database(":memory:");
sqlite.pragma("foreign_keys = ON");
sqlite.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, openId TEXT NOT NULL UNIQUE);");
sqlite.prepare("INSERT INTO users(id, openId) VALUES (?, ?), (?, ?)").run(1, "test-owner-one", 2, "test-owner-two");
sqlite.exec(migrationSql);
sqlite.exec(providerModeMigrationSql);
const store = new LocalAiStore(sqlite, managedModels);
const recorder = new LocalAiBenchmarkRecorder(sqlite, managedModels);
let sequence = 0;

function modelFile(name = "test-model.gguf", body = "synthetic gguf payload") {
  const filePath = path.join(managedModels, name);
  writeFileSync(filePath, Buffer.concat([Buffer.from("GGUF"), Buffer.from(body)]));
  return filePath;
}

const benchmarkTaskIds = ["instruction_following", "english_comprehension", "malay_comprehension", "summarisation", "json", "basic_reasoning", "coding_assistance", "error_explanation", "response_consistency", "context_retention"];
const requiredChecks: Record<string, string[]> = {
  instruction_following: ["exact_required_code"], english_comprehension: ["expected_answer_three"], malay_comprehension: ["expected_answer_dua"],
  summarisation: ["mentions_garden", "mentions_bees", "mentions_watering"], json: ["valid_json", "exact_keys", "expected_values"],
  basic_reasoning: ["expected_sum_15"], coding_assistance: ["defines_square", "returns_n_times_n"],
  error_explanation: ["explains_none_attribute", "mentions_missing_value_cause"], response_consistency: ["both_replies_match_code", "replies_identical"],
  context_retention: ["recalls_silver", "recalls_number_12"],
};

function completeEvidence(modelId = "", runtimeSha256: string | null = null, overrides: Record<string, unknown> = {}) {
  const tasks = benchmarkTaskIds.map(taskId => ({ taskId, requestStatus: "completed", status: "passed", checkIds: [...requiredChecks[taskId]!], passedCheckIds: [...requiredChecks[taskId]!] }));
  return { requiredTaskIds: [...benchmarkTaskIds], tasks, configuredModelId: modelId, runtimeModelId: "koboldcpp", runtimeSha256, activeModel: "fixture.gguf", ...overrides };
}

async function registerDefault(ownerId = 1) {
  sequence += 1;
  return store.registerModel(ownerId, {
    modelPath: modelFile(`model-${sequence}.gguf`),
    displayName: `Synthetic model ${sequence}`,
    modelFamily: "test-family",
    parameterCount: 1000000,
    quantization: "Q4_K_M",
    contextCapacity: 2048,
    knownLimitations: ["Synthetic fixture; no model execution."],
  });
}

function runnerOutput(modelId: string, modelFileSha256: string, overrides: Partial<LocalAiBenchmarkRunnerOutput> = {}): LocalAiBenchmarkRunnerOutput {
  const evidence = completeEvidence(modelId);
  return {
    modelId,
    modelFileSha256,
    status: "SUCCESS",
    measurementSource: "loopback_http_runtime",
    endpointOrigin: "http://127.0.0.1:5001",
    evidence,
    runtimeVersion: "test-runtime-1.0",
    runtimeBinarySha256: null,
    hardware: { cpu: "test-cpu", ramMb: 8192 },
    config: { threads: 2, context: 2048 },
    metrics: { checksPassed: 20, checksTotal: 20, tokensPerSecond: 12.5 },
    taskResults: evidence.tasks,
    overallScore: null,
    failureCategory: null,
    startedAt: 1_700_000_000_000 + sequence,
    completedAt: 1_700_000_000_100 + sequence,
    ...overrides,
  };
}

beforeEach(() => {
  sqlite.exec("DELETE FROM ryze_local_ai_benchmark_runs; DELETE FROM ryze_local_ai_preferences; DELETE FROM ryze_local_ai_models;");
  for (const name of ["test-model.gguf", "renamed-model.gguf", ...Array.from({ length: sequence + 3 }, (_, i) => `model-${i + 1}.gguf`)]) {
    rmSync(path.join(managedModels, name), { force: true });
  }
});

afterAll(() => {
  sqlite.close();
  rmSync(tempRoot, { recursive: true, force: true });
});

describe("owner-scoped local AI registry and preferences", () => {
  it("derives hash and byte size from the managed file and deduplicates discovery by owner and disk hash", async () => {
    const fileContents = Buffer.concat([Buffer.from("GGUF"), Buffer.from("not executed; synthetic fixture bytes")]);
    const filePath = modelFile("identity.gguf", fileContents.subarray(4));
    const registered = await store.registerModel(1, { modelPath: filePath, displayName: "  Fixture  " });
    expect(registered).toMatchObject({
      displayName: "Fixture",
      sizeBytes: fileContents.byteLength,
      fileSha256: createHash("sha256").update(fileContents).digest("hex"),
      compatibilityStatus: "unverified",
      format: "GGUF",
    });
    const duplicate = await store.registerModel(1, { modelPath: filePath, displayName: "Renamed fixture" });
    expect(duplicate.modelId).toBe(registered.modelId);
    expect(duplicate.displayName).toBe("Renamed fixture");
    expect(store.getModel(2, registered.modelId)).toBeNull();
    expect(store.listModels(2)).toEqual([]);
    expect(store.listModels(1)).toHaveLength(1);
  });

  it("renames and deletes managed models without crossing owner or active-model boundaries", async () => {
    const model = await registerDefault(1);
    const originalBytes = readFileSync(model.modelPath);
    const renamed = await store.renameModel(1, model.modelId, "renamed-model.gguf");
    expect(renamed.modelPath).toBe(path.join(managedModels, "renamed-model.gguf"));
    expect(readFileSync(renamed.modelPath)).toEqual(originalBytes);
    await expect(store.renameModel(1, model.modelId, "renamed-model.gguf")).resolves.toMatchObject({ modelId: model.modelId });
    await expect(store.renameModel(1, model.modelId, "bad-name.txt")).rejects.toThrow(/single \.gguf filename/);
    store.updatePreferences(1, { selectedModelId: model.modelId });
    await expect(store.deleteModel(1, model.modelId)).rejects.toThrow(/active model cannot be deleted/);
    store.updatePreferences(1, { selectedModelId: null });
    await expect(store.deleteModel(2, model.modelId)).rejects.toThrow(/does not belong to this owner/);
    await expect(store.deleteModel(1, model.modelId)).resolves.toEqual({ modelId: model.modelId, filename: "renamed-model.gguf" });
    expect(store.getModel(1, model.modelId)).toBeNull();
    expect(() => readFileSync(path.join(managedModels, "renamed-model.gguf"))).toThrow();
  });

  it("rejects paths outside the configured directory, non-GGUF files, symlinks, and forged identity fields", async () => {
    const outside = path.join(externalModels, "outside.gguf");
    writeFileSync(outside, "outside fixture");
    const insideTxt = path.join(managedModels, "not-a-model.txt");
    writeFileSync(insideTxt, "not gguf");
    const linked = path.join(managedModels, "linked.gguf");
    const { symlinkSync } = await import("node:fs");
    symlinkSync(path.join(managedModels, "test-model.gguf"), linked);
    writeFileSync(path.join(managedModels, "test-model.gguf"), Buffer.concat([Buffer.from("GGUF"), Buffer.from("symlink target")]));
    await expect(store.registerModel(1, { modelPath: outside, displayName: "Escape" })).rejects.toThrow(/inside the configured managed model directory/);
    await expect(store.registerModel(1, { modelPath: insideTxt, displayName: "Wrong extension" })).rejects.toThrow(/\.gguf/);
    await expect(store.registerModel(1, { modelPath: linked, displayName: "Symlink" })).rejects.toThrow(/regular, non-symlink/);
    await expect(store.registerModel(1, { modelPath: outside, displayName: "Forged", fileSha256: "a".repeat(64), sizeBytes: 999 } as never)).rejects.toThrow(/inside the configured managed model directory|unsupported field/);
    expect(store.listModels(1)).toEqual([]);
  });

  it("validates owner identifiers and keeps preference rows isolated", async () => {
    const model = await registerDefault(1);
    expect(() => store.getPreferences(0)).toThrow(/positive safe integer/);
    expect(() => store.listModels(1.5)).toThrow(/positive safe integer/);
    expect(store.getPreferences(2)).toMatchObject({ ownerId: 2, selectionProfile: "BALANCE", selectedModelId: null });
    expect(store.updatePreferences(1, {
      selectionProfile: "FAST",
      selectedModelId: model.modelId,
      automaticSwitchingEnabled: true,
      fastMinimumQualityScore: 80,
      fastMinimumReliabilityScore: 0.9,
      maxPeakRamMb: 4096,
      maxCpuUtilizationPercent: 90,
      scoringWeights: { quality: 0.4, speed: 0.2, ramEfficiency: 0.2, reliability: 0.15, startup: 0.05 },
    })).toMatchObject({ ownerId: 1, selectionProfile: "FAST", selectedModelId: model.modelId, automaticSwitchingEnabled: true });
    expect(store.getPreferences(2)).toMatchObject({ selectionProfile: "BALANCE", selectedModelId: null, automaticSwitchingEnabled: false });
    await expect(Promise.resolve().then(() => store.updatePreferences(1, { selectionProfile: "UNSAFE" as never }))).rejects.toThrow(/safe profile/);
    expect(() => store.updatePreferences(1, { selectedModelId: model.modelId })).not.toThrow();
    expect(() => store.updatePreferences(2, { selectedModelId: model.modelId })).toThrow(/does not belong to this owner/);
    store.updatePreferences(2, { selectionProfile: "FAST" });
    expect(() => sqlite.prepare("UPDATE ryze_local_ai_preferences SET selectedModelId = ? WHERE ownerId = ?").run(model.modelId, 2)).toThrow(/FOREIGN KEY constraint failed/);
    expect(() => store.updatePreferences(1, { scoringWeights: { quality: 2, speed: 0, ramEfficiency: 0, reliability: 0, startup: 0 } })).toThrow(/between 0 and 1/);
    expect(() => store.updatePreferences(1, { automaticSwitchingEnabled: "true" as never })).toThrow(/boolean/);
    expect(() => store.updatePreferences(1, { arbitraryJson: { execute: "never" } } as never)).toThrow(/unsupported field/);
  });

  it("does not infer compatibility from a GGUF header and records actual inference runtime identity explicitly", async () => {
    const model = await registerDefault(1);
    expect(await store.verifyRegisteredModelFile(1, model.modelId)).toBe(true);
    expect(store.getModel(1, model.modelId)).toMatchObject({ compatibilityStatus: "unverified", lastCompatibilityRuntimeVersion: null });
    await expect(store.recordCompatibilityAfterInference(1, model.modelId, "runtime-1", "bad-hash")).rejects.toThrow(/lowercase SHA-256/);
    await expect(store.recordCompatibilityAfterInference(1, model.modelId, "  ", null)).rejects.toThrow(/printable characters/);
    const compatible = await store.recordCompatibilityAfterInference(1, model.modelId, "runtime-1.2", null);
    expect(compatible).toMatchObject({
      compatibilityStatus: "compatible",
      lastCompatibilityRuntimeVersion: "runtime-1.2",
      lastCompatibilityRuntimeBinarySha256: null,
    });
    expect(compatible.lastCompatibilityCheckedAt).toEqual(expect.any(Number));
  });

  it("rejects wrong GGUF magic on registration and re-verification without making the model compatible", async () => {
    const badPath = path.join(managedModels, "bad-magic.gguf");
    writeFileSync(badPath, Buffer.from("NOPE synthetic bytes"));
    await expect(store.registerModel(1, { modelPath: badPath, displayName: "Wrong magic" })).rejects.toThrow(/GGUF magic header/);
    const model = await registerDefault(1);
    await store.recordCompatibilityAfterInference(1, model.modelId, "runtime-1", null);
    writeFileSync(model.modelPath, Buffer.from("NOPE changed header and payload"));
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256))).rejects.toThrow(/GGUF magic header/);
    expect(await store.verifyRegisteredModelFile(1, model.modelId)).toBe(false);
    await expect(store.recordCompatibilityAfterInference(1, model.modelId, "runtime-1", null)).rejects.toThrow(/GGUF magic header/);
    expect(store.getModel(1, model.modelId)).toMatchObject({ compatibilityStatus: "unverified", lastCompatibilityRuntimeVersion: null });
    expect(store.listBenchmarkRuns(1)).toEqual([]);
  });

  it("bounds the per-owner model registry", async () => {
    for (let i = 0; i < LOCAL_AI_MODEL_REGISTRY_LIMIT; i++) {
      const file = modelFile(`bounded-${i}.gguf`, `distinct bytes ${i}`);
      await store.registerModel(1, { modelPath: file, displayName: `Model ${i}` });
    }
    const overflow = modelFile("bounded-overflow.gguf", "distinct overflow bytes");
    await expect(store.registerModel(1, { modelPath: overflow, displayName: "Overflow" })).rejects.toThrow(/at most 100 models/);
    expect(store.listModels(1)).toHaveLength(LOCAL_AI_MODEL_REGISTRY_LIMIT);
    expect(store.listModels(2)).toEqual([]);
  });
});

describe("runner-only benchmark persistence", () => {
  it("records only matching registered model and current on-disk identities; read methods remain owner-scoped", async () => {
    const model = await registerDefault(1);
    const output = runnerOutput(model.modelId, model.fileSha256);
    const result = await recorder.executeAndRecord(1, model.modelId, async registered => {
      expect(registered).toMatchObject({ modelId: model.modelId, fileSha256: model.fileSha256, modelPath: model.modelPath });
      return output;
    });
    expect(result).toMatchObject({ modelId: model.modelId, ownerId: 1, verified: true, status: "SUCCESS", modelFileSha256: model.fileSha256, overallScore: 100, runtimeBinarySha256: null });
    expect(store.listBenchmarkRuns(2)).toEqual([]);
    expect(store.listBenchmarkRuns(1)).toHaveLength(1);
    expect(store.listBenchmarkRuns(1, { modelId: "another-model" })).toEqual([]);
  });

  it("rejects forged/mismatched runner identity and never trusts supplied verified/path/hash fields", async () => {
    const model = await registerDefault(1);
    const wrongHash = "f".repeat(64);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, wrongHash))).rejects.toThrow(/identity does not match/);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput("other-model", model.fileSha256))).rejects.toThrow(/identity does not match/);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => ({ ...runnerOutput(model.modelId, model.fileSha256), verified: true } as never))).rejects.toThrow(/unsupported field/);
    await expect(recorder.executeAndRecord(2, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256))).rejects.toThrow(/not found for this owner/);
    expect(store.listBenchmarkRuns(1)).toEqual([]);
  });

  it("detects a modified registered file, demotes its compatibility state, and rejects benchmark evidence", async () => {
    const model = await registerDefault(1);
    expect(await store.verifyRegisteredModelFile(1, model.modelId)).toBe(true);
    writeFileSync(model.modelPath, Buffer.concat([Buffer.from("GGUF"), Buffer.from("changed after registration")]));
    expect(await store.verifyRegisteredModelFile(1, model.modelId)).toBe(false);
    expect(store.getModel(1, model.modelId)?.compatibilityStatus).toBe("unverified");
    let executorCalled = false;
    await expect(recorder.executeAndRecord(1, model.modelId, async () => {
      executorCalled = true;
      return runnerOutput(model.modelId, model.fileSha256);
    })).rejects.toThrow(/identity changed/);
    expect(executorCalled).toBe(false);
    expect(store.listBenchmarkRuns(1)).toEqual([]);
  });

  it("defensively validates runner metadata and metrics instead of storing unsafe or oversized JSON", async () => {
    const model = await registerDefault(1);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { metrics: { speed: Number.NaN } }))).rejects.toThrow(/non-finite/);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { runtimeVersion: "  " }))).rejects.toThrow(/printable characters/);
    expect(store.listBenchmarkRuns(1)).toEqual([]);
  });

  it("prunes benchmark history deterministically to the newest 100 per owner", async () => {
    const model = await registerDefault(1);
    const base = 1_700_000_000_000;
    for (let i = 0; i < LOCAL_AI_BENCHMARK_HISTORY_LIMIT + 2; i++) {
      const startedAt = base + i;
      await recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { startedAt, completedAt: startedAt + 1 }));
    }
    const runs = store.listBenchmarkRuns(1, { limit: 500 });
    expect(runs).toHaveLength(LOCAL_AI_BENCHMARK_HISTORY_LIMIT);
    expect(runs[0]?.startedAt).toBe(base + LOCAL_AI_BENCHMARK_HISTORY_LIMIT + 1);
    expect(runs.at(-1)?.startedAt).toBe(base + 2);
    expect(store.listBenchmarkRuns(2)).toEqual([]);
    expect((sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_local_ai_benchmark_runs WHERE ownerId = ?").get(1) as { count: number }).count).toBe(LOCAL_AI_BENCHMARK_HISTORY_LIMIT);
  });

  it("validates benchmark result timestamps, hash shape, and JSON object limits", async () => {
    const model = await registerDefault(1);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, "A".repeat(64)))).rejects.toThrow(/lowercase SHA-256/);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { completedAt: 1 }))).rejects.toThrow(/precede its start/);
    let tooDeep: unknown = 1;
    for (let depth = 0; depth < 10; depth++) tooDeep = { nested: tooDeep };
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { config: tooDeep }))).rejects.toThrow(/nesting depth/);
    expect(store.listBenchmarkRuns(1)).toEqual([]);
  });
  it("rejects unsafe evidence while retaining failed benchmark diagnostics as unverified history", async () => {
    const model = await registerDefault(1);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { measurementSource: "test_only_injected_transport" })))
      .rejects.toThrow(/Test-only injected transport/);
    const incompleteEvidence = completeEvidence(model.modelId, null, { requiredTaskIds: benchmarkTaskIds.slice(0, 9) });
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { evidence: incompleteEvidence } as never)))
      .rejects.toThrow(/ten standard task IDs exactly once/);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { status: "FAILED" })))
      .resolves.toMatchObject({ status: "FAILED", verified: false, overallScore: null });
    const failedCheckEvidence = completeEvidence(model.modelId);
    (failedCheckEvidence.tasks[0] as { passedCheckIds: string[] }).passedCheckIds = [];
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { evidence: failedCheckEvidence } as never)))
      .rejects.toThrow(/every required objective check/);
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256, { endpointOrigin: "https://example.com" })))
      .rejects.toThrow(/loopback HTTP origin/);
    expect(store.listBenchmarkRuns(1)).toHaveLength(1);
    expect(store.listBenchmarkRuns(1)[0]).toMatchObject({ status: "FAILED", verified: false });
    expect(store.getModel(1, model.modelId)).toMatchObject({ compatibilityStatus: "unverified", lastCompatibilityRuntimeVersion: null });
  });

  it("does not verify or record compatibility when a file is replaced with another valid GGUF", async () => {
    const model = await registerDefault(1);
    writeFileSync(model.modelPath, Buffer.concat([Buffer.from("GGUF"), Buffer.from("different valid GGUF fixture")]));
    await expect(recorder.executeAndRecord(1, model.modelId, async () => runnerOutput(model.modelId, model.fileSha256))).rejects.toThrow(/identity changed/);
    await expect(store.recordCompatibilityAfterInference(1, model.modelId, "runtime-1", null)).rejects.toThrow(/identity changed/);
    expect(store.getModel(1, model.modelId)).toMatchObject({ compatibilityStatus: "unverified", lastCompatibilityRuntimeVersion: null });
    expect(store.listBenchmarkRuns(1)).toEqual([]);
  });

});
