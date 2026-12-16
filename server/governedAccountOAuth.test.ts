import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAccountServices, describeGovernedAccountCapabilities, type AccountServices } from "./governedAccountServices";
import { getAccountAudit } from "./governedCredentialVault";
import { OpenCodeToolRegistry } from "./openCodeToolPolicy";
import { loadOAuthClientRegistrationsFromEnv, type OAuthClientRegistration } from "./governedAccountOAuth";

describe("governedAccountOAuth (hermetic official-API fetch mocks)", () => {
  const clientId = "synthetic-oauth-client-id";
  const clientSecret = "SYNTHETIC_OAUTH_CLIENT_SECRET_1234567890";
  const accessToken = "ya29.SYNTHETIC_OAUTH_ACCESS_TOKEN_1234567890";
  const refreshToken = "1//SYNTHETIC_OAUTH_REFRESH_TOKEN_1234567890";
  const githubToken = "github_pat_SYNTHETIC_OAUTH_REFRESH_TOKEN_1234567890";
  const email = "oauth-owner@example.test"; const login = "oauth-owner";
  const registrations: { github: OAuthClientRegistration; google: OAuthClientRegistration } = {
    github: { clientId, clientSecret, redirectUri: "http://127.0.0.1:3000/api/account/oauth/github/callback", scopes: ["repo", "gist", "notifications"] },
    google: { clientId, clientSecret, redirectUri: "http://127.0.0.1:3000/api/account/oauth/google/callback", scopes: ["gmail.readonly", "gmail.send", "drive.readonly", "drive.file"] },
  };
  let root: string; let sqlite: Database.Database; let services: AccountServices; let requests: Array<{ url: string; auth: string; method: string; body: string }>; let provider: "github" | "google"; let revokeStatus: number; let fetchMock: ReturnType<typeof vi.fn>;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
  const scope = () => provider === "github" ? "repo gist notifications" : registrations.google.scopes.map(item => `https://www.googleapis.com/auth/${item}`).join(" ");
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ryze-oauth-")); sqlite = new Database(path.join(root, "oauth.sqlite")); requests = []; provider = "github"; revokeStatus = 200;
    fetchMock = vi.fn(async (rawUrl: string | URL | Request, init?: RequestInit) => {
      const url = new URL(rawUrl instanceof Request ? rawUrl.url : rawUrl.toString()); const body = init?.body?.toString() ?? ""; const form = new URLSearchParams(body); const auth = new Headers(init?.headers).get("authorization") ?? "";
      requests.push({ url: url.pathname + url.search, auth, method: init?.method ?? "GET", body }); expect(init?.redirect).toBe("manual");
      if (url.pathname === "/token") {
        if (form.get("grant_type") === "authorization_code") {
          expect(form.get("client_id")).toBe(clientId); expect(form.get("client_secret")).toBe(clientSecret); expect(form.get("code_verifier")).toHaveLength(43);
          return json(provider === "github" ? { access_token: githubToken, refresh_token: githubToken, token_type: "Bearer", scope: "repo gist notifications" } : { access_token: accessToken, refresh_token: refreshToken, expires_in: 3600, token_type: "Bearer", scope: scope() });
        }
        if (form.get("grant_type") === "refresh_token") {
          expect(form.get("client_secret")).toBe(clientSecret); expect(form.get("refresh_token")).toBe(provider === "github" ? githubToken : refreshToken);
          return json(provider === "github" ? { access_token: githubToken, refresh_token: githubToken, token_type: "Bearer", scope: "repo gist notifications" } : { access_token: accessToken, expires_in: 3600, token_type: "Bearer", scope: scope() });
        }
      }
      if (url.pathname === "/revoke" || url.pathname.startsWith("/applications/")) return json({}, revokeStatus);
      if (url.pathname === "/user") return json({ id: 1, login, html_url: `https://github.com/${login}` }, 200, { "X-OAuth-Scopes": "repo, gist, notifications" });
      if (url.pathname === "/user/repos") return json([]);
      if (url.pathname === "/v1/userinfo") return json({ sub: "synthetic-oauth-subject", email, email_verified: true });
      if (url.pathname === "/gmail/v1/users/me/messages") return json({ messages: [] });
      return json({ error: "not found" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    services = createAccountServices({ sqlite, dataRoot: root, fetchImpl: fetchMock, testBaseUrl: "https://mock.oauth.test", oauthRegistrations: registrations, verifyApproval: () => false });
  });
  afterEach(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); sqlite?.close(); await rm(root, { recursive: true, force: true }); });
  it("fails closed without owner-registered OAuth client configuration", async () => {
    const local = createAccountServices({ sqlite, dataRoot: root, verifyApproval: () => false });
    await expect(local.oauth.begin({ ownerId: 1, provider: "github", scopes: ["repo"] })).rejects.toMatchObject({ code: "needs_oauth_client_registration" }); expect(fetchMock).not.toHaveBeenCalled();
  });
  it("loads owner-managed environment registrations automatically without exposing secrets through tools", async () => {
    vi.stubEnv("RYZE_OAUTH_GITHUB_CLIENT_ID", clientId);
    vi.stubEnv("RYZE_OAUTH_GITHUB_CLIENT_SECRET", clientSecret);
    vi.stubEnv("RYZE_OAUTH_GITHUB_REDIRECT_URI", registrations.github.redirectUri);
    vi.stubEnv("RYZE_OAUTH_GITHUB_SCOPES", "repo,public_repo");
    expect(loadOAuthClientRegistrationsFromEnv().github?.scopes).toEqual(["public_repo", "repo"]);
    const configured = createAccountServices({ sqlite, dataRoot: root, fetchImpl: fetchMock, testBaseUrl: "https://mock.oauth.test", verifyApproval: () => false });
    const begun = await configured.oauth.begin({ ownerId: 1, provider: "github", scopes: ["public_repo"] });
    expect(new URL(begun.authorizeUrl).searchParams.get("scope")).toBe("public_repo");
    expect(new OpenCodeToolRegistry().list()).toEqual([]); expect(JSON.stringify(configured.vault.list(1))).not.toContain(clientSecret); expect(fetchMock).not.toHaveBeenCalled();
  });
  it("issues a minimal scope-bound authorization URL with random S256 PKCE and state but never exposes the verifier", async () => {
    const first = await services.oauth.begin({ ownerId: 1, provider: "github", scopes: ["repo"] }); const second = await services.oauth.begin({ ownerId: 1, provider: "github", scopes: ["repo"] });
    expect(first.state).toMatch(/^[A-Za-z0-9_-]{43}$/); expect(second.state).not.toBe(first.state);
    const url = new URL(first.authorizeUrl); expect(url.searchParams.get("code_challenge_method")).toBe("S256"); expect(url.searchParams.get("state")).toBe(first.state); expect(url.searchParams.get("scope")).toBe("repo"); expect(url.searchParams.get("redirect_uri")).toBe(registrations.github.redirectUri); expect(url.toString()).not.toMatch(/verifier|client_secret|refresh_token/); expect(JSON.stringify(first)).not.toContain("verifier");
    await expect(services.oauth.begin({ ownerId: 1, provider: "github", scopes: ["admin:org"] })).rejects.toThrow(); expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(sqlite.prepare("SELECT * FROM ryze_account_credentials").all())).toBe("[]");
  });
  it("exchanges GitHub code, verifies owner identity and encrypts refresh credentials without plaintext in metadata/audit", async () => {
    const begun = await services.oauth.begin({ ownerId: 1, provider: "github", scopes: ["repo", "gist", "notifications"] });
    const account = await services.oauth.complete({ ownerId: 1, provider: "github", state: begun.state, code: "synthetic-authorization-code" });
    expect(account).toMatchObject({ provider: "github", maskedAccountId: expect.any(String), tokenKind: "oauth_refresh", verificationState: "verified", status: "active" }); expect(account.maskedAccountId).not.toContain(login);
    const tokenRequest = requests.find(request => request.url === "/token")!; const form = new URLSearchParams(tokenRequest.body);
    expect(form.get("code_challenge_method")).toBeNull(); expect(form.get("code")).toBe("synthetic-authorization-code"); expect(form.get("grant_type")).toBe("authorization_code");
    expect(createHash("sha256").update(form.get("code_verifier")!).digest("base64url")).toBe(new URL(begun.authorizeUrl).searchParams.get("code_challenge"));
    await expect(services.oauth.complete({ ownerId: 1, provider: "github", state: begun.state, code: "replayed-code" })).rejects.toMatchObject({ code: "oauth_state_denied" });
    await expect(services.oauth.complete({ ownerId: 2, provider: "github", state: begun.state, code: "wrong-owner" })).rejects.toMatchObject({ code: "oauth_state_denied" });
    await services.vault.revoke({ ownerId: 1, provider: "github", accountId: login }); // Force a cold refresh cache without another OAuth login.
    await services.vault.put({ ownerId: 1, provider: "github", accountId: login, secret: JSON.stringify({ clientId, clientSecret, refreshToken: githubToken }), scopes: ["repo"], tokenKind: "oauth_refresh" });
    await services.adapters.github.verify(1, login); await services.actions.executeReadOnly({ ownerId: 1, provider: "github", operation: "repository.list", parameters: {} });
    expect(requests.filter(request => request.url === "/token" && request.body.includes("refresh_token")).length).toBe(1);
    expect(requests.every(request => !request.url.includes(githubToken) && (request.url === "/token" || !request.body.includes(githubToken)))).toBe(true);
    expect(JSON.stringify(services.vault.list(1))).not.toContain(clientSecret); expect(JSON.stringify(getAccountAudit(1, sqlite))).not.toContain(githubToken); expect(getAccountAudit(1, sqlite).some(entry => entry.action === "oauth_connect")).toBe(true);
  });
  it("uses offline Google consent, PKCE exchange and an encrypted refresh-token refresh", async () => {
    provider = "google"; const begun = await services.oauth.begin({ ownerId: 1, provider: "google", scopes: ["gmail.readonly"] }); const url = new URL(begun.authorizeUrl);
    expect(url.searchParams.get("access_type")).toBe("offline"); expect(url.searchParams.get("include_granted_scopes")).toBe("false"); expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const account = await services.oauth.complete({ ownerId: 1, provider: "google", state: begun.state, code: "synthetic-google-code" }); expect(account).toMatchObject({ tokenKind: "oauth_refresh", verificationState: "verified" });
    await services.actions.executeReadOnly({ ownerId: 1, provider: "google", operation: "gmail.message.list", parameters: {} });
    expect(requests.filter(request => request.url === "/token" && request.body.includes("refresh_token")).length).toBe(1);
  });
  it("rejects expired OAuth state without exchanging its code", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-16T00:00:00Z")); const begun = await services.oauth.begin({ ownerId: 1, provider: "github", scopes: ["repo"] }); vi.advanceTimersByTime(10 * 60_000 + 1);
    await expect(services.oauth.complete({ ownerId: 1, provider: "github", state: begun.state, code: "expired-code" })).rejects.toMatchObject({ code: "oauth_state_expired" }); expect(fetchMock).not.toHaveBeenCalled();
  });
  it("revokes a GitHub OAuth grant via the official application-token endpoint and wipes the local vault", async () => {
    const begun = await services.oauth.begin({ ownerId: 1, provider: "github", scopes: ["repo"] }); await services.oauth.complete({ ownerId: 1, provider: "github", state: begun.state, code: "synthetic-revoke-code" });
    const result = await services.oauth.revokeProviderGrant({ ownerId: 1, provider: "github", accountId: login }); expect(result).toMatchObject({ localRevoked: 1, providerGrantRevoked: true, errorClass: null });
    const revoke = requests.find(request => request.url.startsWith("/applications/"))!; expect(revoke.method).toBe("POST"); expect(revoke.auth).toBe(`Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`); expect(new URLSearchParams(revoke.body).get("access_token")).toBe(githubToken);
    expect(services.vault.list(1, "github")[0]).toMatchObject({ status: "revoked", hasCredential: false }); expect(JSON.stringify(getAccountAudit(1, sqlite))).not.toContain(clientSecret);
  });
  it("revokes Google's refresh token even if the provider call fails and always audits/redacts the outcome", async () => {
    provider = "google"; const begun = await services.oauth.begin({ ownerId: 1, provider: "google", scopes: ["gmail.readonly"] }); await services.oauth.complete({ ownerId: 1, provider: "google", state: begun.state, code: "synthetic-google-revoke" }); revokeStatus = 500;
    const result = await services.oauth.revokeProviderGrant({ ownerId: 1, provider: "google", accountId: email }); expect(result).toMatchObject({ localRevoked: 1, providerGrantRevoked: false, errorClass: "provider_rejected" });
    const revoke = requests.find(request => request.url === "/revoke")!; expect(new URLSearchParams(revoke.body).get("token")).toBe(refreshToken); expect(services.vault.list(1, "google")[0].hasCredential).toBe(false);
    expect(getAccountAudit(1, sqlite).some(entry => entry.action === "provider_revoke" && entry.outcome === "failed")).toBe(true);
  });
  it("still wipes unsupported GitHub PATs locally without claiming provider-grant revocation", async () => {
    await services.vault.put({ ownerId: 1, provider: "github", accountId: login, secret: githubToken, scopes: ["repo"], tokenKind: "pat" });
    const result = await services.oauth.revokeProviderGrant({ ownerId: 1, provider: "github", accountId: login }); expect(result).toMatchObject({ localRevoked: 1, providerGrantRevoked: false, errorClass: "provider_revoke_requires_oauth_client" }); expect(requests).toEqual([]); expect(services.vault.list(1, "github")[0].hasCredential).toBe(false);
  });
  it("does not expose credential-entry or OAuth-secret tools and reports exact capability ids", async () => {
    expect(new OpenCodeToolRegistry().list()).toEqual([]); const entries = await describeGovernedAccountCapabilities(undefined, services); expect(entries.map(entry => entry.id)).toEqual(expect.arrayContaining(["accounts.vault", "accounts.github", "accounts.google", "accounts.smtp", "accounts.oauth.github", "accounts.oauth.google", "accounts.revocation.provider"]));
    await expect(services.oauth.begin({ ownerId: 1, provider: "google", scopes: ["https://mail.google.com/"] })).rejects.toThrow();
  });
});
