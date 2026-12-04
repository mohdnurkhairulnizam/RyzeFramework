export type WatchdogState = "healthy" | "degraded" | "restart_pending" | "rollback_pending" | "recovered" | "halted";

export type WatchdogPolicy = {
  maxRestarts: number;
  cooldownMs: number;
  rollbackAfterFailures: number;
};

export type WatchdogSnapshot = {
  state: WatchdogState;
  consecutiveFailures: number;
  restartCount: number;
  lastFailureAt: number | null;
  lastRecoveryAt: number | null;
  rollbackRequired: boolean;
};

export function createWatchdog(policy: WatchdogPolicy, now = Date.now()): WatchdogController {
  if (!Number.isInteger(policy.maxRestarts) || policy.maxRestarts < 1 || policy.maxRestarts > 10) throw new Error("maxRestarts must be between 1 and 10.");
  if (!Number.isInteger(policy.cooldownMs) || policy.cooldownMs < 1000) throw new Error("cooldownMs must be at least 1000.");
  if (!Number.isInteger(policy.rollbackAfterFailures) || policy.rollbackAfterFailures < 1 || policy.rollbackAfterFailures > policy.maxRestarts) throw new Error("rollbackAfterFailures must be within the restart limit.");
  let snapshot: WatchdogSnapshot = { state: "healthy", consecutiveFailures: 0, restartCount: 0, lastFailureAt: null, lastRecoveryAt: now, rollbackRequired: false };
  return {
    snapshot: () => ({ ...snapshot }),
    observeHealthy(at = Date.now()) {
      snapshot = { ...snapshot, state: "recovered", consecutiveFailures: 0, lastRecoveryAt: at, rollbackRequired: false };
    },
    observeFailure(at = Date.now()) {
      const consecutiveFailures = snapshot.consecutiveFailures + 1;
      const rollbackRequired = consecutiveFailures >= policy.rollbackAfterFailures || snapshot.restartCount >= policy.maxRestarts;
      snapshot = { ...snapshot, state: rollbackRequired ? "rollback_pending" : "restart_pending", consecutiveFailures, lastFailureAt: at, rollbackRequired };
    },
    authorizeRestart(at = Date.now()) {
      if (snapshot.state !== "restart_pending") return { allowed: false, reason: "restart_not_pending" } as const;
      if (snapshot.lastFailureAt !== null && at - snapshot.lastFailureAt < policy.cooldownMs) return { allowed: false, reason: "cooldown_active" } as const;
      if (snapshot.restartCount >= policy.maxRestarts) {
        snapshot = { ...snapshot, state: "rollback_pending", rollbackRequired: true };
        return { allowed: false, reason: "restart_limit_reached" } as const;
      }
      snapshot = { ...snapshot, restartCount: snapshot.restartCount + 1, state: "degraded" };
      return { allowed: true, restartNumber: snapshot.restartCount } as const;
    },
    authorizeRollback() {
      if (snapshot.state !== "rollback_pending" || !snapshot.rollbackRequired) return { allowed: false, reason: "rollback_not_required" } as const;
      snapshot = { ...snapshot, state: "halted" };
      return { allowed: true, reason: "bounded_rollback_required" } as const;
    },
  };
}

export type WatchdogController = {
  snapshot(): WatchdogSnapshot;
  observeHealthy(at?: number): void;
  observeFailure(at?: number): void;
  authorizeRestart(at?: number): { allowed: true; restartNumber: number } | { allowed: false; reason: string };
  authorizeRollback(): { allowed: true; reason: string } | { allowed: false; reason: string };
};
