import Database from "better-sqlite3";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { accountDigest, accountIdSchema, accountOwnerSchema, accountProviderSchema, accountScopes, invalidateAccountAccessTokens, type AccountProvider, AccountServiceError, maskAccountId } from "./governedAccountTypes";

export type AccountTokenKind = "oauth_refresh" | "oauth_access" | "pat" | "token";
export type AccountCredentialStatus = "active" | "expired" | "revoked" | "needs_reauth";
export type AccountVerificationState = "unverified" | "verified" | "limited";
export type AccountCredentialMetadata = {
  ownerId: number; provider: AccountProvider; accountId: string; maskedAccountId: string;
  keyVersion: number; scopes: string[]; observedScopes: string[]; tokenKind: AccountTokenKind;
  expiresAt: number | null; status: AccountCredentialStatus; verificationState: AccountVerificationState;
  verifiedAt: number | null; lastErrorClass: string | null; createdAt: number; updatedAt: number; revokedAt: number | null; hasCredential: boolean;
};
export type PutCredentialInput = {
  ownerId: number; provider: AccountProvider; accountId: string; secret: string; scopes: string[];
  tokenKind: AccountTokenKind; expiresAt?: number | null; status?: AccountCredentialStatus;
};
type CredentialRow = {
  ownerId: number; provider: AccountProvider; accountId: string; ciphertext: Buffer | null; iv: Buffer | null;
  authTag: Buffer | null; keyVersion: number; scopes: string; observedScopes: string; tokenKind: AccountTokenKind;
  expiresAt: number | null; status: AccountCredentialStatus; verificationState: AccountVerificationState;
  verifiedAt: number | null; lastErrorClass: string | null; createdAt: number; updatedAt: number; revokedAt: number | null;
};
const execFileAsync = promisify(execFile);
const activeKeys = new Map<string, Map<number, Buffer>>();
const rotationLocks = new Map<string, Promise<unknown>>();
export function ensureCredentialVaultSchema(sqlite: Database.Database): void {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ryze_account_credentials (
    ownerId INTEGER NOT NULL, provider TEXT NOT NULL CHECK(provider IN ('github','google','smtp')),
    accountId TEXT NOT NULL, ciphertext BLOB, iv BLOB, authTag BLOB, keyVersion INTEGER NOT NULL DEFAULT 1,
    scopes TEXT NOT NULL, observedScopes TEXT NOT NULL DEFAULT '[]', tokenKind TEXT NOT NULL CHECK(tokenKind IN ('oauth_refresh','oauth_access','pat','token')),
    expiresAt INTEGER, status TEXT NOT NULL CHECK(status IN ('active','expired','revoked','needs_reauth')),
    verificationState TEXT NOT NULL DEFAULT 'unverified' CHECK(verificationState IN ('unverified','verified','limited')),
    verifiedAt INTEGER, lastErrorClass TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, revokedAt INTEGER,
    PRIMARY KEY(ownerId,provider,accountId)
  );
  CREATE TABLE IF NOT EXISTS ryze_account_audit_log (
    id TEXT PRIMARY KEY NOT NULL, ownerId INTEGER NOT NULL, provider TEXT NOT NULL, accountId TEXT NOT NULL,
    action TEXT NOT NULL, actionId TEXT, outcome TEXT NOT NULL, reasonClass TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ryze_account_audit_owner_idx ON ryze_account_audit_log(ownerId,createdAt);
  CREATE TABLE IF NOT EXISTS ryze_account_settings (
    ownerId INTEGER NOT NULL, provider TEXT NOT NULL, policy TEXT NOT NULL, updatedAt INTEGER NOT NULL,
    PRIMARY KEY(ownerId,provider)
  );
  CREATE TRIGGER IF NOT EXISTS ryze_account_audit_no_delete BEFORE DELETE ON ryze_account_audit_log BEGIN SELECT RAISE(ABORT,'account audit is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS ryze_account_audit_no_update BEFORE UPDATE ON ryze_account_audit_log BEGIN SELECT RAISE(ABORT,'account audit is append-only'); END;`);
}
function defaultDataRoot() { return path.resolve(process.env.RYZE_DATA_DIR || path.join(process.env.LOCALAPPDATA || process.env.HOME || process.cwd(), "RyzeFramework")); }
async function secureDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await chmod(directory, 0o700);
}
async function secureFile(file: string) {
  await chmod(file, 0o600);
  if (process.platform === "win32") {
    const user = process.env.USERNAME;
    if (!user || /[\"\r\n]/.test(user)) throw new AccountServiceError("unsafe_key_permissions");
    // Best effort, documented honestly: icacls may fail for a per-user installation.
    // A failed ACL application never returns a successfully protected-file claim.
    await execFileAsync("icacls.exe", [file, "/inheritance:r", "/grant:r", `${user}:F`], { windowsHide: true, timeout: 5_000, maxBuffer: 16_384 });
  }
}
async function writeNewProtected(file: string, bytes: Buffer) {
  const handle = await open(file, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  await secureFile(file);
}
async function writeProtectedReplacement(file: string, bytes: Buffer) {
  try {
    const existing = await readProtected(file);
    if (existing.equals(bytes)) return;
    throw new AccountServiceError("unsafe_key_permissions");
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
  }
  const temporary = `${file}.${randomBytes(8).toString("hex")}.tmp`;
  await writeNewProtected(temporary, bytes);
  await rename(temporary, file);
  await secureFile(file);
}
async function readProtected(file: string): Promise<Buffer> {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 4096) throw new AccountServiceError("unsafe_key_permissions");
  if (process.platform !== "win32") {
    if ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()) throw new AccountServiceError("unsafe_key_permissions");
  } else await secureFile(file);
  return readFile(file);
}
function parseJsonArray(value: string): string[] { try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, 30) : []; } catch { return []; } }
function parseRow(row: CredentialRow): AccountCredentialMetadata {
  return { ownerId: row.ownerId, provider: row.provider, accountId: row.accountId, maskedAccountId: maskAccountId(row.accountId), keyVersion: row.keyVersion, scopes: parseJsonArray(row.scopes), observedScopes: parseJsonArray(row.observedScopes), tokenKind: row.tokenKind, expiresAt: row.expiresAt, status: row.status === "active" && row.expiresAt !== null && row.expiresAt <= Date.now() ? "expired" : row.status, verificationState: row.verificationState, verifiedAt: row.verifiedAt, lastErrorClass: row.lastErrorClass, createdAt: row.createdAt, updatedAt: row.updatedAt, revokedAt: row.revokedAt, hasCredential: Boolean(row.ciphertext && row.iv && row.authTag) };
}
function mask(value: string) { if (value.includes("@")) return `${value.split("@")[0].slice(0, 2)}***@${value.split("@")[1]}`.slice(0, 320); return value.length <= 8 ? `***${value.slice(-2)}` : `${value.slice(0, 4)}***${value.slice(-4)}`; }
export class AccountCredentialVault {
  readonly keyDirectory: string;
  constructor(readonly sqlite: Database.Database, readonly dataRoot = defaultDataRoot()) {
    ensureCredentialVaultSchema(sqlite);
    this.keyDirectory = path.join(path.resolve(dataRoot), "keys");
  }
  private configuredKey(): Buffer | undefined {
    const value = process.env.RYZE_ACCOUNT_VAULT_KEY;
    if (!value) return;
    if (Buffer.byteLength(value, "utf8") === 32) return Buffer.from(value, "utf8");
    if (value.length === 44 && /^[A-Za-z0-9+/]{43}=$/.test(value)) {
      const decoded = Buffer.from(value, "base64");
      if (decoded.length === 32 && decoded.toString("base64") === value) return decoded;
    }
    throw new AccountServiceError("unsafe_key_permissions", "The local account vault key must contain exactly 32 bytes, as UTF-8 or canonical base64.");
  }
  private async getKey(version: number): Promise<Buffer> {
    if (!Number.isInteger(version) || version < 1 || version > 1_000_000) throw new AccountServiceError("key_missing");
    const configured = version === 1 ? this.configuredKey() : undefined;
    if (configured) return configured;
    const keyFile = version === 1 ? path.join(this.keyDirectory, "account-vault.key") : path.join(this.keyDirectory, `account-vault.key.v${version}`);
    const cached = activeKeys.get(keyFile)?.get(version);
    if (cached) return Buffer.from(cached);
    try {
      const key = await readProtected(keyFile);
      if (key.length !== 32) throw new AccountServiceError("unsafe_key_permissions");
      let cache = activeKeys.get(keyFile); if (!cache) { cache = new Map(); activeKeys.set(keyFile, cache); } cache.set(version, Buffer.from(key)); return key;
    } catch (error) { throw error instanceof AccountServiceError ? error : new AccountServiceError("key_missing"); }
  }
  private async ensureKey(): Promise<Buffer> {
    const configured = this.configuredKey(); if (configured) return configured;
    await secureDirectory(path.resolve(this.dataRoot)); await secureDirectory(this.keyDirectory);
    const file = path.join(this.keyDirectory, "account-vault.key");
    try {
      const key = await readProtected(file);
      if (key.length !== 32) throw new AccountServiceError("unsafe_key_permissions");
      return key;
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
    }
    const temporary = `${file}.${randomBytes(12).toString("hex")}.tmp`;
    try {
      await writeNewProtected(temporary, randomBytes(32));
      try { await rename(temporary, file); }
      catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") { /* another creator won */ } else throw error; }
      await secureFile(file);
      return await this.getKey(1);
    } finally { await chmod(temporary, 0o600).catch(() => {}); /* an orphan tmp key is private and never a plaintext token */ }
  }
  private encrypt(secret: string, key: Buffer) { const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", key, iv); const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]); return { ciphertext, iv, authTag: cipher.getAuthTag() }; }
  private audit(ownerId: number, provider: string, accountId: string, action: string, outcome: string, reasonClass: string | null = null, actionId: string | null = null) {
    this.sqlite.prepare("INSERT INTO ryze_account_audit_log (id,ownerId,provider,accountId,action,actionId,outcome,reasonClass,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)").run(`audit_${randomBytes(16).toString("hex")}`, ownerId, provider, mask(accountId), action, actionId, outcome, reasonClass, Date.now(), Date.now());
  }
  recordAudit(input: { ownerId: number; provider: AccountProvider | "vault"; accountId?: string; action: string; outcome: "pending" | "succeeded" | "failed"; reasonClass?: string; actionId?: string | null }): void {
    accountOwnerSchema.parse(input.ownerId);
    if (input.provider !== "vault") accountProviderSchema.parse(input.provider);
    if (input.accountId) accountIdSchema.parse(input.accountId);
    if (!/^[a-z][a-z0-9_]{0,79}$/.test(input.action)) throw new AccountServiceError("invalid_audit_action");
    if (!["pending", "succeeded", "failed"].includes(input.outcome)) throw new AccountServiceError("invalid_audit_outcome");
    this.audit(input.ownerId, input.provider, input.accountId ?? "***account", input.action, input.outcome, (input.reasonClass ?? "").replace(/[^a-z0-9_]/g, "").slice(0, 100) || null, input.actionId ?? null);
  }
  async put(input: PutCredentialInput): Promise<AccountCredentialMetadata> {
    accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider); accountIdSchema.parse(input.accountId);
    if (!input.secret || Buffer.byteLength(input.secret, "utf8") > 32_768 || /[\u0000\r\n]/.test(input.secret)) throw new AccountServiceError("invalid_credential");
    if (!["oauth_refresh", "oauth_access", "pat", "token"].includes(input.tokenKind)) throw new AccountServiceError("invalid_credential");
    if (input.expiresAt != null && (!Number.isFinite(input.expiresAt) || input.expiresAt < 0)) throw new AccountServiceError("invalid_expiry");
    const scopes = accountScopes(input.provider, input.scopes); const now = Date.now(); const key = await this.ensureKey();
    invalidateAccountAccessTokens(input.ownerId, input.accountId);
    const existing = this.sqlite.prepare("SELECT createdAt FROM ryze_account_credentials WHERE ownerId=? AND provider=? AND accountId=?").get(input.ownerId, input.provider, input.accountId) as { createdAt: number } | undefined;
    const encrypted = this.encrypt(input.secret, key);
    this.sqlite.transaction(() => {
      this.sqlite.prepare(`INSERT INTO ryze_account_credentials (ownerId,provider,accountId,ciphertext,iv,authTag,keyVersion,scopes,observedScopes,tokenKind,expiresAt,status,verificationState,verifiedAt,lastErrorClass,createdAt,updatedAt,revokedAt)
        VALUES (@ownerId,@provider,@accountId,@ciphertext,@iv,@authTag,1,@scopes,'[]',@tokenKind,@expiresAt,@status,'unverified',NULL,NULL,@createdAt,@updatedAt,NULL)
        ON CONFLICT(ownerId,provider,accountId) DO UPDATE SET ciphertext=excluded.ciphertext,iv=excluded.iv,authTag=excluded.authTag,keyVersion=1,scopes=excluded.scopes,observedScopes='[]',tokenKind=excluded.tokenKind,expiresAt=excluded.expiresAt,status=excluded.status,verificationState='unverified',verifiedAt=NULL,lastErrorClass=NULL,updatedAt=excluded.updatedAt,revokedAt=NULL`)
        .run({ ownerId: input.ownerId, provider: input.provider, accountId: input.accountId, ciphertext: encrypted.ciphertext, iv: encrypted.iv, authTag: encrypted.authTag, scopes: JSON.stringify(scopes), tokenKind: input.tokenKind, expiresAt: input.expiresAt ?? null, status: input.status ?? "active", createdAt: existing?.createdAt ?? now, updatedAt: now });
      this.audit(input.ownerId, input.provider, input.accountId, "credential_put", "succeeded");
    })();
    encrypted.ciphertext.fill(0);
    return this.list(input.ownerId, input.provider).find(item => item.accountId === input.accountId)!;
  }
  /** Only a trusted server-side provider adapter may request plaintext. Never expose this method through tools or chat. */
  async getSecret(input: { ownerId: number; provider: AccountProvider; accountId: string; reveal: "server-provider-adapter" }): Promise<{ secret: string; credential: AccountCredentialMetadata }> {
    accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider); accountIdSchema.parse(input.accountId);
    if (input.reveal !== "server-provider-adapter") throw new AccountServiceError("reveal_purpose_denied");
    const row = this.requireRow(input.ownerId, input.provider, input.accountId); const credential = parseRow(row);
    if (!credential.hasCredential || row.status === "revoked" || row.status === "needs_reauth" || credential.status === "expired") throw new AccountServiceError(row.status === "needs_reauth" ? "needs_reauth" : credential.status === "expired" ? "expired" : "credential_unavailable");
    try {
      const key = await this.getKey(row.keyVersion);
      if (!row.iv || !row.authTag || !row.ciphertext || row.iv.length !== 12 || row.authTag.length !== 16) throw new AccountServiceError("credential_unavailable");
      const decipher = createDecipheriv("aes-256-gcm", key, row.iv); decipher.setAuthTag(row.authTag);
      const bytes = Buffer.concat([decipher.update(row.ciphertext), decipher.final()]);
      this.audit(input.ownerId, input.provider, input.accountId, "credential_reveal", "succeeded", "server-provider-adapter");
      return { secret: bytes.toString("utf8"), credential };
    } catch (error) { this.audit(input.ownerId, input.provider, input.accountId, "credential_reveal", "failed", "decrypt_failed"); throw error instanceof AccountServiceError ? error : new AccountServiceError("decrypt_failed"); }
  }
  private requireRow(ownerId: number, provider: AccountProvider, accountId: string): CredentialRow {
    const row = this.sqlite.prepare("SELECT * FROM ryze_account_credentials WHERE ownerId=? AND provider=? AND accountId=?").get(ownerId, provider, accountId) as CredentialRow | undefined;
    if (!row) throw new AccountServiceError("account_not_found");
    return row;
  }
  list(ownerId: number, provider?: AccountProvider): AccountCredentialMetadata[] {
    accountOwnerSchema.parse(ownerId); if (provider) accountProviderSchema.parse(provider);
    const rows = (provider ? this.sqlite.prepare("SELECT * FROM ryze_account_credentials WHERE ownerId=? AND provider=? ORDER BY createdAt LIMIT 100").all(ownerId, provider) : this.sqlite.prepare("SELECT * FROM ryze_account_credentials WHERE ownerId=? ORDER BY createdAt LIMIT 100").all(ownerId)) as CredentialRow[];
    return rows.map(parseRow);
  }
  async revoke(input: { ownerId: number; provider: AccountProvider; accountId?: string }): Promise<number> {
    accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider); if (input.accountId) accountIdSchema.parse(input.accountId);
    invalidateAccountAccessTokens(input.ownerId, input.accountId);
    const now = Date.now(); let changes = 0;
    this.sqlite.transaction(() => {
      const rows = (input.accountId ? this.sqlite.prepare("SELECT accountId FROM ryze_account_credentials WHERE ownerId=? AND provider=? AND accountId=?").all(input.ownerId, input.provider, input.accountId) : this.sqlite.prepare("SELECT accountId FROM ryze_account_credentials WHERE ownerId=? AND provider=?").all(input.ownerId, input.provider)) as Array<{ accountId: string }>;
      for (const row of rows) {
        this.sqlite.prepare("UPDATE ryze_account_credentials SET ciphertext=NULL,iv=NULL,authTag=NULL,status='revoked',verificationState='unverified',revokedAt=?,updatedAt=? WHERE ownerId=? AND provider=? AND accountId=?").run(now, now, input.ownerId, input.provider, row.accountId);
        this.audit(input.ownerId, input.provider, row.accountId, "credential_revoke", "succeeded"); changes++;
      }
      if (!rows.length) throw new AccountServiceError("account_not_found");
    })();
    return changes;
  }
  updateVerification(input: { ownerId: number; provider: AccountProvider; accountId: string; observedScopes: string[]; state: AccountVerificationState }): AccountCredentialMetadata {
    accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider); accountIdSchema.parse(input.accountId);
    const row = this.requireRow(input.ownerId, input.provider, input.accountId);
    if (row.status === "revoked" || !row.ciphertext) throw new AccountServiceError("credential_unavailable");
    if (!["unverified", "verified", "limited"].includes(input.state)) throw new AccountServiceError("invalid_verification");
    this.sqlite.prepare("UPDATE ryze_account_credentials SET observedScopes=?,verificationState=?,verifiedAt=?,lastErrorClass=NULL,updatedAt=? WHERE ownerId=? AND provider=? AND accountId=? AND status<>'revoked' AND ciphertext IS NOT NULL").run(JSON.stringify(accountScopes(input.provider, input.observedScopes)), input.state, Date.now(), Date.now(), input.ownerId, input.provider, input.accountId);
    this.audit(input.ownerId, input.provider, input.accountId, "credential_verify", "succeeded", input.state);
    return this.list(input.ownerId, input.provider).find(item => item.accountId === input.accountId)!;
  }
  markStatus(input: { ownerId: number; provider: AccountProvider; accountId: string; status: AccountCredentialStatus; reasonClass?: string }): void {
    accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider); accountIdSchema.parse(input.accountId);
    if (!["active", "expired", "revoked", "needs_reauth"].includes(input.status)) throw new AccountServiceError("invalid_status");
    this.requireRow(input.ownerId, input.provider, input.accountId);
    if (input.status !== "active") invalidateAccountAccessTokens(input.ownerId, input.accountId);
    this.sqlite.prepare("UPDATE ryze_account_credentials SET status=?,lastErrorClass=?,updatedAt=? WHERE ownerId=? AND provider=? AND accountId=? AND status<>'revoked'").run(input.status, (input.reasonClass ?? "").replace(/[^a-z_]/g, "").slice(0, 64) || null, Date.now(), input.ownerId, input.provider, input.accountId);
    this.audit(input.ownerId, input.provider, input.accountId, "credential_status", input.status === "needs_reauth" ? "failed" : "succeeded", input.status);
  }
  async rotateKey(ownerId: number): Promise<{ rotated: number; keyVersion: number }> {
    if (this.configuredKey()) throw new AccountServiceError("env_key_rotation_unsupported", "Rotate the environment-provided vault key through the owner-local secret manager; this API does not copy it into plaintext key files.");
    accountOwnerSchema.parse(ownerId); const lockKey = path.resolve(this.dataRoot);
    const previous = rotationLocks.get(lockKey) ?? Promise.resolve();
    const task = previous.catch(() => {}).then(async () => {
      await secureDirectory(path.resolve(this.dataRoot)); await secureDirectory(this.keyDirectory);
      const activeFile = path.join(this.keyDirectory, "account-vault.key"); await this.ensureKey();
      const rows = this.sqlite.prepare("SELECT * FROM ryze_account_credentials WHERE ownerId=?").all(ownerId) as CredentialRow[];
      const nextVersion = Math.max(1, ...rows.map(row => row.keyVersion)) + 1;
      const keys = new Map<number, Buffer>();
      for (const version of Array.from(new Set(rows.map(row => row.keyVersion)))) keys.set(version, await this.getKey(version));
      const key = randomBytes(32); const nextFile = path.join(this.keyDirectory, `account-vault.key.v${nextVersion}`);
      const staged = `${nextFile}.${randomBytes(8).toString("hex")}.tmp`;
      await writeNewProtected(staged, key); await rename(staged, nextFile); await secureFile(nextFile);
      let cache = activeKeys.get(nextFile); if (!cache) { cache = new Map(); activeKeys.set(nextFile, cache); } cache.set(nextVersion, Buffer.from(key));
      const oldActive = await readFile(activeFile);
      const oldFile = path.join(this.keyDirectory, `account-vault.key.v${nextVersion - 1}`);
      await writeProtectedReplacement(oldFile, oldActive); await secureFile(oldFile);
      const replacement = `${activeFile}.${randomBytes(8).toString("hex")}.new`;
      await writeNewProtected(replacement, key);
      // SQLite serializes the all-record swap. Versioned old keys remain 0600 for rollback.
      this.sqlite.transaction(() => {
        const current = this.sqlite.prepare("SELECT * FROM ryze_account_credentials WHERE ownerId=?").all(ownerId) as CredentialRow[];
        const changedDigest = accountDigest(current.map(row => ({ provider: row.provider, accountId: row.accountId, keyVersion: row.keyVersion, updatedAt: row.updatedAt })));
        const guardDigest = accountDigest(rows.map(row => ({ provider: row.provider, accountId: row.accountId, keyVersion: row.keyVersion, updatedAt: row.updatedAt })));
        if (changedDigest !== guardDigest) throw new AccountServiceError("rotation_concurrent_change");
        for (const row of current) {
          if (!row.ciphertext) continue;
          const rowKey = keys.get(row.keyVersion);
          if (!rowKey) throw new AccountServiceError("key_missing");
          const decipher = createDecipheriv("aes-256-gcm", rowKey, row.iv!); decipher.setAuthTag(row.authTag!);
          const plaintext = Buffer.concat([decipher.update(row.ciphertext), decipher.final()]);
          const encrypted = this.encrypt(plaintext.toString("utf8"), key); plaintext.fill(0);
          this.sqlite.prepare("UPDATE ryze_account_credentials SET ciphertext=?,iv=?,authTag=?,keyVersion=?,updatedAt=? WHERE ownerId=? AND provider=? AND accountId=?").run(encrypted.ciphertext, encrypted.iv, encrypted.authTag, nextVersion, Date.now(), ownerId, row.provider, row.accountId);
        }
        this.audit(ownerId, "vault", "installation", "key_rotate", "succeeded", `version_${nextVersion}`);
      })();
      await rename(replacement, activeFile); await secureFile(activeFile);
      let activeCache = activeKeys.get(activeFile); if (!activeCache) { activeCache = new Map(); activeKeys.set(activeFile, activeCache); } activeCache.set(1, Buffer.from(key));
      return { rotated: rows.filter(row => Boolean(row.ciphertext)).length, keyVersion: nextVersion };
    });
    rotationLocks.set(lockKey, task);
    try { return await task; } finally { if (rotationLocks.get(lockKey) === task) rotationLocks.delete(lockKey); }
  }
}

