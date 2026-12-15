import os from "node:os";
import path from "node:path";
import { RUNTIME_CONFIG_SCHEMA_VERSION } from "../runtimeConfig";

const localDataDir = path.resolve(
  process.env.RYZE_DATA_DIR ||
    path.join(process.env.LOCALAPPDATA || os.homedir(), "RyzeFramework"),
);
const localMode = process.env.RYZE_LOCAL_MODE === "true";
const rawMemPalaceMode = process.env.RYZE_MEMPALACE_MODE?.trim() || "disabled";
if (rawMemPalaceMode !== "disabled" && rawMemPalaceMode !== "projection-only") {
  throw new Error("RYZE_MEMPALACE_MODE must be 'disabled' or 'projection-only'.");
}
const rawMemPalaceReplayLimit = process.env.RYZE_MEMPALACE_MAX_REPLAY_ITEMS?.trim();
const memPalaceReplayLimit = rawMemPalaceReplayLimit ? Number(rawMemPalaceReplayLimit) : 1;
if (!Number.isInteger(memPalaceReplayLimit) || memPalaceReplayLimit < 1 || memPalaceReplayLimit > 100) {
  throw new Error("RYZE_MEMPALACE_MAX_REPLAY_ITEMS must be an integer from 1 to 100.");
}

function getFreeLlmApiBaseUrl() {
  if (!localMode) return "";
  const raw = process.env.RYZE_FREELLMAPI_BASE_URL?.trim();
  if (!raw) return "";
  let url: URL;
  try { url = new URL(raw); }
  catch { throw new Error("RYZE_FREELLMAPI_BASE_URL must be a valid HTTPS URL (or an HTTP loopback URL). Set the gateway URL in Ryze Settings."); }
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname.toLowerCase());
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))) {
    throw new Error("FreeLLMAPI must use HTTPS unless it is on this computer's loopback address; URL credentials, query strings, and fragments are not allowed.");
  }
  return url.toString().replace(/\/+$/, "");
}

export const ENV = {
  runtimeConfigSchema: process.env.RYZE_RUNTIME_CONFIG_SCHEMA || RUNTIME_CONFIG_SCHEMA_VERSION,
  appId: process.env.VITE_APP_ID ?? "ryze-local",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databasePath: path.resolve(process.env.RYZE_DATABASE_PATH || path.join(localDataDir, "data", "ryze.sqlite")),
  storageDir: path.resolve(process.env.RYZE_STORAGE_DIR || path.join(localDataDir, "files")),
  localDataDir,
  localMode,
  localOwnerOpenId: process.env.RYZE_LOCAL_OWNER_OPEN_ID ?? "ryze-local-owner",
  localOwnerName: process.env.RYZE_LOCAL_OWNER_NAME ?? "Local Owner",
  localOwnerPasswordSalt: process.env.RYZE_LOCAL_PASSWORD_SALT ?? "",
  localOwnerPasswordHash: process.env.RYZE_LOCAL_PASSWORD_HASH ?? "",
  freeLlmApiBaseUrl: getFreeLlmApiBaseUrl(),
  freeLlmApiKey: localMode ? process.env.RYZE_FREELLMAPI_API_KEY ?? "" : "",
  freeLlmApiModel: localMode ? process.env.RYZE_FREELLMAPI_MODEL?.trim() || "auto" : "",
  openCodeBaseUrl: localMode ? process.env.RYZE_OPENCODE_BASE_URL ?? "http://127.0.0.1:4096" : "",
  openCodeServerUsername: localMode ? process.env.RYZE_OPENCODE_SERVER_USERNAME ?? "opencode" : "",
  openCodeServerPassword: localMode ? process.env.RYZE_OPENCODE_SERVER_PASSWORD ?? "" : "",
  openCodeToolsEnabled: localMode && process.env.RYZE_OPENCODE_TOOLS_ENABLED !== "false",
  governedSourceRepositoryRoot: process.env.RYZE_GOVERNED_SOURCE_REPOSITORY_ROOT?.trim() ?? "",
  governedSourceCommit: process.env.RYZE_GOVERNED_SOURCE_COMMIT?.trim() ?? "",
  governedSourceTree: process.env.RYZE_GOVERNED_SOURCE_TREE?.trim() ?? "",
  databaseUrl: localMode ? "" : process.env.DATABASE_URL ?? "",
  oAuthServerUrl: localMode ? "" : process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? process.env.RYZE_LOCAL_OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: localMode ? "" : process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: localMode ? "" : process.env.BUILT_IN_FORGE_API_KEY ?? "",
  // Local mode remains worker-disabled unless a caller explicitly presents this private token.
  workerToken: process.env.RYZE_WORKER_TOKEN ?? "",
  workerOwnerOpenId: process.env.RYZE_WORKER_OWNER_OPEN_ID ?? process.env.OWNER_OPEN_ID ?? process.env.RYZE_LOCAL_OWNER_OPEN_ID ?? "",
  memPalaceMode: rawMemPalaceMode as "disabled" | "projection-only",
  memPalaceCommand: process.env.RYZE_MEMPALACE_COMMAND?.trim() ?? "",
  memPalaceArgs: process.env.RYZE_MEMPALACE_ARGS?.trim() || "[]",
  memPalaceWorkingDirectory: process.env.RYZE_MEMPALACE_WORKING_DIRECTORY?.trim() ?? "",
  memPalaceProviderRevision: process.env.RYZE_MEMPALACE_PROVIDER_REVISION?.trim() ?? "",
  memPalaceNamespace: process.env.RYZE_MEMPALACE_NAMESPACE?.trim() ?? "",
  memPalaceBranch: process.env.RYZE_MEMPALACE_BRANCH?.trim() ?? "",
  memPalaceSearchDerived: process.env.RYZE_MEMPALACE_SEARCH_DERIVED === "true",
  memPalaceManifestPath: process.env.RYZE_MEMPALACE_MANIFEST_PATH?.trim() ?? "",
  memPalaceApprovalPath: process.env.RYZE_MEMPALACE_APPROVAL_PATH?.trim() ?? "",
  memPalaceMaxReplayItems: memPalaceReplayLimit,
};
