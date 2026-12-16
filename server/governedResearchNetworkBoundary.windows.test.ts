import { describe, expect, it } from "vitest";
import { assertResearchNetworkBoundary, inspectResearchNetworkBoundary } from "./governedResearchNetworkBoundary";

describe.skipIf(process.platform !== "win32")("Windows researcher network boundary", () => {
  it("fails closed before a researcher process can start when no OS boundary is provisioned", () => {
    const boundary = inspectResearchNetworkBoundary();
    expect(boundary.status).toBe("blocked");
    expect(boundary.mechanism).toBe("no-provisioned-windows-os-network-boundary");
    expect(boundary.providerEgress).toBe("broker-required");
    expect(boundary.childProcessCoverage).toBe("not-verified");
    expect(() => assertResearchNetworkBoundary()).toThrow(/Researcher network boundary unavailable/);
  });
});
