/**
 * Pure deterministic scoring and recommendation for local-model benchmark evidence.
 *
 * Callers should supply at most the latest benchmark record they intend to use for
 * each installed model. This module performs no inference, persistence, judging,
 * model activation, or manual-selection override.
 *
 * Scores are normalized to [0, 100]. Quality is its recorded 0..100 score;
 * reliability is its recorded 0..1 rate multiplied by 100. Speed is the mean of
 * cohort min-max normalized first-token latency (lower is better) and generation
 * throughput (higher is better). RAM efficiency and startup are similarly
 * min-max normalized, with lower resource use / shorter startup scoring higher.
 * For a constant cohort dimension every candidate receives 100 for that
 * dimension. Cohort-relative scores describe only the supplied verified evidence
 * and must not be presented as absolute quality or as evidence for other models.
 *
 * BALANCE uses the configurable weighted sum below. PERFORMANCE ranks by recorded
 * quality first, subject to resource and minimum-quality/reliability constraints.
 * FAST ranks by measured speed score, subject to the same constraints and explicit
 * minimum quality/reliability thresholds. Stable lexical tie-breaks make results
 * independent of input order.
 */

export const DEFAULT_LOCAL_AI_SCORING_WEIGHTS = Object.freeze({
  quality: 0.35,
  speed: 0.25,
  ramEfficiency: 0.20,
  reliability: 0.15,
  startup: 0.05,
});

export type LocalAiScoringDimension = keyof typeof DEFAULT_LOCAL_AI_SCORING_WEIGHTS;
export type LocalAiScoringWeights = Record<LocalAiScoringDimension, number>;
export type LocalAiSelectionProfile = "BALANCE" | "PERFORMANCE" | "FAST";

export interface LocalAiBenchmarkMetrics {
  /** Task-suite score, on a 0..100 scale. */
  qualityScore?: number | null;
  /** First generated token latency in milliseconds. */
  firstTokenLatencyMs?: number | null;
  /** Measured generation throughput in tokens per second. */
  tokensPerSecond?: number | null;
  /** Peak resident memory during the benchmark, in MiB. */
  peakRamMb?: number | null;
  /** CPU utilization during generation, as a percentage in [0, 100]. */
  cpuUtilizationPercent?: number | null;
  /** Successful inference rate, as a fraction in [0, 1]. */
  reliabilityScore?: number | null;
  /** Cold-start/model-load duration in milliseconds. */
  startupDurationMs?: number | null;
}

type CompleteLocalAiBenchmarkMetrics = {
  [Metric in keyof LocalAiBenchmarkMetrics]-?: NonNullable<LocalAiBenchmarkMetrics[Metric]>;
};

export interface LocalAiBenchmarkRecord {
  modelId: string;
  benchmarkId: string;
  /** Only successful completed runs are scoreable. Other values fail closed. */
  status: string;
  /** Evidence must have been independently verified. */
  verified: boolean;
  /** The model/runtime must have passed compatibility checks. */
  compatible: boolean;
  metrics: LocalAiBenchmarkMetrics | null;
}

export interface LocalAiResourceLimits {
  /** Maximum permitted peak RAM, in MiB. */
  maxPeakRamMb?: number;
  /** Maximum permitted measured CPU utilization, in percent. */
  maxCpuUtilizationPercent?: number;
}

export interface LocalAiScoringOptions {
  weights?: LocalAiScoringWeights;
  resourceLimits?: LocalAiResourceLimits;
}

export interface LocalAiProfileSelectionOptions extends LocalAiScoringOptions {
  /** Optional policy thresholds, quality on 0..100 and reliability on 0..1. */
  minimumQualityScore?: number;
  minimumReliabilityScore?: number;
}

export interface LocalAiDimensionScores {
  quality: number;
  speed: number;
  ramEfficiency: number;
  reliability: number;
  startup: number;
}

export interface ScoredLocalAiBenchmark {
  modelId: string;
  benchmarkId: string;
  metrics: CompleteLocalAiBenchmarkMetrics;
  dimensions: LocalAiDimensionScores;
  /** Weighted normalized score using the selected (default or configured) weights. */
  overallScore: number;
}

export interface ExcludedLocalAiBenchmark {
  modelId: string | null;
  benchmarkId: string | null;
  reason: string;
}

export interface LocalAiScoringResult {
  weights: LocalAiScoringWeights;
  scored: ScoredLocalAiBenchmark[];
  excluded: ExcludedLocalAiBenchmark[];
}

