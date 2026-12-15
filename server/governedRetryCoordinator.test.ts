import { describe, expect, it, vi } from "vitest";
import { runBoundedGovernedRetry } from "./governedRetryCoordinator";

describe("bounded governed retry executor", () => {
  it("uses a distinct declared fallback after a failed primary method", async () => {
    const primary = vi.fn(async () => ({ status: "failed" as const, failureCategory: "process" }));
    const fallback = vi.fn(async () => ({ status: "succeeded" as const, resultDigest: "digest-ok" }));
    const result = await runBoundedGovernedRetry({ budget: { maxAttempts: 2, maxRecoveryAttempts: 2, attempted: 0, recoveries: 0 }, timeLimitSeconds: 30, methods: [{ methodKey: "opencode.primary", execute: primary }, { methodKey: "opencode.fallback", execute: fallback }] });
    expect(result).toMatchObject({ status: "succeeded", attempts: 2, stopReason: "verified_success", resultDigest: "digest-ok" });
    expect(primary).toHaveBeenCalledOnce();
    expect(fallback).toHaveBeenCalledOnce();
  });

  it("does not repeat a known-bad method and reports bounded exhaustion", async () => {
    const method = vi.fn(async () => ({ status: "failed" as const, failureCategory: "timeout" }));
    const result = await runBoundedGovernedRetry({ budget: { maxAttempts: 3, maxRecoveryAttempts: 2, attempted: 0, recoveries: 0 }, timeLimitSeconds: 30, methods: [{ methodKey: "opencode.timeout", execute: method }, { methodKey: "opencode.timeout2", execute: method }] });
    expect(result.status).toBe("stopped");
    expect(result.stopReason).toBe("methods_exhausted:timeout");
    expect(method).toHaveBeenCalledTimes(2);
  });

  it("stops before executing when the time budget is exhausted", async () => {
    const execute = vi.fn(async () => ({ status: "succeeded" as const }));
    let reads = 0;
    const result = await runBoundedGovernedRetry({ budget: { maxAttempts: 1, maxRecoveryAttempts: 1, attempted: 0, recoveries: 0 }, timeLimitSeconds: 1, now: () => reads++ === 0 ? 0 : 1001, methods: [{ methodKey: "opencode.late", execute }] });
    expect(result).toMatchObject({ status: "stopped", stopReason: "time_limit_exhausted" });
    expect(execute).not.toHaveBeenCalled();
  });
});
