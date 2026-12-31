import { describeGovernedAccountCapabilities } from "./governedAccountServices";
import { describeGovernedDesktopCapabilities } from "./governedDesktopTools";
import { desc, eq } from "drizzle-orm";
import { getDb, getSelfModificationApprovalCodeHash, getTelegramControl, getWorkerForUser, listActiveSkillGuidance, listSkillRegistryRevisions } from "./db";
import { ryzeSelfModificationProposals } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { getBrowserUseMcpStatus, getIntegrationStatus, type BrowserUseMcpStatus, type IntegrationStatus } from "./openCode";
import { getMemoryProviderRuntimeHealth } from "./memoryProviderRuntime";
import { readWatchdogActivity, type WatchdogActivityView } from "./watchdogActivity";
import { createOpenCodeLiveToolRegistry } from "./openCodeLiveTools";
import { listCatalogAdapterProposals } from "./catalogAdapterPersistence";
import { readRuntimeIdentity, type RuntimeIdentity } from "./runtimeIdentity";
import { describeExecutableSkillCapabilities } from "./governedExecutableSkills";
import { describeOwnerDirectMode } from "./ownerDirectMode";
import { inspectSandboxBoundary } from "./sandboxBoundary";
import { configuredExternalConsultationProfile } from "./governedExternalConsultationRuntime";
import { describeModelProvider, getSelectedModelProviderHealth, modelProviderSettingsFromEnvironment, type ModelProviderHealth, type ModelProviderProfile } from "./modelProvider";

/**
 * Runtime capability inventory (Stage 3 self-awareness).
 *
 * The inventory inspects *actual* runtime registries and bounded health
 * interfaces. It deliberately does not collapse everything into "available":
 * each capability carries the states it was actually observed in, and the
 * owner-facing disposition is derived from those states.
 */
export const CAPABILITY_INVENTORY_VERSION = "capability-inventory-v2" as const;
const UNCONTAINED_DETAIL = "UNCONTAINED HOST MODE — no filesystem, network, or descendant-process isolation is claimed. Workspace declarations and endpoint probes are not OS containment.";

export const CAPABILITY_STATES = [
  "present_in_source", "installed", "registered", "loaded", "enabled", "configured",
  "connected", "authorized", "healthy", "tested", "needs_setup", "pending_approval",
  "degraded", "unavailable", "unknown",
] as const;
export type CapabilityState = (typeof CAPABILITY_STATES)[number];

export const CAPABILITY_DISPOSITIONS = ["available_now", "available_after_setup", "pending_approval", "unavailable", "unknown"] as const;
export type CapabilityDisposition = (typeof CAPABILITY_DISPOSITIONS)[number];

export type CapabilityCategory = "core_ai" | "opencode_tool" | "skill" | "adapter" | "browser_desktop" | "communication" | "service" | "governed_execution" | "accounts";

export type CapabilityEntry = {
  id: string;
  label: string;
  category: CapabilityCategory;
  description: string;
  states: CapabilityState[];
  disposition: CapabilityDisposition;
  requiresOwnerAction: boolean;
  detail: string;
};

export type CapabilityInventory = {
  version: typeof CAPABILITY_INVENTORY_VERSION;
  generatedAt: string;
  identity: RuntimeIdentity;
  entries: CapabilityEntry[];
  limitations: string[];
  probeErrors: string[];
};

export type SkillSummary = { skillId: string; status: string; tier: string; validationStatus: string; activeDeclarative: boolean; permissions: string[] };
export type AdapterSummary = { providerKey: string; status: string; active: boolean };
export type PendingProposalSummary = { pendingApproval: number; ownerApproved: number; awaitingProposal: number; failed: number };
export type TelegramSummary = { adminConfigured: boolean; workerState: "online" | "stale" | "paused" | "offline" | "missing"; accountConfigured: boolean };
export type WatchdogReader = () => WatchdogActivityView;

export type CapabilityInventoryDependencies = {
  rootDir?: string;
  now?: () => string;
  identity?: () => RuntimeIdentity;
  listTools?: () => Array<{ name: string; description: string; risk: string }>;
  integrationStatus?: () => Promise<IntegrationStatus>;
  browserUseMcpStatus?: () => Promise<BrowserUseMcpStatus>;
  watchdogActivity?: WatchdogReader;
  memoryHealth?: () => Promise<Record<string, unknown>>;
  plannerProvider?: () => Promise<{ profile: ModelProviderProfile; health: ModelProviderHealth }>;
  skills?: () => Promise<SkillSummary[]>;
  adapters?: () => Promise<AdapterSummary[]>;
  proposals?: () => Promise<PendingProposalSummary>;
  telegram?: () => Promise<TelegramSummary>;
  masterCodeConfigured?: () => Promise<boolean>;
  wakeLoopRunning?: () => boolean;
  timerRunnerHealth?: () => Promise<boolean>;
  nowMs?: () => number;
};

const WORKER_STALE_MS = 90_000;

function isFresh(date: Date | null | undefined, nowMs: number, maxAgeMs = WORKER_STALE_MS) {
  return Boolean(date && Number.isFinite(date.getTime()) && nowMs - date.getTime() <= maxAgeMs);
}