export interface LocalAiRecommendationResult {
  status: "recommended" | "no-benchmarks" | "no-eligible-models";
  profile: LocalAiSelectionProfile;
  recommendation: ScoredLocalAiBenchmark | null;
  ranked: ScoredLocalAiBenchmark[];
  excluded: ExcludedLocalAiBenchmark[];
  /** Human-readable statement of the evidence or why no recommendation was made. */
  explanation: string;
}

const DIMENSIONS: readonly LocalAiScoringDimension[] = [
  "quality",
  "speed",
  "ramEfficiency",
  "reliability",
  "startup",
];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function inRange(value: unknown, minimum: number, maximum: number): value is number {
  return isFiniteNumber(value) && value >= minimum && value <= maximum;
}

/** Validate a complete set of normalized weights (nonnegative, summing to 1). */
export function validateLocalAiScoringWeights(weights: unknown): LocalAiScoringWeights {
  if (!weights || typeof weights !== "object" || Array.isArray(weights)) {
    throw new TypeError("Scoring weights must be an object containing every scoring dimension.");
  }
  const candidate = weights as Record<string, unknown>;
  if (DIMENSIONS.some((dimension) => !Object.hasOwn(candidate, dimension))) {
    throw new TypeError("Scoring weights must contain every scoring dimension.");
  }
  const validated = {} as LocalAiScoringWeights;
  for (const dimension of DIMENSIONS) {
    const value = candidate[dimension];
    if (!isFiniteNumber(value) || value < 0 || value > 1) {
      throw new RangeError(`Weight '${dimension}' must be a finite number in [0, 1].`);
    }
    validated[dimension] = value;
  }
  const extraKeys = Object.keys(candidate).filter((key) => !DIMENSIONS.includes(key as LocalAiScoringDimension));
  if (extraKeys.length > 0) throw new TypeError(`Unknown scoring weight: ${extraKeys[0]}.`);
  const total = DIMENSIONS.reduce((sum, dimension) => sum + validated[dimension], 0);
  if (Math.abs(total - 1) > 1e-9) throw new RangeError("Scoring weights must sum to 1.");
  return validated;
}

function validateOptions(options: LocalAiScoringOptions): {
  weights: LocalAiScoringWeights;
  resourceLimits: LocalAiResourceLimits;
} {
  const weights = validateLocalAiScoringWeights(options.weights ?? DEFAULT_LOCAL_AI_SCORING_WEIGHTS);
  const resourceLimits = options.resourceLimits ?? {};
  if (!resourceLimits || typeof resourceLimits !== "object" || Array.isArray(resourceLimits)) {
    throw new TypeError("Resource limits must be an object.");
  }
  if (resourceLimits.maxPeakRamMb !== undefined &&
      (!isFiniteNumber(resourceLimits.maxPeakRamMb) || resourceLimits.maxPeakRamMb <= 0)) {
    throw new RangeError("maxPeakRamMb must be a finite number greater than 0.");
  }
  if (resourceLimits.maxCpuUtilizationPercent !== undefined &&
      !inRange(resourceLimits.maxCpuUtilizationPercent, 0, 100)) {
    throw new RangeError("maxCpuUtilizationPercent must be a finite number in [0, 100].");
  }
  return { weights, resourceLimits };
}

function metricsFailure(record: LocalAiBenchmarkRecord): string | null {
  const metrics = record.metrics;
  if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) return "missing benchmark metrics";
  const required: Array<[keyof LocalAiBenchmarkMetrics, unknown, (value: unknown) => boolean]> = [
    ["qualityScore", metrics.qualityScore, (value) => inRange(value, 0, 100)],
    ["firstTokenLatencyMs", metrics.firstTokenLatencyMs, (value) => isFiniteNumber(value) && value > 0],
    ["tokensPerSecond", metrics.tokensPerSecond, (value) => isFiniteNumber(value) && value > 0],
    ["peakRamMb", metrics.peakRamMb, (value) => isFiniteNumber(value) && value > 0],
    ["cpuUtilizationPercent", metrics.cpuUtilizationPercent, (value) => inRange(value, 0, 100)],
    ["reliabilityScore", metrics.reliabilityScore, (value) => inRange(value, 0, 1)],
    ["startupDurationMs", metrics.startupDurationMs, (value) => isFiniteNumber(value) && value >= 0],
  ];
  for (const [name, value, valid] of required) {
    if (value === null || value === undefined) return `missing metric: ${name}`;
    if (!valid(value)) return `invalid metric: ${name}`;
  }
  return null;
}

