import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import path from "node:path";

export const BROWSER_ACTION_ACTIONS = ["click", "press_key", "submit_form", "upload_file", "download_url"] as const;
export type BrowserActionKind = typeof BROWSER_ACTION_ACTIONS[number];
export function canonicalBrowserValue(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalBrowserValue).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonicalBrowserValue(object[key])}`).join(",")}}`;
}
export function browserDigest(value: unknown): string { return createHash("sha256").update(canonicalBrowserValue(value)).digest("hex"); }
export function isBrowserLoopbackTestEnabled(): boolean {
  return process.env.RYZE_ALLOW_LOOPBACK_BROWSER_FOR_TESTS === "true" && Boolean(process.env.VITEST_WORKER_ID || process.env.NODE_ENV === "test");
}
export function isPublicBrowserAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return false;
  if (family === 4) {
    const parts = address.split(".").map(Number);
    return !(parts[0] === 0 || parts[0] === 10 || parts[0] === 127 || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) || (parts[0] === 169 && parts[1] === 254) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168) || (parts[0] === 192 && parts[1] === 0 && [0, 2].includes(parts[2])) || (parts[0] === 192 && parts[1] === 88 && parts[2] === 99) || (parts[0] === 198 && [18, 19, 51].includes(parts[1])) || (parts[0] === 203 && parts[1] === 0 && parts[2] === 113) || parts[0] >= 224);
  }
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(normalized)?.[1];
  if (mapped) return isPublicBrowserAddress(mapped);
  // Only global unicast is accepted. This excludes ::, ::1, fc/fd, fe80-febf,
  // multicast, mapped IPv4, documentation (2001:db8), ORCHID, and NAT64.
  return /^[23][0-9a-f]{3}:/.test(normalized) && !/^2001:(?:db8|0{1,3}:)/.test(normalized) && !/^2002:/.test(normalized);
}
export function isPrivateBrowserHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal" || (isIP(host) !== 0 && !isPublicBrowserAddress(host));
}
export function parseBrowserAllowedOrigins(value: string | undefined): string[] {
  return (value ?? "").split(",").map(item => item.trim()).filter(Boolean).slice(0, 16).map(item => {
    const url = new URL(item);
    if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error("Browser origin allowlist must contain exact origins only.");
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isBrowserLoopbackTestEnabled() && isBrowserLoopbackHost(url.hostname))) throw new Error("Browser origin allowlist accepts HTTPS or guarded test loopback only.");
    return url.origin;
  });
}
export function isBrowserLoopbackHost(hostname: string): boolean { return ["127.0.0.1", "::1", "[::1]", "localhost"].includes(hostname.toLowerCase()); }
export type BrowserUrlPolicy = { allowLoopbackForTests?: boolean; allowedOrigins?: readonly string[]; requireAllowlist?: boolean };
export function validateBrowserUrl(raw: string, policy: BrowserUrlPolicy = {}): URL {
  if (typeof raw !== "string" || !raw.trim() || raw !== raw.trim() || /[\r\n\0]/.test(raw) || raw.length > 2048) throw new Error("Browser URL is empty or too long.");
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new Error("Browser URL is invalid."); }
  if (url.username || url.password) throw new Error("Browser URLs must not contain credentials.");
  if (url.hash.length > 512) throw new Error("Browser URL fragment is too long.");
  const loopback = isBrowserLoopbackHost(url.hostname);
  const testEnabled = policy.allowLoopbackForTests ?? isBrowserLoopbackTestEnabled();
  if (loopback) {
    if (!testEnabled || url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase())) throw new Error("Private, loopback, link-local, and metadata destinations are denied.");
  } else {
    if (url.protocol !== "https:") throw new Error("External browser navigation requires HTTPS.");
    if (isIP(url.hostname.replace(/^\[|\]$/g, "")) !== 0 || isPrivateBrowserHostname(url.hostname)) throw new Error("Private, loopback, link-local, and metadata destinations are denied.");
    if (url.port && url.port !== "443") throw new Error("External HTTPS navigation may not use a custom port.");
  }
  const environmentOrigins = process.env.RYZE_BROWSER_ALLOWED_ORIGINS ? parseBrowserAllowedOrigins(process.env.RYZE_BROWSER_ALLOWED_ORIGINS) : undefined;
  const allowlists = [policy.allowedOrigins, environmentOrigins].filter((origins): origins is readonly string[] => Boolean(origins?.length));
  if (policy.requireAllowlist !== false && allowlists.length === 0) throw new Error("An owner-authorized browser origin allowlist is required.");
  for (const origins of [policy.allowedOrigins, environmentOrigins]) {
    if (origins && !origins.includes(url.origin)) throw new Error("Browser destination is not in the owner-authorized origin allowlist.");
  }
  return url;
}
export async function assertPublicBrowserDestination(raw: string, policy: BrowserUrlPolicy = {}, lookupImpl: typeof lookup = lookup): Promise<URL> {
  const url = validateBrowserUrl(raw, policy);
  if (isBrowserLoopbackHost(url.hostname)) return url;
  let addresses: Array<{ address: string }>;
  try { addresses = await lookupImpl(url.hostname, { all: true, verbatim: true }); }
  catch { throw new Error("Browser destination DNS resolution failed; navigation denied."); }
  if (!addresses.length || addresses.length > 32 || addresses.some(item => !isPublicBrowserAddress(item.address))) throw new Error("Browser destination resolves to a private or invalid address; navigation denied.");
  return url;
}
/** Free text cannot prove who supplied it. Reject recognizable credential syntax;
 * owner-private credentials must be entered directly in the visible browser. */