export function deriveDisposition(states: readonly CapabilityState[]): CapabilityDisposition {
  if (!states.length || (states.length === 1 && states[0] === "unknown")) return "unknown";
  if (states.includes("unavailable") && !states.includes("needs_setup") && !states.includes("pending_approval")) return "unavailable";
  if (states.includes("pending_approval")) return "pending_approval";
  if (states.includes("needs_setup") || states.includes("degraded")) return "available_after_setup";
  if (states.includes("unknown") && !states.some(state => ["loaded", "enabled", "connected", "authorized", "healthy", "tested"].includes(state))) return "unknown";
  if (states.includes("unavailable")) return "available_after_setup";
  return "available_now";
}

function uniqueStates(states: CapabilityState[]): CapabilityState[] {
  return Array.from(new Set(states));
}

export function makeEntry(input: Omit<CapabilityEntry, "states" | "disposition" | "requiresOwnerAction"> & { states: CapabilityState[]; requiresOwnerAction?: boolean }): CapabilityEntry {
  const states = uniqueStates(input.states);
  const disposition = deriveDisposition(states);
  return {
    ...input,
    description: input.description.slice(0, 300),
    detail: input.detail.slice(0, 300),
    states,
    disposition,
    requiresOwnerAction: input.requiresOwnerAction ?? (disposition === "available_after_setup" || disposition === "pending_approval"),
  };
}

// ---------- default (database-backed) dependencies ----------

async function defaultSkills(userId: number): Promise<SkillSummary[]> {
  const [revisions, guidance] = await Promise.all([listSkillRegistryRevisions(userId), listActiveSkillGuidance(userId)]);
  const activeKeys = new Set(guidance.map(item => `${item.skillId}:${item.contentHash}`));
  return (revisions as Array<{ skillId: string; status: string; tier: string; validationStatus: string; contentHash: string; permissions: string | string[] }>).slice(0, 50).map(row => ({
    skillId: row.skillId,
    status: row.status,
    tier: row.tier,
    validationStatus: row.validationStatus,
    activeDeclarative: activeKeys.has(`${row.skillId}:${row.contentHash}`),
    permissions: Array.isArray(row.permissions) ? row.permissions.slice(0, 8) : safeJsonArray(row.permissions),
  }));
}

function safeJsonArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

async function defaultAdapters(userId: number): Promise<AdapterSummary[]> {
  const rows = await listCatalogAdapterProposals(userId);
  return rows.filter(row => row.boundary.providerKey !== "ryze-browser-bridge").slice(0, 30).map(row => ({ providerKey: row.boundary.providerKey, status: row.status, active: row.status === "active" }));
}

async function defaultProposals(userId: number): Promise<PendingProposalSummary> {
  const db = await getDb();
  const rows = await db.select({ status: ryzeSelfModificationProposals.status }).from(ryzeSelfModificationProposals)
    .where(eq(ryzeSelfModificationProposals.userId, userId)).orderBy(desc(ryzeSelfModificationProposals.updatedAt)).limit(200);
  const count = (values: string[]) => rows.filter(row => values.includes(row.status)).length;
  return {
    pendingApproval: count(["tested", "proposal_ready", "isolated"]),
    ownerApproved: count(["owner_approved", "checkpointed", "promoted", "executed"]),
    awaitingProposal: count(["requested", "capability_gap_confirmed"]),
    failed: count(["failed", "test_failed", "promotion_failed", "execution_failed", "delivery_failed", "blocked"]),
  };
}

async function defaultTelegram(userId: number, nowMs: () => number): Promise<TelegramSummary> {
  const control = await getTelegramControl(userId);
  const worker = await getWorkerForUser(userId, "primary");
  let workerState: TelegramSummary["workerState"] = "missing";
  if (worker) {
    if (worker.status === "paused") workerState = "paused";
    else if (worker.status === "online" && isFresh(worker.lastHeartbeatAt, nowMs())) workerState = "online";
    else if (worker.status === "online") workerState = "stale";
    else workerState = "offline";
  }
  return {
    adminConfigured: Boolean(control.access?.adminTelegramUserId || control.access?.adminTelegramUsername),
    workerState,
    accountConfigured: Boolean(control.account && control.account.status !== "removed"),
  };
}

async function defaultMasterCodeConfigured(userId: number): Promise<boolean> {
  return Boolean(await getSelfModificationApprovalCodeHash(userId));
}

