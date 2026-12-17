import { describe, expect, it } from "vitest";
import { assertResearchNetworkBoundary, inspectResearchNetworkBoundary, resolveResearchNetworkBoundary } from "./governedResearchNetworkBoundary";

describe.skipIf(process.platform !== "win32")("Windows researcher network boundary", () => {
  it("reports an enforced researcher boundary only after the AppContainer and Job Object probe passes", async () => {
    const boundary = await resolveResearchNetworkBoundary();
    expect(boundary.status, boundary.reason ?? JSON.stringify(boundary)).toBe("enforced");
    expect(boundary.mechanism).toContain("verified-os-sandbox-tool-execution");
    expect(boundary.providerEgress).toBe("broker-required");
    expect(boundary.descendantCoverage).toBe("verified");
    expect(boundary.sandbox).toMatchObject({ provider: "windows-appcontainer-job", probePassed: true });
  }, 180_000);

  it("fails closed before a researcher process can start when no OS boundary is provisioned", () => {
    const boundary = inspectResearchNetworkBoundary();
    expect(boundary.status).toBe("blocked");
    expect(boundary.mechanism).toBe("no-provisioned-windows-os-network-boundary");
    expect(boundary.providerEgress).toBe("broker-required");
    expect(boundary.childProcessCoverage).toBe("not-verified");
    expect(() => assertResearchNetworkBoundary()).toThrow(/Researcher network boundary unavailable/);
  });
});