export function containsBrowserCredentialText(text: string): boolean {
  return /\b(?:password|passwd|passphrase|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|auth|signature|secret|authorization)\s*[:=]\s*[^\s,;]+/i.test(text)
    || /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i.test(text)
    || /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/.test(text);
}
/** URLs are stored/returned only in display-safe form; never place raw secrets in memory records. */
export function sanitizeBrowserUrlForDisplay(raw: string): string {
  const url = new URL(raw);
  url.username = "";
  url.password = "";
  for (const key of Array.from(url.searchParams.keys())) {
    if (/^(?:password|passwd|passphrase|api[-_]?key|access[-_]?token|refresh[-_]?token|token|secret|auth|authorization|signature)$/i.test(key)) url.searchParams.delete(key);
  }
  return url.toString().slice(0,2048);
}
export function assertBrowserSafePath(target: string, root: string): string {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  const relative = path.relative(base, resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Browser path escaped its approved Ryze directory.");
  return resolved;
}
export type BrowserActionClassification = { sensitive: boolean; kind: BrowserActionKind; reason: string };
export function classifyBrowserAction(input: { kind: BrowserActionKind; key?: string; control?: { tag?: string; type?: string; form?: boolean } }): BrowserActionClassification {
  if (!BROWSER_ACTION_ACTIONS.includes(input.kind)) throw new Error("Unknown browser action classification.");
  const submitControl = input.control?.tag === "button" && input.control.type === "submit" || input.control?.tag === "input" && ["submit", "image"].includes(input.control.type ?? "") || Boolean(input.control?.form);
  const sensitive = input.kind !== "click" || submitControl || input.key === "Enter" || Boolean(input.key);
  return { sensitive, kind: input.kind, reason: sensitive ? (input.key === "Enter" ? "Enter may submit an external form." : "Externally visible or potentially sensitive browser action requires exact owner confirmation.") : "DOM-local click may be read-only; click controls still require conservative approval." };
}
export function browserActionDigest(input: { ownerId: number; sessionId: string; kind: BrowserActionKind; payload: unknown; origin: string; targetId: string }): string { return browserDigest(input); }
