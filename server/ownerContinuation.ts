import { createHash } from "node:crypto";

export const OWNER_CONTINUATION_KINDS = ["browser_verification"] as const;
export type OwnerContinuationKind = (typeof OWNER_CONTINUATION_KINDS)[number];
export const OWNER_CONTINUATION_STATUSES = ["waiting_for_owner", "resuming", "completed", "failed", "cancelled", "expired"] as const;
export type OwnerContinuationStatus = (typeof OWNER_CONTINUATION_STATUSES)[number];

const SENSITIVE_STATE_PATTERN = /(?:password|passphrase|secret|api[_ -]?key|token|cookie|session|captcha\s*answer|two[- ]?factor\s*code|\b2fa\b)/i;
const RESUME_SIGNAL_PATTERN = /^(?:verification\s+complete(?:d)?|completed|done|continue|resume|i\s+(?:have\s+)?finished|finished)(?:[.!\s]*)$/i;

export type BrowserVerificationContinuation = {
  kind: "browser_verification";
  checkpoint: string;
  ownerPrompt: string;
  expiresAt: Date;
};

export function validateContinuationText(value: string, field: string, maxLength = 1000): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength || /[\u0000\r\n]/.test(normalized)) {
    throw new Error(`${field} must be a bounded single-line value.`);
  }
  if (SENSITIVE_STATE_PATTERN.test(normalized)) {
    throw new Error(`${field} must not contain credentials, verification answers, tokens, or session data.`);
  }
  return normalized;
}

export function isOwnerResumeSignal(text: string): boolean {
  return RESUME_SIGNAL_PATTERN.test(text.trim());
}

export function continuationInputDigest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function isContinuationExpired(expiresAt: Date, now = Date.now()): boolean {
  return expiresAt.getTime() <= now;
}

export function browserVerificationHandoff(input: { checkpoint: string; ownerPrompt: string; expiresAt?: Date }): BrowserVerificationContinuation {
  return {
    kind: "browser_verification",
    checkpoint: validateContinuationText(input.checkpoint, "checkpoint", 240),
    ownerPrompt: validateContinuationText(input.ownerPrompt, "ownerPrompt", 1000),
    expiresAt: input.expiresAt ?? new Date(Date.now() + 30 * 60 * 1000),
  };
}
