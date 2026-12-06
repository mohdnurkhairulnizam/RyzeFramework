import { readFileSync, statSync } from "node:fs";
import { z } from "zod";

const services = ["ryze", "opencode", "freellmapi", "browser_bridge"] as const;
const probeStatuses = ["healthy", "unreachable", "http_error", "credential_unavailable", "blocked", "not_owner_enabled", "restart_failed"] as const;
const activities = ["starting", "checking", "monitoring", "restarting", "rollback_required"] as const;
const incidentStates = ["recovered", "restart_failed", "restart_denied_unverified_pid", "rollback_required"] as const;
const serviceSchema = z.enum(services);
const timestampSchema = z.string().max(40).refine(value => Number.isFinite(Date.parse(value)));

const lastRecoverySchema = z.object({
  service: serviceSchema,
  state: z.enum(incidentStates),
  attempt: z.number().int().min(0).max(3),
  finishedAt: timestampSchema,
}).strict().nullable();

const activitySnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  pid: z.number().int().positive(),
  activity: z.enum(activities),
  currentService: serviceSchema.nullable(),
  updatedAt: timestampSchema,
  lastCheckAt: timestampSchema.nullable(),
  serviceStatuses: z.record(z.string(), z.string()),
  failureCounts: z.record(z.string(), z.number().int().min(0).max(3)),
  restartCounts: z.record(z.string(), z.number().int().min(0).max(3)),
  rollbackRequired: z.boolean(),
  lastRecovery: lastRecoverySchema,
}).strict();

type Service = typeof services[number];
type ProbeStatus = typeof probeStatuses[number];
type Activity = typeof activities[number];
type IncidentState = typeof incidentStates[number];

export type WatchdogActivityView = {
  state: "running" | "stopped" | "stale" | "not_detected" | "unavailable";
  pid: number | null;
  activity: Activity | null;
  currentService: Service | null;
  updatedAt: string | null;
  lastCheckAt: string | null;
  serviceStatuses: Partial<Record<Service, ProbeStatus>>;
  failureCounts: Partial<Record<Service, number>>;
  restartCounts: Partial<Record<Service, number>>;
  rollbackRequired: boolean;
  lastRecovery: { service: Service; state: IncidentState; attempt: number; finishedAt: string } | null;
};

const EMPTY: WatchdogActivityView = {
  state: "not_detected",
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

const validServices = new Set<string>(services);
const validProbeStatuses = new Set<string>(probeStatuses);
const HEARTBEAT_FRESH_MS = 45_000;
const MAX_ACTIVITY_BYTES = 32_768;

function defaultActivityPath() {
  const localAppData = process.env.LOCALAPPDATA;
  return localAppData ? `${localAppData.replace(/[\\/]+$/, "")}\\RyzeFramework\\watchdog\\activity.json` : null;
}

function safeCounts(value: Record<string, number>): Partial<Record<Service, number>> {
  const result: Partial<Record<Service, number>> = {};
  for (const [key, count] of Object.entries(value)) {
    if (validServices.has(key) && Number.isInteger(count) && count >= 0 && count <= 3) result[key as Service] = count;
  }
  return result;
}

export function readWatchdogActivity(activityPath: string | null = defaultActivityPath(), nowMs = Date.now()): WatchdogActivityView {
  if (!activityPath) return { ...EMPTY };
  try {
    if (statSync(activityPath).size > MAX_ACTIVITY_BYTES) return { ...EMPTY, state: "unavailable" };
    const raw: unknown = JSON.parse(readFileSync(activityPath, "utf8"));
    const parsed = activitySnapshotSchema.safeParse(raw);
    if (!parsed.success) return { ...EMPTY, state: "unavailable" };
    const snapshot = parsed.data;
    const updatedMs = Date.parse(snapshot.updatedAt);
    if (!Number.isFinite(updatedMs) || updatedMs > nowMs + 60_000) return { ...EMPTY, state: "unavailable" };
    const ageMs = nowMs - updatedMs;
    const state: WatchdogActivityView["state"] = snapshot.rollbackRequired || snapshot.activity === "rollback_required"
      ? "stopped"
      : ageMs <= HEARTBEAT_FRESH_MS ? "running" : "stale";
    const serviceStatuses: Partial<Record<Service, ProbeStatus>> = {};
    for (const [key, status] of Object.entries(snapshot.serviceStatuses)) {
      if (validServices.has(key) && validProbeStatuses.has(status)) serviceStatuses[key as Service] = status as ProbeStatus;
    }
    const lastCheckAt = snapshot.lastCheckAt && Number.isFinite(Date.parse(snapshot.lastCheckAt)) ? snapshot.lastCheckAt : null;
    return {
      state,
      pid: snapshot.pid,
      activity: snapshot.activity,
      currentService: snapshot.currentService,
      updatedAt: snapshot.updatedAt,
      lastCheckAt,
      serviceStatuses,
      failureCounts: safeCounts(snapshot.failureCounts),
      restartCounts: safeCounts(snapshot.restartCounts),
      rollbackRequired: snapshot.rollbackRequired,
      lastRecovery: snapshot.lastRecovery,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ...EMPTY };
    return { ...EMPTY, state: "unavailable" };
  }
}
