import { z } from "zod";
import { AccountServiceError, accountErrorClass, boundedAccountResult, type AccountProvider } from "./governedAccountTypes";
import { getAccountOperation, parseAccountOperationParameters } from "./governedAccountOperationCatalog";
import type { AccountCredentialMetadata, AccountCredentialVault } from "./governedCredentialVault";
import { accountHttpsUrl, accountJsonRequest, assertAccountTestSeam, type AccountFetch } from "./governedAccountHttp";
import { refreshAccountOAuthToken } from "./governedAccountOAuth";

const identitySchema = z.object({ id: z.number().int().positive(), login: z.string().min(1).max(100), name: z.string().max(200).nullable().optional(), html_url: z.string().url().max(500) }).passthrough();
type GitHubUser = z.infer<typeof identitySchema>;
const repo = z.object({ id: z.number().int(), full_name: z.string().max(220), private: z.boolean(), html_url: z.string().url(), description: z.string().max(1000).nullable().optional(), updated_at: z.string().max(40).optional() }).passthrough();
const issue = z.object({ number: z.number().int(), title: z.string().max(1000), state: z.string().max(30), html_url: z.string().url(), body: z.string().nullable().optional(), user: z.object({ login: z.string().max(100) }).passthrough().nullable().optional(), created_at: z.string().max(40).optional(), updated_at: z.string().max(40).optional() }).passthrough();
const repoList = z.array(repo).max(100);
const issueList = z.array(issue).max(100);
const notificationList = z.array(z.object({ id: z.string().max(100), unread: z.boolean(), reason: z.string().max(50), subject: z.object({ title: z.string().max(500), type: z.string().max(50), url: z.string().nullable() }).strict(), updated_at: z.string().max(40), repository: z.object({ full_name: z.string().max(220) }).passthrough().optional() }).passthrough()).max(100);
const content = z.object({ name: z.string().max(500), path: z.string().max(500), sha: z.string().max(100), size: z.number().int().max(2_000_000), encoding: z.literal("base64"), content: z.string().max(2_000_000), html_url: z.string().url() }).passthrough();
const written = z.object({ id: z.number().int().optional(), number: z.number().int().optional(), state: z.string().max(30).optional(), html_url: z.string().url().max(1000), url: z.string().url().max(1000).optional() }).passthrough();

