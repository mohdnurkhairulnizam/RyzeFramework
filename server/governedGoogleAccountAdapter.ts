import { z } from "zod";
import type Database from "better-sqlite3";
import { AccountServiceError, accountErrorClass, boundedAccountResult, invalidateAccountAccessTokens, type AccountProvider } from "./governedAccountTypes";
import type { AccountCredentialMetadata, AccountCredentialVault } from "./governedCredentialVault";
import { getAccountOperation, parseAccountOperationParameters } from "./governedAccountOperationCatalog";
import { accountHttpsUrl, accountJsonRequest, assertAccountTestSeam, type AccountFetch } from "./governedAccountHttp";
import { requireRecipientAllowlist } from "./governedAccountPolicy";
import { buildSafeEmailMessage } from "./governedEmailMessage";
import { refreshAccountOAuthToken } from "./governedAccountOAuth";

const userInfo = z.object({ email: z.string().email().max(320), sub: z.string().min(1).max(200), email_verified: z.boolean().optional() }).passthrough();
export function invalidateGoogleAccessTokens(ownerId: number, accountId?: string) { invalidateAccountAccessTokens(ownerId, accountId); }
export function googleObservedScopes(value: string): string[] {
  const prefix = "https://www.googleapis.com/auth/";
  return Array.from(new Set(value.split(/\s+/).map(scope => scope.startsWith(prefix) ? scope.slice(prefix.length) : scope).filter(Boolean))).slice(0, 30);
}
const metadataHeaders = z.object({ name: z.string().max(50), value: z.string().max(3000) }).passthrough();
const messageMetadata = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/), threadId: z.string().max(200).optional(), snippet: z.string().max(1000).optional(), labelIds: z.array(z.string().max(100)).max(50).optional(), payload: z.object({ mimeType: z.string().max(100), headers: z.array(metadataHeaders).max(30).optional(), body: z.object({ data: z.string().max(1_400_000).optional(), size: z.number().int().max(2_000_000).optional() }).strict().optional(), parts: z.array(z.unknown()).max(100).optional() }).passthrough().optional() }).passthrough();
const driveFile = z.object({ id: z.string().max(300), name: z.string().max(1000), mimeType: z.string().max(200), modifiedTime: z.string().max(50).optional(), webViewLink: z.string().url().max(1000).optional(), size: z.string().max(30).optional() }).passthrough();
function safeEmailText(value: string, maxChars: number): string {
  const text = value.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(?:p|div|li|tr)>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&(?:nbsp|amp|lt|gt|quot|#39|apos);|&#\d{1,7};|&#x[a-f\d]{1,6};/gi, entity => ({ "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&apos;": "'", "&#39;": "'" }[entity.toLowerCase()] ?? (entity.startsWith("&#x") ? String.fromCodePoint(Math.min(Number.parseInt(entity.slice(3, -1), 16), 0x10ffff)) : String.fromCodePoint(Math.min(Number.parseInt(entity.slice(2, -1), 10), 0x10ffff)))));
  return text.replace(/\r\n/g, "\n").slice(0, maxChars);
}
function collectMessageText(payload: any, depth = 0): string {
  if (!payload || depth > 6) return "";
  if (payload.body?.data && typeof payload.body.data === "string" && !/[^A-Za-z0-9_-]/.test(payload.body.data)) {
    if (payload.body.data.length > 400_000) return "[Body exceeds the 256 KiB bound]";
    const text = Buffer.from(payload.body.data, "base64url").toString("utf8");
    if (payload.mimeType === "text/plain") return safeEmailText(text, 24_000);
    if (payload.mimeType === "text/html") return safeEmailText(text, 24_000);
  }
  const parts = Array.isArray(payload.parts) ? payload.parts : [];
  return parts.filter((part: any) => part?.mimeType === "text/plain").map((part: any) => collectMessageText(part, depth + 1)).join("\n").slice(0, 24_000) || parts.filter((part: any) => part?.mimeType === "text/html").map((part: any) => collectMessageText(part, depth + 1)).join("\n").slice(0, 24_000);
}

export class GoogleAccountAdapter {
  readonly provider: AccountProvider = "google";
  private readonly fetchImpl?: AccountFetch;
  private readonly tokenBase: string; private readonly identityBase: string; private readonly gmailBase: string; private readonly driveBase: string;
  constructor(private readonly vault: AccountCredentialVault, private readonly sqlite: Database.Database, config: { fetchImpl?: AccountFetch; testBaseUrl?: string } = {}) {
    assertAccountTestSeam(Boolean(config.fetchImpl || config.testBaseUrl));
    if (config.testBaseUrl && !config.fetchImpl) throw new AccountServiceError("test_seam_denied");
    this.fetchImpl = config.fetchImpl;
    this.tokenBase = config.testBaseUrl ?? "https://oauth2.googleapis.com";
    this.identityBase = config.testBaseUrl ?? "https://openidconnect.googleapis.com";
    this.gmailBase = config.testBaseUrl ?? "https://gmail.googleapis.com";
    this.driveBase = config.testBaseUrl ?? "https://www.googleapis.com";
  }
  private async accessToken(ownerId: number, accountId: string, metadata: AccountCredentialMetadata, secret: string): Promise<{ token: string; metadata: AccountCredentialMetadata }> {
    if (metadata.tokenKind === "oauth_access") {
      if (!metadata.expiresAt || metadata.expiresAt <= Date.now()) { this.vault.markStatus({ ownerId, provider: "google", accountId, status: "expired", reasonClass: "access_expired" }); throw new AccountServiceError("expired"); }
      return { token: secret, metadata };
    }
    return refreshAccountOAuthToken({ provider: "google", ownerId, accountId, credential: metadata, secret, vault: this.vault, fetchImpl: this.fetchImpl, testBaseUrl: this.tokenBase });
  }
  async verify(ownerId: number, accountId: string): Promise<AccountCredentialMetadata> {
    const { secret, credential } = await this.vault.getSecret({ ownerId, provider: "google", accountId, reveal: "server-provider-adapter" });
    const access = await this.accessToken(ownerId, accountId, credential, secret);
    try {
      const result = await accountJsonRequest<unknown>({ provider: "google-identity", url: accountHttpsUrl(this.identityBase, [this.identityBase], "/v1/userinfo"), token: access.token, fetchImpl: this.fetchImpl });
      const identity = userInfo.safeParse(result.value);
      if (!identity.success || identity.data.email.toLowerCase() !== accountId.toLowerCase() || identity.data.email_verified === false) throw new AccountServiceError("identity_mismatch");
      const verified = this.vault.list(ownerId, "google").find(item => item.accountId === accountId)!;
      this.vault.recordAudit({ ownerId, provider: "google", accountId, action: "identity_verify", outcome: "succeeded" }); return verified;
    } catch (error) {
      if (error instanceof AccountServiceError && error.code === "needs_reauth") this.vault.markStatus({ ownerId, provider: "google", accountId, status: "needs_reauth", reasonClass: "google_identity_401" });
      this.vault.recordAudit({ ownerId, provider: "google", accountId, action: "identity_verify", outcome: "failed", reasonClass: accountErrorClass(error) });
      throw error instanceof AccountServiceError ? error : new AccountServiceError("identity_verification_failed");
    }
  }
  private async request<T>(base: string, path: string, token: string, schema: z.ZodType<T>, options: { method?: "GET" | "POST"; body?: Record<string, unknown> } = {}): Promise<T> {
    const result = await accountJsonRequest<unknown>({ provider: "google", url: accountHttpsUrl(base, [base], path), token, fetchImpl: this.fetchImpl, method: options.method, body: options.body });
    const parsed = schema.safeParse(result.value); if (!parsed.success) throw new AccountServiceError("invalid_provider_response"); return parsed.data;
  }
  async execute(input: { ownerId: number; accountId: string; operation: string; parameters: Record<string, unknown> }): Promise<unknown> {
    const operation = getAccountOperation("google", input.operation);
    const parameters = parseAccountOperationParameters("google", input.operation, input.parameters) as Record<string, any>;
    const { secret, credential } = await this.vault.getSecret({ ownerId: input.ownerId, provider: "google", accountId: input.accountId, reveal: "server-provider-adapter" });
    const access = await this.accessToken(input.ownerId, input.accountId, credential, secret);
    if (operation.requiredScopes.some(scope => !access.metadata.observedScopes.includes(scope))) throw new AccountServiceError("scope_not_granted");
    await this.verify(input.ownerId, input.accountId);
    try {
      if (input.operation === "gmail.message.list") {
        const query = new URLSearchParams({ maxResults: String(parameters.perPage), pageToken: parameters.page > 1 ? "" : "", q: parameters.query });
        if (!parameters.pageToken) query.delete("pageToken"); // page is a bounded page number, not an opaque provider token.
        const result = await this.request(this.gmailBase, `/gmail/v1/users/me/messages?${query}`, access.token, z.object({ messages: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/), threadId: z.string().max(200).optional() }).strict()).max(100).optional() }).strict());
        return { messages: (result.messages ?? []).map(message => ({ id: message.id, threadId: message.threadId ?? null })), page: parameters.page, note: "Message metadata identifiers only. Call gmail.message.get for bounded text." };
      }
      if (input.operation === "gmail.message.get") {
        const result = await this.request(this.gmailBase, `/gmail/v1/users/me/messages/${encodeURIComponent(parameters.id)}?format=full`, access.token, messageMetadata);
        const headers = Object.fromEntries((result.payload?.headers ?? []).filter(header => ["subject", "from", "to", "date"].includes(header.name.toLowerCase())).map(header => [header.name.toLowerCase(), header.value]));
        const body = collectMessageText(result.payload);
        return boundedAccountResult({ id: result.id, subject: headers.subject ?? "", from: headers.from ?? "", date: headers.date ?? "", snippet: result.snippet ?? "", text: body.slice(0, parameters.maxChars), truncated: body.length > parameters.maxChars || body.includes("exceeds the 256 KiB bound") });
      }
      if (input.operation === "drive.readonly.file.list" || input.operation === "drive.file.file.list") {
        const query = new URLSearchParams({ pageSize: String(parameters.perPage), q: parameters.query, fields: "nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink,size)" });
        const result = await this.request(this.driveBase, `/drive/v3/files?${query}`, access.token, z.object({ files: z.array(driveFile).max(100), nextPageToken: z.string().max(2000).optional() }).strict());
        return { files: result.files.map(file => ({ id: file.id, name: file.name, mimeType: file.mimeType, modifiedAt: file.modifiedTime ?? null, size: file.size ?? null, url: file.webViewLink ?? null })), page: parameters.page, note: "File metadata only; no file bodies or download URLs are exposed." };
      }
      if (input.operation === "gmail.message.send") {
        requireRecipientAllowlist(this.sqlite, input.ownerId, "google", parameters.recipients);
        const from = access.metadata.accountId;
        const raw = buildSafeEmailMessage({ recipients: parameters.recipients, subject: parameters.subject, text: parameters.text }, from);
        try {
          const result = await this.request(this.gmailBase, "/gmail/v1/users/me/messages/send", access.token, z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/), threadId: z.string().max(200).optional(), labelIds: z.array(z.string().max(100)).max(30).optional() }).strict(), { method: "POST", body: { raw: raw.toString("base64url") } });
          return { id: result.id, threadId: result.threadId ?? null, status: "accepted_by_gmail" };
        } finally { raw.fill(0); }
      }
      throw new AccountServiceError("unknown_operation");
    } catch (error) {
      if (error instanceof AccountServiceError && error.code === "needs_reauth") this.vault.markStatus({ ownerId: input.ownerId, provider: "google", accountId: input.accountId, status: "needs_reauth", reasonClass: "google_resource_401" });
      throw error instanceof AccountServiceError ? error : new AccountServiceError("provider_failed");
    }
  }
}
