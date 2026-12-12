import { describe, expect, it, vi } from "vitest";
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
        findPriorAttempts: vi.fn(async () => [{ outcome: "FAIL", content: "wp7-bounded-task-v1 task=old method=method:failed-before outcome=failed" }]),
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
});