export class GitHubAccountAdapter {
  readonly provider: AccountProvider = "github";
  private readonly baseUrl: string;
  private readonly fetchImpl?: AccountFetch;
  constructor(private readonly vault: AccountCredentialVault, config: { fetchImpl?: AccountFetch; testBaseUrl?: string } = {}) {
    assertAccountTestSeam(Boolean(config.fetchImpl || config.testBaseUrl));
    if (config.testBaseUrl && !config.fetchImpl) throw new AccountServiceError("test_seam_denied");
    this.fetchImpl = config.fetchImpl; this.baseUrl = config.testBaseUrl ?? "https://api.github.com";
    accountHttpsUrl(this.baseUrl, [this.baseUrl], "/user");
  }
  private async request(ownerId: number, path: string, token: string, options: { schema: z.ZodType<unknown>; method?: "GET" | "POST" | "PATCH"; body?: Record<string, unknown> }): Promise<unknown> {
    const response = await accountJsonRequest<unknown>({ provider: "github", url: accountHttpsUrl(this.baseUrl, [this.baseUrl], path), token, tokenScheme: "Bearer", fetchImpl: this.fetchImpl, method: options.method ?? "GET", body: options.body });
    const parsed = options.schema.safeParse(response.value);
    if (!parsed.success) throw new AccountServiceError("invalid_provider_response");
    return parsed.data;
  }
  private async accessToken(ownerId: number, accountId: string, credential: AccountCredentialMetadata, secret: string): Promise<{ token: string; metadata: AccountCredentialMetadata }> {
    if (credential.tokenKind === "oauth_refresh") return refreshAccountOAuthToken({ provider: "github", ownerId, accountId, credential, secret, vault: this.vault, fetchImpl: this.fetchImpl, testBaseUrl: this.baseUrl });
    if (credential.tokenKind === "oauth_access" && (!credential.expiresAt || credential.expiresAt <= Date.now())) { this.vault.markStatus({ ownerId, provider: "github", accountId, status: "expired", reasonClass: "access_expired" }); throw new AccountServiceError("expired"); }
    return { token: secret, metadata: credential };
  }
  async verify(ownerId: number, accountId: string): Promise<AccountCredentialMetadata> {
    const { secret, credential } = await this.vault.getSecret({ ownerId, provider: "github", accountId, reveal: "server-provider-adapter" });
    try {
      const access = await this.accessToken(ownerId, accountId, credential, secret);
      const headers = new Headers(); const url = accountHttpsUrl(this.baseUrl, [this.baseUrl], "/user");
      const user = await accountJsonRequest<unknown>({ provider: "github", url, token: access.token, tokenScheme: "Bearer", fetchImpl: this.fetchImpl }).then(result => { headers.set("X-OAuth-Scopes", result.headers.get("X-OAuth-Scopes") ?? ""); return result.value; });
      const identity = identitySchema.parse(user);
      if (identity.login.toLowerCase() !== accountId.toLowerCase()) throw new AccountServiceError("identity_mismatch");
      const scopeHeader = headers.get("X-OAuth-Scopes");
      const observed = (scopeHeader ?? "").split(",").map(scope => scope.trim()).filter(Boolean).slice(0, 30);
      // GitHub returns actual classic PAT scopes here. Fine-grained PATs have no such header.
      // X-Accepted-GitHub-Permissions describes endpoint requirements, NOT granted permissions.
      // There is no official API to enumerate actual fine-grained repository permission grants.
      // We therefore verify identity and expose only conservatively scoped reads; fine-grained
      // writes are refused unless a separately verified declared-scope integration is implemented.
      if (observed.length) {
        if (credential.scopes.some(scope => !observed.includes(scope))) throw new AccountServiceError("scope_not_granted");
        const verified = this.vault.updateVerification({ ownerId, provider: "github", accountId, observedScopes: observed, state: "verified" });
        this.vault.recordAudit({ ownerId, provider: "github", accountId, action: "identity_verify", outcome: "succeeded" }); return verified;
      }
      const limited = this.vault.updateVerification({ ownerId, provider: "github", accountId, observedScopes: [], state: "limited" });
      this.vault.recordAudit({ ownerId, provider: "github", accountId, action: "identity_verify", outcome: "succeeded", reasonClass: "limited" }); return limited;
    } catch (error) {
      if (error instanceof AccountServiceError && error.code === "needs_reauth") this.vault.markStatus({ ownerId, provider: "github", accountId, status: "needs_reauth", reasonClass: "github_401" });
      if (error instanceof z.ZodError) error = new AccountServiceError("identity_mismatch");
      this.vault.recordAudit({ ownerId, provider: "github", accountId, action: "identity_verify", outcome: "failed", reasonClass: accountErrorClass(error) });
      throw error instanceof AccountServiceError ? error : new AccountServiceError("identity_verification_failed");
    } finally { /* strings cannot be reliably zeroed in JavaScript; never store them in DB or logs. */ }
  }
  async execute(input: { ownerId: number; accountId: string; operation: string; parameters: Record<string, unknown> }): Promise<unknown> {
    const operation = getAccountOperation("github", input.operation);
    const parameters = parseAccountOperationParameters("github", input.operation, input.parameters);
    const verified = await this.verify(input.ownerId, input.accountId);
    if (!operation.readOnly && verified.verificationState !== "verified") throw new AccountServiceError("fine_grained_permissions_unverified", "This GitHub token has no verifiable classic scope grants; fine-grained writes remain disabled.");
    const { secret, credential } = await this.vault.getSecret({ ownerId: input.ownerId, provider: "github", accountId: input.accountId, reveal: "server-provider-adapter" });
    const access = await this.accessToken(input.ownerId, input.accountId, credential, secret);
    const accessToken = access.token;
    const p = parameters as Record<string, any>;
    let value: unknown;
    switch (input.operation) {
      case "repository.list": {
        const search = new URLSearchParams({ visibility: p.visibility, affiliation: "owner,collaborator,organization_member", sort: "updated", direction: "desc", per_page: String(p.perPage), page: String(p.page) });
        value = await this.request(input.ownerId, `/user/repos?${search}`, accessToken, { schema: repoList });
        break;
      }
      case "repository.issue.list":
      case "repository.pull.list":
        value = await this.request(input.ownerId, `/repos/${p.owner}/${input.operation.includes("pull") ? "pulls" : "issues"}?state=all&per_page=${p.perPage}&page=${p.page}`, accessToken, { schema: issueList }); break;
      case "repository.issue.get":
      case "repository.pull.get":
      case "repository.issue.comment.create":
      case "repository.issue.state.set": {
        const response = await this.request(input.ownerId, input.operation.endsWith(".create") || input.operation.endsWith(".set") ? `/repos/${p.owner}/${input.operation.includes("pull") ? "pulls" : "issues"}/${p.number}` : `/repos/${p.owner}/${input.operation.includes("pull") ? "pulls" : "issues"}/${p.number}`, accessToken, {
          schema: input.operation.endsWith(".create") || input.operation.endsWith(".set") ? written : issue,
          method: input.operation.endsWith(".create") ? "POST" : input.operation.endsWith(".set") ? "PATCH" : "GET",
          body: input.operation.endsWith(".create") ? { body: p.body } : input.operation.endsWith(".set") ? { state: p.state, ...(p.stateReason ? { state_reason: p.stateReason } : {}) } : undefined,
        });
        if (input.operation.endsWith(".get")) { const issueResult = response as z.infer<typeof issue>; return boundedAccountResult({ number: issueResult.number, title: issueResult.title, state: issueResult.state, author: issueResult.user?.login ?? null, body: (issueResult.body ?? "").slice(0, p.maxChars), url: issueResult.html_url, updatedAt: issueResult.updated_at ?? null, truncated: (issueResult.body ?? "").length > p.maxChars }); }
        value = response; break;
      }
      case "repository.issue.create": {
        value = await this.request(input.ownerId, `/repos/${p.owner}/issues`, accessToken, { schema: written, method: "POST", body: { title: p.title, body: p.body, ...(p.labels.length ? { labels: p.labels } : {}) } }); break;
      }
      case "repository.issue.search": {
        const search = new URLSearchParams({ q: `${p.owner ? `repo:${p.owner} ` : ""}${p.query}`, per_page: String(p.perPage), page: String(p.page) });
        const result = await this.request(input.ownerId, `/search/issues?${search}`, accessToken, { schema: z.object({ total_count: z.number().int().max(1_000_000), items: issueList }).strict() }) as { total_count: number; items: z.infer<typeof issueList> };
        return { totalCount: result.total_count, items: result.items.map(item => ({ number: item.number, title: item.title, state: item.state, url: item.html_url, updatedAt: item.updated_at ?? null })) };
      }
      case "notification.list":
        value = await this.request(input.ownerId, `/notifications?all=${p.all}&per_page=${p.perPage}&page=${p.page}`, accessToken, { schema: notificationList }); break;
      case "repository.file.get": {
        const ref = new URLSearchParams({ ref: p.ref });
        const result = await this.request(input.ownerId, `/repos/${p.owner}/contents/${p.path.split("/").map(encodeURIComponent).join("/")}?${ref}`, accessToken, { schema: content }) as z.infer<typeof content>;
        if (result.size > 48 * 1024) throw new AccountServiceError("response_too_large", "GitHub file exceeds the 48 KiB read bound.");
        const bytes = Buffer.from(result.content.replace(/\s/g, ""), "base64");
        if (bytes.length > 48 * 1024) throw new AccountServiceError("response_too_large");
        return boundedAccountResult({ path: result.path, sha: result.sha, size: result.size, text: bytes.toString("utf8").slice(0, 24_000), truncated: bytes.length > 24_000, url: result.html_url });
      }
      case "gist.create": {
        const result = await this.request(input.ownerId, "/gists", accessToken, { schema: written, method: "POST", body: { description: p.description, public: false, files: { [p.filename]: { content: p.content } } } }) as z.infer<typeof written>;
        const resultUrl = new URL(result.html_url); if (resultUrl.origin !== "https://gist.github.com") throw new AccountServiceError("invalid_provider_response");
        value = { id: result.id, url: result.html_url, visibility: "secret" }; break;
      }
      default: throw new AccountServiceError("unknown_operation");
    }
    return boundedAccountResult(value);
  }
}
