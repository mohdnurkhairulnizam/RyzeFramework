import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCAL_AI_SCORING_WEIGHTS,
  recommendLocalAiModel,
  scoreLocalAiBenchmarks,
  validateLocalAiScoringWeights,
  type LocalAiBenchmarkMetrics,
  type LocalAiBenchmarkRecord,
} from "./localAiScoring";

// Synthetic records exist only to exercise formulas and selection behavior; they are
// not benchmark measurements for any real model and must never be used as defaults.
function evidence(
  modelId: string,
  metrics: LocalAiBenchmarkMetrics = {},
  overrides: Partial<LocalAiBenchmarkRecord> = {},
): LocalAiBenchmarkRecord {
  return {
    modelId,
    benchmarkId: `test-run-${modelId}`,
    status: "success",
    verified: true,
    compatible: true,
    metrics: {
      qualityScore: 80,
      firstTokenLatencyMs: 300,
      tokensPerSecond: 20,
      peakRamMb: 4000,
      cpuUtilizationPercent: 50,
      reliabilityScore: 0.95,
      startupDurationMs: 2000,
      ...metrics,
    },
    ...overrides,
  };
}

const profileFixtures = [
  evidence("quality-evidence", {
    qualityScore: 100,
    firstTokenLatencyMs: 800,
    tokensPerSecond: 5,
    peakRamMb: 9000,
    cpuUtilizationPercent: 90,
    reliabilityScore: 0.98,
    startupDurationMs: 8000,
  }),
  evidence("measured-balance", {
    qualityScore: 95,
    firstTokenLatencyMs: 300,
    tokensPerSecond: 25,
    peakRamMb: 2500,
    cpuUtilizationPercent: 45,
    reliabilityScore: 1,
    startupDurationMs: 1000,
  }),
  evidence("measured-fast", {
    qualityScore: 80,
    firstTokenLatencyMs: 100,
    tokensPerSecond: 50,
    peakRamMb: 5000,
    cpuUtilizationPercent: 30,
    reliabilityScore: 0.95,
    startupDurationMs: 4000,
  }),
];

