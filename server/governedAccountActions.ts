import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { AccountServiceError, accountActionIdSchema, accountApprovalIdSchema, accountDigest, accountDigestSchema, accountErrorClass, accountIdSchema, accountOwnerSchema, accountProviderSchema, accountParametersSchema, boundedAccountResult, containsAccountSecret, maskAccountId, type AccountProvider } from "./governedAccountTypes";
import type { AccountAdapterRegistry } from "./governedAccountAdapters";
import type { AccountCredentialVault } from "./governedCredentialVault";
import { getAccountOperation, parseAccountOperationParameters } from "./governedAccountOperationCatalog";

export type VerifyAccountApproval = (input: { ownerId: number; actionId: string; digest: string; approvalId: string }) => boolean | Promise<boolean>;
export type PreparedAccountActionStatus = "PREPARED" | "APPROVED" | "EXECUTING" | "EXECUTED" | "FAILED" | "EXPIRED" | "CANCELLED" | "INTERRUPTED";
export type PreparedAccountAction = {
  actionId: string; ownerId: number; provider: AccountProvider; accountId: string; maskedAccountId: string;
  operation: string; parameters: Record<string, unknown>; digest: string; status: PreparedAccountActionStatus;
  readOnly: boolean; requiresApproval: boolean; requiredScopes: string[]; approvalId: string | null;
  expiresAt: number; createdAt: number; updatedAt: number; approvedAt: number | null; executedAt: number | null;
  result: unknown; resultDigest: string | null; errorClass: string | null;
};
type ActionRow = {
  actionId: string; ownerId: number; provider: AccountProvider; accountId: string; operation: string; parametersJson: string;
  digest: string; status: PreparedAccountActionStatus; readOnly: number; requiresApproval: number; requiredScopes: string;
  approvalId: string | null; expiresAt: number; createdAt: number; updatedAt: number; approvedAt: number | null; executedAt: number | null;
  resultJson: string | null; resultDigest: string | null; errorClass: string | null;
};
export function ensureAccountActionsSchema(sqlite: Database.Database): void {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_account_prepared_actions (
    actionId TEXT PRIMARY KEY NOT NULL, ownerId INTEGER NOT NULL, provider TEXT NOT NULL CHECK(provider IN ('github','google','smtp')),
    accountId TEXT NOT NULL, operation TEXT NOT NULL, parametersJson TEXT NOT NULL, digest TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('PREPARED','APPROVED','EXECUTING','EXECUTED','FAILED','EXPIRED','CANCELLED','INTERRUPTED')),
    readOnly INTEGER NOT NULL, requiresApproval INTEGER NOT NULL, requiredScopes TEXT NOT NULL, approvalId TEXT,
    expiresAt INTEGER NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, approvedAt INTEGER, executedAt INTEGER,
    resultJson TEXT, resultDigest TEXT, errorClass TEXT
  );
  CREATE INDEX IF NOT EXISTS ryze_account_actions_owner_idx ON ryze_account_prepared_actions(ownerId,provider,createdAt);
  CREATE INDEX IF NOT EXISTS ryze_account_actions_owner_status_idx ON ryze_account_prepared_actions(ownerId,status,expiresAt);
  CREATE TRIGGER IF NOT EXISTS ryze_account_actions_no_delete BEFORE DELETE ON ryze_account_prepared_actions BEGIN SELECT RAISE(ABORT,'prepared account actions are durable'); END;`);
}
function actionBinding(row: Omit<ActionRow, "actionId" | "status" | "approvalId" | "approvedAt" | "executedAt" | "resultJson" | "resultDigest" | "errorClass">) {
  return { version: 1, ownerId: row.ownerId, provider: row.provider, accountId: row.accountId, operation: row.operation, parameters: JSON.parse(row.parametersJson), readOnly: Boolean(row.readOnly), requiresApproval: Boolean(row.requiresApproval), requiredScopes: JSON.parse(row.requiredScopes), createdAt: row.createdAt, expiresAt: row.expiresAt };
}
function parseAction(row: ActionRow): PreparedAccountAction {
  accountOwnerSchema.parse(row.ownerId); accountProviderSchema.parse(row.provider); accountActionIdSchema.parse(row.actionId); accountDigestSchema.parse(row.digest);
  if (accountDigest(actionBinding(row)) !== row.digest) throw new AccountServiceError("action_digest_mismatch", "Stored action binding failed digest verification.");
  const parameters = accountParametersSchema.parse(JSON.parse(row.parametersJson)); if (containsAccountSecret(parameters)) throw new AccountServiceError("secret_in_parameters");
  const result = row.resultJson ? boundedAccountResult(JSON.parse(row.resultJson)) : null;
  if (row.resultDigest && accountDigest(result) !== row.resultDigest) throw new AccountServiceError("result_digest_mismatch");
  return { actionId: row.actionId, ownerId: row.ownerId, provider: row.provider, accountId: row.accountId, maskedAccountId: maskAccountId(row.accountId), operation: row.operation, parameters, digest: row.digest, status: row.status, readOnly: Boolean(row.readOnly), requiresApproval: Boolean(row.requiresApproval), requiredScopes: JSON.parse(row.requiredScopes), approvalId: row.approvalId, expiresAt: row.expiresAt, createdAt: row.createdAt, updatedAt: row.updatedAt, approvedAt: row.approvedAt, executedAt: row.executedAt, result, resultDigest: row.resultDigest, errorClass: row.errorClass };
}

export class AccountActionStore {
  constructor(readonly sqlite: Database.Database, readonly vault: AccountCredentialVault, readonly adapters: AccountAdapterRegistry, readonly verifyApproval: VerifyAccountApproval) {
    ensureAccountActionsSchema(sqlite);
    if (!verifyApproval) throw new AccountServiceError("approval_verifier_missing", "An explicit owner-approval verifier is required.");
  }
  private audit(ownerId: number, provider: AccountProvider, accountId: string, action: string, outcome: string, actionId: string | null, reasonClass: string | null = null) {
    this.sqlite.prepare("INSERT INTO ryze_account_audit_log (id,ownerId,provider,accountId,action,actionId,outcome,reasonClass,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)").run(`audit_${randomBytes(16).toString("hex")}`, ownerId, provider, maskAccountId(accountId), action, actionId, outcome, reasonClass, Date.now(), Date.now());
  }
  prepare(input: { ownerId: number; provider: AccountProvider; accountId?: string; operation: string; parameters: Record<string, unknown>; ttlMs?: number }): PreparedAccountAction {
    accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider);
    try { return this.prepareValidated(input); }
    catch (error) { this.vault.recordAudit({ ownerId: input.ownerId, provider: input.provider, action: "action_prepare", outcome: "failed", reasonClass: accountErrorClass(error) }); throw error; }
  }
  private prepareValidated(input: { ownerId: number; provider: AccountProvider; accountId?: string; operation: string; parameters: Record<string, unknown>; ttlMs?: number }): PreparedAccountAction {
    const definition = getAccountOperation(input.provider, input.operation);
    const parameters = parseAccountOperationParameters(input.provider, input.operation, input.parameters);
    if (containsAccountSecret(parameters)) throw new AccountServiceError("secret_in_parameters", "Prepared action parameters cannot contain credentials.");
    const account = this.adapters.selectAccount(input.ownerId, input.provider, input.accountId);
    this.adapters.assertOperationAllowed(account, input.operation);
    const ttlMs = input.ttlMs ?? 15 * 60_000;
    if (!Number.isInteger(ttlMs) || ttlMs < 60_000 || ttlMs > 60 * 60_000) throw new AccountServiceError("invalid_ttl");
    const now = Date.now(); const actionId = `acct_${randomBytes(18).toString("base64url")}`;
    const row: Omit<ActionRow, "actionId" | "status" | "approvalId" | "approvedAt" | "executedAt" | "resultJson" | "resultDigest" | "errorClass"> = {
      ownerId: input.ownerId, provider: input.provider, accountId: account.accountId, operation: input.operation,
      parametersJson: JSON.stringify(parameters), digest: "", readOnly: Number(definition.readOnly), requiresApproval: Number(definition.requiresApproval),
      requiredScopes: JSON.stringify(definition.requiredScopes), expiresAt: now + ttlMs, createdAt: now, updatedAt: now,
    };
    row.digest = accountDigest(actionBinding(row));
    this.sqlite.transaction(() => {
      this.sqlite.prepare(`INSERT INTO ryze_account_prepared_actions
        (actionId,ownerId,provider,accountId,operation,parametersJson,digest,status,readOnly,requiresApproval,requiredScopes,approvalId,expiresAt,createdAt,updatedAt,approvedAt,executedAt,resultJson,resultDigest,errorClass)
        VALUES (@actionId,@ownerId,@provider,@accountId,@operation,@parametersJson,@digest,'PREPARED',@readOnly,@requiresApproval,@requiredScopes,NULL,@expiresAt,@createdAt,@updatedAt,NULL,NULL,NULL,NULL,NULL)`).run({ ...row, actionId });
      this.audit(input.ownerId, input.provider, account.accountId, "action_prepare", "succeeded", actionId);
    })();
    return this.get(input.ownerId, actionId);
  }
  get(ownerId: number, actionId: string): PreparedAccountAction {
    accountOwnerSchema.parse(ownerId); accountActionIdSchema.parse(actionId);
    const row = this.sqlite.prepare("SELECT * FROM ryze_account_prepared_actions WHERE actionId=? AND ownerId=?").get(actionId, ownerId) as ActionRow | undefined;
    if (!row) throw new AccountServiceError("action_not_found", "No prepared action with that identifier exists for this owner.");
    return parseAction(row);
  }
  list(ownerId: number, provider?: AccountProvider, includeTerminal = false): PreparedAccountAction[] {
    accountOwnerSchema.parse(ownerId); if (provider) accountProviderSchema.parse(provider);
    const rows = (provider ? this.sqlite.prepare(`SELECT * FROM ryze_account_prepared_actions WHERE ownerId=? AND provider=? ${includeTerminal ? "" : "AND status IN ('PREPARED','APPROVED','EXECUTING')"} ORDER BY createdAt DESC LIMIT 50`).all(ownerId, provider) : this.sqlite.prepare(`SELECT * FROM ryze_account_prepared_actions WHERE ownerId=? ${includeTerminal ? "" : "AND status IN ('PREPARED','APPROVED','EXECUTING')"} ORDER BY createdAt DESC LIMIT 50`).all(ownerId)) as ActionRow[];
    return rows.map(parseAction);
  }
  private expire(input: { ownerId: number; actionId: string; action: PreparedAccountAction; reasonClass: string }): void {
    this.sqlite.transaction(() => {
      const result = this.sqlite.prepare("UPDATE ryze_account_prepared_actions SET status='EXPIRED',errorClass=?,updatedAt=? WHERE ownerId=? AND actionId=? AND status IN ('PREPARED','APPROVED') AND expiresAt<=?").run(input.reasonClass, Date.now(), input.ownerId, input.actionId, Date.now());
      if (result.changes) this.audit(input.ownerId, input.action.provider, input.action.accountId, "action_expire", "failed", input.actionId, input.reasonClass);
    })();
  }
  async execute(input: { actionId: string; ownerId: number; approvalId: string }): Promise<PreparedAccountAction> {
    accountActionIdSchema.parse(input.actionId); accountOwnerSchema.parse(input.ownerId); accountApprovalIdSchema.parse(input.approvalId);
    const action = this.get(input.ownerId, input.actionId);
    const reject = (reasonClass: string, code: string, message: string): never => { this.audit(input.ownerId, action.provider, action.accountId, "action_execute_rejected", "failed", input.actionId, reasonClass); throw new AccountServiceError(code, message); };
    if (action.readOnly || !action.requiresApproval) reject("approval_not_applicable", "approval_not_applicable", "Use executeReadOnly for read-only operations.");
    if (action.expiresAt <= Date.now()) { this.expire({ ownerId: input.ownerId, actionId: action.actionId, action, reasonClass: "approval_expired" }); throw new AccountServiceError("action_expired"); }
    if (action.status !== "PREPARED" && action.status !== "APPROVED") reject("already_consumed_or_cancelled", "action_not_executable", "Prepared action is not awaiting execution or was already consumed.");
    // The injected verifier must bind the actual durable owner approval to this action and digest.
    // It is invoked BEFORE consuming the action, and called again for replay attempts; it must not approve its own action.
    let approved = false;
    try { approved = await this.verifyApproval({ ownerId: input.ownerId, actionId: action.actionId, digest: action.digest, approvalId: input.approvalId }); }
    catch { reject("approval_verification_failed", "approval_verification_failed", "Owner approval could not be verified; nothing was executed."); }
    if (!approved) reject("approval_denied", "approval_denied", "Owner approval is invalid, revoked, expired or not bound to this action digest.");
    const now = Date.now();
    const claimed = this.sqlite.transaction(() => {
      const current = this.get(input.ownerId, input.actionId);
      if (current.digest !== action.digest || current.status !== action.status) return false;
      if (current.expiresAt <= now) { this.sqlite.prepare("UPDATE ryze_account_prepared_actions SET status='EXPIRED',errorClass='approval_expired',updatedAt=? WHERE ownerId=? AND actionId=? AND status IN ('PREPARED','APPROVED')").run(now, input.ownerId, input.actionId); this.audit(input.ownerId, current.provider, current.accountId, "action_expire", "failed", input.actionId, "approval_expired"); return false; }
      const changes = this.sqlite.prepare("UPDATE ryze_account_prepared_actions SET status='EXECUTING',approvalId=?,approvedAt=COALESCE(approvedAt,?),updatedAt=? WHERE ownerId=? AND actionId=? AND digest=? AND status IN ('PREPARED','APPROVED') AND expiresAt>?").run(input.approvalId, now, now, input.ownerId, input.actionId, action.digest, now).changes;
      if (!changes) return false;
      this.audit(input.ownerId, current.provider, current.accountId, "action_execute_claim", "succeeded", input.actionId);
      return true;
    })();
    if (!claimed) reject("already_consumed_or_expired", "action_not_executable", "Prepared action was already consumed, cancelled or expired; no duplicate external call was made.");
    return this.dispatch(action);
  }
  private async dispatch(action: PreparedAccountAction): Promise<PreparedAccountAction> {
    try {
      const account = this.adapters.selectAccount(action.ownerId, action.provider, action.accountId);
      this.adapters.assertOperationAllowed(account, action.operation);
      const result = boundedAccountResult(await this.adapters.execute({ ownerId: action.ownerId, provider: action.provider, accountId: action.accountId, operation: action.operation, parameters: action.parameters }));
      const serialized = JSON.stringify(result); const digest = accountDigest(result);
      if (Buffer.byteLength(serialized, "utf8") > 64 * 1024) throw new AccountServiceError("result_too_large");
      this.sqlite.transaction(() => {
        const changed = this.sqlite.prepare("UPDATE ryze_account_prepared_actions SET status='EXECUTED',resultJson=?,resultDigest=?,executedAt=?,updatedAt=? WHERE ownerId=? AND actionId=? AND status='EXECUTING'").run(serialized, digest, Date.now(), Date.now(), action.ownerId, action.actionId).changes;
        if (changed) this.audit(action.ownerId, action.provider, action.accountId, "action_execute", "succeeded", action.actionId, digest);
      })();
    } catch (error) {
      const reason = accountErrorClass(error);
      const uncertain = reason === "timeout" || reason === "smtp_network_failed" || reason === "smtp_disconnected" || reason === "network_failed";
      this.sqlite.transaction(() => {
        const changed = this.sqlite.prepare("UPDATE ryze_account_prepared_actions SET status='FAILED',errorClass=?,executedAt=?,updatedAt=? WHERE ownerId=? AND actionId=? AND status='EXECUTING'").run(uncertain ? "uncertain_external_effect" : reason.slice(0, 100), Date.now(), Date.now(), action.ownerId, action.actionId).changes;
        if (changed) this.audit(action.ownerId, action.provider, action.accountId, "action_execute", "failed", action.actionId, uncertain ? "uncertain_external_effect" : reason);
      })();
    }
    return this.get(action.ownerId, action.actionId);
  }
  async executeReadOnly(input: { ownerId: number; provider: AccountProvider; accountId?: string; operation: string; parameters: Record<string, unknown> }): Promise<{ actionId: string; result: unknown; resultDigest: string }> {
    accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider);
    const definition = getAccountOperation(input.provider, input.operation);
    if (!definition.readOnly || definition.requiresApproval) throw new AccountServiceError("approval_required", "This operation must be prepared and explicitly owner-approved.");
    const parameters = parseAccountOperationParameters(input.provider, input.operation, input.parameters); if (containsAccountSecret(parameters)) throw new AccountServiceError("secret_in_parameters");
    const account = this.adapters.selectAccount(input.ownerId, input.provider, input.accountId); this.adapters.assertOperationAllowed(account, input.operation);
    const actionId = `acct_${randomBytes(18).toString("base64url")}`;
    this.audit(input.ownerId, input.provider, account.accountId, "read_only_start", "pending", actionId);
    try {
      const result = boundedAccountResult(await this.adapters.execute({ ownerId: input.ownerId, provider: input.provider, accountId: account.accountId, operation: input.operation, parameters })); const resultDigest = accountDigest(result);
      if (Buffer.byteLength(JSON.stringify(result), "utf8") > 64 * 1024) throw new AccountServiceError("result_too_large");
      this.audit(input.ownerId, input.provider, account.accountId, "read_only", "succeeded", actionId, resultDigest);
      return { actionId, result, resultDigest };
    } catch (error) { this.audit(input.ownerId, input.provider, account.accountId, "read_only", "failed", actionId, accountErrorClass(error)); throw error instanceof AccountServiceError ? error : new AccountServiceError("read_only_failed"); }
  }
  cancel(input: { ownerId: number; actionId: string }): PreparedAccountAction {
    accountOwnerSchema.parse(input.ownerId); accountActionIdSchema.parse(input.actionId); const action = this.get(input.ownerId, input.actionId);
    const changed = this.sqlite.transaction(() => { const result = this.sqlite.prepare("UPDATE ryze_account_prepared_actions SET status='CANCELLED',errorClass='owner_cancelled',updatedAt=? WHERE ownerId=? AND actionId=? AND status IN ('PREPARED','APPROVED')").run(Date.now(), input.ownerId, input.actionId); if (result.changes) this.audit(input.ownerId, action.provider, action.accountId, "action_cancel", "succeeded", input.actionId); return result.changes; })();
    if (!changed && action.status !== "CANCELLED") { this.audit(input.ownerId, action.provider, action.accountId, "action_cancel", "failed", input.actionId, "action_not_cancellable"); throw new AccountServiceError("action_not_cancellable"); }
    return this.get(input.ownerId, input.actionId);
  }
  reconcile(ownerId: number): { interrupted: string[]; expired: string[] } {
    accountOwnerSchema.parse(ownerId); const interrupted: string[] = []; const expired: string[] = [];
    this.sqlite.transaction(() => {
      const rows = this.sqlite.prepare("SELECT * FROM ryze_account_prepared_actions WHERE ownerId=? AND (status='EXECUTING' OR (status IN ('PREPARED','APPROVED') AND expiresAt<=?))").all(ownerId, Date.now()) as ActionRow[];
      for (const row of rows) {
        const action = parseAction(row);
        if (action.status === "EXECUTING") { this.sqlite.prepare("UPDATE ryze_account_prepared_actions SET status='INTERRUPTED',errorClass='restart_uncertain_external_effect',updatedAt=? WHERE ownerId=? AND actionId=? AND status='EXECUTING'").run(Date.now(), ownerId, action.actionId); interrupted.push(action.actionId); this.audit(ownerId, action.provider, action.accountId, "action_interrupt", "failed", action.actionId, "restart_uncertain_external_effect"); }
        else { this.sqlite.prepare("UPDATE ryze_account_prepared_actions SET status='EXPIRED',errorClass='restart_ttl_expired',updatedAt=? WHERE ownerId=? AND actionId=? AND status IN ('PREPARED','APPROVED') AND expiresAt<=?").run(Date.now(), ownerId, action.actionId, Date.now()); expired.push(action.actionId); this.audit(ownerId, action.provider, action.accountId, "action_expire", "failed", action.actionId, "restart_ttl_expired"); }
      }
    })(); return { interrupted, expired };
  }
}
