import { z } from "zod";

export const OPEN_CODE_TOOL_POLICY_VERSION = "v1" as const;

export const toolRiskSchema = z.enum(["L0_READ", "L1_LOCAL_WRITE", "L2_CONTROLLED_EXECUTION", "L3_ADMINISTRATIVE", "L4_CRITICAL"]);
export type ToolRisk = z.infer<typeof toolRiskSchema>;

const riskRank: Record<ToolRisk, number> = {
  L0_READ: 0,
  L1_LOCAL_WRITE: 1,
  L2_CONTROLLED_EXECUTION: 2,
  L3_ADMINISTRATIVE: 3,
  L4_CRITICAL: 4,
};

const toolNameSchema = z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/).max(80);

// Sandboxed Windows helper launches may require a cold PowerShell/AppContainer startup.
// This remains a hard cap; individual tools may choose a lower timeout.
export const MAX_OPENCODE_TOOL_TIMEOUT_MS = 60_000;

export type OpenCodeToolDefinition<TInput = unknown, TResult = unknown> = {
  name: string;
  description: string;
  risk: ToolRisk;
  inputSchema: Record<string, unknown>;
  validateInput: (value: unknown) => TInput;
  execute: (input: TInput, context?: OpenCodeToolCallContext) => Promise<TResult> | TResult;
  validateResult: (value: unknown) => TResult;
  timeoutMs?: number;
  maxResultBytes?: number;
};

export type OpenCodeToolCallContext = {
  ownerId: number;
  origin: {
    kind: "dashboard" | "telegram" | "synthetic";
    ownerId: number;
    chatId?: string;
    senderId?: string;
    messageId?: string;
  };
  /** Current owner task bound by the Ryze prompt runtime; never supplied by the model. */
  taskId?: string;
  requestedBy: "model" | "owner" | "system";
  ownerConfirmed: boolean;
  runtime: "disabled" | "synthetic" | "enabled";
  maximumRisk: ToolRisk;
};

export type ToolAuditRecord = {
  policyVersion: typeof OPEN_CODE_TOOL_POLICY_VERSION;
  toolName: string;
  risk?: ToolRisk;
  decision: "allowed" | "confirmation_required" | "rejected" | "result_validated" | "result_rejected" | "execution_failed" | "execution_timed_out";
  reason: string;
  requestedBy: OpenCodeToolCallContext["requestedBy"];
  originKind: OpenCodeToolCallContext["origin"]["kind"];
  ownerId: number;
  argumentKeys: string[];
  timestamp: string;
};

export type ToolAuthorization =
  | { decision: "allowed"; definition: OpenCodeToolDefinition; input: unknown; audit: ToolAuditRecord }
  | { decision: "confirmation_required"; definition: OpenCodeToolDefinition; audit: ToolAuditRecord }
  | { decision: "rejected"; audit: ToolAuditRecord };

export class OpenCodeToolRegistry {
  private readonly definitions = new Map<string, OpenCodeToolDefinition>();

  register(definition: OpenCodeToolDefinition): void {
    const parsed = z.object({
      name: toolNameSchema,
      description: z.string().trim().min(1).max(500),
      risk: toolRiskSchema,
      inputSchema: z.record(z.string(), z.unknown()),
    }).safeParse(definition);
    if (!parsed.success) throw new Error("OpenCode tool definition is invalid.");
    if (typeof definition.validateInput !== "function" || typeof definition.execute !== "function" || typeof definition.validateResult !== "function") {
      throw new Error("OpenCode tool definition must provide input validation, execution, and result validation.");
    }
    if (definition.timeoutMs !== undefined && (!Number.isInteger(definition.timeoutMs) || definition.timeoutMs < 1 || definition.timeoutMs > MAX_OPENCODE_TOOL_TIMEOUT_MS)) {
      throw new Error("OpenCode tool timeout must be an integer between 1 and 60000 milliseconds.");
    }
    if (definition.maxResultBytes !== undefined && (!Number.isInteger(definition.maxResultBytes) || definition.maxResultBytes < 1 || definition.maxResultBytes > 1_000_000)) {
      throw new Error("OpenCode tool result limit must be an integer between 1 and 1000000 bytes.");
    }
    if (this.definitions.has(definition.name)) throw new Error("OpenCode tool name is already registered.");
    this.definitions.set(definition.name, definition);
  }

