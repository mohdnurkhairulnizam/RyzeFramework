import type Database from "better-sqlite3";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { accountErrorClass, accountOwnerSchema, accountScopes, maskAccountId, registerAccountAccessTokenInvalidator, AccountServiceError } from "./governedAccountTypes";
import { accountHttpsUrl, accountJsonRequest, assertAccountTestSeam, type AccountFetch } from "./governedAccountHttp";
import type { AccountCredentialMetadata, AccountCredentialVault } from "./governedCredentialVault";
import type { CapabilityEntry } from "./capabilityInventory";

export type OAuthAccountProvider = "github" | "google";
export type OAuthClientRegistration = { clientId: string; clientSecret: string; redirectUri: string; scopes: string[] };
const registrationSchema = z.object({
  clientId: z.string().min(1).max(500).refine(value => !/[\u0000-\u0020\u007f]/.test(value)),
  clientSecret: z.string().min(8).max(500).refine(value => !/[\u0000-\u0020\u007f]/.test(value)),
  redirectUri: z.string().url().max(2000),
  scopes: z.array(z.string().max(100)).min(1).max(10),
}).strict();
const refreshSecretSchema = z.object({ clientId: z.string().min(1).max(500), clientSecret: z.string().min(8).max(500), refreshToken: z.string().min(8).max(5000) }).strict();
const tokenResponseSchema = z.object({
  access_token: z.string().min(8).max(5000),
  token_type: z.string().max(30),
  scope: z.string().min(1).max(3000),
  expires_in: z.number().int().positive().max(31_536_000).optional(),
  refresh_token: z.string().min(8).max(5000).optional(),
}).passthrough();
const stateSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const codeSchema = z.string().min(1).max(5000).regex(/^[A-Za-z0-9._~+\/-]+$/);
const requestSchema = z.object({ ownerId: accountOwnerSchema, provider: z.enum(["github", "google"]), scopes: z.array(z.string().max(100)).min(1).max(10) }).strict();
const completeSchema = z.object({ ownerId: accountOwnerSchema, provider: z.enum(["github", "google"]), state: stateSchema, code: codeSchema }).strict();
const revokeSchema = z.object({ ownerId: accountOwnerSchema, provider: z.enum(["github", "google"]), accountId: z.string().min(1).max(320) }).strict();
const AUTHORIZE_BASES: Record<OAuthAccountProvider, string> = { github: "https://github.com", google: "https://accounts.google.com" };
const TOKEN_BASES: Record<OAuthAccountProvider, string> = { github: "https://github.com", google: "https://oauth2.googleapis.com" };
const API_BASES: Record<OAuthAccountProvider, string> = { github: "https://api.github.com", google: "https://www.googleapis.com" };
type OAuthToken = { token: string; expiresAt: number };
const tokenCaches = new WeakMap<Database.Database, Map<string, OAuthToken>>();
function cacheFor(vault: AccountCredentialVault) { let cache = tokenCaches.get(vault.sqlite); if (!cache) { cache = new Map(); tokenCaches.set(vault.sqlite, cache); } return cache; }
const cacheInvalidationAttached = new WeakSet<Database.Database>();
function attachCacheInvalidation(vault: AccountCredentialVault) {
  if (cacheInvalidationAttached.has(vault.sqlite)) return;
  cacheInvalidationAttached.add(vault.sqlite);
  registerAccountAccessTokenInvalidator((ownerId, accountId) => {
    const cache = tokenCaches.get(vault.sqlite); if (!cache) return;
    for (const [key, entry] of Array.from(cache)) { const [owner, account] = JSON.parse(key) as [number, string]; if (owner === ownerId && (!accountId || account === accountId)) { entry.token = ""; cache.delete(key); } }
  });
}
function providerScopes(provider: OAuthAccountProvider, value: string): string[] {
  const prefix = "https://www.googleapis.com/auth/";
  return accountScopes(provider, Array.from(new Set(value.split(/\s+/).filter(Boolean).map(scope => provider === "google" && scope.startsWith(prefix) ? scope.slice(prefix.length) : scope))));
}
function tokenScope(provider: OAuthAccountProvider, scopes: string[]): string { return provider === "google" ? scopes.map(scope => `https://www.googleapis.com/auth/${scope}`).join(" ") : scopes.join(" "); }
function parseRefreshSecret(secret: string) { try { const parsed = refreshSecretSchema.safeParse(JSON.parse(secret)); if (parsed.success) return parsed.data; } catch { /* Never include parser input in an error. */ } throw new AccountServiceError("invalid_credential", "OAuth credentials must be stored locally as an encrypted client-id/client-secret/refresh-token object."); }
function validRedirect(value: string): string {
  const url = new URL(value);
  const loopback = ["http:", "https:"].includes(url.protocol) && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((!loopback && url.protocol !== "https:") || url.username || url.password || url.hash || url.search) throw new AccountServiceError("invalid_oauth_client", "Use an exact registered HTTPS callback URI (HTTP is allowed only for an explicit loopback dashboard callback).");
  return url.toString();
}
function clientConfig(provider: OAuthAccountProvider, registration: OAuthClientRegistration) {
  const parsed = registrationSchema.safeParse(registration); if (!parsed.success) throw new AccountServiceError("invalid_oauth_client");
  try { return { ...parsed.data, redirectUri: validRedirect(parsed.data.redirectUri), scopes: accountScopes(provider, parsed.data.scopes) }; }
  catch { throw new AccountServiceError("invalid_oauth_client", "The local OAuth registration contains an unsupported scope or callback URI."); }
}
/** Read local secret-manager/environment configuration only; never expose this output as a tool result. */
export function loadOAuthClientRegistrationsFromEnv(): Partial<Record<OAuthAccountProvider, OAuthClientRegistration>> {
  const registrations: Partial<Record<OAuthAccountProvider, OAuthClientRegistration>> = {};
  for (const provider of ["github", "google"] as const) {
    const prefix = `RYZE_OAUTH_${provider.toUpperCase()}`;
    const clientId = process.env[`${prefix}_CLIENT_ID`]; const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
    const redirectUri = process.env[`${prefix}_REDIRECT_URI`]; const scopes = process.env[`${prefix}_SCOPES`];
    if (![clientId, clientSecret, redirectUri, scopes].some(Boolean)) continue;
    if (![clientId, clientSecret, redirectUri, scopes].every(Boolean)) throw new AccountServiceError("invalid_oauth_client", "The local OAuth registration is incomplete; configure its client ID, client secret, callback URI and minimal scopes together.");
    registrations[provider] = clientConfig(provider, { clientId: clientId as string, clientSecret: clientSecret as string, redirectUri: redirectUri as string, scopes: (scopes as string).split(",").map(scope => scope.trim()).filter(Boolean) });
  }
  return registrations;
}
/** All JSON bytes and HTTP bounds use the same guarded transport as the provider adapters. */
async function tokenRequest<T>(input: { provider: OAuthAccountProvider; relativePath: string; base: string; form: URLSearchParams; token?: string; basicAuth?: string; fetchImpl?: AccountFetch; testBaseUrl?: string }): Promise<T> {
  const base = input.testBaseUrl ?? input.base;
  const url = accountHttpsUrl(base, [base], input.relativePath);
  const response = await accountJsonRequest<T>({
    provider: `${input.provider}-oauth`, url, method: "POST", body: input.form,
    allowAnonymous: !input.token && !input.basicAuth, token: input.token, fetchImpl: input.fetchImpl, timeoutMs: 8_000, maxResponseBytes: 64 * 1024,
    basicAuth: input.basicAuth,
  });
  return response.value;
}

