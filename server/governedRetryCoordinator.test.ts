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

  it("does not replay after an interrupted governed outcome", async () => {
    const primary = vi.fn(async () => ({ status: "interrupted" as const, failureCategory: "timeout" }));
    const fallback = vi.fn(async () => ({ status: "succeeded" as const, resultDigest: "must-not-run" }));
    const result = await runBoundedGovernedRetry({ budget: { maxAttempts: 2, maxRecoveryAttempts: 1, attempted: 0, recoveries: 0 }, timeLimitSeconds: 5, methods: [{ methodKey: "opencode.primary", execute: primary }, { methodKey: "opencode.repair", execute: fallback }] });
    expect(result).toMatchObject({ status: "stopped", stopReason: "interrupted_uncertain" });
    expect(fallback).not.toHaveBeenCalled();
  });

  it("aborts and stops without fallback when a primary ignores its cooperative signal", async () => {
    let observed: AbortSignal | undefined;
    const primary = vi.fn(({ signal }: { signal: AbortSignal }) => { observed = signal; return new Promise<never>(() => undefined); });
    const fallback = vi.fn(async () => ({ status: "succeeded" as const }));
    const result = await runBoundedGovernedRetry({ budget: { maxAttempts: 2, maxRecoveryAttempts: 1, attempted: 0, recoveries: 0 }, timeLimitSeconds: 1, now: (() => { let time = 0; return () => { time += 600; return time; }; })(), methods: [{ methodKey: "opencode.primary", execute: primary }, { methodKey: "opencode.repair", execute: fallback }] });
    expect(result.status).toBe("stopped");
    expect(result.stopReason).toMatch(/time_limit/);
    expect(primary).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
    expect(observed?.aborted).toBe(true);
  });

  it("rejects a late success at settlement even when the timeout callback has not run", async () => {
    let reads = 0;
    const now = () => [0, 0, 0, 1_000][Math.min(reads++, 3)]!;
    const primary = vi.fn(async () => ({ status: "succeeded" as const, resultDigest: "too-late" }));
    const fallback = vi.fn(async () => ({ status: "succeeded" as const, resultDigest: "must-not-run" }));
    const result = await runBoundedGovernedRetry({ budget: { maxAttempts: 2, maxRecoveryAttempts: 1, attempted: 0, recoveries: 0 }, timeLimitSeconds: 1, now, methods: [{ methodKey: "opencode.primary", execute: primary }, { methodKey: "opencode.repair", execute: fallback }] });
    expect(result).toMatchObject({ status: "stopped", stopReason: "time_limit_exhausted_uncertain" });
    expect(result.history[0]).toMatchObject({ status: "interrupted", failureCategory: "timeout" });
    expect(fallback).not.toHaveBeenCalled();
  });
});
