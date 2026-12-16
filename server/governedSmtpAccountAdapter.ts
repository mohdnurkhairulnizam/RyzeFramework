import { connect as tcpConnect, isIP, type Socket } from "node:net";
import { connect as tlsConnect, checkServerIdentity, type ConnectionOptions, type TLSSocket } from "node:tls";
import { lookup } from "node:dns/promises";
import { AccountServiceError, accountErrorClass, type AccountProvider } from "./governedAccountTypes";
import type { AccountCredentialMetadata, AccountCredentialVault } from "./governedCredentialVault";
import { getAccountOperation, parseAccountOperationParameters } from "./governedAccountOperationCatalog";
import { getAccountPolicy, requireRecipientAllowlist, type AccountPolicy } from "./governedAccountPolicy";
import { buildSafeEmailMessage, validateAccountEmail, validateAccountRecipients } from "./governedEmailMessage";
import { assertAccountTestSeam } from "./governedAccountHttp";
import type Database from "better-sqlite3";

type Line = { code: number; lines: string[]; more: boolean };
export interface SmtpTransport {
  readResponse(expected: readonly number[]): Promise<Line>;
  writeLine(line: string): Promise<void>;
  writeMessage(bytes: Buffer): Promise<void>;
  startTls?(): Promise<SmtpTransport>;
  close(): void;
}
export type AccountSmtpTransportFactory = (input: { host: string; port: number; mode: 465 | 587 }) => Promise<SmtpTransport>;
class SmtpStreamTransport implements SmtpTransport {
  private buffer = ""; private pending: Array<{ resolve: (line: Line) => void; reject: (error: Error) => void }> = []; private lines: Line[] = []; private closed = false; private error?: Error;
  constructor(private socket: Socket | TLSSocket, private deadline = Date.now() + 25_000) {
    socket.setTimeout(8_000, () => socket.destroy(new AccountServiceError("timeout")));
    socket.on("data", chunk => { if (this.closed) return; if (Buffer.byteLength(this.buffer) + chunk.length > 8192) { socket.destroy(new Error("oversize")); return; } this.buffer += chunk.toString("utf8"); this.drain(); });
    socket.on("error", error => { this.error = new AccountServiceError("smtp_network_failed", process.env.VITEST === "true" && error instanceof Error ? `Synthetic SMTP transport: ${error.message.slice(0, 200)}` : "SMTP network failed safely."); socket.destroy(); this.rejectAll(); });
    socket.on("close", () => { this.closed = true; if (!this.error) this.error = new AccountServiceError("smtp_disconnected"); this.rejectAll(); });
  }
  private drain() {
    try {
      for (;;) { const lineEnd = this.buffer.indexOf("\r\n"); if (lineEnd < 0) break; const line = this.buffer.slice(0, lineEnd); this.buffer = this.buffer.slice(lineEnd + 2); this.lines.push(this.parseLine(line)); }
      while (this.pending.length && this.lines.length) this.pending.shift()!.resolve(this.lines.shift()!);
    } catch (error) { this.error = error instanceof AccountServiceError ? error : new AccountServiceError("invalid_smtp_response"); this.socket.destroy(); this.rejectAll(); }
  }
  private parseLine(line: string): Line { const match = /^(\d{3})([ -])(.*)$/.exec(line); if (!match || /[\u0000\u0008\u000b\u000c\u001a\u007f]/.test(line)) throw new AccountServiceError("invalid_smtp_response"); return { code: Number(match[1]), lines: [match[3].slice(0, 1000)], more: match[2] === "-" }; }
  readResponse(expected: readonly number[]): Promise<Line> {
    if (this.error) return Promise.reject(this.error);
    if (Date.now() >= this.deadline) { this.close(); return Promise.reject(new AccountServiceError("timeout")); }
    const readOne = (): Promise<Line> => new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.socket.destroy(); reject(new AccountServiceError("timeout")); }, Math.max(1, Math.min(8_000, this.deadline - Date.now())));
      this.pending.push({ resolve: line => { clearTimeout(timer); resolve(line); }, reject: error => { clearTimeout(timer); reject(error); } }); this.drain();
    });
    return (async () => {
      const lines: string[] = []; let code = 0;
      for (;;) {
        const line = await readOne(); this.drain(); if (code && line.code !== code) throw new AccountServiceError("invalid_smtp_response");
        code = line.code; lines.push(...line.lines); if (lines.length > 30) throw new AccountServiceError("invalid_smtp_response");
        if (!line.more) break;
      }
      if (!expected.includes(code)) throw new AccountServiceError(code === 535 || code === 534 ? "needs_reauth" : "smtp_rejected", process.env.VITEST === "true" ? `Synthetic SMTP response ${code}: ${lines.join("; ").slice(0, 200)}` : "SMTP server rejected the bounded request.");
      return { code, lines, more: false };
    })();
  }
  async writeLine(line: string): Promise<void> {
    if (this.error || this.closed) throw this.error ?? new AccountServiceError("smtp_disconnected");
    if (/[\u0000\r\n]/.test(line) || line.length > 500) throw new AccountServiceError("smtp_injection");
    if (Date.now() >= this.deadline) throw new AccountServiceError("timeout");
    await new Promise<void>((resolve, reject) => this.socket.write(line + "\r\n", error => error ? reject(new AccountServiceError("smtp_write_failed")) : resolve()));
  }
  async writeMessage(bytes: Buffer): Promise<void> {
    if (!bytes.length || bytes.length > 32 * 1024 || Date.now() >= this.deadline) throw new AccountServiceError("email_too_large");
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { this.socket.destroy(); reject(new AccountServiceError("timeout")); }, Math.max(1, Math.min(8_000, this.deadline - Date.now())));
      this.socket.write(bytes, error => { clearTimeout(timer); if (error) reject(new AccountServiceError("smtp_write_failed")); else this.socket.write(".\r\n", error2 => { if (error2) reject(new AccountServiceError("smtp_write_failed")); else resolve(); }); });
    });
  }
  async startTls(): Promise<SmtpTransport> {
    const socket = this.socket; this.rejectAll(); socket.removeAllListeners("data"); socket.removeAllListeners("error"); socket.removeAllListeners("close"); socket.removeAllListeners("timeout"); this.buffer = ""; this.lines = [];
    try {
      const upgraded = await new Promise<TLSSocket>((resolve, reject) => {
        const secure = tlsConnect({ ...this.tlsOptions, socket });
        const timer = setTimeout(() => secure.destroy(new AccountServiceError("timeout")), Math.max(1, Math.min(8_000, this.deadline - Date.now())));
        secure.once("error", error => { clearTimeout(timer); reject(error); });
        secure.once("secureConnect", () => { clearTimeout(timer); secure.removeListener("error", reject); resolve(secure); });
      });
      return new SmtpStreamTransport(upgraded, this.deadline);
    } catch (error) {
      socket.destroy();
      throw error instanceof AccountServiceError ? error : new AccountServiceError("smtp_tls_failed", process.env.VITEST === "true" && error instanceof Error ? `Synthetic TLS setup: ${error.message.slice(0, 200)}` : "SMTP TLS failed safely.");
    }
  }
  tlsOptions: ConnectionOptions = { rejectUnauthorized: true, minVersion: "TLSv1.2" };
  close() { this.closed = true; this.rejectAll(); this.socket.destroy(); }
  private rejectAll() { for (const waiter of this.pending.splice(0)) waiter.reject(this.error ?? new AccountServiceError("smtp_disconnected")); }
}
function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const octets = address.split(".").map(Number);
    return !(octets[0] === 0 || octets[0] === 10 || octets[0] === 127 || octets[0] >= 224 || (octets[0] === 169 && octets[1] === 254) || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168) || (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) || (octets[0] === 192 && octets[1] === 0) || (octets[0] === 198 && [18, 19].includes(octets[1])) || (octets[0] === 198 && octets[1] === 51 && octets[2] === 100) || (octets[0] === 203 && octets[1] === 0 && octets[2] === 113));
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    if (lower.startsWith("::ffff:")) return isPublicAddress(lower.slice(7));
    return !(lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || /^fe[89ab]/.test(lower) || lower.startsWith("ff") || lower.startsWith("2001:db8:"));
  }
  return false;
}

