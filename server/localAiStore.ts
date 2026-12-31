import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { createReadStream, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { rename as renameFile, unlink as unlinkFile } from "node:fs/promises";
import path from "node:path";
import type Database from "better-sqlite3";
import { getSqliteDatabase } from "./db";

/** Benchmark history is append-only and deterministically trimmed to the newest 100 rows per owner. */
export const LOCAL_AI_BENCHMARK_HISTORY_LIMIT = 100;
/** New model identities are rejected once an owner has 100 registered models. */
export const LOCAL_AI_MODEL_REGISTRY_LIMIT = 100;

export type LocalAiCompatibilityStatus = "unverified" | "compatible" | "incompatible";
export type LocalAiSelectionProfile = "BALANCE" | "PERFORMANCE" | "FAST";
export type LocalAiProviderMode = "AUTO" | "FREELLMAPI" | "KOBOLDCPP";

export interface LocalAiModel {
  modelId: string;
  ownerId: number;
  displayName: string;
  modelFamily: string | null;
  parameterCount: number | null;
  quantization: string | null;
  sizeBytes: number;
  contextCapacity: number | null;
  format: "GGUF";
  modelPath: string;
  fileSha256: string;
  compatibilityStatus: LocalAiCompatibilityStatus;
  lastCompatibilityRuntimeVersion: string | null;
  lastCompatibilityRuntimeBinarySha256: string | null;
  lastCompatibilityCheckedAt: number | null;
  knownLimitations: string[];
  createdAt: number;
  updatedAt: number;
}

export interface LocalAiBenchmarkRun {
  benchmarkId: string;
  modelId: string;
  ownerId: number;
  status: "RUNNING" | "SUCCESS" | "FAILED" | "CANCELLED";
  verified: boolean;
  modelFileSha256: string;
  runtimeVersion: string;
  runtimeBinarySha256: string | null;
  hardware: JsonValue;
  config: JsonValue;
  metrics: JsonValue | null;
  taskResults: JsonValue | null;
  overallScore: number | null;
  failureCategory: string | null;
  startedAt: number;
  completedAt: number | null;
  createdAt: number;
}

export interface LocalAiPreferences {
  ownerId: number;
  selectionProfile: LocalAiSelectionProfile;
  providerMode: LocalAiProviderMode;
  selectedModelId: string | null;
  automaticSwitchingEnabled: boolean;
  fastMinimumQualityScore: number | null;
  fastMinimumReliabilityScore: number | null;
  maxPeakRamMb: number | null;
  maxCpuUtilizationPercent: number | null;
  scoringWeights: { quality: number; speed: number; ramEfficiency: number; reliability: number; startup: number };
  updatedAt: number;
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface RegisterLocalAiModelInput {
  /** Absolute file path, accepted only when its real path is inside the configured managed model directory. */
  modelPath: string;
  displayName: string;
  modelFamily?: string | null;
  parameterCount?: number | null;
  quantization?: string | null;
  contextCapacity?: number | null;
  knownLimitations?: string[];
}

export type LocalAiPreferencesPatch = Partial<Pick<LocalAiPreferences,
  "selectionProfile" | "providerMode" | "selectedModelId" | "automaticSwitchingEnabled" |
  "fastMinimumQualityScore" | "fastMinimumReliabilityScore" |
  "maxPeakRamMb" | "maxCpuUtilizationPercent" | "scoringWeights"
>>;

export interface LocalAiReadStore {
  getModel(ownerId: number, modelId: string): LocalAiModel | null;
  listModels(ownerId: number, limit?: number): LocalAiModel[];
  listBenchmarkRuns(ownerId: number, options?: { modelId?: string; limit?: number }): LocalAiBenchmarkRun[];
  getPreferences(ownerId: number): LocalAiPreferences;
}

function requireOwnerId(ownerId: number): number {
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0) throw new Error("Owner ID must be a positive safe integer.");
  return ownerId;
}

function safeLimit(value: number | undefined, fallback: number, maximum: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("List limit must be a positive safe integer.");
  return Math.min(value, maximum);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const unexpected = Object.keys(value).filter(key => !allowed.includes(key));
  if (unexpected.length) throw new Error(`${label} contains unsupported field(s): ${unexpected.join(", ")}.`);
}

function normalizeText(value: unknown, label: string, maxLength: number, nullable = false): string | null {
  if ((value === null || value === undefined) && nullable) return null;
  if (typeof value !== "string") throw new Error(`${label} must be a string${nullable ? " or null" : ""}.`);
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength || /[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new Error(`${label} must contain 1–${maxLength} printable characters.`);
  }
  return normalized;
}

function nullableBoundedNumber(value: unknown, label: string, min: number, max: number, integer = false): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) {
    throw new Error(`${label} is outside its supported range.`);
  }
  return value;
}

function normalizeLimitations(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) throw new Error("Known limitations must be an array of at most 20 short strings.");
  return value.map((item, index) => normalizeText(item, `Known limitation ${index + 1}`, 240)!);
}

