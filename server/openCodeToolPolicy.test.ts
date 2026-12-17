import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  OpenCodeToolRegistry,
  authorizeOpenCodeToolCall,
  toolDefinitionsForModel,
  validateOpenCodeToolResult,
} from "./openCodeToolPolicy";

const registry = () => {
  const value = new OpenCodeToolRegistry();
  value.register({
    name: "read_note",
    description: "Read one owner-authorized note.",
    risk: "L0_READ",
    inputSchema: { type: "object", properties: { noteId: { type: "string" } }, required: ["noteId"], additionalProperties: false },
    validateInput: value => z.object({ noteId: z.string().regex(/^note_[a-z0-9_-]+$/) }).strict().parse(value),
    execute: async input => ({ content: `note:${(input as { noteId: string }).noteId}` }),
    validateResult: value => z.object({ content: z.string().max(1000) }).strict().parse(value),
  });
  value.register({
    name: "create_draft",
    description: "Create a temporary local draft.",
    risk: "L1_LOCAL_WRITE",
    inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false },
    validateInput: value => z.object({ title: z.string().trim().min(1).max(100) }).strict().parse(value),
    execute: async input => ({ fileId: `file_${(input as { title: string }).title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` }),
    validateResult: value => z.object({ fileId: z.string().regex(/^file_[a-z0-9_-]+$/) }).strict().parse(value),
  });
  value.register({
    name: "run_approved_processor",
    description: "Run one owner-approved bounded processor.",
    risk: "L2_CONTROLLED_EXECUTION",
    inputSchema: { type: "object", properties: { jobId: { type: "string" } }, required: ["jobId"], additionalProperties: false },
    validateInput: value => z.object({ jobId: z.string().regex(/^job_[a-z0-9_-]+$/) }).strict().parse(value),
    execute: async () => ({ status: "completed" as const }),
    validateResult: value => z.object({ status: z.literal("completed") }).strict().parse(value),
  });
  return value;
};

const context = (overrides: Partial<Parameters<typeof authorizeOpenCodeToolCall>[3]> = {}) => ({
  ownerId: 42,
  origin: { kind: "telegram" as const, ownerId: 42, chatId: "chat-1", senderId: "sender-1" },
  requestedBy: "model" as const,
  ownerConfirmed: false,
  runtime: "synthetic" as const,
  maximumRisk: "L1_LOCAL_WRITE" as const,
  ...overrides,
});

describe("external OpenCode tool policy", () => {
  it("allows at most 60 seconds for bounded Windows sandbox startup", () => {
    const definition = registry().get("read_note")!;
    const bounded = new OpenCodeToolRegistry();
    bounded.register({ ...definition, name: "sandboxed_read", timeoutMs: 60_000 });
    expect(bounded.get("sandboxed_read")?.timeoutMs).toBe(60_000);
    expect(() => bounded.register({ ...definition, name: "unbounded_read", timeoutMs: 60_001 })).toThrow(/1 and 60000 milliseconds/);
  });

  it("rejects unknown tools and keeps the runtime deny-by-default", () => {
    const result = authorizeOpenCodeToolCall(registry(), "delete_everything", {}, context());
    expect(result.decision).toBe("rejected");
    expect(result.audit.reason).toContain("Unknown");

    const disabled = authorizeOpenCodeToolCall(registry(), "read_note", { noteId: "note_1" }, context({ runtime: "disabled" }));
    expect(disabled.decision).toBe("rejected");
    expect(disabled.audit.reason).toContain("disabled");
  });

  it("rejects an origin that is not bound to the authenticated owner", () => {
    const result = authorizeOpenCodeToolCall(registry(), "read_note", { noteId: "note_1" }, context({ origin: { kind: "telegram", ownerId: 99 } }));
    expect(result.decision).toBe("rejected");
    expect(result.audit.reason).toContain("origin");
  });

  it("validates inputs before allowing a low-risk tool", () => {
    const allowed = authorizeOpenCodeToolCall(registry(), "read_note", { noteId: "note_1" }, context());
    expect(allowed.decision).toBe("allowed");
    if (allowed.decision === "allowed") expect(allowed.input).toEqual({ noteId: "note_1" });

    const invalid = authorizeOpenCodeToolCall(registry(), "read_note", { noteId: "../secrets" }, context());
    expect(invalid.decision).toBe("rejected");
    expect(invalid.audit.reason).toContain("input");
  });

  it("rejects a tool above the active risk ceiling", () => {
    const result = authorizeOpenCodeToolCall(registry(), "run_approved_processor", { jobId: "job_1" }, context({ maximumRisk: "L1_LOCAL_WRITE" }));
    expect(result.decision).toBe("rejected");
    expect(result.audit.reason).toContain("risk");
  });

  it("requires explicit owner confirmation for controlled execution", () => {
    const pending = authorizeOpenCodeToolCall(registry(), "run_approved_processor", { jobId: "job_1" }, context({ maximumRisk: "L2_CONTROLLED_EXECUTION" }));
    expect(pending.decision).toBe("confirmation_required");

    const allowed = authorizeOpenCodeToolCall(registry(), "run_approved_processor", { jobId: "job_1" }, context({ maximumRisk: "L2_CONTROLLED_EXECUTION", ownerConfirmed: true }));
    expect(allowed.decision).toBe("allowed");
  });

  it("validates results and rejects invalid output without exposing values in audit", () => {
    const allowed = authorizeOpenCodeToolCall(registry(), "read_note", { noteId: "note_1", secret: "do-not-log" }, context());
    expect(allowed.decision).toBe("rejected");

    const validCall = authorizeOpenCodeToolCall(registry(), "read_note", { noteId: "note_1" }, context());
    expect(validCall.decision).toBe("allowed");
    if (validCall.decision !== "allowed") return;

    const valid = validateOpenCodeToolResult(validCall, { content: "safe" });
    expect(valid.ok).toBe(true);
    expect(valid.audit.ownerId).toBe(42);
    expect(JSON.stringify(valid.audit)).not.toContain("safe");

    const invalid = validateOpenCodeToolResult(validCall, { content: 42 });
    expect(invalid.ok).toBe(false);
  });

  it("exports only tool schemas and never executable functions to the model", () => {
    const exported = toolDefinitionsForModel(registry());
    expect(exported).toHaveLength(3);
    expect(exported[0]).toMatchObject({ type: "function", function: { name: "read_note" } });
    expect(JSON.stringify(exported)).not.toContain("validateInput");
    expect(JSON.stringify(exported)).not.toContain("validateResult");
  });
});
