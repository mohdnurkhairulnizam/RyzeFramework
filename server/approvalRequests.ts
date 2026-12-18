import { createHash } from "node:crypto";

export const APPROVAL_REQUEST_TTL_MS = 15 * 60 * 1000;

export function approvalExpiresAt(now: number | Date = Date.now()): Date {
  const timestamp = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(timestamp)) throw new Error("Approval request clock is invalid.");
  return new Date(timestamp + APPROVAL_REQUEST_TTL_MS);
}

export function isApprovalCurrent(expiresAt: Date | number | null | undefined, now: number | Date = Date.now()): boolean {
  if (expiresAt == null) return false;
  const expiry = expiresAt instanceof Date ? expiresAt.getTime() : expiresAt;
  const timestamp = now instanceof Date ? now.getTime() : now;
  return Number.isFinite(expiry) && Number.isFinite(timestamp) && expiry > timestamp;
}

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