function normalizeJson(value: unknown, label: string, maxChars: number): JsonValue {
  const visit = (item: unknown, depth: number): JsonValue => {
    if (depth > 8) throw new Error(`${label} exceeds the maximum JSON nesting depth.`);
    if (item === null || typeof item === "boolean" || typeof item === "string") {
      if (typeof item === "string" && (item.length > 4096 || /[\u0000]/.test(item))) throw new Error(`${label} contains an invalid or oversized string.`);
      return item;
    }
    if (typeof item === "number") {
      if (!Number.isFinite(item)) throw new Error(`${label} contains a non-finite number.`);
      return item;
    }
    if (Array.isArray(item)) {
      if (item.length > 200) throw new Error(`${label} contains an oversized array.`);
      return item.map(child => visit(child, depth + 1));
    }
    if (isPlainRecord(item)) {
      const entries = Object.entries(item);
      if (entries.length > 100) throw new Error(`${label} contains too many object fields.`);
      const result: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
      for (const [key, child] of entries) {
        if (!key || key.length > 100 || /[\u0000-\u001f\u007f]/.test(key)) throw new Error(`${label} contains an invalid key.`);
        result[key] = visit(child, depth + 1);
      }
      return result;
    }
    throw new Error(`${label} must contain only plain JSON-compatible values.`);
  };
  const normalized = visit(value, 0);
  if (Buffer.byteLength(JSON.stringify(normalized), "utf8") > maxChars) throw new Error(`${label} exceeds the maximum serialized size.`);
  return normalized;
}

function parseJson(text: string): JsonValue {
  return JSON.parse(text) as JsonValue;
}

function mapModel(row: Record<string, unknown>): LocalAiModel {
  return {
    modelId: String(row.modelId), ownerId: Number(row.ownerId), displayName: String(row.displayName),
    modelFamily: row.modelFamily === null ? null : String(row.modelFamily),
    parameterCount: row.parameterCount === null ? null : Number(row.parameterCount),
    quantization: row.quantization === null ? null : String(row.quantization), sizeBytes: Number(row.sizeBytes),
    contextCapacity: row.contextCapacity === null ? null : Number(row.contextCapacity), format: "GGUF",
    modelPath: String(row.modelPath), fileSha256: String(row.fileSha256),
    compatibilityStatus: row.compatibilityStatus as LocalAiCompatibilityStatus,
    lastCompatibilityRuntimeVersion: row.lastCompatibilityRuntimeVersion === null ? null : String(row.lastCompatibilityRuntimeVersion),
    lastCompatibilityRuntimeBinarySha256: row.lastCompatibilityRuntimeBinarySha256 === null ? null : String(row.lastCompatibilityRuntimeBinarySha256),
    lastCompatibilityCheckedAt: row.lastCompatibilityCheckedAt === null ? null : Number(row.lastCompatibilityCheckedAt),
    knownLimitations: JSON.parse(String(row.knownLimitationsJson)) as string[],
    createdAt: Number(row.createdAt), updatedAt: Number(row.updatedAt),
  };
}

function mapBenchmark(row: Record<string, unknown>): LocalAiBenchmarkRun {
  return {
    benchmarkId: String(row.benchmarkId), modelId: String(row.modelId), ownerId: Number(row.ownerId),
    status: row.status as LocalAiBenchmarkRun["status"], verified: Number(row.verified) === 1,
    modelFileSha256: String(row.modelFileSha256), runtimeVersion: String(row.runtimeVersion),
    runtimeBinarySha256: row.runtimeBinarySha256 === null ? null : String(row.runtimeBinarySha256),
    hardware: parseJson(String(row.hardwareJson)), config: parseJson(String(row.configJson)),
    metrics: row.metricsJson === null ? null : parseJson(String(row.metricsJson)),
    taskResults: row.taskResultsJson === null ? null : parseJson(String(row.taskResultsJson)),
    overallScore: row.overallScore === null ? null : Number(row.overallScore),
    failureCategory: row.failureCategory === null ? null : String(row.failureCategory),
    startedAt: Number(row.startedAt), completedAt: row.completedAt === null ? null : Number(row.completedAt),
    createdAt: Number(row.createdAt),
  };
}

const DEFAULT_WEIGHTS = { quality: 0.35, speed: 0.25, ramEfficiency: 0.2, reliability: 0.15, startup: 0.05 } as const;
const PREFERENCE_DEFAULTS = {
  selectionProfile: "BALANCE" as LocalAiSelectionProfile,
  providerMode: "AUTO" as LocalAiProviderMode,
  selectedModelId: null as string | null,
  automaticSwitchingEnabled: false,
  fastMinimumQualityScore: null as number | null,
  fastMinimumReliabilityScore: null as number | null,
  maxPeakRamMb: null as number | null,
  maxCpuUtilizationPercent: null as number | null,
  scoringWeights: DEFAULT_WEIGHTS,
};

function mapPreferences(row: Record<string, unknown> | undefined, ownerId: number): LocalAiPreferences {
  if (!row) return { ownerId, ...PREFERENCE_DEFAULTS, scoringWeights: { ...DEFAULT_WEIGHTS }, updatedAt: Date.now() };
  return {
    ownerId: Number(row.ownerId), selectionProfile: row.selectionProfile as LocalAiSelectionProfile,
    providerMode: (row.providerMode ?? "AUTO") as LocalAiProviderMode,
    selectedModelId: row.selectedModelId === null ? null : String(row.selectedModelId),
    automaticSwitchingEnabled: Number(row.automaticSwitchingEnabled) === 1,
    fastMinimumQualityScore: row.fastMinimumQualityScore === null ? null : Number(row.fastMinimumQualityScore),
    fastMinimumReliabilityScore: row.fastMinimumReliabilityScore === null ? null : Number(row.fastMinimumReliabilityScore),
    maxPeakRamMb: row.maxPeakRamMb === null ? null : Number(row.maxPeakRamMb),
    maxCpuUtilizationPercent: row.maxCpuUtilizationPercent === null ? null : Number(row.maxCpuUtilizationPercent),
    scoringWeights: JSON.parse(String(row.scoringWeightsJson)) as LocalAiPreferences["scoringWeights"], updatedAt: Number(row.updatedAt),
  };
}

