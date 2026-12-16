import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server, type Socket } from "node:net";
import { createServer as createTlsServer, TLSSocket, type Server as TlsServer } from "node:tls";
import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAccountServices, type AccountServices } from "./governedAccountServices";
import { setAccountPolicy } from "./governedAccountPolicy";
import type { AccountSmtpTransportFactory, SmtpTransport } from "./governedSmtpAccountAdapter";

// Test-only, non-production self-signed certificate/key fixture. No secret from an owner/provider.
const key = Buffer.from(`-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCQgFq7h47ax1tw
tNTZPWAwxeFzY1+K00CbC5TQg7jMn5kd8L0J7cPwdq8UGv/KWQXRK/Nlgk2w2mXg
3DDDInxPzkUdgJazoyAChtx7NpSiBJbjDnh1rZruNQDFQhWZVeb1dQ9E1RdU9Y0+
e9xbeO6SeDwEVEC/1FPSbIMFQV5iJZ5MHh6GKUuY9hODPHa7BAeqUfGn966MHlGZ
NQkFfNz7T+8YQPKAs1r0JJpdJ7skRM+6WyQNT4YS1rQFUoYSX2F6P4yNz43nh+Cq
XBYvL7pxmdWPjrDP+DKEY6cX5C6+NOyHHoS2I4KY8MUPT7UNFqn+GNJ684NWL4YM
glcYJNGXAgMBAAECggEACDYC8d0GFRB29bSQ07dVG/BimzfuWekfJrBFyINzoM0A
2l6vnzzPgX58/Ft8ZXchiX1B22bIG2CNoXVhn/T5s185Ni/0YEjIrNwU8ztqvroc
CNLtrWIsB5UjchILQCdNdG0ubO7e4IkDeaV4JAp/I/uJDYXsF/psuOxJlabdQh5j
QCu2xru7mIHqvK2PbVkBN75KOigJLaqn+QTuz/4d1rSX+NCd4c1VBhkKdPThRpmB
ZSkRWuoGXN4BjOUl3Qoh2RhMGIATLDsRZYIwWVRnKAcrKONSbkqbNnJ4h01acY4c
R3hXQ1VPN5xMNH5L8UCh4VofXkhGMMtSpI5YO1hTQQKBgQDCzqQPjeUNYpUFs9DU
QLsAs5x7aXW98INIJYeM4tU+mi7H1X2c1UM6OZYNedfzaebdXzt9dEnpJmYNzUik
T4td2SNXbUQRepQWSxmjrlnPPG0o9j+QU7vn1RgGAz0odDwSLcZiA2dQ/SDZAtLK
pJspteu008u5HCmev6it33wgCQKBgQC95GNO3svrbdHYSXzzZRUn6LgTf4VJCDs7
y1T0go54YGmP7cF/2Wmb9LWO805AehtnT64wXEuksvH+1fZxslSAy5VjivKfmeTU
gajic09salwGgt2cHL+gIQTBrjuqP3wp+4kq+EOUiSW58wS48aeOcbJtpG4mi0+i
kLNitkiMnwKBgBA2PjUFLAC3KYu18TUYxfdC+0zR8/iAoYxJg0RYRELXdfkvbSq2
HMglrrUkZLJfJ9VYbYz9NoFurqOLZ/Y0oHaI8YX/E+EYgGZyjYmvos26S6NTCusp
7MNYWo11i4toUO96W74gZmK5DhjBQWWX2UnZV+pOje+zxkrtzE3cAWpxAoGBALjy
Nl7c1FOqlFVJze7pJp/GI3KqItCsubRVJ5s1hTls/aN2951jzV5eCm7+PdrCkuoe
SxNC8VGqD9QZ5Ht8Kp1+qzNWY1Ra+OqYljpoAJUhShv1XY3s2h5FynIxFl+MkYv6
NvCo+Hk00o+3R4QxqPYtepEbM0VLLfaxZGXiD+sVAoGAD4nm1VLj/6g3Lvg0SGH4
pUyKdZM8BPo82ztZI6JqnU0FUwS04KiJLden9yfBMbCdzOwTSkQwGVW9N0cSf2EL
LL4FLUaQ8rBX990VVD2csJLho85BRCsDuPJGaO/nyTKQgdUrPQZbF/7ce5nBMkhK
vczQrQlgpl12bbtZWBOSC44=
-----END PRIVATE KEY-----
`, "utf8");
const cert = Buffer.from(`-----BEGIN CERTIFICATE-----
MIIDHzCCAgegAwIBAgIUMXqSfw8HWS6MuWLf1wsduBmDuSEwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MTIxNjEwMzU1OVoXDTM2MTIx
MzEwMzU1OVowFDESMBAGA1UEAwwJbG9jYWxob3N0MIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAkIBau4eO2sdbcLTU2T1gMMXhc2NfitNAmwuU0IO4zJ+Z
HfC9Ce3D8HavFBr/ylkF0SvzZYJNsNpl4NwwwyJ8T85FHYCWs6MgAobcezaUogSW
4w54da2a7jUAxUIVmVXm9XUPRNUXVPWNPnvcW3jukng8BFRAv9RT0myDBUFeYiWe
TB4ehilLmPYTgzx2uwQHqlHxp/eujB5RmTUJBXzc+0/vGEDygLNa9CSaXSe7JETP
ulskDU+GEta0BVKGEl9hej+Mjc+N54fgqlwWLy+6cZnVj46wz/gyhGOnF+QuvjTs
hx6EtiOCmPDFD0+1DRap/hjSevODVi+GDIJXGCTRlwIDAQABo2kwZzAdBgNVHQ4E
FgQU4QcERlLLVL1NPhfLdlqA8csjNxQwHwYDVR0jBBgwFoAU4QcERlLLVL1NPhfL
dlqA8csjNxQwDwYDVR0TAQH/BAUwAwEB/zAUBgNVHREEDTALgglsb2NhbGhvc3Qw
DQYJKoZIhvcNAQELBQADggEBAGITeUMdB8thdRhh+yipCZDOrZRIr7aK5BS+XRD/
FTjMK6h68O42Pn5IfhXdXnEbE8cK5mQC+dPjYnAphBifNf3qoVK8JA9nh+J8BAaS
KmbCZO8gjz0Ekwqf7OeJbWs0ExC0E+WAaR/U6HU1Jx/zUqjwiQyu6iq2WPHff/5/
kM/5W4ufz84DvJseOkNqgKLczamdFYVFGSNnT9tn5ESpkSuisRqDlTMI/IClglD5
x11573b8M+yUndIBJ7qKSJvgdaxJYfKEc2ozsI3xTG5Lm6FeEcZfCMqYloB7LZ06
ClnR50zkqRzXODl0jhk94bJYINgOtRiNg1Bvw9cLTl1HCDM=
-----END CERTIFICATE-----
`, "utf8");
type Line = Awaited<ReturnType<SmtpTransport["readResponse"]>>;
class MockSmtpServer {
  secure: boolean; startedTls = false; authCount = 0; mailCount = 0; commands: string[] = []; messages: Buffer[] = [];
  private responses: Line[] = [];
  constructor(readonly mode: 465 | 587, readonly advertiseTls = true) { this.secure = mode === 465; this.responses.push({ code: 220, lines: ["synthetic-smtp ready"], more: false }); }
  readResponse(expected: readonly number[]) { const response = this.responses.shift(); if (!response) return Promise.reject(new Error("Missing synthetic SMTP response")); expect(expected).toContain(response.code); return Promise.resolve(response); }
  writeLine(line: string) {
    this.commands.push(line); const reply = (code: number, text: string) => { this.responses.push({ code, lines: [text], more: false }); };
    if (line.startsWith("EHLO ")) { const lines = this.secure ? ["synthetic-smtp", this.startedTls ? "AUTH PLAIN LOGIN" : "AUTH LOGIN", "SIZE 32768"] : ["synthetic-smtp", ...(this.advertiseTls ? ["STARTTLS"] : []), "SIZE 32768"]; this.responses.push({ code: 250, lines, more: false }); return Promise.resolve(); }
    if (line === "STARTTLS") { this.secure = true; this.startedTls = true; reply(220, "Begin TLS"); return Promise.resolve(); }
    if (line === "AUTH LOGIN") { this.authCount++; reply(334, "VXNlcm5hbWU6"); return Promise.resolve(); }
    if (line === Buffer.from("alice@example.test").toString("base64")) { reply(334, "UGFzc3dvcmQ6"); return Promise.resolve(); }
    if (line === Buffer.from("abcd efgh ijkl mnop").toString("base64")) { reply(235, "Authenticated"); return Promise.resolve(); }
    if (line.startsWith("AUTH PLAIN ")) { this.authCount++; reply(235, "Authenticated"); return Promise.resolve(); }
    if (["NOOP", "MAIL FROM:<alice@example.test>", "DATA"].includes(line)) { reply(line === "DATA" ? 354 : 250, line === "DATA" ? "End with dot" : "OK"); return Promise.resolve(); }
    if (line.startsWith("RCPT TO:<")) { reply(250, "OK"); return Promise.resolve(); }
    if (line === "QUIT") { reply(221, "Bye"); return Promise.resolve(); }
    reply(550, "Unexpected synthetic SMTP command"); return Promise.resolve();
  }
  writeMessage(bytes: Buffer) { this.messages.push(Buffer.from(bytes)); this.mailCount++; this.responses.push({ code: 250, lines: ["Queued"], more: false }); return Promise.resolve(); }
  startTls(): Promise<SmtpTransport> { return Promise.resolve(this.transport()); }
  transport(): SmtpTransport { return { readResponse: this.readResponse.bind(this), writeLine: this.writeLine.bind(this), writeMessage: this.writeMessage.bind(this), startTls: this.startTls.bind(this), close: () => {} }; }
  close() {}
}
async function listen(server: Server | TlsServer): Promise<number> { await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const address = server.address(); if (!address || typeof address === "string") throw new Error("missing address"); return address.port; }
async function close(server: Server | TlsServer) { await new Promise<void>(resolve => { server.close(() => resolve()); (server as any).closeAllConnections?.(); }); }
const nextData = (socket: Socket | TLSSocket) => new Promise<Buffer>(resolve => socket.once("data", chunk => resolve(chunk)));
describe("governedSmtpAccountAdapter (hermetic mock state machine + local self-signed TLS rejection)", () => {
  const username = "alice@example.test"; const password = "abcd efgh ijkl mnop";
  let root: string; let sqlite: Database.Database; let services: AccountServices; let server: MockSmtpServer | undefined; let factory: AccountSmtpTransportFactory; let connections: number; let portMode: 465 | 587; let advertiseTls: boolean;
  const bindings = new Set<string>();
  const connect = () => services.vault.put({ ownerId: 1, provider: "smtp", accountId: username, secret: JSON.stringify({ username, password }), scopes: ["smtp:send"], tokenKind: "token" });
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ryze-smtp-adapter-")); sqlite = new Database(path.join(root, "smtp.sqlite")); bindings.clear(); server = undefined; connections = 0; portMode = 465; advertiseTls = true;
    factory = async ({ mode }) => { connections++; server = new MockSmtpServer(mode, advertiseTls); return server.transport(); };
    services = createAccountServices({ sqlite, dataRoot: root, smtpTlsOptions: {}, smtpTransportFactory: factory, verifyApproval: ({ ownerId, actionId, digest, approvalId }) => bindings.has(`${ownerId}:${actionId}:${digest}:${approvalId}`) });
    setAccountPolicy(sqlite, { ownerId: 1, provider: "smtp", policy: { host: "localhost", port: portMode, from: username, recipients: ["safe@example.test"] } });
  });
  afterEach(async () => { sqlite?.close(); await rm(root, { recursive: true, force: true }); });
  function useMode(mode: 465 | 587) { portMode = mode; setAccountPolicy(sqlite, { ownerId: 1, provider: "smtp", policy: { host: "localhost", port: mode, from: username, recipients: ["safe@example.test"] } }); }
  it("verifies AUTH LOGIN over implicit TLS without opening a write channel", async () => {
    await connect(); expect(await services.adapters.smtp.verify(1, username)).toMatchObject({ verificationState: "verified" }); expect(server!.secure).toBe(true); expect(server!.authCount).toBe(1); expect(server!.mailCount).toBe(0);
  });
  it("requires STARTTLS before authentication and verifies with AUTH PLAIN on the upgraded channel", async () => {
    useMode(587); await connect(); await expect(services.adapters.smtp.verify(1, username)).resolves.toMatchObject({ verificationState: "verified" }); expect(server!.startedTls).toBe(true); expect(server!.secure).toBe(true); expect(server!.commands.indexOf("STARTTLS")).toBeLessThan(server!.commands.findIndex(command => command.startsWith("AUTH "))); expect(server!.mailCount).toBe(0);
  });
  it("fails closed without STARTTLS before sending AUTH", async () => {
    useMode(587); advertiseTls = false; await connect(); await expect(services.adapters.smtp.verify(1, username)).rejects.toMatchObject({ code: "starttls_required" }); expect(server!.authCount).toBe(0);
  });
  it("prepares/approves one bounded allowlisted email and executes exactly one transaction", async () => {
    await connect(); const action = services.actions.prepare({ ownerId: 1, provider: "smtp", operation: "email.send", parameters: { recipients: ["safe@example.test"], subject: "Synthetic SMTP message", text: "Approved body\n.second line" } }); const approvalId = "approval_smtp_send_123"; bindings.add(`1:${action.actionId}:${action.digest}:${approvalId}`);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId: "approval_wrong_123" })).rejects.toMatchObject({ code: "approval_denied" }); expect(connections).toBe(0);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).resolves.toMatchObject({ status: "EXECUTED", result: { status: "accepted_by_smtp", recipients: 1 } }); expect(server!.mailCount).toBe(1);
    const message = server!.messages[0].toString("utf8"); expect(message).toContain("Content-Type: text/plain; charset=UTF-8"); expect(message).toContain("Subject: =?UTF-8?B?"); expect(message).not.toContain("Approved body"); expect(Buffer.byteLength(message, "utf8")).toBeLessThan(32768);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId })).rejects.toMatchObject({ code: "action_not_executable" }); expect(server!.mailCount).toBe(1);
  });
  it("blocks recipient escapes before connection and rejects header injection", async () => {
    await connect(); const action = services.actions.prepare({ ownerId: 1, provider: "smtp", operation: "email.send", parameters: { recipients: ["other@example.test"], subject: "Denied", text: "Body" } }); bindings.add(`1:${action.actionId}:${action.digest}:approval_smtp_denied`);
    await expect(services.actions.execute({ ownerId: 1, actionId: action.actionId, approvalId: "approval_smtp_denied" })).resolves.toMatchObject({ status: "FAILED", errorClass: "recipient_not_allowlisted" }); expect(connections).toBe(0);
    expect(() => services.actions.prepare({ ownerId: 1, provider: "smtp", operation: "email.send", parameters: { recipients: ["safe@example.test"], subject: "Safe\r\nBcc: other@example.test", text: "Body" } })).toThrow();
  });
  it("rejects nonpublic SMTP destinations in the production transport path", async () => {
    const production = createAccountServices({ sqlite, dataRoot: root, verifyApproval: () => false }); await production.vault.put({ ownerId: 1, provider: "smtp", accountId: username, secret: JSON.stringify({ username, password }), scopes: ["smtp:send"], tokenKind: "token" });
    setAccountPolicy(sqlite, { ownerId: 1, provider: "smtp", policy: { host: "127.0.0.1", port: 465, from: username, recipients: ["safe@example.test"] } }); await expect(production.adapters.smtp.verify(1, username)).rejects.toMatchObject({ code: "smtp_destination_denied" }); expect(connections).toBe(0);
  });
  it("rejects an untrusted self-signed certificate even if a test override tries to disable validation", async () => {
    const tlsServer = createTlsServer({ key, cert }, () => {});
    tlsServer.on("tlsClientError", () => {});
    try {
      const port = await listen(tlsServer);
      useMode(465); services = createAccountServices({ sqlite, dataRoot: root, smtpTlsOptions: { rejectUnauthorized: false }, smtpTestPort: port, verifyApproval: () => false });
      await connect(); await expect(services.adapters.smtp.verify(1, username)).rejects.toMatchObject({ code: "smtp_tls_failed" }); expect(connections).toBe(0);
    } finally { await close(tlsServer); }
  });
  it("rejects an untrusted self-signed STARTTLS upgrade before AUTH is transmitted", async () => {
    let authCount = 0; let socket: Socket | undefined; let upgraded: TLSSocket | undefined;
    const netServer = createServer(raw => {
      socket = raw; raw.on("error", () => {}); raw.write("220 synthetic-smtp ready\r\n");
      (async () => {
        await nextData(raw); raw.write("250-synthetic-smtp\r\n250-STARTTLS\r\n250 SIZE 32768\r\n");
        await nextData(raw); raw.write("220 Begin TLS\r\n");
        upgraded = new TLSSocket(raw, { isServer: true, key, cert }); upgraded.on("error", () => {}); upgraded.on("data", () => { authCount++; });
      })().catch(() => { raw.destroy(); });
    });
    try {
      const port = await listen(netServer); useMode(587);
      services = createAccountServices({ sqlite, dataRoot: root, smtpTlsOptions: {}, smtpTestPort: port, verifyApproval: () => false });
      await connect(); await expect(services.adapters.smtp.verify(1, username)).rejects.toMatchObject({ code: "smtp_tls_failed" }); expect(authCount).toBe(0);
    } finally { socket?.destroy(); upgraded?.destroy(); await close(netServer); }
  });
});