export class SmtpAccountAdapter {
  readonly provider: AccountProvider = "smtp";
  constructor(private readonly vault: AccountCredentialVault, private readonly sqlite: Database.Database, private readonly testTls?: ConnectionOptions, private readonly testPort?: number, private readonly transportFactory?: AccountSmtpTransportFactory) { assertAccountTestSeam(Boolean(testTls || testPort || transportFactory)); if ((testTls || testPort || transportFactory) && process.env.VITEST !== "true") throw new AccountServiceError("test_seam_denied"); if (testPort !== undefined && (!Number.isInteger(testPort) || testPort < 1 || testPort > 65535)) throw new AccountServiceError("test_seam_denied"); }
  private secret(secret: string): { username: string; password: string } {
    let value: unknown; try { value = JSON.parse(secret); } catch { throw new AccountServiceError("invalid_credential"); }
    if (!value || typeof value !== "object") throw new AccountServiceError("invalid_credential");
    const record = value as Record<string, unknown>;
    if (typeof record.username !== "string" || typeof record.password !== "string" || record.username.length < 1 || record.username.length > 320 || record.password.length < 1 || record.password.length > 512 || /[\u0000-\u001f\u007f]/.test(record.username + record.password)) throw new AccountServiceError("invalid_credential");
    return { username: record.username, password: record.password };
  }
  private async connect(input: { ownerId: number; accountId: string; credential: AccountCredentialMetadata; secret: string; send: boolean; parameters?: Record<string, unknown> }): Promise<unknown> {
    const policy = getAccountPolicy(this.sqlite, input.ownerId, "smtp") as Extract<AccountPolicy, { host: string; port: 465 | 587 }> | null;
    if (!policy) throw new AccountServiceError("smtp_policy_missing", "Configure an explicit SMTP host, TLS port and recipient allowlist locally.");
    if (policy.from.toLowerCase() !== input.accountId.toLowerCase()) throw new AccountServiceError("identity_mismatch");
    const credentials = this.secret(input.secret);
    if (this.transportFactory) {
      const fake = await this.transportFactory({ host: policy.host, port: policy.port, mode: policy.port });
      try { await this.runProtocol(fake, policy, input, credentials); }
      finally { fake.close(); }
      this.vault.updateVerification({ ownerId: input.ownerId, provider: "smtp", accountId: input.accountId, observedScopes: input.credential.scopes, state: "verified" });
      return input.send ? { status: "accepted_by_smtp", recipients: (input.parameters!.recipients as string[]).length, evidence: "test-only-transport-state-machine" } : { status: "verified", evidence: "test-only-transport-state-machine" };
    }
    let addresses: Array<{ address: string; family: number }>;
    try { addresses = isIP(policy.host) ? [{ address: policy.host, family: isIP(policy.host) }] : await lookup(policy.host, { all: true, verbatim: true }); }
    catch { throw new AccountServiceError("smtp_dns_failed"); }
    const testLocal = Boolean(this.testTls) && ["localhost", "127.0.0.1", "::1"].includes(policy.host);
    if (!addresses.length || (!testLocal && addresses.some(entry => !isPublicAddress(entry.address)))) throw new AccountServiceError("smtp_destination_denied");
    const host = policy.host; const mode = policy.port; const port = this.testPort ?? mode;
    const destination = addresses.find(entry => entry.family === 4) ?? addresses[0];
    // Test-only CA overrides may trust a synthetic root, but can NEVER disable chain,
    // hostname or validity validation by injecting rejectUnauthorized:false or a
    // custom checkServerIdentity callback. Production never injects a CA override.
    const options: ConnectionOptions = {
      ...(this.testTls ?? {}), host: destination.address, port,
      servername: testLocal ? "localhost" : host, rejectUnauthorized: true, minVersion: "TLSv1.2",
      checkServerIdentity: (_host, certificate) => checkServerIdentity(host, certificate),
    };
    let transport!: SmtpTransport;
    try {
      if (mode === 465) {
        const socket = await new Promise<TLSSocket>((resolve, reject) => { const value = tlsConnect(options); const timer = setTimeout(() => { value.destroy(); reject(new AccountServiceError("timeout")); }, 8_000); value.once("secureConnect", () => { clearTimeout(timer); resolve(value); }); value.once("error", error => { clearTimeout(timer); reject(new AccountServiceError("smtp_tls_failed", process.env.VITEST === "true" ? `Synthetic TLS setup: ${error.message.slice(0, 200)}` : "SMTP TLS failed safely.")); }); });
        transport = new SmtpStreamTransport(socket); (transport as SmtpStreamTransport).tlsOptions = options;
      } else {
        const socket = await new Promise<Socket>((resolve, reject) => { const value = tcpConnect({ host: destination.address, port, timeout: 8_000 }); value.once("connect", () => resolve(value)); value.once("timeout", () => { value.destroy(); reject(new AccountServiceError("timeout")); }); value.once("error", () => reject(new AccountServiceError("smtp_network_failed"))); });
        transport = new SmtpStreamTransport(socket); (transport as SmtpStreamTransport).tlsOptions = options;
      }
      await this.runProtocol(transport, policy, input, credentials); transport.close();
      this.vault.updateVerification({ ownerId: input.ownerId, provider: "smtp", accountId: input.accountId, observedScopes: input.credential.scopes, state: "verified" });
      return input.send ? { status: "accepted_by_smtp", recipients: (input.parameters!.recipients as string[]).length } : { status: "verified" };
    } catch (error) { transport?.close(); throw error instanceof AccountServiceError ? error : new AccountServiceError("smtp_failed"); }
  }
  private async runProtocol(transport: SmtpTransport, policy: Extract<AccountPolicy, { host: string; port: 465 | 587 }>, input: { send: boolean; parameters?: Record<string, unknown> }, credentials: { username: string; password: string }) {
    await transport.readResponse([220]); await transport.writeLine(`EHLO ryze.local`); let ehlo = await transport.readResponse([250]);
    if (policy.port === 587) {
      if (!ehlo.lines.some(line => /^STARTTLS\b/i.test(line))) throw new AccountServiceError("starttls_required");
      await transport.writeLine("STARTTLS"); await transport.readResponse([220]); if (!transport.startTls) throw new AccountServiceError("starttls_required"); transport = await transport.startTls(); await transport.writeLine("EHLO ryze.local"); ehlo = await transport.readResponse([250]);
    }
    const authLine = ehlo.lines.find(line => /^AUTH\b/i.test(line)) ?? "";
    if (!authLine) throw new AccountServiceError("smtp_auth_required");
    if (/\bPLAIN\b/i.test(authLine)) {
      const bytes = Buffer.from(`\0${credentials.username}\0${credentials.password}`, "utf8");
      try { await transport.writeLine(`AUTH PLAIN ${bytes.toString("base64")}`); await transport.readResponse([235]); }
      finally { bytes.fill(0); }
    } else if (/\bLOGIN\b/i.test(authLine)) {
      await transport.writeLine("AUTH LOGIN"); await transport.readResponse([334]);
      await transport.writeLine(Buffer.from(credentials.username, "utf8").toString("base64")); await transport.readResponse([334]);
      await transport.writeLine(Buffer.from(credentials.password, "utf8").toString("base64")); await transport.readResponse([235]);
    } else throw new AccountServiceError("smtp_auth_required");
    if (input.send) {
      const message = validateRecipientsAndMessage(input.parameters!);
      await transport.writeLine(`MAIL FROM:<${policy.from}>`); await transport.readResponse([250]);
      for (const recipient of message.recipients) { await transport.writeLine(`RCPT TO:<${recipient}>`); await transport.readResponse([250, 251]); }
      await transport.writeLine("DATA"); await transport.readResponse([354]);
      const bytes = buildSafeEmailMessage(message, policy.from); await transport.writeMessage(bytes); bytes.fill(0); await transport.readResponse([250]);
    } else { await transport.writeLine("NOOP"); await transport.readResponse([250]); }
    await transport.writeLine("QUIT"); await transport.readResponse([221]).catch(() => {});
  }
  async verify(ownerId: number, accountId: string): Promise<AccountCredentialMetadata> {
    const { secret, credential } = await this.vault.getSecret({ ownerId, provider: "smtp", accountId, reveal: "server-provider-adapter" });
    try { await this.connect({ ownerId, accountId, credential, secret, send: false }); this.vault.recordAudit({ ownerId, provider: "smtp", accountId, action: "identity_verify", outcome: "succeeded" }); return this.vault.list(ownerId, "smtp").find(item => item.accountId === accountId)!; }
    catch (error) { if (error instanceof AccountServiceError && error.code === "needs_reauth") this.vault.markStatus({ ownerId, provider: "smtp", accountId, status: "needs_reauth", reasonClass: "smtp_auth" }); this.vault.recordAudit({ ownerId, provider: "smtp", accountId, action: "identity_verify", outcome: "failed", reasonClass: accountErrorClass(error) }); throw error instanceof AccountServiceError ? error : new AccountServiceError("smtp_failed"); }
  }
  async execute(input: { ownerId: number; accountId: string; operation: string; parameters: Record<string, unknown> }): Promise<unknown> {
    const operation = getAccountOperation("smtp", input.operation); const parameters = parseAccountOperationParameters("smtp", input.operation, input.parameters);
    if (!operation.requiresApproval) throw new AccountServiceError("approval_required");
    requireRecipientAllowlist(this.sqlite, input.ownerId, "smtp", validateAccountRecipients(parameters.recipients));
    const { secret, credential } = await this.vault.getSecret({ ownerId: input.ownerId, provider: "smtp", accountId: input.accountId, reveal: "server-provider-adapter" });
    return this.connect({ ownerId: input.ownerId, accountId: input.accountId, credential, secret, send: true, parameters });
  }
}
function validateRecipientsAndMessage(parameters: Record<string, unknown>) {
  const recipients = validateAccountRecipients(parameters.recipients);
  return validateAccountEmail({ recipients, subject: String(parameters.subject), text: String(parameters.text) });
}
