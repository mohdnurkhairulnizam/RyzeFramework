import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { executeOpenCodeToolCall, MAX_OPEN_CODE_TOOL_TIMEOUT_MS } from "./openCodeToolExecutor";
import { MAX_OPENCODE_TOOL_TIMEOUT_MS, OpenCodeToolRegistry } from "./openCodeToolPolicy";

function makeRegistry() {
  const registry = new OpenCodeToolRegistry();
  registry.register({
    name: "read_value",
    description: "Read a synthetic owner-scoped value.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"], additionalProperties: false },
    validateInput: value => z.object({ key: z.string().regex(/^key_[a-z0-9_-]+$/) }).strict().parse(value),
    execute: async input => ({ value: `value-for-${(input as { key: string }).key}` }),
    validateResult: value => z.object({ value: z.string().max(200) }).strict().parse(value),
    maxResultBytes: 200,
  });
  registry.register({
    name: "slow_operation",
    description: "Run a synthetic operation that intentionally exceeds its timeout.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => z.object({}).strict().parse(value),
    execute: async () => new Promise(resolve => setTimeout(() => resolve({ ok: true }), 30)),
    validateResult: value => z.object({ ok: z.boolean() }).strict().parse(value),
    timeoutMs: 5,
  });
  registry.register({
    name: "failing_operation",
    description: "Run a synthetic operation that fails.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => z.object({}).strict().parse(value),
    execute: async () => { throw new Error("private credential should not leak"); },
    validateResult: value => z.object({ ok: z.boolean() }).strict().parse(value),
  });
  registry.register({
    name: "large_result",
    description: "Return a synthetic oversized result.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => z.object({}).strict().parse(value),
    execute: async () => ({ value: "x".repeat(500) }),
    validateResult: value => z.object({ value: z.string() }).strict().parse(value),
    maxResultBytes: 100,
  });
  registry.register({
    name: "controlled_operation",
    description: "Run a synthetic controlled operation after owner confirmation.",
    risk: "L2_CONTROLLED_EXECUTION",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validateInput: value => z.object({}).strict().parse(value),
    execute: async () => ({ ok: true }),
    validateResult: value => z.object({ ok: z.boolean() }).strict().parse(value),
  });
  return registry;
}

const context = (overrides: Record<string, unknown> = {}) => ({
  ownerId: 7,
  origin: { kind: "synthetic" as const, ownerId: 7 },
  requestedBy: "model" as const,
  ownerConfirmed: false,
  runtime: "synthetic" as const,
  maximumRisk: "L1_LOCAL_WRITE" as const,
  ...overrides,
});

describe("bounded OpenCode tool executor", () => {
  afterEach(() => vi.useRealTimers());

  it("allows a registered 60-second synthetic tool to finish after the old 30-second ceiling", async () => {
    expect(MAX_OPEN_CODE_TOOL_TIMEOUT_MS).toBe(MAX_OPENCODE_TOOL_TIMEOUT_MS);
    expect(MAX_OPENCODE_TOOL_TIMEOUT_MS).toBe(60_000);
    vi.useFakeTimers();
    const registry = new OpenCodeToolRegistry();
    const execute = vi.fn(async () => new Promise(resolve => {
      setTimeout(() => resolve({ ok: true }), 45_000);
    }));
    registry.register({
      name: "cold_windows_helper",
      description: "Synthetic helper with a permitted cold Windows startup delay.",
      risk: "L1_LOCAL_WRITE",
      inputSchema: { type: "object", additionalProperties: false },
      validateInput: value => z.object({}).strict().parse(value),
      execute,
      validateResult: value => z.object({ ok: z.literal(true) }).strict().parse(value),
      timeoutMs: MAX_OPENCODE_TOOL_TIMEOUT_MS,
    });

    const pending = executeOpenCodeToolCall(registry, "cold_windows_helper", {}, context());
    await vi.advanceTimersByTimeAsync(30_001);
    expect(execute).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(14_999);
    await expect(pending).resolves.toMatchObject({ status: "completed", value: { ok: true } });
    expect(vi.getTimerCount()).toBe(0);
    expect(() => registry.register({
      ...registry.get("cold_windows_helper")!,
      name: "over_limit_helper",
      timeoutMs: MAX_OPENCODE_TOOL_TIMEOUT_MS + 1,
    })).toThrow(/between 1 and 60000 milliseconds/);
  });

  it("executes an authorized tool and returns only validated output", async () => {
    const result = await executeOpenCodeToolCall(makeRegistry(), "read_value", { key: "key_alpha" }, context());
    expect(result.status).toBe("completed");
    if (result.status === "completed") {
      expect(result.value).toEqual({ value: "value-for-key_alpha" });
      expect(result.audit.decision).toBe("result_validated");
      expect(result.audit.ownerId).toBe(7);
    }
  });

  it("preserves confirmation requirements instead of executing controlled tools", async () => {
    const pending = await executeOpenCodeToolCall(makeRegistry(), "controlled_operation", {}, context({ maximumRisk: "L2_CONTROLLED_EXECUTION" }));
    expect(pending.status).toBe("confirmation_required");

    const confirmed = await executeOpenCodeToolCall(makeRegistry(), "controlled_operation", {}, context({ maximumRisk: "L2_CONTROLLED_EXECUTION", ownerConfirmed: true }));
    expect(confirmed.status).toBe("completed");
  });

  it("times out a slow tool and sanitizes callback failures", async () => {
    const timedOut = await executeOpenCodeToolCall(makeRegistry(), "slow_operation", {}, context());
    expect(timedOut.status).toBe("execution_timed_out");

    const failed = await executeOpenCodeToolCall(makeRegistry(), "failing_operation", {}, context());
    expect(failed.status).toBe("execution_failed");
    expect(JSON.stringify(failed)).not.toContain("private credential");
  });

  it("rejects oversized and malformed results", async () => {
    const oversized = await executeOpenCodeToolCall(makeRegistry(), "large_result", {}, context());
    expect(oversized.status).toBe("result_rejected");

    const malformedRegistry = new OpenCodeToolRegistry();
    malformedRegistry.register({
      name: "malformed_result",
      description: "Return a result that fails its declared schema.",
      risk: "L0_READ",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      validateInput: value => z.object({}).strict().parse(value),
      execute: async () => ({ wrong: true }),
      validateResult: value => z.object({ expected: z.string() }).strict().parse(value),
    });
    const malformed = await executeOpenCodeToolCall(malformedRegistry, "malformed_result", {}, context());
    expect(malformed.status).toBe("result_rejected");
  });
});
