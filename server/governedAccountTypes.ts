import { createHash } from "node:crypto";
import { z } from "zod";

export const ACCOUNT_PROVIDERS = ["github", "google", "smtp"] as const;
export type AccountProvider = (typeof ACCOUNT_PROVIDERS)[number];
const accessTokenInvalidators = new Set<(ownerId: number, accountId?: string) => void>();
export function registerAccountAccessTokenInvalidator(invalidator: (ownerId: number, accountId?: string) => void): void { accessTokenInvalidators.add(invalidator); }
export function invalidateAccountAccessTokens(ownerId: number, accountId?: string): void { for (const invalidate of Array.from(accessTokenInvalidators)) invalidate(ownerId, accountId); }
export const ACCOUNT_SCOPES: Record<AccountProvider, readonly string[]> = {
  github: ["repo", "public_repo", "gist", "notifications"],
  google: ["gmail.readonly", "gmail.send", "drive.readonly", "drive.file"],
  smtp: ["smtp:send"],
};
export const accountProviderSchema = z.enum(ACCOUNT_PROVIDERS);
export const accountOwnerSchema = z.number().int().positive();
export const accountIdSchema = z.string().trim().min(1).max(320).refine(value => !/[\u0000-\u001f\u007f]/.test(value), "Account identity contains control characters.");
export const accountActionIdSchema = z.string().regex(/^acct_[A-Za-z0-9_-]{16,100}$/);
export const accountApprovalIdSchema = z.string().regex(/^[A-Za-z0-9_.:@-]{1,160}$/);
export const accountDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const accountParametersSchema = z.record(z.string(), z.unknown()).refine(value => Buffer.byteLength(JSON.stringify(value), "utf8") <= 32 * 1024, "Prepared parameters exceed 32 KiB.");

export function requireAccountOwner(ownerId: number): void {
  accountOwnerSchema.parse(ownerId);
}
export function maskAccountId(value: string): string {
  if (value.includes("@")) {
    const [local, domain] = value.split("@");
    return `${local.slice(0, 2)}***@${domain}`.slice(0, 320);
  }
  return value.length <= 8 ? `***${value.slice(-2)}` : `${value.slice(0, 4)}***${value.slice(-4)}`;
}
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite values are not permitted in canonical JSON.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  throw new Error("Only plain JSON is permitted.");
}
export function accountDigest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}
export function accountScopes(provider: AccountProvider, scopes: string[]): string[] {
  const allowed = new Set(ACCOUNT_SCOPES[provider]);
  return Array.from(new Set(scopes)).sort().filter(scope => {
    if (!allowed.has(scope)) throw new Error(`Scope '${scope}' is not in the ${provider} account scope catalog.`);
    return true;
  });
}
export function accountErrorClass(error: unknown): string {
  if (error instanceof AccountServiceError) return error.code;
  if (error instanceof Error && error.name === "AbortError") return "timeout";
  return "operation_failed";
}
export class AccountServiceError extends Error {
  constructor(public readonly code: string, message = "Account operation failed safely.") {
    super(message);
    this.name = "AccountServiceError";
  }
}

const tokenPattern = /(?:\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{12,}\b|\bya29\.[A-Za-z0-9_-]{12,}\b|\b1\/\/[A-Za-z0-9_-]{12,}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}|"(?:access_token|refresh_token|password|client_secret|token)"\s*:\s*"[^"]*")/gi;
export function containsAccountSecret(value: unknown): boolean {
  tokenPattern.lastIndex = 0;
  const serialized = JSON.stringify(value) ?? "";
  if (tokenPattern.test(serialized)) return true;
  return value !== null && typeof value === "object" && Object.entries(value as Record<string, unknown>).some(([key, item]) => /^(?:access_token|refresh_token|password|client_secret|authorization|api_key)$/i.test(key) || containsAccountSecret(item));
}
export function sanitizeAccountValue(value: unknown, depth = 0): unknown {
  if (depth > 20) return "[TRUNCATED]";
  tokenPattern.lastIndex = 0;
  if (typeof value === "string") return value.replace(tokenPattern, "[REDACTED]").slice(0, 24_000);
  if (Array.isArray(value)) return value.slice(0, 100).map(item => sanitizeAccountValue(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 100).filter(([key]) => !/^(?:access_token|refresh_token|password|client_secret|authorization)$/i.test(key)).map(([key, item]) => [key, sanitizeAccountValue(item, depth + 1)]));
  }
  return value;
}
export function boundedAccountResult(value: unknown): unknown {
  const sanitized = sanitizeAccountValue(value);
  const serialized = JSON.stringify(sanitized);
  if (Buffer.byteLength(serialized, "utf8") > 64 * 1024) throw new AccountServiceError("result_too_large", "Account result exceeded the bounded output size.");
  return JSON.parse(serialized);
}
