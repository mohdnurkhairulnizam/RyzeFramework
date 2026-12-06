import { createHash } from "node:crypto";

export type ApprovalRequestInput = {
  sessionId: string;
  toolName: string;
  risk: string;
  input: unknown;
};

export function approvalInputDigest(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input) ?? "null", "utf8").digest("hex");
}

export function approvalArgumentKeys(input: unknown): string[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) return [];
  return Object.keys(input as Record<string, unknown>).sort().slice(0, 40);
}

export function approvalSummary(input: ApprovalRequestInput) {
  return {
    sessionId: input.sessionId,
    toolName: input.toolName,
    risk: input.risk,
    inputDigest: approvalInputDigest(input.input),
    argumentKeys: approvalArgumentKeys(input.input),
  };
}