describe("local AI benchmark scoring", () => {
  it("exposes documented default weights that sum to one", () => {
    expect(DEFAULT_LOCAL_AI_SCORING_WEIGHTS).toEqual({
      quality: 0.35,
      speed: 0.25,
      ramEfficiency: 0.2,
      reliability: 0.15,
      startup: 0.05,
    });
    expect(Object.values(DEFAULT_LOCAL_AI_SCORING_WEIGHTS).reduce((sum, value) => sum + value, 0)).toBe(1);
    expect(validateLocalAiScoringWeights(DEFAULT_LOCAL_AI_SCORING_WEIGHTS)).toEqual(DEFAULT_LOCAL_AI_SCORING_WEIGHTS);
  });

  it("returns no scored candidates and no fabricated recommendation when there are no benchmarks", () => {
    expect(scoreLocalAiBenchmarks([]).scored).toEqual([]);
    const result = recommendLocalAiModel([], "BALANCE");
    expect(result.status).toBe("no-benchmarks");
    expect(result.recommendation).toBeNull();
    expect(result.explanation).toMatch(/no model can be recommended/i);
  });

  it("excludes non-successful, unverified, and incompatible records", () => {
    const records = [
      evidence("failed", {}, { status: "failed" }),
      evidence("unverified", {}, { verified: false }),
      evidence("unverified-compatibility", {}, { compatible: false }),
    ];
    const result = scoreLocalAiBenchmarks(records);
    expect(result.scored).toEqual([]);
    expect(result.excluded.map(({ reason }) => reason)).toEqual([
      "benchmark status is not success (failed)",
      "benchmark evidence is not verified",
      "model compatibility is not verified",
    ]);
    expect(recommendLocalAiModel(records, "PERFORMANCE").status).toBe("no-eligible-models");
  });

  it("excludes missing, null, and invalid metric values rather than filling them in", () => {
    const metricNames: Array<keyof LocalAiBenchmarkMetrics> = [
      "qualityScore",
      "firstTokenLatencyMs",
      "tokensPerSecond",
      "peakRamMb",
      "cpuUtilizationPercent",
      "reliabilityScore",
      "startupDurationMs",
    ];
    for (const name of metricNames) {
      const incomplete = evidence(`missing-${name}`, { [name]: undefined });
      const nullMetric = evidence(`null-${name}`, { [name]: null });
      for (const record of [incomplete, nullMetric]) {
        const result = scoreLocalAiBenchmarks([record]);
        expect(result.scored, name).toHaveLength(0);
        expect(result.excluded[0].reason, name).toMatch(new RegExp(`missing metric: ${name}`));
      }
    }
    expect(scoreLocalAiBenchmarks([evidence("no-metrics", {}, { metrics: null })]).excluded[0].reason).toBe("missing benchmark metrics");
    expect(scoreLocalAiBenchmarks([evidence("bad-range", { reliabilityScore: 1.2 })]).excluded[0].reason).toBe("invalid metric: reliabilityScore");
    expect(scoreLocalAiBenchmarks([evidence("bad-quality", { qualityScore: -1 })]).excluded[0].reason).toBe("invalid metric: qualityScore");
  });

  it("enforces configurable RAM and CPU bounds before normalization", () => {
    const records = [
      evidence("allowed", { peakRamMb: 1000, cpuUtilizationPercent: 35 }),
      evidence("ram-over", { peakRamMb: 1501, cpuUtilizationPercent: 40 }),
      evidence("cpu-over", { peakRamMb: 1200, cpuUtilizationPercent: 61 }),
    ];
    const result = scoreLocalAiBenchmarks(records, {
      resourceLimits: { maxPeakRamMb: 1500, maxCpuUtilizationPercent: 60 },
    });
    expect(result.scored.map(({ modelId }) => modelId)).toEqual(["allowed"]);
    expect(result.excluded.map(({ reason }) => reason)).toEqual([
      "peak RAM exceeds limit (1501 > 1500 MiB)",
      "CPU utilization exceeds limit (61 > 60%)",
    ]);
  });

  it("normalizes measured dimensions to 0..100 and gives a constant cohort equal dimension scores", () => {
    const low = evidence("lower-resource", { firstTokenLatencyMs: 100, tokensPerSecond: 10, peakRamMb: 1000, startupDurationMs: 500 });
    const high = evidence("higher-resource", { firstTokenLatencyMs: 300, tokensPerSecond: 30, peakRamMb: 3000, startupDurationMs: 2500 });
    const result = scoreLocalAiBenchmarks([low, high]);
    const lowScore = result.scored.find(({ modelId }) => modelId === "lower-resource")!;
    const highScore = result.scored.find(({ modelId }) => modelId === "higher-resource")!;
    expect(lowScore.dimensions.speed).toBe(50);
    expect(highScore.dimensions.speed).toBe(50);
    expect(lowScore.dimensions.ramEfficiency).toBe(100);
    expect(highScore.dimensions.ramEfficiency).toBe(0);
    expect(lowScore.dimensions.startup).toBe(100);
    expect(highScore.dimensions.startup).toBe(0);

    const constant = scoreLocalAiBenchmarks([evidence("same-a"), evidence("same-b")]);
    expect(constant.scored.every((item) => item.dimensions.speed === 100 && item.dimensions.ramEfficiency === 100 && item.dimensions.startup === 100)).toBe(true);
  });

  it("applies configurable weights with an auditable weighted-sum result", () => {
    const weights = { quality: 1, speed: 0, ramEfficiency: 0, reliability: 0, startup: 0 };
    const result = scoreLocalAiBenchmarks([
      evidence("q70", { qualityScore: 70 }),
      evidence("q90", { qualityScore: 90 }),
    ], { weights });
    expect(result.scored.map(({ overallScore }) => overallScore)).toEqual([70, 90]);
    expect(result.weights).toEqual(weights);
  });

  it("chooses different evidence-based results for Balance, Performance, and Fast", () => {
    const balance = recommendLocalAiModel(profileFixtures, "BALANCE");
    const performance = recommendLocalAiModel(profileFixtures, "PERFORMANCE");
    const fast = recommendLocalAiModel(profileFixtures, "FAST", {
      minimumQualityScore: 75,
      minimumReliabilityScore: 0.9,
    });
    expect(balance.recommendation?.modelId).toBe("measured-balance");
    expect(performance.recommendation?.modelId).toBe("quality-evidence");
    expect(fast.recommendation?.modelId).toBe("measured-fast");
    expect(fast.explanation).toContain("test-run-measured-fast");
    expect(fast.explanation).toMatch(/does not change manual selection/i);
  });

  it("applies minimum quality and reliability gates, including FAST requirements", () => {
    const records = [
      evidence("below-quality", { qualityScore: 69, reliabilityScore: 0.99 }),
      evidence("below-reliability", { qualityScore: 90, reliabilityScore: 0.79 }),
      evidence("acceptable", { qualityScore: 70, reliabilityScore: 0.8 }),
    ];
    const result = recommendLocalAiModel(records, "FAST", {
      minimumQualityScore: 70,
      minimumReliabilityScore: 0.8,
    });
    expect(result.recommendation?.modelId).toBe("acceptable");
    expect(result.excluded.map(({ reason }) => reason)).toEqual([
      "quality below minimum (69 < 70)",
      "reliability below minimum (0.79 < 0.8)",
    ]);
    expect(() => recommendLocalAiModel(records, "FAST")).toThrow(/explicit minimumQualityScore and minimumReliabilityScore/i);
    expect(recommendLocalAiModel(records, "FAST", { minimumQualityScore: 100, minimumReliabilityScore: 1 }).recommendation).toBeNull();
  });

  it("uses stable lexical tie-breaks independent of record order for every profile", () => {
    const tied = [evidence("zeta"), evidence("alpha")];
    for (const profile of ["BALANCE", "PERFORMANCE"] as const) {
      expect(recommendLocalAiModel(tied, profile).recommendation?.modelId).toBe("alpha");
      expect(recommendLocalAiModel([...tied].reverse(), profile).recommendation?.modelId).toBe("alpha");
    }
    const fastOptions = { minimumQualityScore: 0, minimumReliabilityScore: 0 };
    expect(recommendLocalAiModel(tied, "FAST", fastOptions).recommendation?.modelId).toBe("alpha");
    expect(recommendLocalAiModel([...tied].reverse(), "FAST", fastOptions).recommendation?.modelId).toBe("alpha");
  });

  it("uses verified quality as the Performance primary key despite lower aggregate balance", () => {
    const lowQualityButFast = evidence("quick", {
      qualityScore: 70,
      firstTokenLatencyMs: 50,
      tokensPerSecond: 60,
      peakRamMb: 1000,
      reliabilityScore: 0.99,
    });
    const highQuality = evidence("capable", {
      qualityScore: 95,
      firstTokenLatencyMs: 900,
      tokensPerSecond: 5,
      peakRamMb: 8000,
      reliabilityScore: 0.9,
    });
    expect(recommendLocalAiModel([lowQualityButFast, highQuality], "PERFORMANCE").recommendation?.modelId).toBe("capable");
    expect(recommendLocalAiModel([lowQualityButFast, highQuality], "BALANCE").recommendation?.modelId).toBe("quick");
  });

  it("returns no-eligible-models when resources or profile thresholds reject all verified evidence", () => {
    const result = recommendLocalAiModel([evidence("too-large", { peakRamMb: 3000 })], "BALANCE", {
      resourceLimits: { maxPeakRamMb: 2000 },
    });
    expect(result.status).toBe("no-eligible-models");
    expect(result.recommendation).toBeNull();
  });

  it("rejects incomplete, out-of-range, non-finite, and non-unit weight sets", () => {
    expect(() => validateLocalAiScoringWeights({ quality: 1 })).toThrow(/every scoring dimension/i);
    expect(() => validateLocalAiScoringWeights({ ...DEFAULT_LOCAL_AI_SCORING_WEIGHTS, speed: -0.1 })).toThrow(/speed.*\[0, 1\]/i);
    expect(() => validateLocalAiScoringWeights({ ...DEFAULT_LOCAL_AI_SCORING_WEIGHTS, speed: Number.NaN })).toThrow(/speed.*\[0, 1\]/i);
    expect(() => validateLocalAiScoringWeights({ ...DEFAULT_LOCAL_AI_SCORING_WEIGHTS, speed: 0.2, unexpected: 0 })).toThrow(/unknown scoring weight/i);
    expect(() => validateLocalAiScoringWeights({ ...DEFAULT_LOCAL_AI_SCORING_WEIGHTS, speed: 0.3 })).toThrow(/sum to 1/i);
  });

  it("rejects invalid resource and threshold ranges rather than silently clamping them", () => {
    const record = [evidence("any")];
    expect(() => scoreLocalAiBenchmarks(record, { resourceLimits: { maxPeakRamMb: 0 } })).toThrow(/maxPeakRamMb/i);
    expect(() => scoreLocalAiBenchmarks(record, { resourceLimits: { maxCpuUtilizationPercent: 101 } })).toThrow(/maxCpuUtilizationPercent/i);
    expect(() => recommendLocalAiModel(record, "BALANCE", { minimumQualityScore: 101 })).toThrow(/minimumQualityScore/i);
    expect(() => recommendLocalAiModel(record, "BALANCE", { minimumReliabilityScore: -0.1 })).toThrow(/minimumReliabilityScore/i);
    expect(() => recommendLocalAiModel(record, "UNKNOWN" as never)).toThrow(/profile must be/i);
  });
});
