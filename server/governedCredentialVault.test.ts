import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtemp, rm, stat, readFile, chmod, writeFile, symlink, link } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AccountCredentialVault, ensureCredentialVaultSchema, getAccountAudit, importCredentialFromLocalFile } from "./governedCredentialVault";

describe("governedCredentialVault (synthetic local SQLite/encryption evidence)", () => {
  let root: string; let file: string; let sqlite: Database.Database; let vault: AccountCredentialVault;
  const originalVaultKey = process.env.RYZE_ACCOUNT_VAULT_KEY;
  beforeEach(async () => {
    delete process.env.RYZE_ACCOUNT_VAULT_KEY;
    root = await mkdtemp(path.join(tmpdir(), "ryze-account-vault-")); file = path.join(root, "vault.sqlite"); sqlite = new Database(file);
    ensureCredentialVaultSchema(sqlite); vault = new AccountCredentialVault(sqlite, root);
  });
  afterEach(async () => { if (originalVaultKey === undefined) delete process.env.RYZE_ACCOUNT_VAULT_KEY; else process.env.RYZE_ACCOUNT_VAULT_KEY = originalVaultKey; sqlite?.close(); await rm(root, { recursive: true, force: true }); });
  const put = (secret = "github_pat_SYNTHETIC_SECRET_1234567890", ownerId = 1) => vault.put({ ownerId, provider: "github", accountId: "owner-login", secret, scopes: ["repo"], tokenKind: "pat" });
  it("creates a 0600 installation key and encrypts owner-scoped secrets", async () => {
    const account = await put(); expect((await stat(path.join(root, "keys/account-vault.key"))).mode & 0o777).toBe(0o600);
    expect((await stat(path.join(root, "keys"))).mode & 0o777).toBe(0o700);
    expect(account.hasCredential).toBe(true); expect(account.maskedAccountId).not.toContain("owner-login");
    await expect(vault.getSecret({ ownerId: 2, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).rejects.toMatchObject({ code: "account_not_found" });
    await expect(vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "tool" as any })).rejects.toMatchObject({ code: "reveal_purpose_denied" });
    expect((await vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).secret).toBe("github_pat_SYNTHETIC_SECRET_1234567890");
    expect(vault.list(2)).toEqual([]); expect(vault.list(1)[0]).not.toHaveProperty("ciphertext"); expect(vault.list(1)[0]).not.toHaveProperty("secret");
  });
  it("never contains the token in database bytes, WAL or the key file", async () => {
    const secret = "github_pat_NO_DATABASE_PLAINTEXT_SYNTHETIC_1234567890"; await put(secret);
    sqlite.pragma("wal_checkpoint(TRUNCATE)"); sqlite.close();
    const bytes = await readFile(file); expect(bytes.indexOf(Buffer.from(secret))).toBe(-1); expect(bytes.indexOf(Buffer.from(secret.slice(0, 20)))).toBe(-1);
    expect((await readFile(path.join(root, "keys/account-vault.key"))).indexOf(Buffer.from(secret))).toBe(-1);
    sqlite = new Database(file); vault = new AccountCredentialVault(sqlite, root); expect((await vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).secret).toBe(secret);
  });
  it("rotates all ciphertext with retained protected old key versions", async () => {
    await put(); const first = (await vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).secret;
    const before = await readFile(path.join(root, "keys/account-vault.key")); const result = await vault.rotateKey(1); expect(result.rotated).toBe(1); expect(result.keyVersion).toBe(2);
    expect((await readFile(path.join(root, "keys/account-vault.key"))).equals(before)).toBe(false);
    expect((await stat(path.join(root, "keys/account-vault.key.v1"))).mode & 0o777).toBe(0o600);
    expect((await stat(path.join(root, "keys/account-vault.key.v2"))).mode & 0o777).toBe(0o600);
    expect(vault.list(1)[0].keyVersion).toBe(2); expect((await vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).secret).toBe(first);
    const second = await vault.rotateKey(1); expect(second.keyVersion).toBe(3); expect((await vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).secret).toBe(first);
  });
  it("revocation wipes encrypted material and leaves only secret-free audit metadata", async () => {
    const secret = "github_pat_REVOKED_SYNTHETIC_SECRET_1234567890"; await put(secret); expect(await vault.revoke({ ownerId: 1, provider: "github" })).toBe(1);
    const row = sqlite.prepare("SELECT ciphertext,iv,authTag,status,revokedAt FROM ryze_account_credentials").get() as any;
    expect(row.ciphertext).toBeNull(); expect(row.iv).toBeNull(); expect(row.authTag).toBeNull(); expect(row.status).toBe("revoked"); expect(row.revokedAt).toBeTypeOf("number");
    await expect(vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).rejects.toMatchObject({ code: "credential_unavailable" });
    await expect(put(secret)).resolves.toMatchObject({ status: "active", revokedAt: null });
    const audit = getAccountAudit(1, sqlite); expect(JSON.stringify(audit)).not.toContain(secret); expect(audit.some(item => item.action === "credential_revoke")).toBe(true);
    expect(() => sqlite.prepare("DELETE FROM ryze_account_audit_log").run()).toThrow(/append-only/);
  });
  it("rejects group/world-readable and multiply-linked local credential files", async () => {
    const source = path.join(root, "source.token"); await writeFile(source, "github_pat_LOCAL_IMPORT_SYNTHETIC_1234567890\n", { mode: 0o644 }); await chmod(source, 0o644);
    await expect(importCredentialFromLocalFile({ ownerId: 1, provider: "github", accountId: "owner-login", path: source, scopes: ["repo"], tokenKind: "pat", vault })).rejects.toMatchObject({ code: "unsafe_import_file" });
    expect(vault.list(1)).toEqual([]); await chmod(source, 0o600);
    const hardlink = path.join(root, "hardlink.token"); await link(source, hardlink);
    await expect(importCredentialFromLocalFile({ ownerId: 1, provider: "github", accountId: "owner-login", path: source, scopes: ["repo"], tokenKind: "pat", vault })).rejects.toMatchObject({ code: "unsafe_import_file" });
    await rm(hardlink); const symlinkPath = path.join(root, "symlink.token"); await symlink(source, symlinkPath);
    await expect(importCredentialFromLocalFile({ ownerId: 1, provider: "github", accountId: "owner-login", path: symlinkPath, scopes: ["repo"], tokenKind: "pat", vault })).rejects.toMatchObject({ code: "unsafe_import_file" });
    await expect(importCredentialFromLocalFile({ ownerId: 1, provider: "github", accountId: "owner-login", path: source, scopes: ["repo"], tokenKind: "pat", vault })).resolves.toMatchObject({ hasCredential: true });
  });
  it("uses a 32-byte environment key without creating a plaintext key file", async () => {
    process.env.RYZE_ACCOUNT_VAULT_KEY = "e".repeat(32); await put();
    await expect(stat(path.join(root, "keys/account-vault.key"))).rejects.toMatchObject({ code: "ENOENT" });
    sqlite.close(); sqlite = new Database(file); vault = new AccountCredentialVault(sqlite, root);
    expect((await vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).secret).toBe("github_pat_SYNTHETIC_SECRET_1234567890");
  });
  it("accepts canonical base64 keys and fails closed on a changed encryption key", async () => {
    process.env.RYZE_ACCOUNT_VAULT_KEY = Buffer.alloc(32, 7).toString("base64"); await put();
    process.env.RYZE_ACCOUNT_VAULT_KEY = Buffer.alloc(32, 8).toString("base64");
    await expect(vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).rejects.toMatchObject({ code: "decrypt_failed" });
    expect(JSON.stringify(getAccountAudit(1, sqlite))).not.toContain("github_pat_");
    await expect(vault.rotateKey(1)).rejects.toMatchObject({ code: "env_key_rotation_unsupported" });
  });
  it("rejects malformed environment keys without storing secret bytes or writing a fallback key", async () => {
    process.env.RYZE_ACCOUNT_VAULT_KEY = "too-short";
    await expect(put()).rejects.toMatchObject({ code: "unsafe_key_permissions" });
    await expect(stat(path.join(root, "keys/account-vault.key"))).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("rejects tampered GCM ciphertext and audits a secret-free failure", async () => {
    await put(); const row = sqlite.prepare("SELECT ciphertext FROM ryze_account_credentials").get() as { ciphertext: Buffer };
    const tampered = Buffer.from(row.ciphertext); tampered[0] ^= 1;
    sqlite.prepare("UPDATE ryze_account_credentials SET ciphertext=?").run(tampered);
    await expect(vault.getSecret({ ownerId: 1, provider: "github", accountId: "owner-login", reveal: "server-provider-adapter" })).rejects.toMatchObject({ code: "decrypt_failed" });
    const audit = getAccountAudit(1, sqlite); expect(audit.some(entry => entry.action === "credential_reveal" && entry.outcome === "failed")).toBe(true); expect(JSON.stringify(audit)).not.toContain("github_pat_");
  });
});
