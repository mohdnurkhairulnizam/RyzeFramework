import type Database from "better-sqlite3";
import type { ConnectionOptions } from "node:tls";
import { z } from "zod";
import { AccountCredentialVault, ensureCredentialVaultSchema, importCredentialFromLocalFile, type AccountTokenKind } from "./governedCredentialVault";
import { AccountActionStore, ensureAccountActionsSchema, type VerifyAccountApproval } from "./governedAccountActions";
import { AccountAdapterRegistry } from "./governedAccountAdapters";
import type { AccountSmtpTransportFactory } from "./governedSmtpAccountAdapter";
import type { AccountFetch } from "./governedAccountHttp";
import { ACCOUNT_PROVIDERS, accountProviderSchema, type AccountProvider } from "./governedAccountTypes";
import type { OpenCodeToolDefinition, OpenCodeToolRegistry } from "./openCodeToolPolicy";
import type { CapabilityEntry } from "./capabilityInventory";
import { AccountOAuthManager, describeOAuthCapabilities, loadOAuthClientRegistrationsFromEnv, type OAuthClientRegistration } from "./governedAccountOAuth";

export type AccountServices = { sqlite: Database.Database; dataRoot: string; vault: AccountCredentialVault; adapters: AccountAdapterRegistry; actions: AccountActionStore; oauth: AccountOAuthManager };
export function createAccountServices(input: { sqlite: Database.Database; dataRoot?: string; verifyApproval: VerifyAccountApproval; fetchImpl?: AccountFetch; testBaseUrl?: string; smtpTlsOptions?: ConnectionOptions; smtpTestPort?: number; smtpTransportFactory?: AccountSmtpTransportFactory; oauthRegistrations?: Partial<Record<"github" | "google", OAuthClientRegistration>> }): AccountServices {
  ensureCredentialVaultSchema(input.sqlite); ensureAccountActionsSchema(input.sqlite);
  const vault = new AccountCredentialVault(input.sqlite, input.dataRoot);
  const adapters = new AccountAdapterRegistry(vault, input.sqlite, input);
  const oauth = new AccountOAuthManager(vault, input.sqlite, { registrations: input.oauthRegistrations ?? loadOAuthClientRegistrationsFromEnv(), fetchImpl: input.fetchImpl, testBaseUrl: input.testBaseUrl });
  return { sqlite: input.sqlite, dataRoot: vault.dataRoot, vault, adapters, oauth, actions: new AccountActionStore(input.sqlite, vault, adapters, input.verifyApproval) };
}
let defaultServicesPromise: Promise<AccountServices> | undefined;
export function defaultAccountServices(): Promise<AccountServices> {
  defaultServicesPromise ??= import("./db").then(module => module.getSqliteDatabase()).then(sqlite => createAccountServices({ sqlite, verifyApproval: () => { throw new Error("Owner approval verifier is not configured; wire the durable account approval binding before execution."); } }));
  return defaultServicesPromise;
}
export async function importAccountFromProtectedFile(input: {
  ownerId: number; provider: AccountProvider; accountId: string; path: string; scopes: string[]; tokenKind: AccountTokenKind; expiresAt?: number | null; verify?: boolean;
}, services?: AccountServices): Promise<{ provider: AccountProvider; maskedAccountId: string; status: string; verificationState: string; verified: boolean }> {
  const runtime = services ?? await defaultAccountServices();
  const account = await importCredentialFromLocalFile({ ...input, vault: runtime.vault });
  if (input.verify) await runtime.adapters.verifyAccount(input.ownerId, input.provider, input.accountId);
  const metadata = runtime.vault.list(input.ownerId, input.provider).find(item => item.accountId === input.accountId)!;
  return { provider: metadata.provider, maskedAccountId: metadata.maskedAccountId, status: metadata.status, verificationState: metadata.verificationState, verified: Boolean(metadata.verifiedAt) };
}

