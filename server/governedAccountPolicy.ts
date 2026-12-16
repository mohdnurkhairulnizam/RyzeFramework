import type Database from "better-sqlite3";
import { z } from "zod";
import { AccountServiceError, accountOwnerSchema, accountProviderSchema, type AccountProvider } from "./governedAccountTypes";
import { ACCOUNT_EMAIL_ADDRESS, validateAccountRecipients } from "./governedEmailMessage";

const googlePolicySchema = z.object({ recipients: z.array(z.string()).min(1).max(8) }).strict();
const smtpPolicySchema = z.object({ host: z.string().trim().min(1).max(253), port: z.union([z.literal(465), z.literal(587)]), from: z.string(), recipients: z.array(z.string()).min(1).max(8) }).strict();
export type AccountPolicy = z.infer<typeof googlePolicySchema> | z.infer<typeof smtpPolicySchema>;
export function validateAccountPolicy(provider: AccountProvider, raw: unknown): AccountPolicy {
  if (provider === "github") throw new AccountServiceError("policy_not_supported");
  if (provider === "google") { const parsed = googlePolicySchema.safeParse(raw); if (!parsed.success) throw new AccountServiceError("invalid_policy"); return { recipients: validateAccountRecipients(parsed.data.recipients) }; }
  const parsed = smtpPolicySchema.safeParse(raw); if (!parsed.success || !ACCOUNT_EMAIL_ADDRESS.test(parsed.data.from) || parsed.data.host.startsWith("-") || parsed.data.host.includes("..") || /[\u0000-\u0020\u007f]/.test(parsed.data.host)) throw new AccountServiceError("invalid_policy");
  return { host: parsed.data.host.toLowerCase(), port: parsed.data.port, from: parsed.data.from.toLowerCase(), recipients: validateAccountRecipients(parsed.data.recipients) };
}
export function setAccountPolicy(sqlite: Database.Database, input: { ownerId: number; provider: AccountProvider; policy: AccountPolicy }): void {
  accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider);
  const policy = validateAccountPolicy(input.provider, input.policy);
  sqlite.transaction(() => {
    sqlite.prepare("INSERT INTO ryze_account_settings (ownerId,provider,policy,updatedAt) VALUES (?,?,?,?) ON CONFLICT(ownerId,provider) DO UPDATE SET policy=excluded.policy,updatedAt=excluded.updatedAt").run(input.ownerId, input.provider, JSON.stringify(policy), Date.now());
    sqlite.prepare("INSERT INTO ryze_account_audit_log (id,ownerId,provider,accountId,action,actionId,outcome,reasonClass,createdAt,updatedAt) VALUES (lower(hex(randomblob(16))),?,?,?,?,NULL,'succeeded',NULL,?,?)").run(input.ownerId, input.provider, "***policy", "policy_set", Date.now(), Date.now());
  })();
}
export function getAccountPolicy(sqlite: Database.Database, ownerId: number, provider: AccountProvider): AccountPolicy | null {
  accountOwnerSchema.parse(ownerId); accountProviderSchema.parse(provider);
  const row = sqlite.prepare("SELECT policy FROM ryze_account_settings WHERE ownerId=? AND provider=?").get(ownerId, provider) as { policy: string } | undefined;
  if (!row) return null;
  try { return validateAccountPolicy(provider, JSON.parse(row.policy)); } catch { throw new AccountServiceError("invalid_policy"); }
}
export function requireRecipientAllowlist(sqlite: Database.Database, ownerId: number, provider: "google" | "smtp", recipients: string[]): void {
  const policy = getAccountPolicy(sqlite, ownerId, provider);
  if (!policy) throw new AccountServiceError("recipient_allowlist_missing", "The owner must configure a recipient allowlist locally before sending mail.");
  const allowed = new Set(policy.recipients.map(value => value.toLowerCase()));
  if (recipients.some(recipient => !allowed.has(recipient.toLowerCase()))) throw new AccountServiceError("recipient_not_allowlisted");
}