function resolveManagedDirectory(directory: string): string {
  if (typeof directory !== "string" || !path.isAbsolute(directory)) throw new Error("An absolute, explicitly configured managed model directory is required.");
  let resolved: string;
  try { resolved = realpathSync(directory); } catch { throw new Error("The configured managed model directory must already exist."); }
  if (!statSync(resolved).isDirectory()) throw new Error("The configured managed model path must be a directory.");
  return resolved;
}

function ensureWithinManagedDirectory(root: string, candidate: string): string {
  if (typeof candidate !== "string" || !path.isAbsolute(candidate)) throw new Error("Model path must be absolute.");
  let actual: string;
  try { actual = realpathSync(candidate); } catch { throw new Error("Model file does not exist or cannot be resolved."); }
  const relative = path.relative(root, actual);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    if (!relative) throw new Error("The managed directory itself is not a model file.");
    throw new Error("Model path must resolve inside the configured managed model directory.");
  }
  if (path.extname(actual).toLowerCase() !== ".gguf") throw new Error("Only .gguf model files can be registered.");
  const lstat = lstatSync(candidate);
  if (lstat.isSymbolicLink() || !lstat.isFile()) throw new Error("Model path must be a regular, non-symlink file.");
  return actual;
}

async function identityFromDisk(root: string, candidate: string): Promise<{ modelPath: string; fileSha256: string; sizeBytes: number }> {
  const modelPath = ensureWithinManagedDirectory(root, candidate);
  const noFollow = typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0;
  const fd = openSync(modelPath, constants.O_RDONLY | noFollow);
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || before.size <= 0) throw new Error("Model path must be a non-empty regular file.");
    const header = Buffer.alloc(4);
    const headerBytes = readSync(fd, header, 0, header.length, 0);
    if (headerBytes !== 4 || header.toString("ascii") !== "GGUF") throw new Error("Model file does not have the required GGUF magic header.");
    const hash = createHash("sha256");
    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(modelPath, { fd, autoClose: false });
      stream.on("data", chunk => hash.update(chunk));
      stream.once("error", reject);
      stream.once("end", resolve);
    });
    const after = fstatSync(fd);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) {
      throw new Error("Model file changed while its disk identity was being calculated.");
    }
    return { modelPath, fileSha256: hash.digest("hex"), sizeBytes: after.size };
  } finally {
    // createReadStream uses the verified descriptor but does not own its lifetime.
    const fs = await import("node:fs");
    fs.closeSync(fd);
  }
}

function validateId(value: string, label: string): string {
  const normalized = normalizeText(value, label, 160)!;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(normalized)) throw new Error(`${label} has unsupported characters.`);
  return normalized;
}

export class LocalAiStore implements LocalAiReadStore {
  private readonly root: string;

  /** Pass the already initialized Ryze SQLite handle; tests may inject an in-memory handle. */
  constructor(private readonly sqlite: Database.Database, managedModelDirectory: string) {
    this.root = resolveManagedDirectory(managedModelDirectory);
  }

  async registerModel(ownerIdInput: number, input: RegisterLocalAiModelInput): Promise<LocalAiModel> {
    const ownerId = requireOwnerId(ownerIdInput);
    if (!isPlainRecord(input)) throw new Error("Model registration must be a plain object.");
    onlyKeys(input as unknown as Record<string, unknown>, ["modelPath", "displayName", "modelFamily", "parameterCount", "quantization", "contextCapacity", "knownLimitations"], "Model registration");
    const displayName = normalizeText(input.displayName, "Display name", 120)!;
    const modelFamily = normalizeText(input.modelFamily, "Model family", 80, true);
    const parameterCount = nullableBoundedNumber(input.parameterCount, "Parameter count", 1, Number.MAX_SAFE_INTEGER, true);
    const quantization = normalizeText(input.quantization, "Quantization", 40, true);
    const contextCapacity = nullableBoundedNumber(input.contextCapacity, "Context capacity", 1, 524288, true);
    const knownLimitationsJson = JSON.stringify(normalizeLimitations(input.knownLimitations));
    const identity = await identityFromDisk(this.root, input.modelPath);
    const now = Date.now();
    const existing = this.sqlite.prepare("SELECT * FROM ryze_local_ai_models WHERE ownerId = ? AND fileSha256 = ? LIMIT 1").get(ownerId, identity.fileSha256) as Record<string, unknown> | undefined;
    if (existing) {
      this.sqlite.prepare(`UPDATE ryze_local_ai_models SET displayName = ?, modelFamily = ?, parameterCount = ?, quantization = ?, sizeBytes = ?, contextCapacity = ?, modelPath = ?, compatibilityStatus = 'unverified', lastCompatibilityRuntimeVersion = NULL, lastCompatibilityRuntimeBinarySha256 = NULL, lastCompatibilityCheckedAt = NULL, knownLimitationsJson = ?, updatedAt = ? WHERE modelId = ? AND ownerId = ?`)
        .run(displayName, modelFamily, parameterCount, quantization, identity.sizeBytes, contextCapacity, identity.modelPath, knownLimitationsJson, now, existing.modelId, ownerId);
      return this.getModel(ownerId, String(existing.modelId))!;
    }
    const count = this.sqlite.prepare("SELECT COUNT(*) AS count FROM ryze_local_ai_models WHERE ownerId = ?").get(ownerId) as { count: number };
    if (count.count >= LOCAL_AI_MODEL_REGISTRY_LIMIT) throw new Error(`An owner may register at most ${LOCAL_AI_MODEL_REGISTRY_LIMIT} models.`);
    const modelId = `localai_${createHash("sha256").update(`${ownerId}:${identity.fileSha256}`).digest("hex").slice(0, 32)}`;
    this.sqlite.prepare(`INSERT INTO ryze_local_ai_models (modelId, ownerId, displayName, modelFamily, parameterCount, quantization, sizeBytes, contextCapacity, format, modelPath, fileSha256, compatibilityStatus, knownLimitationsJson, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'GGUF', ?, ?, 'unverified', ?, ?, ?)`)
      .run(modelId, ownerId, displayName, modelFamily, parameterCount, quantization, identity.sizeBytes, contextCapacity, identity.modelPath, identity.fileSha256, knownLimitationsJson, now, now);
    return this.getModel(ownerId, modelId)!;
  }

