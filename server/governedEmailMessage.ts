import { AccountServiceError } from "./governedAccountTypes";

export type AccountEmailInput = { recipients: string[]; subject: string; text: string };
export const ACCOUNT_EMAIL_ADDRESS = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9.-]{0,250}[a-zA-Z0-9])?\.[a-zA-Z]{2,63}$/;
export function validateAccountRecipients(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 8 || value.some(address => typeof address !== "string" || address.length > 254 || !ACCOUNT_EMAIL_ADDRESS.test(address))) throw new AccountServiceError("invalid_recipients", "Recipients must be 1–8 valid email addresses.");
  return Array.from(new Set(value.map(address => (address as string).toLowerCase())));
}
export function validateAccountEmail(input: AccountEmailInput): AccountEmailInput {
  if (!Array.isArray(input.recipients) || !input.recipients.length || input.recipients.length > 8 || !input.subject.trim() || input.subject.length > 160 || !input.text.trim() || input.text.length > 16_000) throw new AccountServiceError("invalid_email", "Email input exceeds its bounded shape.");
  if (/[\u0000\r\n]/.test(input.subject) || input.text.includes("\u0000")) throw new AccountServiceError("header_injection", "Email headers cannot contain control characters.");
  return { recipients: validateAccountRecipients(input.recipients), subject: input.subject.trim(), text: input.text };
}
export function buildSafeEmailMessage(input: AccountEmailInput, from: string, date = new Date()): Buffer {
  const email = validateAccountEmail(input);
  if (!ACCOUNT_EMAIL_ADDRESS.test(from) || /[\u0000-\u001f\u007f]/.test(from)) throw new AccountServiceError("invalid_from_address");
  // Encoded-word subject prevents raw header folding/injection. Recipients are already strict.
  const subject = `=?UTF-8?B?${Buffer.from(email.subject, "utf8").toString("base64")}?=`;
  const boundary = `ryze-${date.getTime().toString(36)}-${Buffer.from(email.text).length.toString(16)}`;
  const normalizedText = email.text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/^\./gm, "..");
  const raw = [
    `Date: ${date.toUTCString()}`, `From: <${from}>`, `To: ${email.recipients.join(", ")}`,
    `Subject: ${subject}`, "MIME-Version: 1.0", `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "", "--" + boundary, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    Buffer.from(normalizedText, "utf8").toString("base64").replace(/.{1,76}/g, value => value + "\r\n"),
    "--" + boundary, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    Buffer.from(`<pre>${normalizedText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;")}</pre>`, "utf8").toString("base64").replace(/.{1,76}/g, value => value + "\r\n"),
    "--" + boundary + "--", "",
  ].join("\r\n");
  const bytes = Buffer.from(raw, "utf8");
  if (bytes.length > 32 * 1024 || /[\u0000]/.test(raw)) throw new AccountServiceError("email_too_large", "Email message exceeds the 32 KiB bound.");
  return bytes;
}