function validateRecord(record: LocalAiBenchmarkRecord): string | null {
  if (!record || typeof record !== "object" || Array.isArray(record)) return "invalid benchmark record";
  if (typeof record.modelId !== "string" || record.modelId.trim().length === 0) return "missing model identifier";
  if (typeof record.benchmarkId !== "string" || record.benchmarkId.trim().length === 0) return "missing benchmark identifier";
  if (record.status !== "success") return `benchmark status is not success (${String(record.status)})`;
  if (record.verified !== true) return "benchmark evidence is not verified";
  if (record.compatible !== true) return "model compatibility is not verified";
  return metricsFailure(record);
}

function toCompleteMetrics(metrics: LocalAiBenchmarkMetrics): CompleteLocalAiBenchmarkMetrics {
  // Called only after metricsFailure has checked that each value is present and valid.
  return {
    qualityScore: metrics.qualityScore as number,
    firstTokenLatencyMs: metrics.firstTokenLatencyMs as number,
    tokensPerSecond: metrics.tokensPerSecond as number,
    peakRamMb: metrics.peakRamMb as number,
    cpuUtilizationPercent: metrics.cpuUtilizationPercent as number,
    reliabilityScore: metrics.reliabilityScore as number,
    startupDurationMs: metrics.startupDurationMs as number,
  };
}

function normalize(values: number[], higherIsBetter: boolean): number[] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (high === low) return values.map(() => 100);
  return values.map((value) => {
    const proportion = higherIsBetter ? (value - low) / (high - low) : (high - value) / (high - low);
    return proportion * 100;
  });
}

/**
 * Score only successful, verified, compatible, complete records within configured
 * resource bounds. Missing CPU is invalid evidence even without a CPU limit because
 * it is part of the required complete resource measurement.
 */
export function scoreLocalAiBenchmarks(
  records: readonly LocalAiBenchmarkRecord[],
  options: LocalAiScoringOptions = {},
): LocalAiScoringResult {
  if (!Array.isArray(records)) throw new TypeError("Benchmark records must be an array.");
  const { weights, resourceLimits } = validateOptions(options);
  const excluded: ExcludedLocalAiBenchmark[] = [];
  const complete: Array<{ record: LocalAiBenchmarkRecord; metrics: CompleteLocalAiBenchmarkMetrics }> = [];

  for (const record of records) {
    const reason = validateRecord(record);
    if (reason) {
      excluded.push({
        modelId: typeof record?.modelId === "string" ? record.modelId : null,
        benchmarkId: typeof record?.benchmarkId === "string" ? record.benchmarkId : null,
        reason,
      });
      continue;
    }
    const metrics = toCompleteMetrics(record.metrics!);
    if (resourceLimits.maxPeakRamMb !== undefined && metrics.peakRamMb > resourceLimits.maxPeakRamMb) {
      excluded.push({ modelId: record.modelId, benchmarkId: record.benchmarkId, reason: `peak RAM exceeds limit (${metrics.peakRamMb} > ${resourceLimits.maxPeakRamMb} MiB)` });
      continue;
    }
    if (resourceLimits.maxCpuUtilizationPercent !== undefined && metrics.cpuUtilizationPercent > resourceLimits.maxCpuUtilizationPercent) {
      excluded.push({ modelId: record.modelId, benchmarkId: record.benchmarkId, reason: `CPU utilization exceeds limit (${metrics.cpuUtilizationPercent} > ${resourceLimits.maxCpuUtilizationPercent}%)` });
      continue;
    }
    complete.push({ record, metrics });
  }

  const firstTokenScores = normalize(complete.map(({ metrics }) => metrics.firstTokenLatencyMs), false);
  const throughputScores = normalize(complete.map(({ metrics }) => metrics.tokensPerSecond), true);
  const ramScores = normalize(complete.map(({ metrics }) => metrics.peakRamMb), false);
  const startupScores = normalize(complete.map(({ metrics }) => metrics.startupDurationMs), false);
  const scored = complete.map(({ record, metrics }, index) => {
    const dimensions: LocalAiDimensionScores = {
      quality: metrics.qualityScore,
      speed: (firstTokenScores[index] + throughputScores[index]) / 2,
      ramEfficiency: ramScores[index],
      reliability: metrics.reliabilityScore * 100,
      startup: startupScores[index],
    };
    const overallScore = DIMENSIONS.reduce((sum, dimension) => sum + dimensions[dimension] * weights[dimension], 0);
    return { modelId: record.modelId, benchmarkId: record.benchmarkId, metrics, dimensions, overallScore };
  });
  return { weights, scored, excluded };
}

