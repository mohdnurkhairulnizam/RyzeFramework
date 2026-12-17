import path from "node:path";
import { browserExecutableCandidates, discoverBrowserBinary } from "./governedBrowserLauncher";
import { isBrowserLoopbackTestEnabled } from "./governedBrowserPolicy";

/**
 * Owner-facing browser configuration doctor.
 *
 * Produces a bounded, structured report explaining why the governed browser is
 * or is not ready on this machine (origin allowlist syntax, executable
 * discovery, profile root). It performs no network access, opens no browser,
 * never echoes raw environment values that could contain secrets, and never
 * throws. It is advisory: navigation still fails closed through the runtime
 * policy regardless of what this report says.
 */

export const BROWSER_DOCTOR_VERSION = "ryze-browser-doctor-v1" as const;
export const BROWSER_DOCTOR_MAX_ORIGINS = 16;

export type BrowserOriginIssue = { index: number; code: "invalid_url" | "not_exact_origin" | "not_https" | "wildcard" | "duplicate" | "too_many" };
export type BrowserConfigurationReport = {
  version: typeof BROWSER_DOCTOR_VERSION;
  platform: NodeJS.Platform;
  status: "ready" | "needs_setup" | "invalid_configuration";
  originAllowlist: { configured: boolean; valid: string[]; issues: BrowserOriginIssue[] };
  executable: { found: boolean; source: "RYZE_BROWSER_BINARY" | "standard_location" | "missing"; configuredOverrideAbsolute: boolean | null; candidatesChecked: number };
  profileRoot: string;
  flags: { loopbackTestEnabled: boolean; binaryOverridePresent: boolean };
  guidance: string[];
};

function inspectOriginEntry(raw: string): BrowserOriginIssue["code"] | string {
  let url: URL;
  try { url = new URL(raw); } catch { return "invalid_url"; }
  if (url.hostname.includes("*")) return "wildcard";
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return "not_exact_origin";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isBrowserLoopbackTestEnabled())) return "not_https";
  if (url.protocol === "http:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname.toLowerCase())) return "not_https";
  return url.origin;
}

export async function inspectBrowserConfiguration(
  env: NodeJS.ProcessEnv = process.env,
  options: { platform?: NodeJS.Platform; dataRoot?: string; evidence?: { executableFound?: boolean | null; realSessionTested?: boolean } } = {},
): Promise<BrowserConfigurationReport> {
  const platform = options.platform ?? process.platform;
  const guidance: string[] = [];
  const issues: BrowserOriginIssue[] = [];
  const valid: string[] = [];
  const rawValue = env.RYZE_BROWSER_ALLOWED_ORIGINS ?? "";
  const entries = rawValue.split(",").map(item => item.trim()).filter(Boolean);
  if (!entries.length) guidance.push("Set RYZE_BROWSER_ALLOWED_ORIGINS to the exact HTTPS origins you intend to test, for example https://example.com (comma-separated, no paths, no wildcards).");
  entries.forEach((entry, index) => {
    if (index >= BROWSER_DOCTOR_MAX_ORIGINS) { issues.push({ index, code: "too_many" }); return; }
    const result = inspectOriginEntry(entry);
    if (result === "invalid_url" || result === "not_exact_origin" || result === "not_https" || result === "wildcard") { issues.push({ index, code: result }); return; }
    if (valid.includes(result)) { issues.push({ index, code: "duplicate" }); return; }
    valid.push(result);
  });
  if (issues.some(issue => issue.code !== "duplicate")) guidance.push("Remove or correct every origin listed in issues; navigation to non-allowlisted origins is denied even when other entries are valid.");
  if (valid.length && !issues.length) guidance.push("Origin allowlist syntax is valid. Open a session and navigate only to these origins; robots/ToS permission is the owner's responsibility.");

  const override = env.RYZE_BROWSER_BINARY;
  const configuredOverrideAbsolute = override ? (platform === "win32" ? path.win32.isAbsolute(override) : path.isAbsolute(override)) : null;
  if (override && !configuredOverrideAbsolute) guidance.push("RYZE_BROWSER_BINARY must be an absolute path to Edge or Chrome; relative paths are ignored.");
  const candidatesChecked = browserExecutableCandidates({ platform, environment: env }).length;
  let found = false;
  try { found = Boolean(await discoverBrowserBinary({ platform, environment: env })); } catch { found = false; }
  const source = !found ? "missing" : override && configuredOverrideAbsolute ? "RYZE_BROWSER_BINARY" : "standard_location";
  if (!found) guidance.push(platform === "win32" ? "Install Microsoft Edge or Google Chrome, or set RYZE_BROWSER_BINARY to the absolute msedge.exe/chrome.exe path." : "Install Chromium, Chromium browser or Google Chrome, or set RYZE_BROWSER_BINARY to the absolute executable path.");
  if (options.evidence?.realSessionTested) guidance.push("A real CDP session has been opened on this process; run ryze_browser_status for live session state.");

  const invalid = issues.some(issue => issue.code !== "duplicate");
  const status: BrowserConfigurationReport["status"] = invalid ? "invalid_configuration" : valid.length && found ? "ready" : "needs_setup";
  return {
    version: BROWSER_DOCTOR_VERSION, platform, status,
    originAllowlist: { configured: entries.length > 0, valid, issues },
    executable: { found, source, configuredOverrideAbsolute, candidatesChecked },
    profileRoot: options.dataRoot ?? path.resolve(env.LOCALAPPDATA || env.USERPROFILE || env.HOME || ".", "RyzeFramework", "browser"),
    flags: { loopbackTestEnabled: isBrowserLoopbackTestEnabled(), binaryOverridePresent: Boolean(override) },
    guidance: guidance.slice(0, 8),
  };
}

export function formatBrowserConfigurationReport(report: BrowserConfigurationReport): string {
  const lines = [
    `Browser doctor (${report.version}): ${report.status}`,
    `Platform: ${report.platform}; executable: ${report.executable.found ? `found (${report.executable.source})` : "missing"}; allowlisted origins: ${report.originAllowlist.valid.length}`,
  ];
  if (report.originAllowlist.issues.length) lines.push(`Origin issues: ${report.originAllowlist.issues.map(issue => `#${issue.index}:${issue.code}`).join(", ")}`);
  for (const line of report.guidance.slice(0, 4)) lines.push(`- ${line}`);
  return lines.join("\n").slice(0, 3500);
}
