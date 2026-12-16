import type Database from "better-sqlite3";
import type { ConnectionOptions } from "node:tls";
import { ACCOUNT_PROVIDERS, AccountServiceError, accountErrorClass, accountProviderSchema, type AccountProvider } from "./governedAccountTypes";
import type { AccountCredentialMetadata, AccountCredentialVault } from "./governedCredentialVault";
import { getAccountOperation } from "./governedAccountOperationCatalog";
import { assertAccountTestSeam, type AccountFetch } from "./governedAccountHttp";
import { GitHubAccountAdapter } from "./governedGitHubAccountAdapter";
import { GoogleAccountAdapter } from "./governedGoogleAccountAdapter";
import { SmtpAccountAdapter, type AccountSmtpTransportFactory } from "./governedSmtpAccountAdapter";

export class AccountAdapterRegistry {
  readonly github: GitHubAccountAdapter; readonly google: GoogleAccountAdapter; readonly smtp: SmtpAccountAdapter;
  constructor(readonly vault: AccountCredentialVault, readonly sqlite: Database.Database, config: { fetchImpl?: AccountFetch; testBaseUrl?: string; smtpTlsOptions?: ConnectionOptions; smtpTestPort?: number; smtpTransportFactory?: AccountSmtpTransportFactory } = {}) {
    assertAccountTestSeam(Boolean(config.fetchImpl || config.testBaseUrl || config.smtpTlsOptions || config.smtpTestPort || config.smtpTransportFactory));
    if (config.testBaseUrl && !config.fetchImpl) throw new AccountServiceError("test_seam_denied");
    this.github = new GitHubAccountAdapter(vault, { fetchImpl: config.fetchImpl, testBaseUrl: config.testBaseUrl });
    this.google = new GoogleAccountAdapter(vault, sqlite, { fetchImpl: config.fetchImpl, testBaseUrl: config.testBaseUrl });
    this.smtp = new SmtpAccountAdapter(vault, sqlite, config.smtpTlsOptions, config.smtpTestPort, config.smtpTransportFactory);
  }
  selectAccount(ownerId: number, provider: AccountProvider, accountId?: string): AccountCredentialMetadata {
    accountProviderSchema.parse(provider);
    const accounts = this.vault.list(ownerId, provider).filter(account => account.hasCredential && account.status !== "revoked");
    const selected = accountId ? accounts.find(account => account.accountId === accountId) : accounts.length === 1 ? accounts[0] : undefined;
    if (accounts.length > 1 && !accountId) throw new AccountServiceError("account_required", "Select the expected account identity; multiple connected accounts are not auto-selected.");
    if (!selected) throw new AccountServiceError("account_not_found", "No matching connected account is configured.");
    if (selected.status === "needs_reauth") throw new AccountServiceError("needs_reauth", "Re-authorize the account locally; no credential value is accepted through chat.");
    if (selected.status === "expired") throw new AccountServiceError("expired", "The account credential has expired; re-authorize locally.");
    return selected;
  }
  assertOperationAllowed(account: AccountCredentialMetadata, operation: string): void {
    const definition = getAccountOperation(account.provider, operation);
    if (definition.requiredScopes.some(scope => !account.scopes.includes(scope))) throw new AccountServiceError("scope_not_granted", "The operation requires a scope that the owner did not grant.");
    if (!definition.readOnly && (account.status !== "active" || account.verificationState === "limited")) throw new AccountServiceError("write_not_authorized", "Write operations require an active, verified account; limited fine-grained GitHub scope cannot authorize writes.");
  }
  async verifyAccount(ownerId: number, provider: AccountProvider, accountId?: string): Promise<AccountCredentialMetadata> {
    const account = this.selectAccount(ownerId, provider, accountId);
    if (provider === "github") return this.github.verify(ownerId, account.accountId);
    if (provider === "google") return this.google.verify(ownerId, account.accountId);
    return this.smtp.verify(ownerId, account.accountId);
  }
  async execute(input: { ownerId: number; provider: AccountProvider; accountId: string; operation: string; parameters: Record<string, unknown> }): Promise<unknown> {
    const account = this.selectAccount(input.ownerId, input.provider, input.accountId);
    this.assertOperationAllowed(account, input.operation);
    const provider = input.provider === "github" ? this.github : input.provider === "google" ? this.google : this.smtp;
    try { return await provider.execute(input); }
    catch (error) {
      if (error instanceof AccountServiceError && ["needs_reauth", "expired"].includes(error.code)) this.vault.markStatus({ ownerId: input.ownerId, provider: input.provider, accountId: input.accountId, status: error.code as "needs_reauth" | "expired", reasonClass: error.code });
      if (error instanceof AccountServiceError) throw error;
      throw new AccountServiceError(accountErrorClass(error));
    }
  }
  status(ownerId: number) {
    return ACCOUNT_PROVIDERS.map(provider => ({ provider, accounts: this.vault.list(ownerId, provider) }));
  }
}