export async function refreshAccountOAuthToken(input: {
  provider: OAuthAccountProvider; ownerId: number; accountId: string; credential: AccountCredentialMetadata;
  secret: string; vault: AccountCredentialVault; fetchImpl?: AccountFetch; testBaseUrl?: string;
}): Promise<{ token: string; metadata: AccountCredentialMetadata }> {
  accountOwnerSchema.parse(input.ownerId);
  attachCacheInvalidation(input.vault);
  const secret = parseRefreshSecret(input.secret);
  const cacheKey = JSON.stringify([input.ownerId, input.accountId]);
  const cache = cacheFor(input.vault); const cached = cache.get(cacheKey);
  if (cached && cached.token && cached.expiresAt > Date.now() + 60_000) return { token: cached.token, metadata: input.credential };
  const form = new URLSearchParams({ client_id: secret.clientId, client_secret: secret.clientSecret, refresh_token: secret.refreshToken, grant_type: "refresh_token" });
  try {
    const value = await tokenRequest<unknown>({ provider: input.provider, relativePath: "/token", base: TOKEN_BASES[input.provider], form, fetchImpl: input.fetchImpl, testBaseUrl: input.testBaseUrl });
    const parsed = tokenResponseSchema.safeParse(value);
    if (!parsed.success || parsed.data.token_type.toLowerCase() !== "bearer") throw new AccountServiceError("invalid_provider_response");
    const observed = providerScopes(input.provider, parsed.data.scope);
    if (input.credential.scopes.some(scope => !observed.includes(scope))) throw new AccountServiceError("scope_not_granted");
    if (parsed.data.refresh_token && parsed.data.refresh_token !== secret.refreshToken) {
      await input.vault.put({ ownerId: input.ownerId, provider: input.provider, accountId: input.accountId, secret: JSON.stringify({ ...secret, refreshToken: parsed.data.refresh_token }), scopes: input.credential.scopes, tokenKind: "oauth_refresh" });
    }
    const metadata = input.vault.updateVerification({ ownerId: input.ownerId, provider: input.provider, accountId: input.accountId, observedScopes: observed, state: "verified" });
    const token = { token: parsed.data.access_token, expiresAt: Date.now() + (parsed.data.expires_in ?? 300) * 1000 };
    cache.set(cacheKey, token);
    input.vault.recordAudit({ ownerId: input.ownerId, provider: input.provider, accountId: input.accountId, action: "oauth_refresh", outcome: "succeeded" });
    return { token: token.token, metadata };
  } catch (error) {
    cache.delete(cacheKey);
    if (error instanceof AccountServiceError && error.code === "needs_reauth") input.vault.markStatus({ ownerId: input.ownerId, provider: input.provider, accountId: input.accountId, status: "needs_reauth", reasonClass: `${input.provider}_oauth_refresh_401` });
    input.vault.recordAudit({ ownerId: input.ownerId, provider: input.provider, accountId: input.accountId, action: "oauth_refresh", outcome: "failed", reasonClass: accountErrorClass(error) });
    throw error instanceof AccountServiceError ? error : new AccountServiceError("token_refresh_failed");
  } finally { form.delete("client_secret"); form.delete("refresh_token"); }
}

