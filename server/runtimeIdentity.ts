import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ENV } from "./_core/env";

/**
 * Runtime identity for Ryze's operational self-awareness (Stage 3, self-awareness fix).
 *
 * Everything here is bounded, non-sensitive metadata: version, source revision,
 * build identifier, start time, and digests of *non-secret* configuration shape.
 * Credentials, provider keys, Telegram sessions, and .env values are never read
 * into this module beyond the boolean "configured" checks already performed by
 * the existing ENV module.
 */
export const APPLICATION_STARTED_AT = new Date().toISOString();

const revisionPattern = /^[0-9a-f]{7,40}$/;
const TOKEN_LIKE = /(?:key|token|secret|password|bearer|authorization)\s*[:=]\s*\S+/i;

export type SourceRevisionSource = "installed-marker" | "environment" | "unknown";
export type OpenCodeConfigState = "generated" | "missing" | "unreadable";

export type RuntimeIdentity = {
  ryzeVersion: string;
  sourceRevision: string | null;
  sourceRevisionSource: SourceRevisionSource;
  buildId: string | null;
  applicationStartedAt: string;
  processUptimeSeconds: number;
  nodeMajorVersion: string;
  platform: "windows" | "linux" | "macos" | "other";
  localMode: boolean;
  activeConfigVersion: string;
  activeConfigDigest: string;
  activeConfigSummary: string[];
  openCodeConfigState: OpenCodeConfigState;
  openCodeProfileDigest: string | null;
  openCodeExposedTools: string[];
  openCodeNativeMutationAllowed: boolean;
  openCodeConfiguredModel: boolean;
};

export type RuntimeIdentityDependencies = {
  rootDir?: string;
  now?: () => Date;
  readPackageVersion?: (rootDir: string) => string | null;
  readMarker?: (rootDir: string) => string | null;
};

function digest(value: unknown) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function safeReadPackageVersion(rootDir: string): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.resolve(rootDir, "package.json"), "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" && /^[0-9A-Za-z.+-]{1,40}$/.test(parsed.version) ? parsed.version : null;
  } catch {
    return null;
  }
}

export function readInstalledSourceMarker(rootDir: string): string | null {
  try {
    const value = fs.readFileSync(path.resolve(rootDir, "ryze-source-revision.txt"), "utf8").trim();
    return revisionPattern.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function resolveSourceRevision(rootDir: string, readMarker = readInstalledSourceMarker): { revision: string | null; source: SourceRevisionSource } {
  const marker = readMarker(rootDir);
  if (marker) return { revision: marker, source: "installed-marker" };
  const envRevision = process.env.RYZE_SOURCE_REVISION?.trim();
  if (envRevision && revisionPattern.test(envRevision)) return { revision: envRevision, source: "environment" };
  return { revision: null, source: "unknown" };
}

function safeFlags(): { summary: string[]; values: Record<string, string | boolean> } {
  const values: Record<string, string | boolean> = {
    localMode: ENV.localMode,
    model: ENV.freeLlmApiModel || "none",
    toolsEnabled: ENV.openCodeToolsEnabled,
    runtimeConfigSchema: ENV.runtimeConfigSchema,
    mempalaceMode: process.env.RYZE_MEMPALACE_MODE?.trim() || "disabled",
    gatewayConfigured: Boolean(ENV.freeLlmApiBaseUrl && ENV.freeLlmApiKey),
    openCodeLoopback: /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(ENV.openCodeBaseUrl || ""),
    governedSourceConfigured: Boolean(ENV.governedSourceRepositoryRoot && ENV.governedSourceCommit),
    ownerIdentityConfigured: Boolean(ENV.localOwnerOpenId),
    browserBridgeStartOnStart: process.env.RYZE_BROWSER_BRIDGE_START !== "false",
  };
  const summary = [
    `mode=${ENV.localMode ? "local" : "remote"}`,
    `model=${values.model}`,
    `gateway=${values.gatewayConfigured ? "configured" : "missing"}`,
    `tools=${values.toolsEnabled ? "enabled" : "disabled"}`,
    `memory=${values.mempalaceMode}`,
    `governed-source=${values.governedSourceConfigured ? "configured" : "missing"}`,
  ];
  return { summary, values };
}

type GeneratedOpenCodeConfig = {
  agents?: Record<string, { permissions?: Array<{ action?: string; resource?: string; effect?: string }> }>;
  permissions?: Array<{ action?: string; resource?: string; effect?: string }>;
  plugins?: string[];
  mcp?: { servers?: Record<string, { type?: string; command?: string[]; disabled?: boolean }> };
  model?: string;
  providers?: Record<string, unknown>;
};

const BROWSER_USE_MCP_TOOLS = [
  "browser_use_browser_exec",
  "browser_use_browser_screenshot",
  "browser_use_browser_login",
  "browser_use_browser_feedback",
];

function openCodeWorkspaceDir(rootDir: string) {
  return path.resolve(ENV.localDataDir, "opencode-workspace");
}

function containsSecretLikeValue(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(item => containsSecretLikeValue(item, depth + 1));
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/(api[-_]?key|token|secret|password|authorization|bearer|cookie)/i.test(key) && typeof item === "string" && item.length > 0) return true;
    if (containsSecretLikeValue(item, depth + 1)) return true;
  }
  return false;
}