const providerInput = z.object({ provider: accountProviderSchema, accountId: z.string().trim().min(1).max(320).optional() }).strict();
const actionInput = z.object({ provider: accountProviderSchema, accountId: z.string().trim().min(1).max(320).optional(), operation: z.string().trim().min(1).max(100), parameters: z.record(z.string(), z.unknown()) }).strict();
const statusInput = z.object({ provider: accountProviderSchema.optional(), verify: z.boolean().default(false) }).strict();
const executeInput = z.object({ actionId: z.string().regex(/^acct_[A-Za-z0-9_-]{16,100}$/), approvalId: z.string().regex(/^[A-Za-z0-9_.:@-]{1,160}$/) }).strict();
const statusResult = z.object({ providers: z.array(z.object({ provider: accountProviderSchema, state: z.string().max(30), accounts: z.array(z.object({ maskedAccountId: z.string().max(320), status: z.string().max(30), scopes: z.array(z.string().max(100)).max(30), tokenKind: z.string().max(30), expiresAt: z.number().nullable(), verifiedAt: z.number().nullable(), verificationState: z.string().max(30), readiness: z.string().max(80), errorClass: z.string().max(100).nullable() }).strict()).max(10) }).strict()).max(3) }).strict();
const prepareResult = z.object({ actionId: z.string(), provider: accountProviderSchema, maskedAccountId: z.string(), operation: z.string().max(100), status: z.string().max(30), digest: z.string().regex(/^[a-f0-9]{64}$/), requiresApproval: z.boolean(), expiresAt: z.number() }).strict();
const readResult = z.object({ actionId: z.string(), resultDigest: z.string(), result: z.unknown() }).strict();
const executeResult = z.object({ actionId: z.string(), provider: accountProviderSchema, maskedAccountId: z.string(), operation: z.string(), status: z.string(), resultDigest: z.string().nullable(), result: z.unknown(), errorClass: z.string().nullable() }).strict();
const revokeResult = z.object({ provider: accountProviderSchema, revoked: z.number().int().min(0), maskedAccountId: z.string().optional(), note: z.string() }).strict();

function accountStatus(runtime: AccountServices, ownerId: number, provider: AccountProvider) {
  const accounts = runtime.vault.list(ownerId, provider).map(account => ({ maskedAccountId: account.maskedAccountId, status: account.status, scopes: account.scopes, tokenKind: account.tokenKind, expiresAt: account.expiresAt, verifiedAt: account.verifiedAt, verificationState: account.verificationState, readiness: account.hasCredential && account.status === "active" && account.verifiedAt ? account.verificationState === "limited" ? "verified_read_only" : "verified_prepared_execution" : account.status === "needs_reauth" ? "reauthorize_locally" : "needs_setup", errorClass: account.lastErrorClass }));
  return { provider, state: accounts.some(account => account.readiness.startsWith("verified")) ? "ready" : accounts.length ? "needs_setup" : "needs_setup", accounts };
}
function maskedAction(action: ReturnType<AccountActionStore["prepare"]>) {
  return { actionId: action.actionId, provider: action.provider, maskedAccountId: action.maskedAccountId, operation: action.operation, status: action.status, digest: action.digest, requiresApproval: action.requiresApproval, expiresAt: action.expiresAt };
}

