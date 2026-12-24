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
    browserUseMcpStatus: vi.fn(async () => "connected" as const),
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
      watchdog: { state: "running", pid: 1234, rollbackRequired: false, restartCounts: { ryze: 1 } },
      memory: { mode: "projection-only", enabled: true, searchable: false, failClosed: false, reconciliationStatus: "healthy", canonicalSqliteAvailable: true },
    });
    expect(JSON.stringify(report)).not.toContain("PRIVATE_CONFIGURATION_ERROR");
    expect(JSON.stringify(report)).not.toContain("PRIVATE_MANIFEST_HASH");
  });

  it("keeps unavailable checks bounded and reports the limitation instead of throwing", async () => {
    const report = await inspectSelfCapabilities("/path-that-does-not-exist", {
      listTools: () => [],
      now: () => "fixed",
      integrationStatus: vi.fn(async () => { throw new Error("provider secret and filesystem path"); }),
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
    expect(report.health.memory).toMatchObject({ failClosed: true, reconciliationStatus: "unavailable" });
    expect(JSON.stringify(report)).not.toMatch(/provider secret|private memory/);
  });

  it("shows configured Browser Use tools as connected only when the active MCP registry reports connected", async () => {
    const deps = healthFixtures();
    const connected = await inspectSelfCapabilities("/path-that-does-not-exist", {
      ...deps,
      listTools: () => [{ name: "browser_use_browser_exec", description: "Native browser tool", risk: "L4_CRITICAL", state: "configured_unverified" }],
    });
    expect(connected.health.browserUseMcp).toBe("connected");
    expect(connected.tools[0]).toMatchObject({ name: "browser_use_browser_exec", state: "connected" });

    const failed = await inspectSelfCapabilities("/path-that-does-not-exist", {
      ...deps,
      browserUseMcpStatus: vi.fn(async () => "failed" as const),
      listTools: () => [{ name: "browser_use_browser_exec", description: "Native browser tool", risk: "L4_CRITICAL", state: "configured_unverified" }],
    });
    expect(failed.health.browserUseMcp).toBe("failed");
    expect(failed.tools[0]).toMatchObject({ state: "unavailable" });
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
