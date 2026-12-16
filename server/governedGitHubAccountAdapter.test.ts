import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAccountServices, createAccountTools, registerGovernedAccountTools, type AccountServices } from "./governedAccountServices";
import { getAccountAudit } from "./governedCredentialVault";
import { OpenCodeToolRegistry, type OpenCodeToolCallContext } from "./openCodeToolPolicy";

describe("governedGitHubAccountAdapter (hermetic fetch mocks; no real provider credentials)", () => {
  const token = "github_pat_SYNTHETIC_GITHUB_ADAPTER_SECRET_1234567890";
  const baseUrl = "https://github.api.test";
  let root: string; let sqlite: Database.Database; let services: AccountServices; let requests: Array<{ url: string; auth: string; method: string; body: string }>; let writeCount: number; let issueCount: number; let scopes: string; let fetchMock: ReturnType<typeof vi.fn>;
  const bindings = new Set<string>();
  const context = (): OpenCodeToolCallContext => ({ ownerId: 1, origin: { kind: "dashboard", ownerId: 1 }, requestedBy: "owner", ownerConfirmed: true, runtime: "enabled", maximumRisk: "L2_CONTROLLED_EXECUTION" });
  async function connect(accountId = "owner-login") {
    await services.vault.put({ ownerId: 1, provider: "github", accountId, secret: token, scopes: ["repo", "gist", "notifications"], tokenKind: "pat" });
    return services.adapters.github.verify(1, accountId);
  }
  const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } });
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ryze-github-adapter-")); sqlite = new Database(path.join(root, "github.sqlite")); requests = []; writeCount = 0; issueCount = 0; bindings.clear(); scopes = "repo, gist, notifications";
    fetchMock = vi.fn(async (rawUrl: string | URL | Request, init?: RequestInit) => {
      const url = new URL(rawUrl instanceof Request ? rawUrl.url : rawUrl.toString()); const body = init?.body?.toString() ?? ""; const auth = new Headers(init?.headers).get("authorization") ?? "";
      requests.push({ url: url.pathname + url.search, auth, method: init?.method ?? "GET", body });
      expect(init?.redirect).toBe("manual");
      if (auth !== `Bearer ${token}`) return json({ message: "bad token" }, 401);
      if (url.pathname === "/user") return json({ id: 1, login: "owner-login", name: "Synthetic Owner", html_url: "https://github.com/owner-login" }, 200, scopes ? { "X-OAuth-Scopes": scopes } : {});
      if (url.pathname === "/user/repos") return json([{ id: 1, full_name: "owner/repo", private: false, html_url: "https://github.com/owner/repo", description: "Synthetic repository" }]);
      if (url.pathname === "/search/issues") return json({ total_count: 1, items: [{ id: 1, number: 1, title: "Issue title", state: "open", html_url: "https://github.com/owner/repo/issues/1", body: "Search result body", user: { login: "owner-login" } }] });
      if (url.pathname === "/notifications") return json([{ id: "1", unread: true, reason: "mention", subject: { title: "Notification", type: "Issue", url: "https://api.github.com/repos/owner/repo/issues/1" }, updated_at: "2026-12-16T00:00:00Z", repository: { full_name: "owner/repo" } }]);
      if (url.pathname === "/repos/owner/repo/contents/a.txt") return json({ name: "a.txt", path: "a.txt", sha: "synthetic-sha", size: 12, encoding: "base64", content: Buffer.from("Hello world\n").toString("base64"), html_url: "https://github.com/owner/repo/blob/HEAD/a.txt" });
      if (url.pathname === "/repos/owner/repo/issues" && init?.method === "POST") { writeCount++; issueCount++; return json({ id: 100, number: issueCount, state: "open", html_url: `https://github.com/owner/repo/issues/${issueCount}` }, 201); }
      if (url.pathname === "/repos/owner/repo/issues/1" && ["POST", "PATCH"].includes(init?.method ?? "")) { writeCount++; return json({ id: 1, number: 1, state: JSON.parse(body).state ?? "open", html_url: "https://github.com/owner/repo/issues/1" }); }
      if (url.pathname === "/repos/owner/repo/issues/1") return json({ id: 1, number: 1, title: "Issue title", state: "open", html_url: "https://github.com/owner/repo/issues/1", body: "Bounded issue body", user: { login: "owner-login" } });
      if (url.pathname === "/repos/owner/repo/issues/2") return json({ message: "not found" }, 404);
      if (url.pathname === "/repos/owner/repo/issues/3") return json({ message: "rate limit body must not be logged" }, 403, { "X-RateLimit-Remaining": "0" });
      if (url.pathname === "/repos/owner/repo/pulls") return json([]);
      if (url.pathname === "/gists" && init?.method === "POST") { writeCount++; return json({ id: "synthetic-gist", html_url: "https://gist.github.com/synthetic-gist" }, 201); }
      return json({ message: "not found" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    services = createAccountServices({ sqlite, dataRoot: root, fetchImpl: fetchMock, testBaseUrl: baseUrl, verifyApproval: ({ ownerId, actionId, digest, approvalId }) => bindings.has(`${ownerId}:${actionId}:${digest}:${approvalId}`) });
  });
  afterEach(async () => { vi.unstubAllGlobals(); sqlite?.close(); await rm(root, { recursive: true, force: true }); });
  it("verifies classic PAT identity/scopes only in the Authorization header and redacts database/key/audit contents", async () => {
    const account = await connect(); expect(account.verificationState).toBe("verified"); expect(account.observedScopes).toEqual(["gist", "notifications", "repo"]);
    expect(requests.every(request => request.auth === `Bearer ${token}` && !request.url.includes(token) && !request.body.includes(token))).toBe(true);
    expect((await services.actions.executeReadOnly({ ownerId: 1, provider: "github", operation: "repository.list", parameters: {} })).result).toEqual(expect.any(Array));
    expect(JSON.stringify(getAccountAudit(1, sqlite))).not.toContain(token); expect(JSON.stringify(services.vault.list(1))).not.toContain(token);
    sqlite.pragma("wal_checkpoint(TRUNCATE)"); expect((await readFile(path.join(root, "github.sqlite"))).includes(Buffer.from(token))).toBe(false);
  });
  it("bounds reads/searches/files/notifications and handles missing resources and rate limits", async () => {
    await connect(); const read = (operation: string, parameters: any) => services.actions.executeReadOnly({ ownerId: 1, provider: "github", operation, parameters });
    expect((await read("repository.issue.get", { owner: "owner/repo", number: 1 })).result).toMatchObject({ title: "Issue title", body: "Bounded issue body" });
    expect((await read("repository.pull.list", { owner: "owner/repo" })).result).toEqual(expect.any(Array));
    expect((await read("repository.file.get", { owner: "owner/repo", path: "a.txt" })).result).toMatchObject({ text: "Hello world\n" });
    expect((await read("repository.issue.search", { owner: "owner/repo", query: "bug" })).result).toMatchObject({ totalCount: 1 });
    expect((await read("notification.list", {})).result).toEqual(expect.any(Array));
    await expect(read("repository.issue.get", { owner: "owner/repo", number: 2 })).rejects.toMatchObject({ code: "not_found" });
    await expect(read("repository.issue.get", { owner: "owner/repo", number: 3 })).rejects.toMatchObject({ code: "rate_limited" });
    expect(writeCount).toBe(0); expect(requests.every(request => !request.url.includes(token) && !request.body.includes(token))).toBe(true);
  });
  it("rejects identity/scope mismatches and unverifiable fine-grained writes", async () => {
    await services.vault.put({ ownerId: 1, provider: "github", accountId: "different-login", secret: token, scopes: ["repo"], tokenKind: "pat" });
    await expect(services.adapters.github.verify(1, "different-login")).rejects.toMatchObject({ code: "identity_mismatch" });
    await services.vault.put({ ownerId: 1, provider: "github", accountId: "owner-login", secret: token, scopes: ["public_repo"], tokenKind: "pat" });
    await expect(services.adapters.github.verify(1, "owner-login")).rejects.toMatchObject({ code: "scope_not_granted" });
    scopes = "";
    await services.vault.put({ ownerId: 1, provider: "github", accountId: "owner-login", secret: token, scopes: ["repo"], tokenKind: "pat" });
    expect(await services.adapters.github.verify(1, "owner-login")).toMatchObject({ verificationState: "limited", observedScopes: [] });
    expect(() => services.actions.prepare({ ownerId: 1, provider: "github", operation: "repository.issue.create", accountId: "owner-login", parameters: { owner: "owner/repo", title: "Denied write" } })).toThrow(/verified|Write operations/);
    expect(writeCount).toBe(0);
  });
  it("marks a 401 needs_reauth without persisting the rejected token or response", async () => {
    await connect(); await services.vault.put({ ownerId: 1, provider: "github", accountId: "owner-login", secret: token + "-wrong", scopes: ["repo"], tokenKind: "pat" });
    await expect(services.adapters.github.verify(1, "owner-login")).rejects.toMatchObject({ code: "needs_reauth" });
    expect(services.vault.list(1, "github")[0].status).toBe("needs_reauth"); expect(requests.filter(request => request.auth !== `Bearer ${token}`).every(request => !request.url.includes(token + "-wrong") && !request.body.includes(token + "-wrong"))).toBe(true);
  });
  it("executes prepared GitHub writes only once with the exact owner/digest approval", async () => {
    await connect(); const action = services.actions.prepare({ ownerId: 1, provider: "github", operation: "repository.issue.create", parameters: { owner: "owner/repo", title: "Synthetic issue", body: "Bounded body" } });
    const approvalId = "approval_github_write_123"; bindings.add(`1:${action.actionId}:${action.digest}:${approvalId}`); const result = await services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId });
    expect(result.status).toBe("EXECUTED"); expect(result.result).toMatchObject({ number: 1, html_url: "https://github.com/owner/repo/issues/1" }); expect(writeCount).toBe(1);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_not_executable" }); expect(writeCount).toBe(1);
    const comment = services.actions.prepare({ ownerId: 1, provider: "github", operation: "repository.issue.comment.create", parameters: { owner: "owner/repo", number: 1, body: "Bounded comment" } }); bindings.add(`1:${comment.actionId}:${comment.digest}:approved_comment_123`);
    await expect(services.actions.execute({ ownerId: 1, actionId: comment.actionId, approvalId: "approved_comment_123" })).resolves.toMatchObject({ status: "EXECUTED" });
  });
  it("registers only five bounded secret-free tools and requires bridge confirmation plus separate approval", async () => {
    const registry = new OpenCodeToolRegistry(); registerGovernedAccountTools(registry, services); expect(registry.list()).toHaveLength(5); expect(createAccountTools(services)).toHaveLength(5);
    for (const tool of registry.list()) { expect(["L0_READ", "L1_LOCAL_WRITE", "L2_CONTROLLED_EXECUTION"]).toContain(tool.risk); expect(tool.timeoutMs!).toBeLessThanOrEqual(30000); expect(tool.maxResultBytes!).toBeLessThanOrEqual(1000000); }
    await connect(); const status = await registry.get("ryze_account_status")!.execute({}, context()); expect(JSON.stringify(status)).not.toContain(token); expect(JSON.stringify(status)).not.toContain("owner-login");
    const prepared = await registry.get("ryze_account_prepare_action")!.execute({ provider: "github", operation: "repository.issue.create", parameters: { owner: "owner/repo", title: "Tool issue" } }, context()) as any;
    expect(() => registry.get("ryze_account_execute_prepared_action")!.validateInput({ actionId: prepared.actionId, approvalId: "approval_tool_123", token })).toThrow();
    expect(() => registry.get("ryze_account_prepare_action")!.validateInput({ provider: "github", operation: "generic.http", parameters: {}, token })).toThrow();
    await expect(registry.get("ryze_account_execute_prepared_action")!.execute({ actionId: prepared.actionId, approvalId: "approval_tool_123" }, context())).rejects.toMatchObject({ code: "approval_denied" }); expect(writeCount).toBe(0);
    bindings.add(`1:${prepared.actionId}:${prepared.digest}:approval_tool_123`); await expect(registry.get("ryze_account_execute_prepared_action")!.execute({ actionId: prepared.actionId, approvalId: "approval_tool_123" }, context())).resolves.toMatchObject({ status: "EXECUTED" }); expect(writeCount).toBe(1);
  });
});