  async renameModel(ownerIdInput: number, modelIdInput: string, filenameInput: string): Promise<LocalAiModel> {
    const ownerId = requireOwnerId(ownerIdInput);
    const modelId = validateId(modelIdInput, "Model ID");
    const model = this.getModel(ownerId, modelId);
    if (!model) throw new Error("The selected model does not belong to this owner.");
    if (this.getPreferences(ownerId).selectedModelId === modelId) throw new Error("The active model cannot be renamed. Stop or activate another model first.");
    const filename = normalizeText(filenameInput, "Model filename", 160)!;
    if (filename !== path.basename(filename) || /[\\/\0]/.test(filename) || path.extname(filename).toLowerCase() !== ".gguf") {
      throw new Error("Model filename must be a single .gguf filename without a directory path.");
    }
    const source = ensureWithinManagedDirectory(this.root, model.modelPath);
    const target = path.join(this.root, filename);
    if (path.resolve(target) === path.resolve(source)) return model;
    try { lstatSync(target); throw new Error("A model with that filename already exists."); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await renameFile(source, target);
    try {
      const identity = await identityFromDisk(this.root, target);
      if (identity.fileSha256 !== model.fileSha256 || identity.sizeBytes !== model.sizeBytes) throw new Error("Renamed model identity changed unexpectedly.");
      this.sqlite.prepare("UPDATE ryze_local_ai_models SET modelPath = ?, updatedAt = ? WHERE ownerId = ? AND modelId = ?").run(identity.modelPath, Date.now(), ownerId, modelId);
      return this.getModel(ownerId, modelId)!;
    } catch (error) {
      try { await renameFile(target, source); } catch { /* preserve the original error */ }
      throw error;
    }
  }

  async deleteModel(ownerIdInput: number, modelIdInput: string): Promise<{ modelId: string; filename: string }> {
    const ownerId = requireOwnerId(ownerIdInput);
    const modelId = validateId(modelIdInput, "Model ID");
    const model = this.getModel(ownerId, modelId);
    if (!model) throw new Error("The selected model does not belong to this owner.");
    if (this.getPreferences(ownerId).selectedModelId === modelId) throw new Error("The active model cannot be deleted. Stop or activate another model first.");
    const source = ensureWithinManagedDirectory(this.root, model.modelPath);
    await unlinkFile(source);
    try {
      const transaction = this.sqlite.transaction(() => {
        this.sqlite.prepare("DELETE FROM ryze_local_ai_benchmark_runs WHERE ownerId = ? AND modelId = ?").run(ownerId, modelId);
        this.sqlite.prepare("DELETE FROM ryze_local_ai_preferences WHERE ownerId = ? AND selectedModelId = ?").run(ownerId, modelId);
        this.sqlite.prepare("DELETE FROM ryze_local_ai_models WHERE ownerId = ? AND modelId = ?").run(ownerId, modelId);
      });
      transaction();
    } catch (error) {
      throw new Error(`Model file was deleted, but its registry cleanup failed: ${error instanceof Error ? error.message : "unknown database error"}`);
    }
    return { modelId, filename: path.basename(source) };
  }

  getModel(ownerIdInput: number, modelIdInput: string): LocalAiModel | null {
    const ownerId = requireOwnerId(ownerIdInput);
    const modelId = validateId(modelIdInput, "Model ID");
    const row = this.sqlite.prepare("SELECT * FROM ryze_local_ai_models WHERE ownerId = ? AND modelId = ? LIMIT 1").get(ownerId, modelId) as Record<string, unknown> | undefined;
    return row ? mapModel(row) : null;
  }

  listModels(ownerIdInput: number, limit?: number): LocalAiModel[] {
    const ownerId = requireOwnerId(ownerIdInput);
    const boundedLimit = safeLimit(limit, LOCAL_AI_MODEL_REGISTRY_LIMIT, LOCAL_AI_MODEL_REGISTRY_LIMIT);
    const rows = this.sqlite.prepare("SELECT * FROM ryze_local_ai_models WHERE ownerId = ? ORDER BY updatedAt DESC, modelId ASC LIMIT ?").all(ownerId, boundedLimit) as Record<string, unknown>[];
    return rows.map(mapModel);
  }

  listBenchmarkRuns(ownerIdInput: number, options: { modelId?: string; limit?: number } = {}): LocalAiBenchmarkRun[] {
    const ownerId = requireOwnerId(ownerIdInput);
    const limit = safeLimit(options.limit, LOCAL_AI_BENCHMARK_HISTORY_LIMIT, LOCAL_AI_BENCHMARK_HISTORY_LIMIT);
    const modelId = options.modelId === undefined ? undefined : validateId(options.modelId, "Model ID");
    const rows = modelId
      ? this.sqlite.prepare("SELECT * FROM ryze_local_ai_benchmark_runs WHERE ownerId = ? AND modelId = ? ORDER BY startedAt DESC, benchmarkId ASC LIMIT ?").all(ownerId, modelId, limit)
      : this.sqlite.prepare("SELECT * FROM ryze_local_ai_benchmark_runs WHERE ownerId = ? ORDER BY startedAt DESC, benchmarkId ASC LIMIT ?").all(ownerId, limit);
    return (rows as Record<string, unknown>[]).map(mapBenchmark);
  }

  getPreferences(ownerIdInput: number): LocalAiPreferences {
    const ownerId = requireOwnerId(ownerIdInput);
    const row = this.sqlite.prepare("SELECT * FROM ryze_local_ai_preferences WHERE ownerId = ? LIMIT 1").get(ownerId) as Record<string, unknown> | undefined;
    return mapPreferences(row, ownerId);
  }

  updatePreferences(ownerIdInput: number, patch: LocalAiPreferencesPatch): LocalAiPreferences {
    const ownerId = requireOwnerId(ownerIdInput);
    if (!isPlainRecord(patch)) throw new Error("Preference update must be a plain object.");
    onlyKeys(patch as Record<string, unknown>, ["selectionProfile", "providerMode", "selectedModelId", "automaticSwitchingEnabled", "fastMinimumQualityScore", "fastMinimumReliabilityScore", "maxPeakRamMb", "maxCpuUtilizationPercent", "scoringWeights"], "Preference update");
    const current = this.getPreferences(ownerId);
    const selectionProfile = patch.selectionProfile ?? current.selectionProfile;
    if (!(selectionProfile === "BALANCE" || selectionProfile === "PERFORMANCE" || selectionProfile === "FAST")) throw new Error("Selection profile is not a supported safe profile.");
    const providerMode = patch.providerMode ?? current.providerMode;
    if (!(providerMode === "AUTO" || providerMode === "FREELLMAPI" || providerMode === "KOBOLDCPP")) throw new Error("Provider mode is not supported.");
    const selectedModelId = patch.selectedModelId === undefined ? current.selectedModelId : patch.selectedModelId === null ? null : validateId(patch.selectedModelId, "Selected model ID");
    if (selectedModelId && !this.getModel(ownerId, selectedModelId)) throw new Error("Selected model does not belong to this owner.");
    const automaticSwitchingEnabled = patch.automaticSwitchingEnabled ?? current.automaticSwitchingEnabled;
    if (typeof automaticSwitchingEnabled !== "boolean") throw new Error("Automatic switching must be a boolean.");
    const fastMinimumQualityScore = patch.fastMinimumQualityScore === undefined ? current.fastMinimumQualityScore : nullableBoundedNumber(patch.fastMinimumQualityScore, "Fast minimum quality score", 0, 100);
    const fastMinimumReliabilityScore = patch.fastMinimumReliabilityScore === undefined ? current.fastMinimumReliabilityScore : nullableBoundedNumber(patch.fastMinimumReliabilityScore, "Fast minimum reliability score", 0, 1);
    const maxPeakRamMb = patch.maxPeakRamMb === undefined ? current.maxPeakRamMb : nullableBoundedNumber(patch.maxPeakRamMb, "Maximum peak RAM", 0.01, Number.MAX_SAFE_INTEGER);
    const maxCpuUtilizationPercent = patch.maxCpuUtilizationPercent === undefined ? current.maxCpuUtilizationPercent : nullableBoundedNumber(patch.maxCpuUtilizationPercent, "Maximum CPU utilization", 0, 100);
    const scoringWeights = patch.scoringWeights === undefined ? current.scoringWeights : normalizeScoringWeights(patch.scoringWeights);
    const updatedAt = Date.now();
    this.sqlite.prepare(`INSERT INTO ryze_local_ai_preferences (ownerId, selectionProfile, providerMode, selectedModelId, automaticSwitchingEnabled, fastMinimumQualityScore, fastMinimumReliabilityScore, maxPeakRamMb, maxCpuUtilizationPercent, scoringWeightsJson, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(ownerId) DO UPDATE SET selectionProfile = excluded.selectionProfile, providerMode = excluded.providerMode, selectedModelId = excluded.selectedModelId, automaticSwitchingEnabled = excluded.automaticSwitchingEnabled, fastMinimumQualityScore = excluded.fastMinimumQualityScore, fastMinimumReliabilityScore = excluded.fastMinimumReliabilityScore, maxPeakRamMb = excluded.maxPeakRamMb, maxCpuUtilizationPercent = excluded.maxCpuUtilizationPercent, scoringWeightsJson = excluded.scoringWeightsJson, updatedAt = excluded.updatedAt
      WHERE ryze_local_ai_preferences.ownerId = ?`)
      .run(ownerId, selectionProfile, providerMode, selectedModelId, automaticSwitchingEnabled ? 1 : 0, fastMinimumQualityScore, fastMinimumReliabilityScore, maxPeakRamMb, maxCpuUtilizationPercent, JSON.stringify(scoringWeights), updatedAt, ownerId);
    return this.getPreferences(ownerId);
  }

  /** Explicitly recomputes identity. A changed/missing file is demoted to unverified and reported false. */
  async verifyRegisteredModelFile(ownerIdInput: number, modelIdInput: string): Promise<boolean> {
    const ownerId = requireOwnerId(ownerIdInput);
    const modelId = validateId(modelIdInput, "Model ID");
    const model = this.getModel(ownerId, modelId);
    if (!model) return false;
    try {
      const identity = await identityFromDisk(this.root, model.modelPath);
      const same = identity.fileSha256 === model.fileSha256 && identity.sizeBytes === model.sizeBytes;
      if (!same) this.demoteCompatibility(ownerId, modelId);
      return same;
    } catch {
      this.demoteCompatibility(ownerId, modelId);
      return false;
    }
  }

  /** Records compatibility only after the caller reports a successful actual inference; file identity alone is insufficient. */
  async recordCompatibilityAfterInference(
    ownerIdInput: number,
    modelIdInput: string,
    runtimeVersionInput: string,
    runtimeBinarySha256Input: string | null,
  ): Promise<LocalAiModel> {
    const ownerId = requireOwnerId(ownerIdInput);
    const modelId = validateId(modelIdInput, "Model ID");
    const runtimeVersion = normalizeText(runtimeVersionInput, "Runtime version", 120)!;
    const runtimeBinarySha256 = runtimeBinarySha256Input === null ? null : validateHash(runtimeBinarySha256Input, "Runtime binary hash");
    const checkedAt = validateTimestamp(Date.now(), "Compatibility checked at");
    const model = this.getModel(ownerId, modelId);
    if (!model) throw new Error("Registered model was not found for this owner.");
    let identity: Awaited<ReturnType<typeof identityFromDisk>>;
    try {
      identity = await identityFromDisk(this.root, model.modelPath);
    } catch (error) {
      this.demoteCompatibility(ownerId, modelId);
      throw error;
    }
    if (identity.fileSha256 !== model.fileSha256 || identity.sizeBytes !== model.sizeBytes) {
      this.demoteCompatibility(ownerId, modelId);
      throw new Error("Registered model file identity changed; compatibility was not recorded.");
    }
    this.sqlite.prepare(`UPDATE ryze_local_ai_models SET compatibilityStatus = 'compatible', lastCompatibilityRuntimeVersion = ?, lastCompatibilityRuntimeBinarySha256 = ?, lastCompatibilityCheckedAt = ?, updatedAt = ? WHERE ownerId = ? AND modelId = ?`)
      .run(runtimeVersion, runtimeBinarySha256, checkedAt, Date.now(), ownerId, modelId);
    return this.getModel(ownerId, modelId)!;
  }

  private demoteCompatibility(ownerId: number, modelId: string): void {
    this.sqlite.prepare("UPDATE ryze_local_ai_models SET compatibilityStatus = 'unverified', lastCompatibilityRuntimeVersion = NULL, lastCompatibilityRuntimeBinarySha256 = NULL, lastCompatibilityCheckedAt = NULL, updatedAt = ? WHERE ownerId = ? AND modelId = ?")
      .run(Date.now(), ownerId, modelId);
  }
}

function normalizeScoringWeights(value: unknown): LocalAiPreferences["scoringWeights"] {
  if (!isPlainRecord(value)) throw new Error("Scoring weights must be a plain object.");
  onlyKeys(value, ["quality", "speed", "ramEfficiency", "reliability", "startup"], "Scoring weights");
  const keys = ["quality", "speed", "ramEfficiency", "reliability", "startup"] as const;
  if (keys.some(key => typeof value[key] !== "number" || !Number.isFinite(value[key]) || (value[key] as number) < 0 || (value[key] as number) > 1)) throw new Error("Each scoring weight must be between 0 and 1.");
  const total = keys.reduce((sum, key) => sum + (value[key] as number), 0);
  if (Math.abs(total - 1) > 0.001) throw new Error("Scoring weights must sum to 1.");
  return { quality: value.quality as number, speed: value.speed as number, ramEfficiency: value.ramEfficiency as number, reliability: value.reliability as number, startup: value.startup as number };
}

/**
 * Output contract returned directly by the trusted benchmark executor. Do not expose this writer to API routers:
 * routes should receive LocalAiReadStore; only the benchmark-runner module should obtain this separate capability.
 * Measurements are never accepted as a standalone record/insert call, and verified is derived by this module.
 */
export interface LocalAiBenchmarkRunnerOutput {
  modelId: string;
  modelFileSha256: string;
  status: string;
  measurementSource: "loopback_http_runtime" | "test_only_injected_transport";
  endpointOrigin: string | null;
  evidence: {
    requiredTaskIds: string[];
    tasks: Array<{
      taskId: string;
      requestStatus: string;
      status: string;
      checkIds: string[];
      passedCheckIds: string[];
    }>;
    configuredModelId: string | null;
    runtimeModelId: string | null;
    runtimeSha256: string | null;
    activeModel: string | null;
  };
  runtimeVersion: string;
  /** Required even when unknown, in which case the absence is stored as null. */
  runtimeBinarySha256: string | null;
  hardware: unknown;
  config: unknown;
  metrics?: unknown | null;
  taskResults?: unknown | null;
  overallScore?: number | null;
  failureCategory?: string | null;
  startedAt: number;
  completedAt: number;
}

export type LocalAiBenchmarkExecutor = (registered: Readonly<Pick<LocalAiModel, "modelId" | "modelPath" | "fileSha256" | "sizeBytes">>) => Promise<LocalAiBenchmarkRunnerOutput>;

export class LocalAiBenchmarkRecorder {
  private readonly root: string;
  private readonly reader: LocalAiStore;