export class AccountOAuthManager {
  private readonly pending = new Map<string, { ownerId: number; provider: OAuthAccountProvider; verifier: string; scopes: string[]; redirectUri: string; clientId: string; clientSecret: string; expiresAt: number }>();
  private readonly registrations: Partial<Record<OAuthAccountProvider, OAuthClientRegistration>> = {};
  constructor(private readonly vault: AccountCredentialVault, private readonly sqlite: Database.Database, input: { registrations?: Partial<Record<OAuthAccountProvider, OAuthClientRegistration>>; fetchImpl?: AccountFetch; testBaseUrl?: string } = {}) {
    assertAccountTestSeam(Boolean(input.fetchImpl || input.testBaseUrl));
    if (input.testBaseUrl && !input.fetchImpl) throw new AccountServiceError("test_seam_denied");
    this.fetchImpl = input.fetchImpl; this.testBaseUrl = input.testBaseUrl;
    for (const provider of ["github", "google"] as const) {
      const registration = input.registrations?.[provider]; if (!registration) continue;
      this.registrations[provider] = clientConfig(provider, registration);
    }
    attachCacheInvalidation(vault);
  }
  private readonly fetchImpl?: AccountFetch; private readonly testBaseUrl?: string;
  private audit(ownerId: number, provider: OAuthAccountProvider, accountId: string, action: string, outcome: string, reasonClass: string | null = null) {
    this.sqlite.prepare("INSERT INTO ryze_account_audit_log (id,ownerId,provider,accountId,action,actionId,outcome,reasonClass,createdAt,updatedAt) VALUES (?,?,?,?,?,NULL,?,?,?,?)").run(`audit_${randomBytes(16).toString("hex")}`, ownerId, provider, maskAccountId(accountId), action, outcome, reasonClass, Date.now(), Date.now());
  }
  async begin(input: { ownerId: number; provider: OAuthAccountProvider; scopes: string[] }) {
    const request = requestSchema.parse(input);
    const registration = this.registrations[request.provider];
    if (!registration) { this.audit(request.ownerId, request.provider, "***oauth", "oauth_begin", "failed", "needs_oauth_client_registration"); throw new AccountServiceError("needs_oauth_client_registration", "Register the owner's OAuth app and configure its client ID, encrypted client secret and exact callback URI locally first."); }
    let scopes: string[];
    try { scopes = accountScopes(request.provider, request.scopes); }
    catch { this.audit(request.ownerId, request.provider, "***oauth", "oauth_begin", "failed", "scope_not_allowed"); throw new AccountServiceError("scope_not_allowed", "Requested scopes are outside the supported least-privilege account catalog."); }
    if (scopes.some(scope => !registration.scopes.includes(scope))) { this.audit(request.ownerId, request.provider, "***oauth", "oauth_begin", "failed", "scope_not_registered"); throw new AccountServiceError("scope_not_registered", "Requested scopes exceed the owner's configured OAuth app allowlist."); }
    for (const [oldState, pending] of Array.from(this.pending)) if (pending.expiresAt <= Date.now() || (pending.ownerId === request.ownerId && pending.provider === request.provider)) this.pending.delete(oldState);
    if (this.pending.size >= 100) throw new AccountServiceError("oauth_pending_limit", "Too many OAuth attempts are pending; wait for expiration or cancel locally.");
    const state = randomBytes(32).toString("base64url"); const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url"); const expiresAt = Date.now() + 10 * 60_000;
    this.pending.set(state, { ...request, scopes, verifier, redirectUri: registration.redirectUri, clientId: registration.clientId, clientSecret: registration.clientSecret, expiresAt });
    const base = this.testBaseUrl ?? AUTHORIZE_BASES[request.provider];
    const url = accountHttpsUrl(base, [base], request.provider === "github" ? "/login/oauth/authorize" : "/o/oauth2/v2/auth");
    url.searchParams.set("client_id", registration.clientId); url.searchParams.set("redirect_uri", registration.redirectUri);
    url.searchParams.set("response_type", "code"); url.searchParams.set("scope", tokenScope(request.provider, scopes));
    url.searchParams.set("state", state); url.searchParams.set("code_challenge", challenge); url.searchParams.set("code_challenge_method", "S256");
    if (request.provider === "google") { url.searchParams.set("access_type", "offline"); url.searchParams.set("prompt", "consent"); url.searchParams.set("include_granted_scopes", "false"); }
    this.audit(request.ownerId, request.provider, "***oauth", "oauth_begin", "succeeded");
    return { authorizeUrl: url.toString(), state, expiresAt, scopes, redirectUri: registration.redirectUri };
  }
  async complete(input: { ownerId: number; provider: OAuthAccountProvider; state: string; code: string }): Promise<AccountCredentialMetadata> {
    const request = completeSchema.parse(input);
    const pending = this.pending.get(request.state);
    if (!pending || pending.ownerId !== request.ownerId || pending.provider !== request.provider) { this.audit(request.ownerId, request.provider, "***oauth", "oauth_callback", "failed", "invalid_state"); throw new AccountServiceError("oauth_state_denied"); }
    // Consume state before any await or external call: a callback can never be replayed.
    this.pending.delete(request.state);
    if (pending.expiresAt <= Date.now()) { this.audit(request.ownerId, request.provider, "***oauth", "oauth_callback", "failed", "expired_state"); throw new AccountServiceError("oauth_state_expired"); }
    const form = new URLSearchParams({ client_id: pending.clientId, client_secret: pending.clientSecret, code: request.code, redirect_uri: pending.redirectUri, code_verifier: pending.verifier, grant_type: "authorization_code" });
    try {
      const value = await tokenRequest<unknown>({ provider: request.provider, relativePath: "/token", base: TOKEN_BASES[request.provider], form, fetchImpl: this.fetchImpl, testBaseUrl: this.testBaseUrl });
      const token = tokenResponseSchema.safeParse(value);
      if (!token.success || token.data.token_type.toLowerCase() !== "bearer") throw new AccountServiceError("invalid_provider_response");
      const observed = providerScopes(request.provider, token.data.scope);
      if (pending.scopes.some(scope => !observed.includes(scope))) throw new AccountServiceError("scope_not_granted");
      const identityBase = this.testBaseUrl ?? (request.provider === "google" ? "https://openidconnect.googleapis.com" : API_BASES.github);
      const { value: identityValue } = await accountJsonRequest<unknown>({ provider: `${request.provider}-identity`, url: accountHttpsUrl(identityBase, [identityBase], request.provider === "google" ? "/v1/userinfo" : "/user"), token: token.data.access_token, fetchImpl: this.fetchImpl });
      const identity = request.provider === "google"
        ? z.object({ email: z.string().email().max(320), email_verified: z.boolean().optional() }).passthrough().safeParse(identityValue)
        : z.object({ login: z.string().min(1).max(100) }).passthrough().safeParse(identityValue);
      if (!identity.success || (request.provider === "google" && identity.data.email_verified === false)) throw new AccountServiceError("identity_verification_failed");
      const accountId = request.provider === "google" ? (identity.data as { email: string }).email : (identity.data as { login: string }).login;
      if (token.data.refresh_token) await this.vault.put({ ownerId: request.ownerId, provider: request.provider, accountId, secret: JSON.stringify({ clientId: pending.clientId, clientSecret: pending.clientSecret, refreshToken: token.data.refresh_token }), scopes: pending.scopes, tokenKind: "oauth_refresh" });
      else await this.vault.put({ ownerId: request.ownerId, provider: request.provider, accountId, secret: token.data.access_token, scopes: pending.scopes, tokenKind: "oauth_access", expiresAt: token.data.expires_in ? Date.now() + token.data.expires_in * 1000 : null });
      const verified = await this.vault.updateVerification({ ownerId: request.ownerId, provider: request.provider, accountId, observedScopes: observed, state: "verified" });
      this.audit(request.ownerId, request.provider, accountId, "oauth_connect", "succeeded");
      return verified;
    } catch (error) {
      this.audit(request.ownerId, request.provider, "***oauth", "oauth_connect", "failed", accountErrorClass(error));
      throw error instanceof AccountServiceError ? error : new AccountServiceError("oauth_connect_failed");
    } finally { form.delete("client_secret"); form.delete("code"); form.delete("code_verifier"); pending.verifier = ""; }
  }
  /** Local owner/dashboard API only: no OAuth code, token, password or client secret is accepted by an agent tool. */
  async revokeProviderGrant(input: { ownerId: number; provider: OAuthAccountProvider; accountId: string }) {
    const request = revokeSchema.parse(input); let providerGrantRevoked = false; let errorClass: string | null = null; let localRevoked = 0;
    const row = this.vault.list(request.ownerId, request.provider).find(account => account.accountId === request.accountId);
    if (!row) throw new AccountServiceError("account_not_found");
    const form = new URLSearchParams();
    try {
      const { secret, credential } = await this.vault.getSecret({ ownerId: request.ownerId, provider: request.provider, accountId: request.accountId, reveal: "server-provider-adapter" });
      if (credential.tokenKind === "oauth_refresh") {
        const stored = parseRefreshSecret(secret);
        if (request.provider === "google") form.set("token", stored.refreshToken);
        else {
          const access = await refreshAccountOAuthToken({ provider: request.provider, ownerId: request.ownerId, accountId: request.accountId, credential, secret, vault: this.vault, fetchImpl: this.fetchImpl, testBaseUrl: this.testBaseUrl });
          form.set("access_token", access.token);
        }
        const basicAuth = request.provider === "github" ? `${stored.clientId}:${stored.clientSecret}` : undefined;
        const base = this.testBaseUrl ?? (request.provider === "github" ? API_BASES.github : TOKEN_BASES.google);
        const path = request.provider === "github" ? `/applications/${encodeURIComponent(stored.clientId)}/token` : "/revoke";
        await tokenRequest({ provider: request.provider, base, relativePath: path, form, basicAuth, fetchImpl: this.fetchImpl, testBaseUrl: this.testBaseUrl });
        providerGrantRevoked = true;
      } else if (request.provider === "google" && credential.tokenKind === "oauth_access") {
        form.set("token", secret); const base = this.testBaseUrl ?? TOKEN_BASES.google;
        await tokenRequest({ provider: request.provider, base, relativePath: "/revoke", form, fetchImpl: this.fetchImpl, testBaseUrl: this.testBaseUrl });
        providerGrantRevoked = true;
      } else throw new AccountServiceError("provider_revoke_requires_oauth_client", "A GitHub PAT or unsupported token cannot be provider-revoked with the stored OAuth app configuration; revoke it in GitHub settings. The local vault is still wiped.");
    } catch (error) { errorClass = accountErrorClass(error); }
    finally { form.delete("token"); form.delete("access_token"); localRevoked = await this.vault.revoke({ ownerId: request.ownerId, provider: request.provider, accountId: request.accountId }); this.audit(request.ownerId, request.provider, request.accountId, "provider_revoke", errorClass ? "failed" : "succeeded", errorClass); }
    return { provider: request.provider, maskedAccountId: maskAccountId(request.accountId), localRevoked, providerGrantRevoked, errorClass };
  }
}

export function describeOAuthCapabilities(): CapabilityEntry[] {
  return (["github", "google"] as const).map(provider => ({ id: `accounts.oauth.${provider}`, label: `${provider === "github" ? "GitHub" : "Google"} OAuth with PKCE`, category: "accounts", description: "Owner-local OAuth authorization-code flow with S256 PKCE, one-time owner-bound state, encrypted refresh tokens and official provider revocation.", states: ["present_in_source", "installed", "tested", "needs_setup"], disposition: "available_after_setup", requiresOwnerAction: true, detail: "The owner must register an OAuth app, configure a client ID, encrypted client secret, exact callback URI and minimal scope allowlist locally. Live provider consent/token calls are not executed by the hermetic tests." }));
}
