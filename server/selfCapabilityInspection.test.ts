import { describe, expect, it, vi } from "vitest";
import { inspectSelfCapabilities, requestSelfCapabilityInspection } from "./selfCapabilityInspection";

function healthFixtures() {
  return {
    integrationStatus: vi.fn(async () => ({
      localMode: true,
      openCode: "connected" as const,
      freeLlmApi: "unauthorized" as const,
      chatReady: false,
    })),
    browserBridgeStatus: vi.fn(async () => ({
      prepared: true,
      running: true,
      supervised: false,
      health: "healthy" as const,
      directory: "C:/private/browser-bridge",
      origin: "http://127.0.0.1:8000",
      path: "/health",
      checkedAt: "2026-12-12T00:00:00.000Z",
      startOnRyzeStart: true,
    })),
    watchdogActivity: vi.fn(() => ({
      state: "running" as const,
      pid: 1234,
      activity: "monitoring" as const,
      currentService: null,
      updatedAt: "2026-12-12T00:00:00.000Z",
      lastCheckAt: "2026-12-12T00:00:00.000Z",
      serviceStatuses: { ryze: "healthy" as const, opencode: "healthy" as const },
      failureCounts: { ryze: 0 },
      restartCounts: { ryze: 1 },
      rollbackRequired: false,
      lastRecovery: null,
    })),
    memoryHealth: vi.fn(async () => ({
      mode: "projection-only",
      enabled: true,
      searchable: false,
      failClosed: false,
      reconciliationStatus: "healthy",
      canonicalSqliteAvailable: true,
      configurationError: "PRIVATE_CONFIGURATION_ERROR",
      manifestSha256: "PRIVATE_MANIFEST_HASH",
    })),
  };
}

describe("WP-6 owner-scoped self-capability inspection", () => {
  it("returns a plain-language report with bounded health and safe status fields", async () => {
    const deps = healthFixtures();
    const report = await inspectSelfCapabilities("/path-that-does-not-exist", {
      ...deps,
      now: () => "2026-12-12T00:00:00.000Z",
      listTools: () => [
        { name: "ryze_get_weather", description: "Read weather", risk: "L0_READ" },
      ],
    });

    expect(report.summary).toMatch(/inspected its registered tools/i);
    expect(report.readOnly).toBe(true);
    expect(report.tools).toEqual([
      { name: "ryze_get_weather", description: "Read weather", risk: "L0_READ", state: "registered" },
    ]);
    expect(report.health).toMatchObject({
      state: "degraded",
      checkedAt: "2026-12-12T00:00:00.000Z",
      integration: { localMode: true, openCode: "connected", freeLlmApi: "unauthorized", chatReady: false },
      browserBridge: { prepared: true, running: true, supervised: false, health: "healthy", startOnRyzeStart: true },
      watchdog: { state: "running", pid: 1234, rollbackRequired: false, restartCounts: { ryze: 1 } },
      memory: { mode: "projection-only", enabled: true, searchable: false, failClosed: false, reconciliationStatus: "healthy", canonicalSqliteAvailable: true },
    });
    expect(JSON.stringify(report)).not.toContain("PRIVATE_CONFIGURATION_ERROR");
    expect(JSON.stringify(report)).not.toContain("PRIVATE_MANIFEST_HASH");
    expect(JSON.stringify(report)).not.toContain("C:/private/browser-bridge");
  });

  it("keeps unavailable checks bounded and reports the limitation instead of throwing", async () => {
    const report = await inspectSelfCapabilities("/path-that-does-not-exist", {
      listTools: () => [],
      now: () => "fixed",
      integrationStatus: vi.fn(async () => { throw new Error("provider secret and filesystem path"); }),
      browserBridgeStatus: vi.fn(async () => { throw new Error("private bridge diagnostics"); }),
      memoryHealth: vi.fn(async () => { throw new Error("private memory diagnostics"); }),
      watchdogActivity: vi.fn(() => ({
        state: "unavailable" as const,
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
      })),
    });

    expect(report.health.state).toBe("degraded");
    expect(report.health.integration).toEqual({ localMode: false, openCode: "unavailable", freeLlmApi: "unavailable", chatReady: false });
    expect(report.health.browserBridge).toMatchObject({ running: false, health: "unreachable" });
    expect(report.health.memory).toMatchObject({ failClosed: true, reconciliationStatus: "unavailable" });
    expect(JSON.stringify(report)).not.toMatch(/provider secret|private bridge|private memory/);
  });

  it("requires a valid authenticated owner before building a request report", async () => {
    const deps = healthFixtures();
    await expect(requestSelfCapabilityInspection(0, deps)).rejects.toThrow(/valid authenticated owner/);
    expect(deps.integrationStatus).not.toHaveBeenCalled();

    const report = await requestSelfCapabilityInspection(7, {
      ...deps,
      now: () => "fixed",
      listTools: () => [],
    });
    expect(report.readOnly).toBe(true);
    expect(deps.integrationStatus).toHaveBeenCalledTimes(1);
  });
});
