import { getBrowserUseMcpStatus, getIntegrationStatus, type BrowserUseMcpStatus, type IntegrationStatus } from "./openCode";
import { getMemoryProviderRuntimeHealth } from "./memoryProviderRuntime";
import { readWatchdogActivity, type WatchdogActivityView } from "./watchdogActivity";
import { ownerAuthorization } from "./ownerAuthorization";
import {
  scanSelfCapabilities,
  type SelfCapabilityScanDependencies,
  type SelfCapabilityScanReport,
} from "./selfCapabilityScan";

export type SelfCapabilityHealthState = "healthy" | "degraded" | "not_configured" | "unavailable";

type SafeIntegrationStatus = Pick<IntegrationStatus, "localMode" | "openCode" | "freeLlmApi" | "chatReady">;
type SafeWatchdogStatus = Pick<WatchdogActivityView, "state" | "pid" | "activity" | "currentService" | "updatedAt" | "lastCheckAt" | "serviceStatuses" | "failureCounts" | "restartCounts" | "rollbackRequired" | "lastRecovery">;

type SafeMemoryStatus = {
  mode: string;
  enabled: boolean;
  searchable: boolean;
  failClosed: boolean;
  reconciliationStatus: string;
  canonicalSqliteAvailable: boolean;
};

export type SelfCapabilityHealthReport = {
  state: SelfCapabilityHealthState;
  checkedAt: string;
  integration: SafeIntegrationStatus;
  browserUseMcp: BrowserUseMcpStatus | "not_configured";
  watchdog: SafeWatchdogStatus;
  memory: SafeMemoryStatus;
};

export type SelfCapabilityInspectionReport = Omit<SelfCapabilityScanReport, "health"> & {
  summary: string;
  health: SelfCapabilityHealthReport;
};

export type SelfCapabilityInspectionDependencies = SelfCapabilityScanDependencies & {
  integrationStatus?: () => Promise<IntegrationStatus>;
  browserUseMcpStatus?: () => Promise<BrowserUseMcpStatus>;
  watchdogActivity?: () => WatchdogActivityView;
  memoryHealth?: () => Promise<Record<string, unknown>>;
};

const unavailableIntegration: SafeIntegrationStatus = {
  localMode: false,
  openCode: "unavailable",
  freeLlmApi: "unavailable",
  chatReady: false,
};

const unavailableWatchdog: SafeWatchdogStatus = {
  state: "unavailable",
  pid: null,
  activity: null,
  currentService: null,
  updatedAt: null,
  lastCheckAt: null,
  serviceStatuses: {},
  failureCounts: {},
  restartCounts: {},
  rollbackRequired: false,
  lastRecovery: null,
};

const unavailableMemory: SafeMemoryStatus = {
  mode: "unknown",
  enabled: false,
  searchable: false,
  failClosed: true,
  reconciliationStatus: "unavailable",
  canonicalSqliteAvailable: false,
};

function safeIntegrationStatus(status: IntegrationStatus): SafeIntegrationStatus {
  return {
    localMode: status.localMode,
    openCode: status.openCode,
    freeLlmApi: status.freeLlmApi,
    chatReady: status.chatReady,
  };
}

function safeWatchdogStatus(status: WatchdogActivityView): SafeWatchdogStatus {
  return {
    state: status.state,
    pid: status.pid,
    activity: status.activity,
    currentService: status.currentService,
    updatedAt: status.updatedAt,
    lastCheckAt: status.lastCheckAt,
    serviceStatuses: status.serviceStatuses,
    failureCounts: status.failureCounts,
    restartCounts: status.restartCounts,
    rollbackRequired: status.rollbackRequired,
    lastRecovery: status.lastRecovery,
  };
}

function safeMemoryStatus(status: Record<string, unknown>): SafeMemoryStatus {
  return {
    mode: typeof status.mode === "string" ? status.mode : "unknown",
    enabled: status.enabled === true,
    searchable: status.searchable === true,
    failClosed: status.failClosed === true,
    reconciliationStatus: typeof status.reconciliationStatus === "string" ? status.reconciliationStatus.slice(0, 64) : "unknown",
    canonicalSqliteAvailable: status.canonicalSqliteAvailable === true,
  };
}

