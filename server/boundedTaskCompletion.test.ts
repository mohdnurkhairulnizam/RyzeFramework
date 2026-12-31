import { describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import { runBoundedTaskCompletion } from "./boundedTaskCompletion";

const base = {
  ownerId: 7,
  taskId: "task_wp7test01",
  goal: "complete the safe local task",
};

describe("WP-7 bounded task completion loop", () => {
  it("uses a different method after failure and verifies the successful result", async () => {
    const records: string[] = [];
    const executePrimary = vi.fn(async () => { throw new Error("temporary primary failure"); });
    const executeFallback = vi.fn(async () => ({ ok: true }));
    const result = await runBoundedTaskCompletion({
      ...base,
      methods: [
        { id: "method:primary", label: "Primary", execute: executePrimary, verify: () => ({ ok: false, reason: "primary result invalid" }) },
        { id: "method:fallback", label: "Fallback", execute: executeFallback, verify: value => ({ ok: value.ok, reason: "fallback result verified" }) },
      ],
      dependencies: {
        findPriorAttempts: vi.fn(async () => []),
        recordAttempt: vi.fn(async (_owner, input) => records.push(`${input.attempt.methodId}:${input.attempt.outcome}`)),
      },
    });

    expect(result.status).toBe("completed");
    expect(result.stopReason).toBe("success");
    expect(result.attempts.map(attempt => attempt.methodId)).toEqual(["method:primary", "method:fallback"]);
    expect(executePrimary).toHaveBeenCalledTimes(1);
    expect(executeFallback).toHaveBeenCalledTimes(1);
    expect(records).toEqual(["method:primary:failed", "method:fallback:success"]);
  });

  it("skips a method that previously failed for the same owner-scoped goal", async () => {
    const executeFailed = vi.fn(async () => ({ ok: true }));
    const executeNew = vi.fn(async () => ({ ok: true }));
    const result = await runBoundedTaskCompletion({
      ...base,
      methods: [
        { id: "method:failed-before", label: "Previously failed", execute: executeFailed, verify: () => ({ ok: true, reason: "should not run" }) },
        { id: "method:new", label: "New method", execute: executeNew, verify: () => ({ ok: true, reason: "new result verified" }) },
      ],
      dependencies: {
        findPriorAttempts: vi.fn(async () => [{ outcome: "FAIL", content: 'wp7-bounded-task-v1 task=old attempt={"version":2,"goalDigest":"18117a9942fe0d55fa7ece431f9c4e138095a451e6f5452277937231c5b6e1c4","methodDigest":"dee9b359fc8144ce2bee85610f6a846066d2b89ed111605102d3c7df6462073e"}' }]),
        recordAttempt: vi.fn(async () => undefined),
      },
    });

    expect(result.status).toBe("completed");
    expect(result.replayedPriorFailures).toEqual(["method:failed-before"]);
    expect(result.attempts[0]).toMatchObject({ methodId: "method:failed-before", outcome: "skipped", verification: "not_run" });
    expect(executeFailed).not.toHaveBeenCalled();
    expect(executeNew).toHaveBeenCalledTimes(1);
  });

  it("stops at the attempt limit and never loops indefinitely", async () => {
    const execute = vi.fn(async () => { throw new Error("persistent failure"); });
    const result = await runBoundedTaskCompletion({
      ...base,
      methods: [
        { id: "method:one", label: "One", execute, verify: () => ({ ok: false, reason: "not reached" }) },
        { id: "method:two", label: "Two", execute, verify: () => ({ ok: false, reason: "not reached" }) },
        { id: "method:three", label: "Three", execute, verify: () => ({ ok: false, reason: "not reached" }) },
      ],
      maxAttempts: 2,
      dependencies: { findPriorAttempts: vi.fn(async () => []), recordAttempt: vi.fn(async () => undefined) },
    });

    expect(result).toMatchObject({ status: "stopped", stopReason: "attempt_limit" });
    expect(result.attempts).toHaveLength(2);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("records verification failures and stops when all methods fail", async () => {
    const result = await runBoundedTaskCompletion({
      ...base,
      methods: [{ id: "method:unverified", label: "Unverified", execute: async () => ({ value: "bad" }), verify: () => ({ ok: false, reason: "result did not pass verification" }) }],
      dependencies: { findPriorAttempts: vi.fn(async () => []), recordAttempt: vi.fn(async () => undefined) },
    });
    expect(result.status).toBe("stopped");
    expect(result.stopReason).toBe("all_methods_failed");
    expect(result.attempts[0]).toMatchObject({ outcome: "failed", verification: "failed", reason: "result did not pass verification" });
  });

  it("rejects unsafe loop configuration before executing any method", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    await expect(runBoundedTaskCompletion({ ...base, maxAttempts: 6, methods: [{ id: "method:one", label: "One", execute, verify: () => ({ ok: true, reason: "ok" }) }] })).rejects.toThrow(/maxAttempts/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("times out a hanging primary, aborts cooperatively, and never starts fallback", async () => {
    let seenSignal: AbortSignal | undefined;
    const primary = vi.fn(({ signal }: { signal: AbortSignal }) => { seenSignal = signal; return new Promise<never>(() => undefined); });
    const fallback = vi.fn(async () => "late fallback");
    const records: any[] = [];
    const result = await runBoundedTaskCompletion({ ...base, maxDurationMs: 100, methods: [
      { id: "method:hanging", label: "hang", execute: primary, verify: () => ({ ok: true, reason: "not reached" }) },
      { id: "method:fallback", label: "fallback", execute: fallback, verify: () => ({ ok: true, reason: "not reached" }) },
    ], dependencies: { findPriorAttempts: vi.fn(async () => []), recordAttempt: vi.fn(async (_owner, row) => records.push(row.attempt)) } });
    expect(result).toMatchObject({ status: "stopped", stopReason: "time_limit" });
    expect(seenSignal?.aborted).toBe(true);
    expect(fallback).not.toHaveBeenCalled();
    expect(records[0].reason).toContain("uncertain");
  });

  it("uses the absolute fake-clock budget to interrupt a never-settling method", async () => {
    let reads = 0;
    let observed: AbortSignal | undefined;
    const primary = vi.fn(({ signal }: { signal: AbortSignal }) => { observed = signal; return new Promise<never>(() => undefined); });
    const fallback = vi.fn(async () => "must not run");
    const result = await runBoundedTaskCompletion({ ...base, maxDurationMs: 100, methods: [
      { id: "method:clockhang", label: "clock hang", execute: primary, verify: () => ({ ok: true, reason: "unreachable" }) },
      { id: "method:fallback", label: "fallback", execute: fallback, verify: () => ({ ok: true, reason: "unreachable" }) },
    ], dependencies: { now: () => [0, 0, 100][Math.min(reads++, 2)]!, findPriorAttempts: vi.fn(async () => []), recordAttempt: vi.fn(async () => undefined) } });
    expect(result).toMatchObject({ status: "stopped", stopReason: "time_limit" });
    expect(observed?.aborted).toBe(true);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("times out a hanging verifier and does not accept a late verification", async () => {
    let verifierSignal: AbortSignal | undefined;
    let resolveVerification!: (value: { ok: boolean; reason: string }) => void;
    const verify = vi.fn((_value: string, { signal }: { signal: AbortSignal }) => { verifierSignal = signal; return new Promise<{ ok: boolean; reason: string }>(resolve => { resolveVerification = resolve; }); });
    const fallback = vi.fn(async () => "fallback");
    const run = runBoundedTaskCompletion({ ...base, maxDurationMs: 100, methods: [
      { id: "method:verifyhang", label: "verify hang", execute: async () => "done", verify },
      { id: "method:fallback", label: "fallback", execute: fallback, verify: () => ({ ok: true, reason: "ok" }) },
    ], dependencies: { findPriorAttempts: vi.fn(async () => []), recordAttempt: vi.fn(async () => undefined) } });
    const result = await run;
    resolveVerification({ ok: true, reason: "late success" });
    expect(result).toMatchObject({ status: "stopped", stopReason: "time_limit" });
    expect(verifierSignal?.aborted).toBe(true);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("stops on caller cancellation without replaying a fallback", async () => {
    const controller = new AbortController();
    const primary = vi.fn(({ signal }: { signal: AbortSignal }) => new Promise<never>(() => { controller.signal.addEventListener("abort", () => { expect(signal.aborted).toBe(true); }); }));
    const fallback = vi.fn(async () => "no");
    const resultPromise = runBoundedTaskCompletion({ ...base, signal: controller.signal, methods: [
      { id: "method:cancel", label: "cancel", execute: primary, verify: () => ({ ok: true, reason: "no" }) },
      { id: "method:fallback", label: "fallback", execute: fallback, verify: () => ({ ok: true, reason: "no" }) },
    ], dependencies: { findPriorAttempts: vi.fn(async () => []), recordAttempt: vi.fn(async () => undefined) } });
    await vi.waitFor(() => expect(primary).toHaveBeenCalled());
    controller.abort();
    const result = await resultPromise;
    expect(result.stopReason).toBe("interrupted");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("matches structured method digests exactly, ignores malformed legacy records, and scopes wildcard goals", async () => {
    const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
    const goal = "goal%_needle";
    const failedPrefix = JSON.stringify({ version: 2, goalDigest: digest(goal), methodDigest: digest("method:prefix-long") });
    const records = [
      { outcome: "FAIL", content: `wp7-bounded-task-v1 task=x attempt=${failedPrefix}` },
      ...Array.from({ length: 11 }, (_, i) => ({ outcome: "FAIL", content: `malformed ${i}` })),
      { outcome: "FAIL", content: "wp7-bounded-task-v1 task=x method=method:prefix-long goal=some other goal" },
    ];
    const run = await runBoundedTaskCompletion({ ...base, goal, methods: [
      { id: "method:prefix", label: "prefix", execute: vi.fn(async () => "yes"), verify: () => ({ ok: true, reason: "ok" }) },
      { id: "method:prefix-long", label: "long", execute: vi.fn(async () => "yes"), verify: () => ({ ok: true, reason: "ok" }) },
    ], dependencies: { findPriorAttempts: vi.fn(async () => records), recordAttempt: vi.fn(async () => undefined) } });
    expect(run.replayedPriorFailures).toEqual(["method:prefix-long"]);
    expect(run.attempts[0]).toMatchObject({ methodId: "method:prefix", outcome: "success" });
    expect(run.status).toBe("completed");
  });

  it("keeps the same goal and method history isolated by owner", async () => {
    const findPriorAttempts = vi.fn(async (ownerId: number) => ownerId === 7 ? [{ outcome: "FAIL", content: "wp7-bounded-task-v1 task=old goal=complete the safe local task method=method:shared outcome=failed" }] : []);
    const executions = [vi.fn(async () => "ok"), vi.fn(async () => "ok")];
    const runOwner = (ownerId: number, execute: typeof executions[number]) => runBoundedTaskCompletion({ ...base, ownerId, methods: [{ id: "method:shared", label: "shared", execute, verify: () => ({ ok: true, reason: "verified" }) }], dependencies: { findPriorAttempts, recordAttempt: vi.fn(async () => undefined) } });
    const first = await runOwner(7, executions[0]!);
    const second = await runOwner(8, executions[1]!);
    expect(first.attempts[0]).toMatchObject({ outcome: "skipped" });
    expect(executions[0]).not.toHaveBeenCalled();
    expect(second.status).toBe("completed");
    expect(executions[1]).toHaveBeenCalledOnce();
    expect(findPriorAttempts).toHaveBeenNthCalledWith(1, 7, expect.any(String));
    expect(findPriorAttempts).toHaveBeenNthCalledWith(2, 8, expect.any(String));
  });

  it("withholds secret-like failure and verification markers from attempt evidence", async () => {
    const marker = "FAKE_SECRET_MARKER_1938";
    const records: any[] = [];
    const result = await runBoundedTaskCompletion({ ...base, methods: [
      { id: "method:throws", label: "safe", execute: async () => { throw new Error(`password: ${marker}abcdefghijk`); }, verify: () => ({ ok: false, reason: "unused" }) },
      { id: "method:verify", label: "safe", execute: async () => "ok", verify: () => ({ ok: false, reason: `Bearer ${marker}1234567890123456` }) },
    ], dependencies: { findPriorAttempts: vi.fn(async () => []), recordAttempt: vi.fn(async (_owner, row) => records.push(row.attempt)) } });
    expect(result.status).toBe("stopped");
    expect(JSON.stringify(records)).not.toContain(marker);
    expect(JSON.stringify(result.attempts)).not.toContain(marker);
    expect(records[0].reason).toContain("credential safety");
  });
});