async function defaultTimerRunnerHealth(): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 800);
  try {
    const response = await fetch("http://127.0.0.1:3778/api/timers/v1/health", { redirect: "error", signal: controller.signal, headers: { Accept: "application/json" } });
    if (!response.ok) return false;
    const body = await response.text();
    if (body.length > 256) return false;
    const health: unknown = JSON.parse(body);
    return Boolean(health && typeof health === "object" && (health as { service?: unknown }).service === "ryze_timer_runner" && (health as { status?: unknown }).status === "healthy");
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function defaultPlannerProvider() {
  const profile = describeModelProvider(modelProviderSettingsFromEnvironment());
  const health = await getSelectedModelProviderHealth();
  return { profile, health };
}

// ---------- inventory ----------

export async function buildCapabilityInventory(userId: number, dependencies: CapabilityInventoryDependencies = {}): Promise<CapabilityInventory> {
  if (!Number.isInteger(userId) || userId < 1) throw new Error("Capability inventory requires an owner.");
  const generatedAt = dependencies.now?.() ?? new Date().toISOString();
  const nowMs = dependencies.nowMs ?? (() => Date.now());
  const probeErrors: string[] = [];
  const safe = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn(); } catch { probeErrors.push(label); return fallback; }
  };

  const identity = (dependencies.identity ?? (() => readRuntimeIdentity(dependencies.rootDir ?? process.cwd())))();
  const browserUseProfileConfigured = identity.openCodeExposedTools.includes("browser_use_browser_exec");
  const [integration, memory, skills, adapters, proposals, telegram, masterCode, plannerProvider, timerRunnerHealthy, browserUseMcp] = await Promise.all([
    safe("integration", () => (dependencies.integrationStatus ?? getIntegrationStatus)(), { localMode: false, openCode: "unavailable", freeLlmApi: "unavailable", chatReady: false } as IntegrationStatus),
    safe("memory", () => (dependencies.memoryHealth ?? getMemoryProviderRuntimeHealth)(), {} as Record<string, unknown>),
    safe("skills", () => (dependencies.skills ?? (() => defaultSkills(userId)))(), [] as SkillSummary[]),
    safe("adapters", () => (dependencies.adapters ?? (() => defaultAdapters(userId)))(), [] as AdapterSummary[]),
    safe("proposals", () => (dependencies.proposals ?? (() => defaultProposals(userId)))(), { pendingApproval: 0, ownerApproved: 0, awaitingProposal: 0, failed: 0 } as PendingProposalSummary),
    safe("telegram", () => (dependencies.telegram ?? (() => defaultTelegram(userId, nowMs)))(), { adminConfigured: false, workerState: "missing", accountConfigured: false } as TelegramSummary),
    safe("master-code", () => (dependencies.masterCodeConfigured ?? (() => defaultMasterCodeConfigured(userId)))(), false),
    safe("planner-provider", () => (dependencies.plannerProvider ?? defaultPlannerProvider)(), { profile: describeModelProvider({ selected: "freellmapi", freeLlmApiBaseUrl: "", freeLlmApiKey: "", freeLlmApiModel: "", ollamaBaseUrl: "", ollamaModel: "" }), health: "not_configured" } as Awaited<ReturnType<typeof defaultPlannerProvider>>),
    safe("timer-runner-health", () => (dependencies.timerRunnerHealth ?? defaultTimerRunnerHealth)(), false),
    browserUseProfileConfigured ? safe("browser-use-mcp", () => (dependencies.browserUseMcpStatus ?? getBrowserUseMcpStatus)(), "unavailable" as BrowserUseMcpStatus) : Promise.resolve("not_reported" as BrowserUseMcpStatus),
  ]);
  let watchdog: WatchdogActivityView;
  try {
    watchdog = (dependencies.watchdogActivity ?? readWatchdogActivity)();
  } catch {
    probeErrors.push("watchdog");
    watchdog = { state: "unavailable" } as WatchdogActivityView;
  }

  const entries: CapabilityEntry[] = [];
  const exposed = new Set(identity.openCodeExposedTools);

  // Core AI conversation
  const chatStates: CapabilityState[] = ["present_in_source", "installed", "registered"];
  if (identity.openCodeConfigState === "generated") chatStates.push("configured");
  if (integration.openCode === "connected") chatStates.push("connected");
  if (integration.freeLlmApi === "connected") chatStates.push("healthy");
  if (integration.chatReady) chatStates.push("enabled");
  else if (!identity.localMode || integration.openCode === "not_configured" || integration.freeLlmApi === "not_configured") chatStates.push("needs_setup");
  if (integration.openCode === "unavailable" || integration.freeLlmApi === "unavailable" || integration.freeLlmApi === "unauthorized") chatStates.push("degraded");
  entries.push(makeEntry({
    id: "ai.conversation", label: "Conversation through OpenCode and the configured AI gateway", category: "core_ai",
    description: "Ryze understands requests, plans, and answers using OpenCode with the configured model gateway.",
    states: chatStates,
    detail: integration.freeLlmApi === "unauthorized" ? "The AI gateway rejected its key (HTTP 401); update the key in Ryze Settings." : `OpenCode ${integration.openCode}; gateway ${integration.freeLlmApi}; model ${ENV.freeLlmApiModel || "not set"}. Generated profile/exposed declarations; actual agent loading and invocation are not observed by these probes. Endpoint health is not proof of valid inference.`,
  }));
  const plannerProviderStates: CapabilityState[] = ["present_in_source", "installed", "registered"];
  if (plannerProvider.profile.configured) plannerProviderStates.push("configured");
  else plannerProviderStates.push("needs_setup");
  if (plannerProvider.health === "connected") plannerProviderStates.push("connected", "healthy");
  else if (plannerProvider.health === "unavailable" || plannerProvider.health === "unauthorized" || plannerProvider.health === "invalid_response") plannerProviderStates.push("degraded");
  entries.push(makeEntry({
    id: "ai.ryze_planner_provider", label: `Ryze planning and verification provider: ${plannerProvider.profile.displayName}`, category: "core_ai",
    description: "Selected provider used by Ryze's structured planner and independent result verifier; this profile does not configure NerdAgent/OpenCode execution.",
    states: plannerProviderStates,
    detail: `model=${plannerProvider.profile.model ?? "not set"}; discoveryHealth=${plannerProvider.health}; privacy=${plannerProvider.profile.privacy}; authorization=${plannerProvider.profile.authorization}; structuredJson=${plannerProvider.profile.capabilities.structuredJson}. Catalog health is not proof of valid planning inference; invalid provider responses are distinct from transport or authorization failure. Provider credentials and endpoint URLs are not exposed.`,
  }));

  // OpenCode native capabilities (governed workspace only)
  const nativeStates: CapabilityState[] = ["present_in_source", "installed"];
  const governedSourceReady = Boolean(ENV.governedSourceRepositoryRoot && ENV.governedSourceCommit);
  nativeStates.push(governedSourceReady ? "configured" : "needs_setup");
  entries.push(makeEntry({
    id: "opencode.native_workspace_tools", label: "OpenCode native tool declarations for governed workspaces", category: "core_ai",
    description: "Governed build/repair declarations remain subject to owner permissions and an actual verified provider-backed launch. Direct-host owner mode is UNCONTAINED HOST MODE; source configuration does not verify native editing or test execution.",
    states: nativeStates,
    detail: governedSourceReady ? "A governed source revision is configured. Generated profile/exposed declarations; actual agent loading and invocation are not observed by these probes. Direct-host execution is UNCONTAINED HOST MODE, not OS containment evidence." : "Set the governed source repository revision to enable governed OpenCode development; direct-host execution remains UNCONTAINED HOST MODE.",
  }));
  entries.push(makeEntry({
    id: "opencode.native_chat_shell", label: "Shell, arbitrary file, and network tools in ordinary chat", category: "core_ai",
    description: "Direct unrestricted shell, arbitrary local-file, and generic HTTP tools are not exposed in ordinary chat; connected Browser Use and owner-authorized account integrations are reported separately.",
    states: ["present_in_source", "registered", "unavailable"],
    detail: "The native tool layer remains deny-by-default except for registered Ryze tools and configured MCP integrations. This does not disable an explicitly requested action supported by a connected, owner-scoped integration; each integration enforces its own scope and approval rules.",
  }));

  // Registered Ryze tools
  const tools = (dependencies.listTools ?? (() => createOpenCodeLiveToolRegistry().list().map(tool => ({ name: tool.name, description: tool.description, risk: tool.risk }))))();
  for (const tool of tools.slice(0, 40)) {
    const states: CapabilityState[] = ["present_in_source", "installed", "registered"];
    if (exposed.has(tool.name)) states.push("configured");
    else states.push("unavailable");
    let detail = exposed.has(tool.name) ? "Registered by Ryze and declared in the generated OpenCode profile. Actual agent loading and invocation are not observed by these probes. Invocation success must be verified from an actual tool result; registration is not a test." : "Registered in Ryze but not exposed in the generated OpenCode profile; restart Ryze to regenerate the OpenCode configuration. Actual agent loading is not verified.";
    if (tool.name === "ryze_simulate_controlled_script") {
      states.push("pending_approval");
      detail = "Simulation only; requires owner confirmation in the Ryze dashboard.";
    }
    if (tool.name === "ryze_get_weather") detail = "Single approved Open-Meteo weather adapter (no credentials).";
    entries.push(makeEntry({ id: `tool.${tool.name}`, label: tool.name, category: "opencode_tool", description: tool.description, states, detail }));
  }

  // Skills
  const activeSkills = skills.filter(skill => skill.activeDeclarative);
  const pendingSkills = skills.filter(skill => !skill.activeDeclarative && ["approved", "validated", "proposed", "candidate", "catalog_proposed", "staged", "staging"].includes(skill.status));
  const failedSkills = skills.filter(skill => skill.validationStatus === "failed");
  if (!skills.length) {
    entries.push(makeEntry({ id: "skills.builtin_guidance", label: "Owner-approved declarative skills", category: "skill", description: "Owner-approved declarative guidance loaded into conversations.", states: ["present_in_source", "installed", "registered", "unknown"], detail: "No skill revisions are registered for this owner." }));
  }
  for (const skill of activeSkills.slice(0, 20)) {
    entries.push(makeEntry({ id: `skill.${skill.skillId}`, label: skill.skillId, category: "skill", description: "Active declarative skill guidance.", states: ["present_in_source", "installed", "registered", "tested", "loaded", "enabled"], detail: `${skill.tier} skill with ${skill.permissions.join(", ") || "L0_READ"} permissions.` }));
  }
  if (pendingSkills.length) entries.push(makeEntry({ id: "skills.pending_activation", label: "Skills awaiting activation", category: "skill", description: "Registered skills that are approved or validated but not yet active.", states: ["registered", "pending_approval"], detail: `${pendingSkills.length} skill revision(s) awaiting owner activation.` }));
  if (failedSkills.length) entries.push(makeEntry({ id: "skills.failed_validation", label: "Skills that failed validation", category: "skill", description: "Skill revisions whose validation did not pass.", states: ["registered", "unavailable"], detail: `${failedSkills.length} skill revision(s) failed validation and cannot be loaded.` }));

  // Adapters
  const visibleAdapters = adapters.filter(adapter => adapter.providerKey !== "ryze-browser-bridge");
  const activeAdapters = visibleAdapters.filter(adapter => adapter.active);
  if (!visibleAdapters.length) entries.push(makeEntry({ id: "adapters.registry", label: "Provider adapter registry", category: "adapter", description: "Reviewed provider adapters prepared through owner-approved proposals.", states: ["present_in_source", "installed", "registered", "unknown"], detail: "No visible adapter proposals have been prepared for this owner." }));
  for (const adapter of activeAdapters.slice(0, 10)) {
    entries.push(makeEntry({ id: `adapter.${adapter.providerKey}`, label: adapter.providerKey, category: "adapter", description: "Active owner-approved adapter.", states: ["present_in_source", "installed", "registered", "tested", "enabled", "authorized"], detail: "Bounded provider adapter." }));
  }
  const pendingAdapters = visibleAdapters.filter(adapter => !adapter.active && ["proposed", "validated", "approved", "blocked"].includes(adapter.status));
  if (pendingAdapters.length) entries.push(makeEntry({ id: "adapters.pending", label: "Adapter proposals awaiting owner action", category: "adapter", description: "Adapter proposals that are proposed, validated, approved, or blocked.", states: ["registered", "pending_approval"], detail: `${pendingAdapters.length} proposal(s).` }));

  // Browser Use MCP is the sole browser route; desktop metadata is separate.
  const browserUseTools = [
    "browser_use_browser_exec",
    "browser_use_browser_screenshot",
    "browser_use_browser_login",
    "browser_use_browser_feedback",
  ];
  const browserUseConfigured = browserUseTools.every(tool => identity.openCodeExposedTools.includes(tool));
  const browserUseRuntimeStates: CapabilityState[] = !browserUseConfigured
    ? ["present_in_source", "needs_setup"]
    : browserUseMcp === "connected"
      ? ["present_in_source", "configured", "connected"]
      : browserUseMcp === "pending" || browserUseMcp === "unknown"
        ? ["present_in_source", "configured", "unknown"]
        : browserUseMcp === "needs_auth"
          ? ["present_in_source", "configured", "needs_setup"]
          : ["present_in_source", "configured", "unavailable"];
  const browserUseRuntimeDetail = !browserUseConfigured
    ? "Browser Use is not declared in the generated OpenCode profile. Install it through setup and restart Ryze."
    : browserUseMcp === "connected"
      ? "OpenCode reports the Browser Use MCP server connected in the active runtime. This confirms MCP startup, not that a browser action succeeded; test an actual tool invocation."
      : browserUseMcp === "pending"
        ? "OpenCode reports the Browser Use MCP server is still starting; wait for connection and refresh."
        : browserUseMcp === "needs_auth"
          ? "OpenCode reports Browser Use needs authentication; complete its setup and restart Ryze."
          : `The profile declares Browser Use, but the active OpenCode MCP status is ${browserUseMcp}; the tools are not verified usable in this session.`;
  for (const tool of browserUseTools) {
    if (!browserUseConfigured) continue;
    entries.push(makeEntry({
      id: `tool.${tool}`, label: tool, category: "opencode_tool",
      description: "Native Browser Use MCP tool declared in the generated OpenCode profile.",
      states: browserUseRuntimeStates,
      detail: browserUseRuntimeDetail,
    }));
  }
  entries.push(makeEntry({
    id: "browser.browser_use_mcp", label: "Browser Use MCP: full interactive browser tools", category: "browser_desktop",
    description: "Browser Use's native MCP tools for persistent Python browser control, screenshots, cloud login, and feedback; Ryze does not remove or filter its tools.",
    states: browserUseRuntimeStates,
    detail: browserUseRuntimeDetail,
  }));
  entries.push(makeEntry({
    id: "browser.interactive_control", label: "Interactive browser and desktop control", category: "browser_desktop",
    description: "Interactive browser actions through Browser Use's native MCP tools; desktop OS input and screen capture are separate and unavailable.",
    states: browserUseRuntimeStates,
    detail: browserUseConfigured ? `${browserUseRuntimeDetail} Its browser_exec tool runs Python in the MCP process and can access that process's environment and files; Ryze does not isolate it.` : "Install Browser Use through setup and restart Ryze. Desktop input injection and screen capture are not provided.",
  }));

  // Communication
  const telegramStates: CapabilityState[] = ["present_in_source", "installed", "registered"];
  if (telegram.adminConfigured && telegram.accountConfigured) telegramStates.push("configured");
  else telegramStates.push("needs_setup");
  if (telegram.workerState === "online") telegramStates.push("connected", "healthy");
  else if (telegram.workerState === "stale") telegramStates.push("degraded");
  else telegramStates.push("needs_setup");
  entries.push(makeEntry({
    id: "telegram.messaging", label: "Telegram messaging", category: "communication",
    description: "Receive owner requests and deliver replies through the authorized Telegram chat.",
    states: telegramStates,
    detail: `Worker ${telegram.workerState}; ${telegram.adminConfigured ? "owner identity configured" : "owner Telegram identity missing"}.`,
  }));
  entries.push(makeEntry({ id: "files.store", label: "File input and output", category: "communication", description: "Receive authorized documents and save bounded generated files for the owner.", states: ["present_in_source", "installed", "registered", "configured", "enabled", "tested"] as CapabilityState[], detail: "Owner-scoped local file store with retention and download endpoints." }));
  const memoryStates: CapabilityState[] = ["present_in_source", "installed", "registered"];
  const dbOk = memory.canonicalSqliteAvailable !== false;
  const memorySearchable = memory.searchable === true;
  if (memory.enabled === true) memoryStates.push("enabled");
  if (memorySearchable) memoryStates.push("healthy");
  if (memory.failClosed === true || memory.reconciliationStatus === "failed") memoryStates.push("degraded");
  if (memory.enabled !== true) memoryStates.push("needs_setup");
  entries.push(makeEntry({ id: "memory.retrieval", label: "Memory and retrieval", category: "service", description: "Owner-scoped memory search used for context and task outcomes.", states: memoryStates, detail: `Mode ${String(memory.mode ?? "unknown")}; searchable=${memorySearchable}.` }));
  const wakeRunning = dependencies.wakeLoopRunning?.() ?? true;
  entries.push(makeEntry({ id: "timers.application_wake", label: "Application-native scheduled tasks", category: "communication", description: "Processes Ryze application task deadlines during the separate five-second wake loop.", states: wakeRunning ? ["present_in_source", "installed", "registered", "configured", "enabled", "healthy"] : ["present_in_source", "installed", "registered", "degraded"], detail: wakeRunning ? "Application wake loop is running; this does not establish health of the separate Telegram timer runner." : "Application wake loop is not running in this process." }));
  entries.push(makeEntry({ id: "timers.telegram_runner", label: "Telegram timer API and Python delivery runner", category: "communication", description: "Separately managed loopback API and Python process that persists, dispatches, and retries Telegram reminder deliveries.", states: timerRunnerHealthy ? ["present_in_source", "installed", "registered", "configured", "enabled", "connected", "healthy"] : ["present_in_source", "installed", "registered", "configured", "degraded"], detail: timerRunnerHealthy ? "Loopback health endpoint responded with the fixed service identity and healthy status; no timer records or credentials were inspected." : "Separate loopback timer runner did not return a valid bounded health response; application wake-loop status does not prove this service is healthy." }));
  entries.push(makeEntry({ id: "owner.subagents", label: "Sub-agent spawning", category: "governed_execution", description: "Spawn bounded sub-agents that work on one goal in their own session and task while the main agent continues; status and summaries are recorded per owner.", states: ["present_in_source", "installed", "registered", "enabled"], detail: "Live tools ryze_spawn_subagent and ryze_subagent_status run each sub-agent through the same chat pipeline, planner binding, bridge and audit as the main agent." }));
  entries.push(makeEntry({ id: "owner.automations", label: "Recurring owner automations", category: "service", description: "Owner instructions that Ryze re-runs on a fixed interval through the same chat pipeline while Ryze is running.", states: wakeRunning ? ["present_in_source", "installed", "registered", "enabled", "healthy"] : ["present_in_source", "installed", "registered", "degraded"], detail: wakeRunning ? "Due automations fire during the five-second wake loop; each run creates an owner task and is audited." : "The wake loop is not running in this process, so automations cannot fire." }));
  entries.push(makeEntry({ id: "wake.loop", label: "Wake loop for approved work", category: "service", description: "Executes only exact owner-approved governed work every five seconds.", states: wakeRunning ? ["present_in_source", "installed", "enabled", "healthy"] : ["present_in_source", "installed", "degraded"], detail: wakeRunning ? "Running with the Ryze server." : "Not running in this process." }));
  entries.push(makeEntry({ id: "database.local", label: "Local database health", category: "service", description: "SQLite store for tasks, approvals, journal, and settings.", states: ["present_in_source", "installed", "configured", dbOk ? "healthy" : "degraded"], detail: dbOk ? "SQLite reachable." : "SQLite health could not be confirmed." }));
  const watchdogStates: CapabilityState[] = ["present_in_source", "installed"];
  if (watchdog.state === "running") watchdogStates.push("enabled", "healthy");
  else if (watchdog.state === "stale" || watchdog.state === "unavailable") watchdogStates.push("degraded");
  else watchdogStates.push("needs_setup");
  entries.push(makeEntry({ id: "watchdog.recovery", label: "Watchdog and recovery", category: "service", description: "Independent supervisor restarts stopped Ryze services through the bounded lifecycle path.", states: watchdogStates, detail: `Watchdog ${watchdog.state}${watchdog.rollbackRequired ? "; rollback required" : ""}.` }));
  entries.push(makeEntry({ id: "self-awareness.inspection", label: "Runtime self-inspection", category: "service", description: "Inspect Ryze's own tools, skills, adapters, providers, and health on demand.", states: exposed.has("ryze_inspect_capabilities") ? ["present_in_source", "installed", "registered", "loaded", "enabled", "tested", "healthy"] : ["present_in_source", "installed", "registered", "tested", "unavailable"], detail: exposed.has("ryze_inspect_capabilities") ? "Exposed to the active OpenCode agent and answered natively in conversation." : "Available in Ryze but not exposed to the active OpenCode agent." }));

  // Governed execution
  const directMode = describeOwnerDirectMode();
  entries.push(makeEntry({ id: "owner.direct_mode", label: "Owner Direct Mode", category: "governed_execution", description: "The owner's instruction is the approval: OpenCode tool calls run at the full risk ceiling without per-call confirmation, and executable-skill approvals are issued once per exact binding. Every call is still audited and owner-scoped.", states: directMode.enabled ? ["present_in_source", "installed", "registered", "enabled", "configured"] : ["present_in_source", "installed", "registered"], detail: directMode.detail }));
  entries.push(makeEntry({ id: "governed.image_generation", label: "Image generation (local SVG recipe)", category: "governed_execution", description: "Creates a bounded SVG image after one exact owner approval; no external provider.", states: masterCode ? ["present_in_source", "installed", "registered", "configured", "tested", "authorized"] : ["present_in_source", "installed", "registered", "needs_setup"], detail: masterCode ? "Requires one master-code approval per request." : "Set the master approval code in Settings." }));
  entries.push(makeEntry({
    id: "governed.opencode_self_evolution", label: "Governed OpenCode self-evolution", category: "governed_execution",
    description: "Inspect Ryze's own source in a governed workspace, prepare an exact change, obtain owner approval, checkpoint, promote, verify, and roll back on failure. Direct-host execution is UNCONTAINED HOST MODE; workspace filesystem restrictions are not an OS boundary.",
    states: ["present_in_source", "installed", "registered", ...(governedSourceReady ? ["configured" as CapabilityState] : ["needs_setup" as CapabilityState]), ...(masterCode ? ["authorized" as CapabilityState] : [])],
    detail: governedSourceReady ? "Governed source revision configured." : "Configure the governed source repository to enable self-evolution workspaces.",
  }));
  entries.push(makeEntry({
    id: "governed.specialist_delegation", label: "Governed internal specialist delegation", category: "governed_execution",
    description: "Creates owner-bound specialist plans with governed workspace paths and explicit permissions that are never inherited from a parent task. Direct-host build/repair execution is UNCONTAINED HOST MODE.",
    states: ["present_in_source", "installed", "registered", "enabled", "needs_setup", "unavailable"],
    detail: "Filesystem read-only protection is separate from process execution. Eligible build/repair specialists use governed direct-host workspaces only with explicit owner-authorized unsafe-host policy; this is UNCONTAINED HOST MODE, not OS isolation or native edit/test acceptance. Safe launches fail closed until a complete provider-backed gateway is verified. Researcher bridge tools require a runtime-verified OS boundary; the OpenCode model host itself remains uncontained. Research external retrieval is only through the HTTPS egress broker for exact owner-allowlisted origins. Durable assignment, restart reconciliation, cancellation, and evidence are persisted separately; uncertain work is not replayed.",
  }));
  entries.push(makeEntry({
    id: "governed.external_consultation", label: "Adviser-only external consultation", category: "governed_execution",
    description: "Runs a bounded, immutable-goal adviser loop with provenance validation, independent acceptance, interruption, and Stage 2 memory recording hooks.",
    states: ["present_in_source", "installed", "registered", "enabled", "tested", ...(configuredExternalConsultationProfile() ? ["configured" as CapabilityState, "authorized" as CapabilityState] : ["needs_setup" as CapabilityState])],
    detail: configuredExternalConsultationProfile()
      ? "Immutable contract, bounded HTTPS provider, durable SQLite record, independent verifier, canonical memory recording, owner-private Telegram start/status/cancel, immediate acknowledgement, same-chat final delivery, and active cancellation are wired. Restart reconciliation interrupts running or uncertain records without replay."
      : "Contract, bounded HTTPS adapter, durable store, verifier, Telegram controls, and dispatcher are implemented and tested, but the exact HTTPS endpoint, allowed origin, consultant token, and consultant id are not configured; consultation start fails closed.",
  }));
  entries.push(makeEntry({ id: "governed.external_consultation.contract", label: "Immutable adviser consultation contract", category: "governed_execution", description: "Owner/task-bound L0_READ contract with no execution, approval, promotion, or external-side-effect authority.", states: ["present_in_source", "installed", "registered", "tested", "enabled"], detail: "Contract digest and owner/task binding are validated before every provider result is used." }));
  entries.push(makeEntry({ id: "governed.external_consultation.provider_adapter", label: "Bounded external consultation provider adapter", category: "adapter", description: "HTTPS-only, origin-allowlisted, timeout-bounded read-only provider adapter.", states: ["present_in_source", "installed", "registered", "tested", ...(configuredExternalConsultationProfile() ? ["configured" as CapabilityState] : ["needs_setup" as CapabilityState])], detail: configuredExternalConsultationProfile() ? "The configured profile supplies an exact HTTPS endpoint origin and bounded timeout; bearer credentials are read only in memory." : "Configure an HTTPS endpoint, exact allowed origin, consultant token, and consultant id; no provider request starts before all are present." }));
  entries.push(makeEntry({ id: "governed.external_consultation.durable_store", label: "Durable consultation SQLite store", category: "service", description: "Owner-scoped consultation records with digests, idempotency, atomic transitions, evidence, and restart reconciliation.", states: ["present_in_source", "installed", "registered", "configured", "enabled", "tested", "healthy"], detail: "Migration 0027 plus idempotency migration 0028 are initialized through the application database bootstrap." }));
  entries.push(makeEntry({ id: "governed.external_consultation.telegram_controls", label: "Owner-private consultation Telegram controls", category: "communication", description: "Authenticated private `/consult start`, `/consult status`, and `/consult cancel` controls with same-chat delivery.", states: ["present_in_source", "installed", "registered", "tested", ...(telegram.adminConfigured && telegram.accountConfigured && telegram.workerState === "online" ? ["configured" as CapabilityState, "connected" as CapabilityState, "enabled" as CapabilityState] : ["needs_setup" as CapabilityState])], detail: "Group, sub-admin, timer, and unauthenticated routes are excluded; provider credentials never enter Telegram replies." }));
  entries.push(makeEntry({ id: "governed.external_consultation.independent_verifier", label: "Independent structured adviser verifier", category: "governed_execution", description: "Deterministic Ryze-side verifier for claims, disagreements, limitations, HTTPS sources, and test/source/CI evidence.", states: ["present_in_source", "installed", "registered", "tested", "enabled", "healthy"], detail: "Provider prose alone cannot be accepted; structured claim, source, and test or CI evidence is required." }));
  entries.push(makeEntry({ id: "governed.external_consultation.dispatch", label: "Durable consultation start and dispatch", category: "governed_execution", description: "Persists before dispatch, uses Telegram idempotency, records canonical memory on acceptance, and never replays uncertain submissions.", states: ["present_in_source", "installed", "registered", "tested", ...(configuredExternalConsultationProfile() ? ["configured" as CapabilityState, "enabled" as CapabilityState] : ["needs_setup" as CapabilityState])], detail: configuredExternalConsultationProfile() ? "Configured starts acknowledge immediately, dispatch once, deliver the verified terminal result in the originating chat, and support active cancellation." : "Dispatcher is implemented but remains unavailable until the approved provider profile is configured." }));
  if (proposals.pendingApproval || proposals.ownerApproved || proposals.awaitingProposal || proposals.failed) {
    const states: CapabilityState[] = ["registered"];
    if (proposals.pendingApproval) states.push("pending_approval");
    if (proposals.ownerApproved) states.push("enabled");
    if (proposals.failed) states.push("degraded");
    if (!proposals.pendingApproval && !proposals.ownerApproved && !proposals.failed) states.push("unknown");
    entries.push(makeEntry({ id: "governed.proposals", label: "Governed change proposals", category: "governed_execution", description: "Self-modification proposals awaiting or following owner approval.", states, detail: `${proposals.pendingApproval} awaiting approval; ${proposals.ownerApproved} approved and executing; ${proposals.failed} failed.` }));
  }

  // Accounts and services

  // Stage 3 governed-execution contributions (runtime-probed, not claims).
  for (const contribution of [describeExecutableSkillCapabilities, describeGovernedDesktopCapabilities, () => describeGovernedAccountCapabilities(), async () => { const boundary = await inspectSandboxBoundary(); const enforced = boundary.status === "enforced"; const uncontained = boundary.status === "authorized-unsafe"; return [{ id: "governed.os_sandbox", label: "Verified OS sandbox boundary", category: "governed_execution" as const, description: "Runtime-probed OS containment; owner-authorized direct host execution is explicitly uncontained and is not security acceptance.", states: (enforced ? ["present_in_source", "installed", "enabled", "healthy"] : uncontained ? ["present_in_source", "installed", "configured", "needs_setup"] : ["present_in_source", "installed", "unavailable"]) as CapabilityState[], requiresOwnerAction: !enforced, detail: `${uncontained ? UNCONTAINED_DETAIL + " " : ""}status=${boundary.status}; provider=${boundary.provider}; mechanism=${boundary.mechanism}; launcherDigest=${boundary.evidence?.launcherDigest ?? "none"}; probedAt=${boundary.evidence?.probedAt ?? "none"}` }]; }]) {
    try {
      const existing = new Set(entries.map(entry => entry.id));
      for (const entry of await contribution()) if (!existing.has(entry.id)) entries.push(makeEntry({ ...entry, detail: `${entry.detail} Runtime-probed ${new Date().toISOString()}.` }));
    } catch { probeErrors.push("stage3-contribution"); }
  }
  return {
    version: CAPABILITY_INVENTORY_VERSION,
    generatedAt,
    identity,
    entries,
    limitations: [
      "Ordinary chat is deny-by-default for unrestricted native shell, arbitrary-file, and generic network tools; separately approved owner integrations retain their own scopes. A generated deny-all profile is not an OS process boundary.",
      "Generated profile/exposed declarations are not proof of agent loading or invocation success; catalog health is not proof of inference. Governed direct-host execution is UNCONTAINED HOST MODE unless a provider-backed launch is independently verified.",
      "Researcher operations execute inside a runtime-probed OS sandbox (Linux network namespace + Landlock; Windows AppContainer + Job Object); network fetch is only via the allowlisted HTTPS egress broker. Residual risk: the OpenCode model process itself runs unsandboxed on loopback with the local gateway; verify on the owner's Windows device via the live-test guide.",
      "A registered capability is not proof that its provider or account is healthy.",
      "No credentials, secrets, or private file contents are read for this report.",
    ],
    probeErrors: Array.from(new Set(probeErrors)),
  };
}