function overallHealth(
  integration: SafeIntegrationStatus,
  watchdog: SafeWatchdogStatus,
  memory: SafeMemoryStatus,
): SelfCapabilityHealthState {
  const noServicesConfigured = !integration.localMode && watchdog.state === "not_detected";
  if (noServicesConfigured) return "not_configured";
  if (
    integration.openCode === "unavailable" ||
    integration.freeLlmApi === "unavailable" ||
    integration.freeLlmApi === "unauthorized" ||
    watchdog.state === "stale" ||
    watchdog.state === "unavailable" ||
    watchdog.rollbackRequired ||
    memory.failClosed ||
    memory.reconciliationStatus === "failed"
  ) return "degraded";
  if (integration.openCode === "not_configured" || integration.freeLlmApi === "not_configured") return "not_configured";
  return "healthy";
}

async function resolveHealth(dependencies: SelfCapabilityInspectionDependencies, checkedAt: string, browserUseConfigured: boolean): Promise<SelfCapabilityHealthReport> {
  const [integration, memory, browserUseMcp] = await Promise.all([
    (dependencies.integrationStatus ?? getIntegrationStatus)().then(safeIntegrationStatus).catch(() => unavailableIntegration),
    (dependencies.memoryHealth ?? getMemoryProviderRuntimeHealth)().then(safeMemoryStatus).catch(() => unavailableMemory),
    browserUseConfigured ? (dependencies.browserUseMcpStatus ?? getBrowserUseMcpStatus)().catch(() => "unavailable" as const) : Promise.resolve("not_configured" as const),
  ]);
  const watchdog = safeWatchdogStatus(dependencies.watchdogActivity?.() ?? readWatchdogActivity());
  return {
    state: overallHealth(integration, watchdog, memory),
    checkedAt,
    integration,
    browserUseMcp,
    watchdog,
    memory,
  };
}

/**
 * Produce the owner-facing WP-6 report. The scan remains read-only; health
 * probes are bounded existing status APIs and their output is reduced to safe
 * operational fields before it leaves this module.
 */
export async function inspectSelfCapabilities(
  rootDir = process.cwd(),
  dependencies: SelfCapabilityInspectionDependencies = {},
): Promise<SelfCapabilityInspectionReport> {
  const scanned = scanSelfCapabilities(rootDir, dependencies);
  const checkedAt = dependencies.now?.() ?? new Date().toISOString();
  const browserUseConfigured = scanned.tools.some(tool => tool.name === "browser_use_browser_exec" && tool.state === "configured_unverified");
  const health = await resolveHealth(dependencies, checkedAt, browserUseConfigured);
  const browserUseToolState = health.browserUseMcp === "connected" ? "connected" : health.browserUseMcp === "pending" ? "pending" : health.browserUseMcp === "needs_auth" ? "needs_auth" : "unavailable";
  return {
    ...scanned,
    tools: scanned.tools.map(tool => tool.state === "configured_unverified" ? { ...tool, state: browserUseToolState } : tool),
    summary: "Ryze inspected its registered tools, approved service areas, known limits, and bounded local service status without changing the system.",
    health,
    notes: [
      ...scanned.notes,
      "Health is a bounded status snapshot. It does not prove that every external provider, model, account, or future action is available.",
      "Sensitive values, filesystem contents, provider keys, database records, session data, and diagnostic error text are excluded from this report.",
    ],
  };
}

/**
 * Owner-scoped request boundary for the dashboard/tRPC path. No approval is
 * needed because this operation only reads metadata and bounded health state.
 */
export async function requestSelfCapabilityInspection(userId: number, dependencies: SelfCapabilityInspectionDependencies = {}) {
  ownerAuthorization(userId, "dashboard");
  return inspectSelfCapabilities(process.cwd(), dependencies);
}