function validateThreshold(value: number | undefined, label: string, maximum: number): void {
  if (value !== undefined && !inRange(value, 0, maximum)) {
    throw new RangeError(`${label} must be a finite number in [0, ${maximum}].`);
  }
}

function lexicalCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Recommend from measured records only. Manual selection/activation is deliberately separate. */
export function recommendLocalAiModel(
  records: readonly LocalAiBenchmarkRecord[],
  profile: LocalAiSelectionProfile,
  options: LocalAiProfileSelectionOptions = {},
): LocalAiRecommendationResult {
  if (profile !== "BALANCE" && profile !== "PERFORMANCE" && profile !== "FAST") {
    throw new TypeError("Profile must be BALANCE, PERFORMANCE, or FAST.");
  }
  if (profile === "FAST" && (options.minimumQualityScore === undefined || options.minimumReliabilityScore === undefined)) {
    throw new TypeError("FAST profile requires explicit minimumQualityScore and minimumReliabilityScore thresholds.");
  }
  validateThreshold(options.minimumQualityScore, "minimumQualityScore", 100);
  validateThreshold(options.minimumReliabilityScore, "minimumReliabilityScore", 1);
  const scoredResult = scoreLocalAiBenchmarks(records, options);
  const minimumQuality = options.minimumQualityScore ?? 0;
  const minimumReliability = options.minimumReliabilityScore ?? 0;
  const ranked = scoredResult.scored
    .filter((item) => item.metrics.qualityScore >= minimumQuality && item.metrics.reliabilityScore >= minimumReliability)
    .sort((a, b) => {
      if (profile === "PERFORMANCE") {
        return b.metrics.qualityScore - a.metrics.qualityScore ||
          b.overallScore - a.overallScore ||
          b.metrics.reliabilityScore - a.metrics.reliabilityScore ||
          lexicalCompare(a.modelId, b.modelId) || lexicalCompare(a.benchmarkId, b.benchmarkId);
      }
      if (profile === "FAST") {
        return b.dimensions.speed - a.dimensions.speed ||
          a.metrics.firstTokenLatencyMs - b.metrics.firstTokenLatencyMs ||
          b.metrics.tokensPerSecond - a.metrics.tokensPerSecond ||
          a.metrics.peakRamMb - b.metrics.peakRamMb ||
          a.metrics.startupDurationMs - b.metrics.startupDurationMs ||
          lexicalCompare(a.modelId, b.modelId) || lexicalCompare(a.benchmarkId, b.benchmarkId);
      }
      return b.overallScore - a.overallScore || lexicalCompare(a.modelId, b.modelId) || lexicalCompare(a.benchmarkId, b.benchmarkId);
    });
  const excluded = [...scoredResult.excluded];
  for (const item of scoredResult.scored) {
    if (item.metrics.qualityScore < minimumQuality) {
      excluded.push({ modelId: item.modelId, benchmarkId: item.benchmarkId, reason: `quality below minimum (${item.metrics.qualityScore} < ${minimumQuality})` });
    } else if (item.metrics.reliabilityScore < minimumReliability) {
      excluded.push({ modelId: item.modelId, benchmarkId: item.benchmarkId, reason: `reliability below minimum (${item.metrics.reliabilityScore} < ${minimumReliability})` });
    }
  }
  if (ranked.length === 0) {
    const status = records.length === 0 ? "no-benchmarks" : "no-eligible-models";
    return {
      status,
      profile,
      recommendation: null,
      ranked,
      excluded,
      explanation: status === "no-benchmarks"
        ? "No benchmark records were supplied; no model can be recommended without recorded evidence."
        : "No supplied benchmark record passed evidence, resource, and profile thresholds; no model is recommended.",
    };
  }
  const recommendation = ranked[0];
  const rationale = profile === "BALANCE"
    ? `highest weighted Balance score (${recommendation.overallScore.toFixed(2)}/100)`
    : profile === "PERFORMANCE"
      ? `highest verified task-quality score (${recommendation.metrics.qualityScore.toFixed(2)}/100) within the configured limits`
      : `highest measured normalized speed score (${recommendation.dimensions.speed.toFixed(2)}/100) while meeting configured quality and reliability minima`;
  return {
    status: "recommended",
    profile,
    recommendation,
    ranked,
    excluded,
    explanation: `${recommendation.modelId} is recommended from successful, verified benchmark ${recommendation.benchmarkId}: ${rationale}. This is a recommendation only and does not change manual selection or activate a model.`,
  };
}
