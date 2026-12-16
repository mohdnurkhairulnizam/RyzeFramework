import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAccountServices, type AccountServices } from "./governedAccountServices";
import { setAccountPolicy } from "./governedAccountPolicy";

describe("governedGoogleAccountAdapter (hermetic OAuth/API fetch mocks; no real Google credentials)", () => {
  const email = "owner@example.test"; const accessToken = "ya29.SYNTHETIC_GOOGLE_ACCESS_TOKEN_1234567890";
  const refreshToken = "1//SYNTHETIC_GOOGLE_REFRESH_TOKEN_1234567890"; const clientSecret = "SYNTHETIC_GOOGLE_CLIENT_SECRET_1234567890";
  const grantedScopes = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/drive.readonly"];
  let root: string; let file: string; let sqlite: Database.Database; let services: AccountServices; let requests: Array<{ url: string; auth: string; body: string }>; let refreshCount: number; let userinfoCount: number; let sendCount: number; let resourceRejected: boolean; let refreshScopes: string[]; let identityEmail: string; let sendBodies: string[]; let fetchMock: ReturnType<typeof vi.fn>;
  const bindings = new Set<string>();
  const connect = () => services.vault.put({ ownerId: 1, provider: "google", accountId: email, secret: JSON.stringify({ clientId: "synthetic-client-id", clientSecret, refreshToken }), scopes: ["gmail.readonly", "gmail.send", "drive.readonly"], tokenKind: "oauth_refresh" });
  const read = (operation: string, parameters: any) => services.actions.executeReadOnly({ ownerId: 1, provider: "google", operation, parameters });
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ryze-google-adapter-")); file = path.join(root, "google.sqlite"); sqlite = new Database(file); requests = []; refreshCount = 0; userinfoCount = 0; sendCount = 0; resourceRejected = false; refreshScopes = [...grantedScopes]; identityEmail = email; sendBodies = []; bindings.clear();
    fetchMock = vi.fn(async (rawUrl: string | URL | Request, init?: RequestInit) => {
      const url = new URL(rawUrl instanceof Request ? rawUrl.url : rawUrl.toString()); const body = init?.body?.toString() ?? ""; const auth = new Headers(init?.headers).get("authorization") ?? "";
      requests.push({ url: url.pathname + url.search, auth, body }); expect(init?.redirect).toBe("manual");
      if (url.pathname === "/token" && init?.method === "POST") {
        refreshCount++; const form = new URLSearchParams(body); if (form.get("client_secret") !== clientSecret || form.get("refresh_token") !== refreshToken || form.get("grant_type") !== "refresh_token") return json({ error: "invalid_grant" }, 401);
        return json({ access_token: accessToken, expires_in: 3600, token_type: "Bearer", scope: refreshScopes.join(" ") });
      }
      if (auth !== `Bearer ${accessToken}` || resourceRejected) return json({ error: "invalid_token", secret: "must-not-log" }, 401);
      if (url.pathname === "/v1/userinfo") { userinfoCount++; return json({ sub: "synthetic-subject-1", email: identityEmail, email_verified: true }); }
      if (url.pathname === "/gmail/v1/users/me/messages" && init?.method === "GET") return json({ messages: [{ id: "message-1", threadId: "thread-1" }, { id: "message-2", threadId: "thread-2" }] });
      if (url.pathname === "/gmail/v1/users/me/messages/message-1") return json({ id: "message-1", snippet: "Bounded synthetic message", payload: { mimeType: "multipart/alternative", headers: [{ name: "Subject", value: "Synthetic mail" }, { name: "From", value: "owner@example.test" }], parts: [{ mimeType: "text/plain", body: { data: Buffer.from("Plain text body", "utf8").toString("base64url") } }, { mimeType: "text/html", body: { data: Buffer.from("<script>ignore me</script><p>HTML fallback</p>", "utf8").toString("base64url") } }] } });
      if (url.pathname === "/gmail/v1/users/me/messages/message-2") return json({ id: "message-2", payload: { mimeType: "text/html", headers: [], body: { data: Buffer.from("<b>HTML only</b>", "utf8").toString("base64url") } } });
      if (url.pathname === "/drive/v3/files") return json({ files: [{ id: "file-1", name: "Synthetic document", mimeType: "text/plain", modifiedTime: "2026-12-16T00:00:00Z", size: "12" }], nextPageToken: "synthetic-opaque-page-token" });
      if (url.pathname === "/gmail/v1/users/me/messages/send" && init?.method === "POST") { sendCount++; const raw = Buffer.from(JSON.parse(body).raw, "base64url").toString("utf8"); sendBodies.push(raw); return json({ id: "sent-1", threadId: "thread-1", labelIds: ["SENT"] }); }
      return json({ error: "not found" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    services = createAccountServices({ sqlite, dataRoot: root, fetchImpl: fetchMock, testBaseUrl: "https://mock.google.test", verifyApproval: ({ ownerId, actionId, digest, approvalId }) => bindings.has(`${ownerId}:${actionId}:${digest}:${approvalId}`) });
    setAccountPolicy(sqlite, { ownerId: 1, provider: "google", policy: { recipients: ["safe@example.test"] } });
  });
  afterEach(async () => { vi.unstubAllGlobals(); sqlite?.close(); await rm(root, { recursive: true, force: true }); });
  it("refreshes once, verifies expected email and never persists or URL-exposes plaintext credentials", async () => {
    await connect(); const verified = await services.adapters.google.verify(1, email); expect(verified.verificationState).toBe("verified"); expect(refreshCount).toBe(1); expect(userinfoCount).toBe(1);
    await read("gmail.message.list", {}); await read("gmail.message.get", { id: "message-1" }); await read("drive.readonly.file.list", {}); expect(refreshCount).toBe(1);
    expect(requests.every(request => !request.url.includes(accessToken) && !request.url.includes(refreshToken) && !request.url.includes(clientSecret))).toBe(true);
    expect(requests.filter(request => request.auth).every(request => request.auth === `Bearer ${accessToken}`)).toBe(true);
    sqlite.pragma("wal_checkpoint(TRUNCATE)"); const bytes = await readFile(file); expect(bytes.indexOf(Buffer.from(accessToken))).toBe(-1); expect(bytes.indexOf(Buffer.from(refreshToken))).toBe(-1); expect(bytes.indexOf(Buffer.from(clientSecret))).toBe(-1);
  });
  it("reads bounded Gmail metadata/text and Drive metadata without bodies or download URLs", async () => {
    await connect(); const list = await read("gmail.message.list", { query: "newer_than:1d" }); expect((list.result as any).messages.map((message: any) => message.id)).toEqual(["message-1", "message-2"]);
    const message = await read("gmail.message.get", { id: "message-1", maxChars: 200 }); expect(message.result).toMatchObject({ subject: "Synthetic mail", text: "Plain text body", truncated: false }); expect(JSON.stringify(message.result)).not.toContain("<script>");
    const html = await read("gmail.message.get", { id: "message-2" }); expect(html.result).toMatchObject({ text: "HTML only" });
    const files = await read("drive.readonly.file.list", {}); expect(files.result).toMatchObject({ files: [{ id: "file-1", name: "Synthetic document" }] }); expect(JSON.stringify(files.result)).not.toContain("nextPageToken"); expect(files.result).not.toHaveProperty("downloadUrl");
  });
  it("rejects a mismatched identity and missing granted scopes", async () => {
    await connect(); identityEmail = "different@example.test"; await expect(services.adapters.google.verify(1, email)).rejects.toMatchObject({ code: "identity_mismatch" });
    identityEmail = email; refreshScopes = ["https://www.googleapis.com/auth/gmail.readonly"]; await connect(); await expect(services.adapters.google.verify(1, email)).rejects.toMatchObject({ code: "scope_not_granted" });
  });
  it("sends only to the owner's allowlist after exact approval, exactly once", async () => {
    await connect(); const parameters = { recipients: ["safe@example.test"], subject: "Synthetic Gmail send", text: "Approved bounded email body" };
    const action = services.actions.prepare({ ownerId: 1, provider: "google", operation: "gmail.message.send", parameters });
    const approvalId = "approval_google_send_123"; bindings.add(`1:${action.actionId}:${action.digest}:${approvalId}`);
    await expect(services.actions.execute({ ownerId: 2, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_not_found" }); expect(sendCount).toBe(0);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId: "approval_wrong_123" })).rejects.toMatchObject({ code: "approval_denied" }); expect(sendCount).toBe(0);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).resolves.toMatchObject({ status: "EXECUTED", result: { status: "accepted_by_gmail" } }); expect(sendCount).toBe(1);
    expect(sendBodies[0]).toContain("Content-Type: text/plain; charset=UTF-8"); expect(sendBodies[0]).toContain("Subject: =?UTF-8?B?");
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_not_executable" }); expect(sendCount).toBe(1);
  });
  it("refuses a recipient outside the owner-configured allowlist before sending", async () => {
    await connect(); const action = services.actions.prepare({ ownerId: 1, provider: "google", operation: "gmail.message.send", parameters: { recipients: ["other@example.test"], subject: "Denied recipient", text: "Denied body" } }); bindings.add(`1:${action.actionId}:${action.digest}:approval_denied_recipient`);
    const result = await services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId: "approval_denied_recipient" }); expect(result.status).toBe("FAILED"); expect(result.errorClass).toBe("recipient_not_allowlisted"); expect(sendCount).toBe(0);
  });
  it("marks resource 401 needs_reauth and invalidates the access-token RAM cache", async () => {
    await connect(); await services.adapters.google.verify(1, email); resourceRejected = true; await expect(read("gmail.message.list", {})).rejects.toMatchObject({ code: "needs_reauth" }); expect(services.vault.list(1, "google")[0].status).toBe("needs_reauth");
    resourceRejected = false; await connect(); await services.adapters.google.verify(1, email); expect(refreshCount).toBe(2);
  });
});
