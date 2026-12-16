import { afterEach, describe, expect, it, vi } from "vitest";
import { assertResearchNetworkBoundary, inspectResearchNetworkBoundary } from "./governedResearchNetworkBoundary";

afterEach(() => vi.unstubAllEnvs());

describe("governed researcher network boundary", () => {
  it("never treats the metadata environment variable as OS enforcement", () => {
    vi.stubEnv("RYZE_NETWORK_POLICY", "deny");
    const boundary = inspectResearchNetworkBoundary();
    expect(boundary.status).toBe("blocked");
    expect(boundary.testOnly).not.toBe(true);
    expect(() => assertResearchNetworkBoundary()).toThrow(/network boundary unavailable/);
  });

  it("labels the fake-process escape hatch as test-only and non-isolated", () => {
    vi.stubEnv("RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS", "true");
    vi.stubEnv("VITEST_WORKER_ID", "1");
    const boundary = assertResearchNetworkBoundary();
    expect(boundary).toMatchObject({ status: "blocked", testOnly: true, mechanism: "test-only-fake-process-boundary", childProcessCoverage: "not-verified" });
  });

  it("rejects the fake-process escape hatch outside a test runtime", () => {
    vi.stubEnv("RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS", "true");
    vi.stubEnv("VITEST_WORKER_ID", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => assertResearchNetworkBoundary()).toThrow(/network boundary unavailable/);
  });
});