export function createAccountTools(services?: AccountServices): OpenCodeToolDefinition[] {
  const resolve = async () => services ?? await defaultAccountServices();
  const tools: OpenCodeToolDefinition[] = [];
  const add = <I, R>(definition: OpenCodeToolDefinition<I, R> & { execute: (input: I, context?: Parameters<OpenCodeToolDefinition["execute"]>[1]) => Promise<R> | R }) => tools.push(definition as OpenCodeToolDefinition);
  add({
    name: "ryze_account_status", risk: "L0_READ", timeoutMs: 20_000, maxResultBytes: 24_000,
    description: "List only the owner's connected account providers, masked identities, granted scopes and last verification/readiness. Never returns tokens. Optional verify performs a bounded real identity/auth check.",
    inputSchema: { type: "object", properties: { provider: { type: "string", enum: [...ACCOUNT_PROVIDERS] }, verify: { type: "boolean" } }, additionalProperties: false },
    validateInput: value => statusInput.parse(value),
    execute: async (rawInput, context) => { if (!context) throw new Error("Owner context is required."); const input = statusInput.parse(rawInput); const runtime = await resolve();
      for (const provider of input.provider ? [input.provider] : [...ACCOUNT_PROVIDERS]) {
        if (input.verify && runtime.vault.list(context.ownerId, provider).some(account => account.hasCredential && account.status !== "revoked")) await runtime.adapters.verifyAccount(context.ownerId, provider).catch(() => {});
        runtime.vault.recordAudit({ ownerId: context.ownerId, provider, action: "account_status", outcome: "succeeded" });
      }
      return { providers: (input.provider ? [input.provider] : [...ACCOUNT_PROVIDERS]).map(provider => accountStatus(runtime, context.ownerId, provider)) };
    }, validateResult: value => statusResult.parse(value),
  });
  add({
    name: "ryze_account_prepare_action", risk: "L1_LOCAL_WRITE", timeoutMs: 10_000, maxResultBytes: 8_000,
    description: "Validate a bounded official-API operation against the owner's actual scopes and prepare a durable canonical-digest action. Does not call any provider. Every write requires explicit owner approval bound to the returned digest/actionId; the model cannot approve it.",
    inputSchema: { type: "object", properties: { provider: { type: "string", enum: [...ACCOUNT_PROVIDERS] }, accountId: { type: "string", maxLength: 320 }, operation: { type: "string", maxLength: 100 }, parameters: { type: "object", maxProperties: 20 } }, required: ["provider", "operation", "parameters"], additionalProperties: false },
    validateInput: value => actionInput.parse(value),
    execute: async (rawInput, context) => { if (!context) throw new Error("Owner context is required."); const input = actionInput.parse(rawInput); return maskedAction((await resolve()).actions.prepare({ ownerId: context.ownerId, ...input })); },
    validateResult: value => prepareResult.parse(value),
  });
  add({
    name: "ryze_account_execute_prepared_action", risk: "L2_CONTROLLED_EXECUTION", timeoutMs: 30_000, maxResultBytes: 80_000,
    description: "Execute one prepared write exactly once. Requires a separate owner-approved approvalId whose durable record is verified by Ryze against ownerId, actionId and the exact prepared-action digest. A bridge/tool confirmation alone is not approval. Replayed, cancelled, expired, mismatched or already-consumed actions cannot execute again.",
    inputSchema: { type: "object", properties: { actionId: { type: "string", pattern: "^acct_[A-Za-z0-9_-]{16,100}$" }, approvalId: { type: "string", minLength: 1, maxLength: 160 } }, required: ["actionId", "approvalId"], additionalProperties: false },
    validateInput: value => executeInput.parse(value),
    execute: async (rawInput, context) => { if (!context) throw new Error("Owner context is required."); const input = executeInput.parse(rawInput); const action = await (await resolve()).actions.execute({ ownerId: context.ownerId, ...input }); return { actionId: action.actionId, provider: action.provider, maskedAccountId: action.maskedAccountId, operation: action.operation, status: action.status, resultDigest: action.resultDigest, result: action.result, errorClass: action.errorClass }; },
    validateResult: value => executeResult.parse(value),
  });
  add({
    name: "ryze_account_read", risk: "L0_READ", timeoutMs: 30_000, maxResultBytes: 80_000,
    description: "Execute a catalogued read-only official-API operation immediately with owner scope, bounded timeout/output and durable secret-free audit. Write operations are rejected: prepare and obtain explicit owner approval instead.",
    inputSchema: { type: "object", properties: { provider: { type: "string", enum: [...ACCOUNT_PROVIDERS] }, accountId: { type: "string", maxLength: 320 }, operation: { type: "string", maxLength: 100 }, parameters: { type: "object", maxProperties: 20 } }, required: ["provider", "operation", "parameters"], additionalProperties: false },
    validateInput: value => actionInput.parse(value),
    execute: async (rawInput, context) => { if (!context) throw new Error("Owner context is required."); const input = actionInput.parse(rawInput); return (await resolve()).actions.executeReadOnly({ ownerId: context.ownerId, ...input }); },
    validateResult: value => readResult.parse(value),
  });
  add({
    name: "ryze_account_revoke", risk: "L1_LOCAL_WRITE", timeoutMs: 10_000, maxResultBytes: 4_000,
    description: "Revoke the owner's account credential(s), erase encrypted token ciphertext, invalidate provider access-token memory caches and block future actions. Revocation is local; separately revoke the grant at the provider if desired.",
    inputSchema: { type: "object", properties: { provider: { type: "string", enum: [...ACCOUNT_PROVIDERS] }, accountId: { type: "string", maxLength: 320 } }, required: ["provider"], additionalProperties: false },
    validateInput: value => providerInput.parse(value),
    execute: async (rawInput, context) => { if (!context) throw new Error("Owner context is required."); const input = providerInput.parse(rawInput); const runtime = await resolve(); const account = input.accountId ? runtime.vault.list(context.ownerId, input.provider).find(item => item.accountId === input.accountId) : undefined; const revoked = await runtime.vault.revoke({ ownerId: context.ownerId, ...input }); return { provider: input.provider, revoked, ...(account ? { maskedAccountId: account.maskedAccountId } : {}), note: "Encrypted credential material erased; pending actions cannot obtain credentials. Provider-side grants are not revoked by this local command." }; },
    validateResult: value => revokeResult.parse(value),
  });
  return tools;
}
export function registerGovernedAccountTools(registry: OpenCodeToolRegistry, services?: AccountServices): void { for (const tool of createAccountTools(services)) registry.register(tool); }
export const registerAccountTools = registerGovernedAccountTools;

