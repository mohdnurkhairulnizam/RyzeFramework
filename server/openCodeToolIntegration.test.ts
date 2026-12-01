import { describe, expect, it } from "vitest";
import { z } from "zod";
import { executeSyntheticOpenCodeToolRequest } from "./openCodeToolIntegration";
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";

function registry() {
  const value = new OpenCodeToolRegistry();
  value.register({
    name: "read_value",
    description: "Read a synthetic value.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"], additionalProperties: false },
    validateInput: input => z.object({ key: z.string() }).strict().parse(input),
    execute: async input => ({ value: `ok:${(input as { key: string }).key}` }),
    validateResult: output => z.object({ value: z.string() }).strict().parse(output),
  });
  return value;
}

const request = (overrides: Record<string, unknown> = {}) => ({
  sessionId: "ses_1234567890",
  toolName: "read_value",
  input: { key: "alpha" },
  ownerId: 42,
  origin: { kind: "synthetic" as const, ownerId: 42 },
  ownerConfirmed: false,
  maximumRisk: "L0_READ" as const,
  ...overrides,
});

describe("OpenCode tool integration facade", () => {
  it("rejects malformed session identifiers before execution", async () => {
    const result = await executeSyntheticOpenCodeToolRequest(registry(), request({ sessionId: "bad" }));
    expect(result.status).toBe("rejected");
    expect(result.audit.reason).toContain("session");
  });

  it("binds synthetic execution to the owner origin and validates the result", async () => {
    const result = await executeSyntheticOpenCodeToolRequest(registry(), request());
    expect(result.status).toBe("completed");
    if (result.status === "completed") expect(result.value).toEqual({ value: "ok:alpha" });
  });

  it("rejects an origin belonging to another owner", async () => {
    const result = await executeSyntheticOpenCodeToolRequest(registry(), request({ origin: { kind: "synthetic", ownerId: 99 } }));
    expect(result.status).toBe("rejected");
    expect(result.audit.reason).toContain("origin");
  });
});
