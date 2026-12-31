import {
  executeOpenCodeToolCall,
  type OpenCodeToolExecution,
} from "./openCodeToolExecutor";
import {
  OpenCodeToolRegistry,
  type OpenCodeToolCallContext,
} from "./openCodeToolPolicy";

const sessionIdPattern = /^[A-Za-z0-9_-]{8,100}$/;

export type OpenCodeToolRequest = {
  sessionId: string;
  toolName: string;
  input: unknown;
  ownerId: number;
  origin: OpenCodeToolCallContext["origin"];
  taskId?: string;
  ownerConfirmed: boolean;
  maximumRisk: OpenCodeToolCallContext["maximumRisk"];
};

export async function executeOpenCodeToolRequest(
  registry: OpenCodeToolRegistry,
  request: OpenCodeToolRequest,
  runtime: "synthetic" | "enabled" = "synthetic",
): Promise<OpenCodeToolExecution> {
  if (!sessionIdPattern.test(request.sessionId)) {
    return {
      status: "rejected",
      audit: {
        policyVersion: "v1",
        toolName: request.toolName,
        decision: "rejected",
        reason: "The OpenCode session identifier is invalid.",
        requestedBy: "model",
        originKind: request.origin.kind,
        ownerId: request.ownerId,
        argumentKeys: [],
        timestamp: new Date().toISOString(),
      },
    };
  }

  return executeOpenCodeToolCall(registry, request.toolName, request.input, {
    ownerId: request.ownerId,
    origin: request.origin,
    taskId: request.taskId,
    requestedBy: "model",
    ownerConfirmed: request.ownerConfirmed,
    runtime,
    maximumRisk: request.maximumRisk,
  });
}

export async function executeSyntheticOpenCodeToolRequest(
  registry: OpenCodeToolRegistry,
  request: OpenCodeToolRequest,
): Promise<OpenCodeToolExecution> {
  return executeOpenCodeToolRequest(registry, request, "synthetic");
}