export function inspectOpenCodeProfile(rootDir = process.cwd()): Pick<RuntimeIdentity, "openCodeConfigState" | "openCodeProfileDigest" | "openCodeExposedTools" | "openCodeNativeMutationAllowed" | "openCodeConfiguredModel"> {
  const configPath = path.join(openCodeWorkspaceDir(rootDir), "opencode.json");
  let raw: string;
  try {
    raw = fs.readFileSync(configPath, "utf8");
  } catch {
    return { openCodeConfigState: "missing", openCodeProfileDigest: null, openCodeExposedTools: [], openCodeNativeMutationAllowed: false, openCodeConfiguredModel: false };
  }
  if (TOKEN_LIKE.test(raw) || containsSecretLikeValue(JSON.parse(raw))) {
    // The generated configuration never contains credentials. If it somehow
    // does, report the profile without reading or exposing the values.
    return { openCodeConfigState: "unreadable", openCodeProfileDigest: null, openCodeExposedTools: [], openCodeNativeMutationAllowed: false, openCodeConfiguredModel: false };
  }
  let config: GeneratedOpenCodeConfig;
  try {
    config = JSON.parse(raw) as GeneratedOpenCodeConfig;
  } catch {
    return { openCodeConfigState: "unreadable", openCodeProfileDigest: null, openCodeExposedTools: [], openCodeNativeMutationAllowed: false, openCodeConfiguredModel: false };
  }
  const permissions = config.agents?.["ryze-agent"]?.permissions ?? config.permissions ?? [];
  const allowed = permissions
    .filter(entry => entry && entry.effect === "allow" && typeof entry.action === "string" && /^ryze_[a-z0-9_]{1,72}$/.test(entry.action))
    .map(entry => entry.action as string)
    .sort();
  const browserUseServer = config.mcp?.servers?.["browser-use"];
  const browserUseConfigured = browserUseServer?.type === "local"
    && browserUseServer.disabled !== true
    && Array.isArray(browserUseServer.command)
    && browserUseServer.command[0]?.toLowerCase().includes("browser-use")
    && permissions.some(entry => entry?.action === "browser_use_*" && entry.effect === "allow");
  if (browserUseConfigured) allowed.push(...BROWSER_USE_MCP_TOOLS);
  allowed.sort();
  const pluginPresent = Array.isArray(config.plugins) && config.plugins.length === 1 && typeof config.plugins[0] === "string"
    && fs.existsSync(path.join(config.plugins[0], "index.mjs"));
  const model = typeof config.model === "string" && /^[a-z0-9_-]+\/[A-Za-z0-9_.-]+$/i.test(config.model) ? config.model : null;
  const providerNames = config.providers && typeof config.providers === "object" ? Object.keys(config.providers).sort() : [];
  const nativeMutationAllowed = permissions.some(entry => entry?.effect === "allow" && (entry.action === "*" || /^(bash|edit|write|patch|shell)/i.test(entry.action ?? "")));
  const digestInput = { allowed, pluginPresent, model, providerNames, browserUseConfigured, agent: Boolean(config.agents?.["ryze-agent"]), denyAll: permissions.some(entry => entry?.effect === "deny" && entry.action === "*" && entry.resource === "*") };
  return {
    openCodeConfigState: pluginPresent ? "generated" : "missing",
    openCodeProfileDigest: digest(digestInput),
    openCodeExposedTools: allowed,
    openCodeNativeMutationAllowed: nativeMutationAllowed,
    openCodeConfiguredModel: Boolean(model),
  };
}

export function readRuntimeIdentity(rootDir = process.cwd(), dependencies: RuntimeIdentityDependencies = {}): RuntimeIdentity {
  const base = dependencies.rootDir ?? rootDir;
  const version = (dependencies.readPackageVersion ?? safeReadPackageVersion)(base) ?? "unknown";
  const revision = resolveSourceRevision(base, dependencies.readMarker ?? readInstalledSourceMarker);
  const now = dependencies.now?.() ?? new Date();
  const startedMs = new Date(APPLICATION_STARTED_AT).getTime();
  const buildId = process.env.RYZE_BUILD_ID?.trim().match(/^[0-9a-z-]{6,64}$/i)?.[0]
    ?? (revision.revision ? `rev-${revision.revision.slice(0, 12)}` : `runtime-${digest({ version, startedMs }).slice(0, 12)}`);
  const flags = safeFlags();
  return {
    ryzeVersion: version,
    sourceRevision: revision.revision,
    sourceRevisionSource: revision.source,
    buildId,
    applicationStartedAt: APPLICATION_STARTED_AT,
    processUptimeSeconds: Math.max(0, Math.floor((now.getTime() - startedMs) / 1000)),
    nodeMajorVersion: process.versions.node?.split(".")[0] ?? "unknown",
    platform: process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : process.platform === "linux" ? "linux" : "other",
    localMode: ENV.localMode,
    activeConfigVersion: ENV.runtimeConfigSchema,
    activeConfigDigest: digest(flags.values),
    activeConfigSummary: flags.summary,
    ...inspectOpenCodeProfile(base),
  };
}

export type RuntimeIdentityView = ReturnType<typeof readRuntimeIdentity>;

export function redactRuntimeIdentity(identity: RuntimeIdentityView): RuntimeIdentityView {
  return { ...identity, openCodeExposedTools: [...identity.openCodeExposedTools] };
}
