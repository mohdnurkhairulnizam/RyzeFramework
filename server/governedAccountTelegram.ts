import { ACCOUNT_PROVIDERS, AccountServiceError, accountActionIdSchema, accountApprovalIdSchema, accountProviderSchema, containsAccountSecret, type AccountProvider } from "./governedAccountTypes";
import { defaultAccountServices, type AccountServices } from "./governedAccountServices";

export type AccountTelegramCommand =
  | { action: "status"; provider?: AccountProvider }
  | { action: "help" }
  | { action: "revoke"; provider: AccountProvider }
  | { action: "pending"; provider?: AccountProvider }
  | { action: "approve"; actionId: string; approvalId: string }
  | { action: "request"; actionId: string }
  | { action: "deny"; actionId: string; approvalId: string }
  | { action: "connect-help"; provider: AccountProvider }
  | { action: "invalid"; reason: string };
export function isAccountTelegramCommand(text: string): boolean { return /^\/account(?:@\w+)?(?:\s|$)/i.test(text.trim()); }
export function parseAccountTelegramCommand(text: string): AccountTelegramCommand | null {
  if (!isAccountTelegramCommand(text)) return null;
  const normalized = text.trim(); const parts = normalized.replace(/^\/account(?:@\w+)?\s*/i, "").trim().split(/\s+/).filter(Boolean);
  if (containsAccountSecret(normalized) || /\b(?:token|secret|password|credential|api[-_]key)\s*[:=]/i.test(normalized)) return { action: "invalid", reason: "Credentials are never accepted through Telegram." };
  if (parts.length === 1 && parts[0].toLowerCase() === "help") return { action: "help" };
  if (parts.length === 1 && parts[0].toLowerCase() === "status") return { action: "status" };
  if (parts.length === 1 && parts[0].toLowerCase() === "pending") return { action: "pending" };
  const sub = (parts[0] ?? "").toLowerCase();
  if (sub === "status" || sub === "pending") { const parsed = accountProviderSchema.safeParse(parts[1]); if (parts.length === 2 && parsed.success) return { action: sub, provider: parsed.data }; }
  if (sub === "revoke" && parts.length === 2) { const parsed = accountProviderSchema.safeParse(parts[1]); if (parsed.success) return { action: "revoke", provider: parsed.data }; }
  if (sub === "connect-help" && parts.length === 2) { const parsed = accountProviderSchema.safeParse(parts[1]); if (parsed.success) return { action: "connect-help", provider: parsed.data }; }
  if (sub === "request" && parts.length === 2) { const action = accountActionIdSchema.safeParse(parts[1]); if (action.success) return { action: "request", actionId: action.data }; }
  if ((sub === "deny" || sub === "approve") && parts.length === 3) { const action = accountActionIdSchema.safeParse(parts[1]); const approval = accountApprovalIdSchema.safeParse(parts[2]); if (action.success && approval.success) return { action: sub, actionId: action.data, approvalId: approval.data }; }
  return { action: "invalid", reason: "Use /account help for the bounded command list." };
}
const help = "Owner-private account commands (never send credentials):\n/account status [github|google|smtp]\n/account pending [provider]\n/account revoke <github|google|smtp>\n/account request <actionId>  (creates an owner approval for a prepared write)\n/account approve <actionId> <approvalId>\n/account deny <actionId> <approvalId>\n/account connect-help <provider>\n\nRead operations execute immediately with audit. Writes are prepared first and execute only once with a separate owner approval bound to the exact actionId and canonical digest. Telegram is not a credential-import channel. Revocation is local; revoke the provider grant separately when desired.";
function connectHelp(provider: AccountProvider): string {
  const common = "Run the local protected-file import flow on the Ryze computer, not in Telegram. Create a one-link credential file, mode 0600 on POSIX or current-user-only ACL on Windows. Ryze checks file type, link count and permissions before reading; it never logs the value. Delete the source file after import. The local admin flow calls importAccountFromProtectedFile/importAccountFromProtectedFile wrapper and then performs a real provider identity/auth verification.";
  const specific = provider === "github" ? "GitHub: raw classic PAT or supported read-only fine-grained PAT. Import its actual scopes (repo, public_repo, gist, notifications). Classic grants are checked from X-OAuth-Scopes. Fine-grained granted permissions are not officially enumerable; fine-grained writes remain disabled." : provider === "google" ? "Google: JSON {clientId,clientSecret,refreshToken} with tokenKind oauth_refresh, or a short-lived raw access token with oauth_access and expiry. Use Google's OAuth consent locally with only the desired gmail.readonly, gmail.send, drive.readonly and/or drive.file scopes. Identity must match the expected Gmail email. Configure exact send-recipient allowlist locally." : "SMTP: JSON {username,password} with an email app password if required. Configure an explicit public SMTP hostname, port 465 (implicit TLS) or 587 (mandatory STARTTLS), from-address and exact recipient allowlist locally. Ryze validates TLS, authenticates AUTH LOGIN/PLAIN and requires approval for every email.";
  return `${specific}\n${common}\nNo token, password or raw credential should appear in this chat.`.slice(0, 3500);
}
function boundedReply(value: string) { return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, 3500); }
export async function handleAccountTelegramCommand(input: { userId: number; ownerScope: string; text: string; services?: AccountServices; verifyAccount?: (ownerId: number, provider: AccountProvider) => Promise<unknown> }): Promise<{ reply: string; status: "ok" | "rejected" | "executed" | "failed" }> {
  if (input.ownerScope !== `owner:${input.userId}`) throw new AccountServiceError("owner_scope_denied", "Account commands require the authenticated owner's private scope.");
  const command = parseAccountTelegramCommand(input.text); if (!command) throw new AccountServiceError("invalid_account_command");
  if (command.action === "invalid") return { reply: boundedReply(command.reason), status: "rejected" };
  if (command.action === "help") return { reply: help, status: "ok" };
  if (command.action === "connect-help") return { reply: connectHelp(command.provider), status: "ok" };
  const runtime = input.services ?? await defaultAccountServices();
  if (command.action === "status") {
    if (command.provider && input.verifyAccount) await input.verifyAccount(input.userId, command.provider).catch(() => {});
    const providers = command.provider ? [command.provider] : [...ACCOUNT_PROVIDERS];
    const lines = providers.map(provider => {
      const accounts = runtime.vault.list(input.userId, provider);
      if (!accounts.length) return `${provider}: needs_setup (no connected account).`;
      return `${provider}:\n${accounts.map(account => `${account.maskedAccountId}: ${account.status}; verified=${account.verifiedAt ? new Date(account.verifiedAt).toISOString() : "no"}; mode=${account.verificationState}; scopes=${account.scopes.join(",") || "none"}${account.lastErrorClass ? `; last=${account.lastErrorClass}` : ""}`).join("\n")}`;
    });
    return { reply: boundedReply(lines.join("\n\n") + "\nNo secret values are included; verification timestamps do not imply a fresh live provider health check."), status: "ok" };
  }
  if (command.action === "pending") {
    const actions = runtime.actions.list(input.userId, command.provider).slice(0, 8);
    return { reply: boundedReply(actions.length ? actions.map(action => `${action.actionId} | ${action.provider} | ${action.maskedAccountId} | ${action.operation} | ${action.status} | approval=${action.requiresApproval ? "required" : "not_applicable"} | expires=${new Date(action.expiresAt).toISOString()}\nsha256=${action.digest}`).join("\n\n") : "No prepared account actions await owner action."), status: "ok" };
  }
  if (command.action === "revoke") {
    const accountIds = runtime.vault.list(input.userId, command.provider).map(account => account.accountId);
    if (!accountIds.length) throw new AccountServiceError("account_not_found");
    for (const accountId of accountIds) await runtime.vault.revoke({ ownerId: input.userId, provider: command.provider, accountId });
    return { reply: boundedReply(`${command.provider}: ${accountIds.length} account credential(s) revoked. Encrypted token ciphertext was erased and memory caches invalidated. Pending writes can no longer obtain credentials. Provider-side grants are not revoked by this local command.`), status: "ok" };
  }
  if (command.action === "request") {
    const { requestAccountActionApproval } = await import("./accountActionApproval");
    const approval = await requestAccountActionApproval(input.userId, command.actionId);
    return { reply: boundedReply(`Approval required for prepared action ${command.actionId}.\nApproval id: ${approval.approvalId}\nApproval expires: ${approval.expiresAt.toISOString()}\nTo approve and execute: /account approve ${command.actionId} ${approval.approvalId}\nTo deny: /account deny ${command.actionId} ${approval.approvalId}\nReview with /account pending first. Approvals are single-use, bound to this action, and expire at the earlier of this time or the action expiry.`), status: "ok" };
  }
  if (command.action === "deny") {
    const { resolveAccountActionApproval } = await import("./accountActionApproval");
    const denied = await resolveAccountActionApproval(input.userId, command.approvalId, "denied", `telegram-owner:${input.userId}`);
    return { reply: denied ? `Approval ${command.approvalId} denied. Nothing was executed.` : "No pending approval with that id exists for this owner.", status: denied ? "ok" : "rejected" };
  }
  if (command.action === "approve") {
    const { resolveAccountActionApproval } = await import("./accountActionApproval");
    const resolved = await resolveAccountActionApproval(input.userId, command.approvalId, "approved", `telegram-owner:${input.userId}`);
    if (!resolved) return { reply: "No pending approval with that id exists for this owner. Create one with /account request <actionId>.", status: "rejected" };
    const result = await runtime.actions.execute({ ownerId: input.userId, actionId: command.actionId, approvalId: command.approvalId });
    return { reply: boundedReply(`Prepared action ${result.actionId}: ${result.status}${result.resultDigest ? `; resultDigest=${result.resultDigest}` : ""}${result.errorClass ? `; reason=${result.errorClass}` : ""}. No automatic retry is performed. Replays cannot produce another external effect.`), status: result.status === "EXECUTED" ? "executed" : "failed" };
  }
  return { reply: "Unsupported account command.", status: "rejected" };
}
