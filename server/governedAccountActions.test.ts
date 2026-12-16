import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAccountServices, type AccountServices } from "./governedAccountServices";
import { getAccountAudit } from "./governedCredentialVault";

describe("governedAccountActions (synthetic real SQLite; injected external boundary)", () => {
  let root: string; let sqlite: Database.Database; let services: AccountServices; let verify: ReturnType<typeof vi.fn>; let execute: ReturnType<typeof vi.fn>;
  const bindings = new Set<string>();
  const binding = (input: any) => `${input.ownerId}:${input.actionId}:${input.digest}:${input.approvalId}`;
  const approve = (action: ReturnType<AccountServices["actions"]["prepare"]>) => { const approvalId = "approval_synthetic_123"; bindings.add(binding({ ownerId: action.ownerId, actionId: action.actionId, digest: action.digest, approvalId })); return approvalId; };
  const prepareIssue = (ownerId = 1) => services.actions.prepare({ ownerId, provider: "github", operation: "repository.issue.create", parameters: { owner: "owner/repo", title: "Synthetic bounded issue", body: "body" } });
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ryze-account-actions-")); sqlite = new Database(path.join(root, "actions.sqlite")); bindings.clear();
    verify = vi.fn(async (input: any) => bindings.has(binding(input))); execute = vi.fn(async () => ({ number: 42, url: "https://api.github.com/repos/owner/repo/issues/42" }));
    services = createAccountServices({ sqlite, dataRoot: root, verifyApproval: verify });
    await services.vault.put({ ownerId: 1, provider: "github", accountId: "owner-login", secret: "github_pat_ACTION_SYNTHETIC_TOKEN_1234567890", scopes: ["repo"], tokenKind: "pat" });
    services.vault.updateVerification({ ownerId: 1, provider: "github", accountId: "owner-login", observedScopes: ["repo"], state: "verified" });
    services.adapters.execute = execute as any;
  });
  afterEach(async () => { vi.useRealTimers(); sqlite?.close(); await rm(root, { recursive: true, force: true }); });
  it("rejects unknown operations, scope escalation and credentials in parameters", () => {
    expect(() => services.actions.prepare({ ownerId: 1, provider: "github", operation: "generic.http", parameters: {} })).toThrow(/Unknown account operation/);
    expect(() => services.actions.prepare({ ownerId: 1, provider: "github", operation: "gist.create", parameters: { filename: "a.txt", content: "hello" } })).toThrow(/scope/);
    expect(() => services.actions.prepare({ ownerId: 1, provider: "github", operation: "repository.issue.create", parameters: { owner: "owner/repo", title: "github_pat_SYNTHETIC_PARAMETER_TOKEN_123456789", body: "" } })).toThrow(/cannot contain credentials/);
    expect(() => services.actions.prepare({ ownerId: 1, provider: "github", operation: "repository.issue.create", parameters: { owner: "owner/repo", title: "Bad\r\nInjected: yes", body: "" } })).toThrow();
    expect(services.actions.list(1)).toEqual([]);
  });
  it("binds the actual owner, action, digest and approval and rejects wrong owner/digest/revoked approval", async () => {
    const action = prepareIssue(); const approvalId = approve(action);
    await expect(services.actions.execute({ ownerId: 2, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_not_found" });
    expect(execute).not.toHaveBeenCalled();
    bindings.clear(); await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "approval_denied" }); expect(execute).not.toHaveBeenCalled();
    bindings.add(binding({ ownerId: 1, actionId: action.actionId, digest: "0".repeat(64), approvalId })); await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "approval_denied" });
    bindings.clear(); bindings.add(binding({ ownerId: 1, actionId: action.actionId, digest: action.digest, approvalId })); const result = await services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId });
    expect(result.status).toBe("EXECUTED"); expect(result.approvedAt).toBeTypeOf("number"); expect(result.resultDigest).toMatch(/^[a-f0-9]{64}$/);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_not_executable" }); expect(execute).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith({ ownerId: 1, actionId: action.actionId, digest: action.digest, approvalId });
  });
  it("allows only one external call when two executions race with the same valid approval", async () => {
    const action = prepareIssue(); const approvalId = approve(action); execute.mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 15)); return { number: 42 }; });
    const results = await Promise.allSettled([services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId }), services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1); expect(execute).toHaveBeenCalledTimes(1); expect(services.actions.get(1, action.actionId).status).toBe("EXECUTED");
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_not_executable" }); expect(execute).toHaveBeenCalledTimes(1);
  });
  it("expires actions by TTL and refuses stale actions", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-16T00:00:00Z")); const action = prepareIssue(); const approvalId = approve(action); vi.advanceTimersByTime(15 * 60_000 + 1);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_expired" }); expect(services.actions.get(1, action.actionId).status).toBe("EXPIRED"); expect(execute).not.toHaveBeenCalled();
  });
  it("read-only operations bypass approval but are audited; write operations cannot use that path", async () => {
    const action = services.actions.prepare({ ownerId: 1, provider: "github", operation: "repository.issue.list", parameters: { owner: "owner/repo" } }); await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId: "approval_any_123" })).rejects.toMatchObject({ code: "approval_not_applicable" });
    await expect(services.actions.executeReadOnly({ ownerId: 1, provider: "github", operation: "repository.issue.create", parameters: {} })).rejects.toMatchObject({ code: "approval_required" }); expect(verify).not.toHaveBeenCalled();
    const read = await services.actions.executeReadOnly({ ownerId: 1, provider: "github", operation: "repository.issue.list", parameters: { owner: "owner/repo" } });
    expect(read.resultDigest).toMatch(/^[a-f0-9]{64}$/); expect(verify).not.toHaveBeenCalled(); expect(getAccountAudit(1, sqlite, read.actionId).some(audit => audit.action === "read_only" && audit.outcome === "succeeded")).toBe(true);
  });
  it("cancellation blocks execution, reconciles uncertainty without replay and stores only sanitized results", async () => {
    const cancelled = prepareIssue(); const approval = approve(cancelled); expect(services.actions.cancel({ ownerId: 1, actionId: cancelled.actionId }).status).toBe("CANCELLED");
    await expect(services.actions.execute({ ownerId: 1, actionId: cancelled.actionId, approvalId: approval })).rejects.toMatchObject({ code: "action_not_executable" });
    const action = prepareIssue(); const approvalId = approve(action); let release!: (value: unknown) => void;
    execute.mockImplementation(() => new Promise(resolve => { release = resolve; })); const running = services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId });
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1)); expect(services.actions.reconcile(1).interrupted).toContain(action.actionId); release({ access_token: "ya29.SYNTHETIC_SECRET_RESPONSE_TOKEN_123456789", nested: { password: "synthetic-secret" }, title: "safe" });
    await running; expect(services.actions.get(1, action.actionId).status).toBe("INTERRUPTED"); expect(execute).toHaveBeenCalledTimes(1); await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_not_executable" });
    sqlite.pragma("wal_checkpoint(TRUNCATE)"); expect(JSON.stringify(services.actions.list(1, undefined, true))).not.toContain("ya29."); expect(JSON.stringify(getAccountAudit(1, sqlite))).not.toContain("ya29.");
  });
});