export async function importCredentialFromLocalFile(input: {
  ownerId: number; provider: AccountProvider; accountId: string; path: string; scopes: string[];
  tokenKind: AccountTokenKind; expiresAt?: number | null; vault: AccountCredentialVault;
}): Promise<AccountCredentialMetadata> {
  accountOwnerSchema.parse(input.ownerId); accountProviderSchema.parse(input.provider); accountIdSchema.parse(input.accountId);
  const localPath = path.resolve(input.path); const vault = input.vault;
  try {
    const info = await lstat(localPath);
    if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 32_768 || info.nlink !== 1) throw new AccountServiceError("unsafe_import_file");
    if (process.platform !== "win32") {
      if ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()) throw new AccountServiceError("unsafe_import_file");
    } else await secureFile(localPath); // applying restrictive ACL before reading; throws if icacls fails
    const handle = await open(localPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    let bytes: Buffer;
    try { const after = await handle.stat(); if (!after.isFile() || after.nlink !== 1 || after.size < 1 || after.size > 32_768 || (process.platform !== "win32" && after.uid !== process.getuid?.())) throw new AccountServiceError("unsafe_import_file"); bytes = await handle.readFile(); }
    finally { await handle.close(); }
    try { return await vault.put({ ownerId: input.ownerId, provider: input.provider, accountId: input.accountId, secret: bytes.toString("utf8").replace(/[\r\n]+$/, ""), scopes: input.scopes, tokenKind: input.tokenKind, expiresAt: input.expiresAt }); }
    finally { bytes.fill(0); }
  } catch (error) { vault.sqlite.prepare("INSERT INTO ryze_account_audit_log (id,ownerId,provider,accountId,action,actionId,outcome,reasonClass,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)").run(`audit_${randomBytes(16).toString("hex")}`, input.ownerId, input.provider, mask(input.accountId), "local_import", null, "failed", "protected_file_check_failed", Date.now(), Date.now()); throw error instanceof AccountServiceError ? error : new AccountServiceError("unsafe_import_file"); }
}

export function getAccountAudit(ownerId: number, sqlite: Database.Database, actionId?: string) {
  accountOwnerSchema.parse(ownerId);
  return (actionId ? sqlite.prepare("SELECT ownerId,provider,accountId,action,actionId,outcome,reasonClass,createdAt,updatedAt FROM ryze_account_audit_log WHERE ownerId=? AND actionId=? ORDER BY createdAt LIMIT 100").all(ownerId, actionId) : sqlite.prepare("SELECT ownerId,provider,accountId,action,actionId,outcome,reasonClass,createdAt,updatedAt FROM ryze_account_audit_log WHERE ownerId=? ORDER BY createdAt DESC LIMIT 100").all(ownerId)) as Array<{ ownerId: number; provider: string; accountId: string; action: string; actionId: string | null; outcome: string; reasonClass: string | null; createdAt: number; updatedAt: number }>;
}
// Deliberately no secret-returning CLI/export/backup API. Secure key files and DB backups are separate security material.