  /** Internal runner capability. Keep separate from the reader returned to routers. */
  constructor(private readonly sqlite: Database.Database, managedModelDirectory: string) {
    this.root = resolveManagedDirectory(managedModelDirectory);
    this.reader = new LocalAiStore(sqlite, managedModelDirectory);
  }

  async executeAndRecord(ownerIdInput: number, modelIdInput: string, execute: LocalAiBenchmarkExecutor): Promise<LocalAiBenchmarkRun> {
    const ownerId = requireOwnerId(ownerIdInput);
    const modelId = validateId(modelIdInput, "Model ID");
    const model = this.reader.getModel(ownerId, modelId);
    if (!model) throw new Error("Registered model was not found for this owner.");
    let before: Awaited<ReturnType<typeof identityFromDisk>>;
    try {
      before = await identityFromDisk(this.root, model.modelPath);
    } catch (error) {
      this.demoteCompatibility(ownerId, modelId);
      throw error;
    }
    if (before.fileSha256 !== model.fileSha256 || before.sizeBytes !== model.sizeBytes) {
      this.demoteCompatibility(ownerId, modelId);
      throw new Error("Registered model file identity changed; benchmark evidence was not recorded.");
    }
    const output = await execute({ modelId: model.modelId, modelPath: model.modelPath, fileSha256: model.fileSha256, sizeBytes: model.sizeBytes });
    if (!isPlainRecord(output)) throw new Error("Benchmark executor returned an invalid result object.");
    onlyKeys(output as unknown as Record<string, unknown>, ["modelId", "modelFileSha256", "status", "measurementSource", "endpointOrigin", "evidence", "runtimeVersion", "runtimeBinarySha256", "hardware", "config", "metrics", "taskResults", "overallScore", "failureCategory", "startedAt", "completedAt"], "Benchmark result");
    let after: Awaited<ReturnType<typeof identityFromDisk>>;
    try {
      after = await identityFromDisk(this.root, model.modelPath);
    } catch (error) {
      this.demoteCompatibility(ownerId, modelId);
      throw error;
    }
    const resultModelId = validateId(output.modelId, "Runner model ID");
    const resultHash = validateHash(output.modelFileSha256, "Runner model hash");
    if (resultModelId !== model.modelId || resultHash !== model.fileSha256 || after.fileSha256 !== model.fileSha256 || after.sizeBytes !== model.sizeBytes) {
      this.demoteCompatibility(ownerId, modelId);
      throw new Error("Benchmark runner identity does not match the owner's registered model file; no run was recorded.");
    }
    if (output.status !== "SUCCESS" && output.status !== "FAILED" && output.status !== "CANCELLED") throw new Error("Benchmark runner returned an unsupported terminal status.");
    const verified = output.status === "SUCCESS";
    if (verified && output.failureCategory !== undefined && output.failureCategory !== null) throw new Error("A SUCCESS benchmark cannot contain a failure category.");
    if (output.measurementSource !== "loopback_http_runtime") throw new Error("Test-only injected transport evidence cannot be verified or scored.");
    if (!isLoopbackEndpointOrigin(output.endpointOrigin)) throw new Error("Benchmark endpoint must be a literal loopback HTTP origin.");
    validateBenchmarkEvidence(output.evidence, model.modelId, output.runtimeBinarySha256, verified);
    const runtimeVersion = normalizeText(output.runtimeVersion, "Runtime version", 120)!;
    if (!Object.hasOwn(output, "runtimeBinarySha256")) throw new Error("Runtime binary hash must be supplied explicitly, using null when unavailable.");
    const runtimeBinarySha256 = output.runtimeBinarySha256 === null ? null : validateHash(output.runtimeBinarySha256, "Runtime binary hash");
    const hardwareJson = JSON.stringify(normalizeJson(output.hardware, "Hardware", 16_384));
    const configJson = JSON.stringify(normalizeJson(output.config, "Benchmark config", 16_384));
    const metricsJson = output.metrics === undefined || output.metrics === null ? null : JSON.stringify(normalizeJson(output.metrics, "Benchmark metrics", 32_768));
    const taskResultsJson = JSON.stringify(normalizeJson(output.evidence.tasks, "Benchmark task results", 32_768));
    const overallScore = verified ? 100 : null;
    const failureCategory = output.failureCategory === undefined || output.failureCategory === null ? null : normalizeText(output.failureCategory, "Failure category", 120);
    const startedAt = validateTimestamp(output.startedAt, "Started at");
    const completedAt = validateTimestamp(output.completedAt, "Completed at");
    if (completedAt !== null && completedAt < startedAt) throw new Error("Benchmark completion cannot precede its start.");
    const benchmarkId = `localbench_${randomUUID().replaceAll("-", "")}`;
    const createdAt = Date.now();
    this.sqlite.transaction(() => {
      this.sqlite.prepare(`INSERT INTO ryze_local_ai_benchmark_runs (benchmarkId, modelId, ownerId, status, verified, modelFileSha256, runtimeVersion, runtimeBinarySha256, hardwareJson, configJson, metricsJson, taskResultsJson, overallScore, failureCategory, startedAt, completedAt, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(benchmarkId, modelId, ownerId, output.status, verified ? 1 : 0, model.fileSha256, runtimeVersion, runtimeBinarySha256, hardwareJson, configJson, metricsJson, taskResultsJson, overallScore, failureCategory, startedAt, completedAt, createdAt);
      // Keep the newest 100 rows by startedAt, then benchmarkId. Deletes are doubly owner-scoped.
      this.sqlite.prepare(`DELETE FROM ryze_local_ai_benchmark_runs WHERE ownerId = ? AND benchmarkId IN (
        SELECT benchmarkId FROM ryze_local_ai_benchmark_runs WHERE ownerId = ? ORDER BY startedAt DESC, benchmarkId ASC LIMIT -1 OFFSET ?
      )`).run(ownerId, ownerId, LOCAL_AI_BENCHMARK_HISTORY_LIMIT);
    })();
    const row = this.sqlite.prepare("SELECT * FROM ryze_local_ai_benchmark_runs WHERE ownerId = ? AND benchmarkId = ?").get(ownerId, benchmarkId) as Record<string, unknown> | undefined;
    if (!row) throw new Error("Benchmark run was not retained after deterministic history pruning.");
    return mapBenchmark(row);
  }

  private demoteCompatibility(ownerId: number, modelId: string): void {
    this.sqlite.prepare("UPDATE ryze_local_ai_models SET compatibilityStatus = 'unverified', lastCompatibilityRuntimeVersion = NULL, lastCompatibilityRuntimeBinarySha256 = NULL, lastCompatibilityCheckedAt = NULL, updatedAt = ? WHERE ownerId = ? AND modelId = ?")
      .run(Date.now(), ownerId, modelId);
  }
}

const STANDARD_BENCHMARK_TASK_IDS = [
  "instruction_following", "english_comprehension", "malay_comprehension", "summarisation", "json",
  "basic_reasoning", "coding_assistance", "error_explanation", "response_consistency", "context_retention",
] as const;

const REQUIRED_BENCHMARK_CHECK_IDS: Record<(typeof STANDARD_BENCHMARK_TASK_IDS)[number], readonly string[]> = {
  instruction_following: ["exact_required_code"],
  english_comprehension: ["expected_answer_three"],
  malay_comprehension: ["expected_answer_dua"],
  summarisation: ["mentions_garden", "mentions_bees", "mentions_watering"],
  json: ["valid_json", "exact_keys", "expected_values"],
  basic_reasoning: ["expected_sum_15"],
  coding_assistance: ["defines_square", "returns_n_times_n"],
  error_explanation: ["explains_none_attribute", "mentions_missing_value_cause"],
  response_consistency: ["both_replies_match_code", "replies_identical"],
  context_retention: ["recalls_silver", "recalls_number_12"],
};

function isLoopbackEndpointOrigin(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const ipv4 = hostname.split(".").map(part => /^\d{1,3}$/.test(part) ? Number(part) : Number.NaN);
    const loopbackV4 = ipv4.length === 4 && ipv4.every(part => Number.isInteger(part) && part >= 0 && part <= 255) && ipv4[0] === 127;
    const loopback = hostname === "localhost" || hostname === "::1" || loopbackV4;
    return url.protocol === "http:" && loopback && !url.username && !url.password && url.origin === value;
  } catch { return false; }
}

function validateBenchmarkEvidence(value: unknown, expectedModelId: string, runtimeBinarySha256: unknown, requireSuccess: boolean): void {
  if (!isPlainRecord(value) || !Array.isArray(value.requiredTaskIds) || !Array.isArray(value.tasks)) {
    throw new Error("Benchmark evidence must include task IDs and task-result rows.");
  }
  if (value.configuredModelId !== expectedModelId || value.runtimeSha256 !== runtimeBinarySha256) {
    throw new Error("Benchmark evidence model or managed runtime identity does not match the runner result.");
  }
  const ids = value.requiredTaskIds;
  if (ids.length !== STANDARD_BENCHMARK_TASK_IDS.length || new Set(ids).size !== ids.length ||
      STANDARD_BENCHMARK_TASK_IDS.some(id => !ids.includes(id))) {
    throw new Error("Benchmark evidence must include each of the ten standard task IDs exactly once.");
  }
  const rows = value.tasks;
  if (rows.length !== STANDARD_BENCHMARK_TASK_IDS.length) throw new Error("Benchmark evidence must include exactly ten task-result rows.");
  const rowsById = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (!isPlainRecord(row) || typeof row.taskId !== "string" || rowsById.has(row.taskId)) {
      throw new Error("Benchmark evidence contains a malformed or duplicate task-result row.");
    }
    rowsById.set(row.taskId, row);
  }
  for (const taskId of STANDARD_BENCHMARK_TASK_IDS) {
    const row = rowsById.get(taskId);
    const required = REQUIRED_BENCHMARK_CHECK_IDS[taskId];
    const exactIds = (actual: unknown): boolean => Array.isArray(actual) && actual.length === required.length && required.every((checkId, index) => actual[index] === checkId);
    if (!row || (requireSuccess && (row.requestStatus !== "completed" || row.status !== "passed")) ||
        !exactIds(row.checkIds) || !exactIds(row.passedCheckIds)) {
      if (requireSuccess) throw new Error(`Benchmark task ${taskId} did not complete every required objective check.`);
    }
  }
}

function validateHash(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error(`${label} must be a lowercase SHA-256 digest.`);
  return value;
}

function validateTimestamp(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new Error(`${label} must be a positive integer timestamp in milliseconds.`);
  return value;
}

/** Uses Ryze's initialized SQLite database; managedModelDirectory must come from explicit platform configuration. */
export async function createLocalAiStore(managedModelDirectory: string): Promise<LocalAiStore> {
  return new LocalAiStore(await getSqliteDatabase(), managedModelDirectory);
}

/** Separate capability for the trusted benchmark runner; do not pass this object to routers. */
export async function createLocalAiBenchmarkRecorder(managedModelDirectory: string): Promise<LocalAiBenchmarkRecorder> {
  return new LocalAiBenchmarkRecorder(await getSqliteDatabase(), managedModelDirectory);
}
