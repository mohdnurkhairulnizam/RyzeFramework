import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";
import type { ToolRisk } from "./openCodeToolPolicy";
import { inspectOpenCodeProfile } from "./runtimeIdentity";

export const SELF_CAPABILITY_SCAN_VERSION = "wp6-self-capability-v1" as const;

const ALLOWLISTED_ROOTS = [
  "client/src",
  "server",
  "scripts/windows",
  "watchdog",
  "worker",
] as const;

const KNOWN_SERVICE_SURFACES = [
  { id: "dashboard", label: "Ryze dashboard", sourcePath: "server/_core/index.ts", mode: "local-web" as const },
  { id: "watchdog", label: "Independent service watchdog", sourcePath: "watchdog/ryze_watchdog.py", mode: "local-supervisor" as const },
  { id: "freellmapi", label: "FreeLLMAPI sidecar manager", sourcePath: "scripts/windows/Manage-FreeLLMAPI.ps1", mode: "managed-loopback" as const },
] as const;

const KNOWN_CAPABILITY_LIMITATIONS = [
  "No arbitrary shell or computer control.",
  "No arbitrary file or folder access; self-scan reads only allowlisted directory metadata.",
  "No generic HTTP or unrestricted internet access.",
  "No raw credential, provider-key, database, Telegram-session, or .env content is read or returned.",
  "No files are written, edited, deleted, moved, installed, or activated by this scan.",
  "A registered Ryze tool is not proof that its provider is healthy or that its action is currently approved.",
  "Browser Use tool names originate from the generated OpenCode MCP profile; live connected status comes from OpenCode's active MCP registry and still does not prove a browser action succeeded.",
] as const;

const SENSITIVE_NAME = /^(?:\.env(?:\..*)?|.*\.(?:db|sqlite|sqlite3|key|pem|p12|pfx)|.*(?:secret|credential|provider[-_]?key|telegram[-_]?session).*)$/i;
const MAX_SCAN_DEPTH = 2;
const MAX_ENTRIES_PER_DIRECTORY = 200;
const MAX_TOTAL_ENTRIES = 1_000;
const BROWSER_USE_TOOLS: SafeToolDefinition[] = [
  { name: "browser_use_browser_exec", description: "Execute Python browser automation through Browser Use's native MCP server.", risk: "L4_CRITICAL" },
  { name: "browser_use_browser_screenshot", description: "Capture a screenshot from Browser Use's native browser session.", risk: "L3_ADMINISTRATIVE" },
  { name: "browser_use_browser_login", description: "Manage a Browser Use cloud browser login session.", risk: "L4_CRITICAL" },
  { name: "browser_use_browser_feedback", description: "Send browser feedback to Browser Use's native MCP service.", risk: "L3_ADMINISTRATIVE" },
];

type SafeToolDefinition = { name: string; description: string; risk: ToolRisk };

type DirectorySummary = {
  path: string;
  present: boolean;
  files: number;
  directories: number;
  skippedSensitiveEntries: number;
  truncated: boolean;
};

export type SelfCapabilityScanReport = {
  scanVersion: typeof SELF_CAPABILITY_SCAN_VERSION;
  scannedAt: string;
  readOnly: true;
  root: "ryze-app";
  tools: Array<{ name: string; description: string; risk: ToolRisk; state: "registered" | "configured_unverified" | "connected" | "pending" | "needs_auth" | "unavailable" }>;
  serviceSurfaces: Array<(typeof KNOWN_SERVICE_SURFACES)[number] & { state: "present" | "missing" }>;
  structure: DirectorySummary[];
  limitations: readonly string[];
  health: "not_checked";
  notes: readonly string[];
};

export type SelfCapabilityScanDependencies = {
  listTools?: () => Array<SafeToolDefinition & { state?: "registered" | "configured_unverified" | "connected" | "pending" | "needs_auth" | "unavailable" }>;
  now?: () => string;
};

function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME.test(name);
}

function summarizeDirectory(rootDir: string, relativePath: string): DirectorySummary {
  const absolutePath = path.resolve(rootDir, relativePath);
  const summary: DirectorySummary = {
    path: relativePath.replaceAll(path.sep, "/"),
    present: false,
    files: 0,
    directories: 0,
    skippedSensitiveEntries: 0,
    truncated: false,
  };

  const visit = (currentPath: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(currentPath, { withFileTypes: true }).slice(0, MAX_ENTRIES_PER_DIRECTORY);
    } catch {
      return;
    }
    if (entries.length === MAX_ENTRIES_PER_DIRECTORY) summary.truncated = true;
    for (const entry of entries) {
      if (isSensitiveName(entry.name)) {
        summary.skippedSensitiveEntries += 1;
        continue;
      }
      const childPath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        summary.directories += 1;
        if (depth < MAX_SCAN_DEPTH && summary.files + summary.directories < MAX_TOTAL_ENTRIES) visit(childPath, depth + 1);
      } else if (entry.isFile()) {
        summary.files += 1;
      }
      if (summary.files + summary.directories >= MAX_TOTAL_ENTRIES) {
        summary.truncated = true;
        return;
      }
    }
  };

  try {
    if (!statSync(absolutePath).isDirectory()) return summary;
    summary.present = true;
    visit(absolutePath, 0);
  } catch {
    return summary;
  }
  return summary;
}

function defaultToolList(rootDir: string): Array<SafeToolDefinition & { state: "registered" | "configured_unverified" }> {
  const ryzeTools = createOpenCodeLiveToolRegistry().list().map(tool => ({ name: tool.name, description: tool.description, risk: tool.risk, state: "registered" as const }));
  const configured = inspectOpenCodeProfile(rootDir).openCodeExposedTools;
  const browserTools = configured.includes("browser_use_browser_exec")
    ? BROWSER_USE_TOOLS.map(tool => ({ ...tool, state: "configured_unverified" as const }))
    : [];
  return [...ryzeTools, ...browserTools];
}

/**
 * Build a bounded self-report from the installed Ryze application root.
 * This function reads only allowlisted directory metadata, registered Ryze tool
 * definitions, and generated external MCP profile declarations. It never reads file contents, secrets, databases, or sessions,
 * and it performs no write or activation operation.
 */
export function scanSelfCapabilities(rootDir = process.cwd(), dependencies: SelfCapabilityScanDependencies = {}): SelfCapabilityScanReport {
  const tools = (dependencies.listTools ?? (() => defaultToolList(rootDir)))()
    .slice(0, 100)
    .map(tool => ({ name: tool.name, description: tool.description, risk: tool.risk, state: tool.state ?? "registered" as const }));
  const serviceSurfaces = KNOWN_SERVICE_SURFACES.map(surface => ({
    ...surface,
    state: statSync(path.resolve(rootDir, surface.sourcePath), { throwIfNoEntry: false })?.isFile() ? "present" as const : "missing" as const,
  }));
  return {
    scanVersion: SELF_CAPABILITY_SCAN_VERSION,
    scannedAt: dependencies.now?.() ?? new Date().toISOString(),
    readOnly: true,
    root: "ryze-app",
    tools,
    serviceSurfaces,
    structure: ALLOWLISTED_ROOTS.map(relativePath => summarizeDirectory(rootDir, relativePath)),
    limitations: KNOWN_CAPABILITY_LIMITATIONS,
    health: "not_checked",
    notes: [
      "This is an inventory scan, not a general filesystem browser.",
      "Health checks and owner-specific data are reported by their existing bounded services, not inferred from folder presence.",
    ],
  };
}
