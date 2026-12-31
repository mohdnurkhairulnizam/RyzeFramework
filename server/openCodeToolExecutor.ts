import {
  authorizeOpenCodeToolCall,
  type OpenCodeToolCallContext,
  OpenCodeToolRegistry,
  validateOpenCodeToolResult,
  type ToolAuditRecord,
  type ToolAuthorization,
  MAX_OPENCODE_TOOL_TIMEOUT_MS,
} from "./openCodeToolPolicy";

export const DEFAULT_OPEN_CODE_TOOL_TIMEOUT_MS = 5_000;
export const MAX_OPEN_CODE_TOOL_TIMEOUT_MS = MAX_OPENCODE_TOOL_TIMEOUT_MS;
export const DEFAULT_OPEN_CODE_TOOL_RESULT_BYTES = 256_000;
export const MAX_OPEN_CODE_TOOL_RESULT_BYTES = 1_000_000;

export type OpenCodeToolExecution =
  | { status: "completed"; value: unknown; audit: ToolAuditRecord }
  | { status: "confirmation_required"; audit: ToolAuditRecord }
  | { status: "rejected"; audit: ToolAuditRecord }
  | { status: "result_rejected"; audit: ToolAuditRecord }
  | { status: "execution_failed"; audit: ToolAuditRecord }
  | { status: "execution_timed_out"; audit: ToolAuditRecord };

function executionAudit(
  authorization: Extract<ToolAuthorization, { decision: "allowed" }>,
  decision: Extract<ToolAuditRecord["decision"], "execution_failed" | "execution_timed_out" | "result_rejected">,
  reason: string,
): ToolAuditRecord {
  return {
    ...authorization.audit,
    decision,
    reason,
    timestamp: new Date().toISOString(),
  };
}

function serializedByteSize(value: unknown): number | null {
  try {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== "string") return null;
    return Buffer.byteLength(serialized, "utf8");
  } catch {
    return null;
  }
}

function boundedTimeout(value: number | undefined): number {
  const requested = value ?? DEFAULT_OPEN_CODE_TOOL_TIMEOUT_MS;
  // Registration owns timeout validation. Never silently repair an invalid
  // definition or impose a second, smaller execution ceiling.
  if (!Number.isInteger(requested) || requested < 1 || requested > MAX_OPENCODE_TOOL_TIMEOUT_MS) {
    throw new Error("Invalid registered OpenCode tool timeout.");
  }
  return requested;
}

function boundedResultBytes(value: number | undefined): number {
  const requested = value ?? DEFAULT_OPEN_CODE_TOOL_RESULT_BYTES;
  return Math.min(Math.max(requested, 1), MAX_OPEN_CODE_TOOL_RESULT_BYTES);
}

export async function executeOpenCodeToolCall(
  registry: OpenCodeToolRegistry,
  toolName: string,
  rawInput: unknown,
  context: OpenCodeToolCallContext,
): Promise<OpenCodeToolExecution> {
  const authorization = authorizeOpenCodeToolCall(registry, toolName, rawInput, context);
  if (authorization.decision === "rejected") return { status: "rejected", audit: authorization.audit };
  if (authorization.decision === "confirmation_required") return { status: "confirmation_required", audit: authorization.audit };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutMs = boundedTimeout(authorization.definition.timeoutMs);
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("__RYZE_TOOL_TIMEOUT__")), timeoutMs);
    });
    const result = await Promise.race([
      Promise.resolve(authorization.definition.execute(authorization.input, context)),
      timeout,
    ]);
    const validated = validateOpenCodeToolResult(authorization, result);
    if (!validated.ok) return { status: "result_rejected", audit: executionAudit(authorization, "result_rejected", "Tool result failed validation.") };

    const resultBytes = serializedByteSize(validated.value);
    if (resultBytes === null || resultBytes > boundedResultBytes(authorization.definition.maxResultBytes)) {
      return { status: "result_rejected", audit: executionAudit(authorization, "result_rejected", "Tool result exceeded the bounded output policy.") };
    }
    return { status: "completed", value: validated.value, audit: validated.audit };
  } catch (error) {
    const timedOut = error instanceof Error && error.message === "__RYZE_TOOL_TIMEOUT__";
    return timedOut
      ? { status: "execution_timed_out", audit: executionAudit(authorization, "execution_timed_out", "Tool execution exceeded its bounded timeout.") }
      : { status: "execution_failed", audit: executionAudit(authorization, "execution_failed", "Tool execution failed; details were withheld from the audit record.") };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