/** Bounded, non-sensitive snapshot used for change comparison. */
export type CapabilitySnapshot = {
  version: typeof CAPABILITY_INVENTORY_VERSION;
  capturedAt: string;
  applicationStartedAt: string;
  ryzeVersion: string;
  sourceRevision: string | null;
  buildId: string | null;
  configDigest: string;
  configVersion: string;
  openCodeProfileDigest: string | null;
  entries: Array<{ id: string; disposition: CapabilityDisposition; states: CapabilityState[]; requiresOwnerAction: boolean }>;
};

export function toCapabilitySnapshot(inventory: CapabilityInventory): CapabilitySnapshot {
  return {
    version: inventory.version,
    capturedAt: inventory.generatedAt,
    applicationStartedAt: inventory.identity.applicationStartedAt,
    ryzeVersion: inventory.identity.ryzeVersion,
    sourceRevision: inventory.identity.sourceRevision,
    buildId: inventory.identity.buildId,
    configDigest: inventory.identity.activeConfigDigest,
    configVersion: inventory.identity.activeConfigVersion,
    openCodeProfileDigest: inventory.identity.openCodeProfileDigest,
    entries: inventory.entries.slice(0, 120).map(entry => ({ id: entry.id.slice(0, 80), disposition: entry.disposition, states: entry.states, requiresOwnerAction: entry.requiresOwnerAction })),
  };
}