  get(name: string): OpenCodeToolDefinition | undefined {
    return this.definitions.get(name);
  }

  list(): OpenCodeToolDefinition[] {
    return Array.from(this.definitions.values()).map(definition => ({ ...definition }));
  }
}

function argumentKeys(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>).sort().slice(0, 40);
}

function auditBase(
  toolName: string,
  context: OpenCodeToolCallContext,
  decision: ToolAuditRecord["decision"],
  reason: string,
  risk: ToolRisk | undefined,
  input: unknown,
): ToolAuditRecord {
  return {
    policyVersion: OPEN_CODE_TOOL_POLICY_VERSION,
    toolName,
    ...(risk ? { risk } : {}),
    decision,
    reason,
    requestedBy: context.requestedBy,
    originKind: context.origin.kind,
    ownerId: context.ownerId,
    argumentKeys: argumentKeys(input),
    timestamp: new Date().toISOString(),
  };
}

function rejectedAudit(toolName: string, context: OpenCodeToolCallContext, reason: string, input: unknown, risk?: ToolRisk): ToolAuditRecord {
  return auditBase(toolName, context, "rejected", reason, risk, input);
}

export function authorizeOpenCodeToolCall(
  registry: OpenCodeToolRegistry,
  toolName: string,
  rawInput: unknown,
  context: OpenCodeToolCallContext,
): ToolAuthorization {
  const definition = registry.get(toolName);
  if (!definition) return { decision: "rejected", audit: rejectedAudit(toolName, context, "Unknown tool is rejected.", rawInput) };
  if (context.runtime === "disabled") return { decision: "rejected", audit: rejectedAudit(toolName, context, "OpenCode tools are disabled by runtime policy.", rawInput, definition.risk) };
  if (context.origin.ownerId !== context.ownerId) return { decision: "rejected", audit: rejectedAudit(toolName, context, "Request origin is not bound to the authenticated owner.", rawInput, definition.risk) };
  if (riskRank[definition.risk] > riskRank[context.maximumRisk]) return { decision: "rejected", audit: rejectedAudit(toolName, context, "Tool risk exceeds the active policy ceiling.", rawInput, definition.risk) };

  let input: unknown;
  try {
    input = definition.validateInput(rawInput);
  } catch {
    return { decision: "rejected", audit: rejectedAudit(toolName, context, "Tool input failed validation.", rawInput, definition.risk) };
  }

  const needsConfirmation = riskRank[definition.risk] >= riskRank.L2_CONTROLLED_EXECUTION;
  if (needsConfirmation && !context.ownerConfirmed) {
    return {
      decision: "confirmation_required",
      definition,
      audit: auditBase(toolName, context, "confirmation_required", "Owner confirmation is required for this tool risk tier.", definition.risk, input),
    };
  }

  return {
    decision: "allowed",
    definition,
    input,
    audit: auditBase(toolName, context, "allowed", "Tool passed external policy checks.", definition.risk, input),
  };
}

export function validateOpenCodeToolResult(
  authorization: Extract<ToolAuthorization, { decision: "allowed" }>,
  result: unknown,
): { ok: true; value: unknown; audit: ToolAuditRecord } | { ok: false; audit: ToolAuditRecord } {
  try {
    const value = authorization.definition.validateResult(result);
    return {
      ok: true,
      value,
      audit: {
        ...authorization.audit,
        decision: "result_validated",
        reason: "Tool result passed validation.",
        timestamp: new Date().toISOString(),
      },
    };
  } catch {
    return {
      ok: false,
      audit: { ...authorization.audit, decision: "result_rejected", reason: "Tool result failed validation.", timestamp: new Date().toISOString() },
    };
  }
}

export function toolDefinitionsForModel(registry: OpenCodeToolRegistry): Array<{ type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }> {
  return registry.list().map(definition => ({
    type: "function" as const,
    function: {
      name: definition.name,
      description: definition.description,
      parameters: definition.inputSchema,
    },
  }));
}