export async function describeGovernedAccountCapabilities(ownerId?: number, services?: AccountServices): Promise<CapabilityEntry[]> {
  const entries: CapabilityEntry[] = [{ id: "accounts.vault", label: "Encrypted authorized-account vault", category: "accounts", description: "AES-256-GCM credential vault with owner scope, protected installation key, rotation, revocation and append-only secret-free audit.", states: ["present_in_source", "installed", "tested", "needs_setup"], disposition: "available_after_setup", requiresOwnerAction: true, detail: "Synthetic Linux tests cover encryption, rotation, revocation, local-file checks and no plaintext in SQLite file bytes. Windows key ACL is best effort, not an owner-side OS acceptance claim." }];
  for (const provider of ACCOUNT_PROVIDERS) {
    const label = provider === "smtp" ? "Authorized SMTP email" : `${provider === "github" ? "GitHub" : "Google"} official API account`;
    if (ownerId === undefined) { entries.push({ id: `accounts.${provider}`, label, category: "accounts", description: "Least-privilege official-API account adapter with bounded reads and explicitly prepared/approved writes.", states: ["present_in_source", "installed", "registered", "needs_setup"], disposition: "available_after_setup", requiresOwnerAction: true, detail: "Owner must connect and verify an authorized account locally. Adapter/test presence alone does not enable account access." }); continue; }
    try {
      const runtime = services ?? await defaultAccountServices(); const accounts = runtime.vault.list(ownerId, provider); const ready = accounts.filter(account => account.hasCredential && account.status === "active" && account.verifiedAt && account.verificationState !== "unverified");
      entries.push({ id: `accounts.${provider}`, label, category: "accounts", description: "Owner-bound official API reads and digest-bound explicitly approved writes; credentials never enter tool results or chat.", states: ["present_in_source", "installed", "registered", "tested", ...(ready.length ? ["configured", "authorized", "connected"] as CapabilityEntry["states"] : ["needs_setup"] as CapabilityEntry["states"]), ...(accounts.some(account => account.status === "needs_reauth" || account.status === "expired") ? ["degraded"] as CapabilityEntry["states"] : [])], disposition: ready.length ? "available_now" : "available_after_setup", requiresOwnerAction: !ready.length, detail: ready.length ? `${ready.length} credential(s) present and verified at the recorded provider identity/auth check; no live health refresh is implied. ${provider === "github" ? "Fine-grained granted repository permissions cannot be enumerated officially; fine-grained writes remain disabled." : provider === "smtp" ? "Owner-configured public SMTP TLS endpoint and exact recipient allowlist are required." : "Refresh token is encrypted; access tokens remain in memory only."}` : "No currently present and verified credential for this owner; configure a protected local credential file and identity verification." });
    } catch { entries.push({ id: `accounts.${provider}`, label, category: "accounts", description: "Owner-bound official API account adapter.", states: ["registered", "needs_setup", "degraded"], disposition: "available_after_setup", requiresOwnerAction: true, detail: "Account inventory/vault initialization failed safely; no credential details are exposed." }); }
  }
  return [...entries, ...describeOAuthCapabilities(), { id: "accounts.revocation.provider", label: "Official provider grant revocation", category: "accounts", description: "Owner-local revocation uses GitHub's application-token endpoint or Google's official revoke endpoint, then wipes the local vault.", states: ["present_in_source", "installed", "tested", "needs_setup"], disposition: "available_after_setup", requiresOwnerAction: true, detail: "OAuth accounts need their registered client credentials; GitHub PATs must be revoked in GitHub settings. Network failures never preserve the local secret: the vault is wiped and the outcome is audited without token values." }];
}
export const describeAccountCapabilities = describeGovernedAccountCapabilities;
