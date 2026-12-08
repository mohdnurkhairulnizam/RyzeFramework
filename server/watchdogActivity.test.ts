import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readWatchdogActivity } from "./watchdogActivity";

describe("readWatchdogActivity", () => {
  let directory: string;
  let activityPath: string;
  const now = Date.parse("2026-12-07T00:00:00.000Z");

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ryze-watchdog-activity-"));
    activityPath = join(directory, "activity.json");
  });

  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  const snapshot = (overrides: Record<string, unknown> = {}) => ({
    schemaVersion: 1,
    pid: 4321,
    activity: "monitoring",
    currentService: null,
    updatedAt: "2026-12-06T23:59:55.000Z",
    lastCheckAt: "2026-12-06T23:59:30.000Z",
    serviceStatuses: { ryze: "healthy", browser_bridge: "not_owner_enabled", unexpected: "secret" },
    failureCounts: { ryze: 0, browser_bridge: 0, unexpected: 3 },
    restartCounts: { ryze: 1, browser_bridge: 0 },
    rollbackRequired: false,
    lastRecovery: { service: "ryze", state: "recovered", attempt: 1, finishedAt: "2026-12-06T23:55:00Z" },
    ...overrides,
  });

  it("reports a fresh heartbeat and returns only allowlisted service data", () => {
    writeFileSync(activityPath, JSON.stringify(snapshot()));
    const result = readWatchdogActivity(activityPath, now);
    expect(result.state).toBe("running");
    expect(result.pid).toBe(4321);
    expect(result.serviceStatuses).toEqual({ ryze: "healthy", browser_bridge: "not_owner_enabled" });
    expect(result.failureCounts).toEqual({ ryze: 0, browser_bridge: 0 });
    expect(result.restartCounts).toEqual({ ryze: 1, browser_bridge: 0 });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("marks an old heartbeat stale instead of claiming the watchdog is running", () => {
    writeFileSync(activityPath, JSON.stringify(snapshot({ updatedAt: "2026-12-06T23:58:00.000Z" })));
    expect(readWatchdogActivity(activityPath, now).state).toBe("stale");
  });

  it("shows rollback-required as stopped while retaining the last incident", () => {
    writeFileSync(activityPath, JSON.stringify(snapshot({ activity: "rollback_required", rollbackRequired: true })));
    const result = readWatchdogActivity(activityPath, now);
    expect(result.state).toBe("stopped");
    expect(result.rollbackRequired).toBe(true);
    expect(result.lastRecovery?.state).toBe("recovered");
  });

  it("reports a missing file as not detected and malformed data as unavailable", () => {
    expect(readWatchdogActivity(activityPath, now).state).toBe("not_detected");
    writeFileSync(activityPath, "not-json");
    expect(readWatchdogActivity(activityPath, now).state).toBe("unavailable");
  });

  it("fails closed when no local heartbeat path is available", () => {
    expect(readWatchdogActivity(null, now).state).toBe("not_detected");
  });
});
