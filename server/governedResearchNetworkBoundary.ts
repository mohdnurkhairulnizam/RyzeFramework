export type ResearchNetworkBoundaryStatus = "enforced" | "blocked";

export type ResearchNetworkBoundary = {
  status: ResearchNetworkBoundaryStatus;
  platform: NodeJS.Platform;
  mechanism: string;
  providerEgress: "none" | "broker-required";
  childProcessCoverage: "inherited" | "not-verified";
  reason?: string;
  testOnly?: boolean;
};

const TEST_ONLY_UNENFORCED = "RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS";

function isTestOnlyBypassEnabled() {
  return process.env[TEST_ONLY_UNENFORCED] === "true" && Boolean(process.env.VITEST_WORKER_ID || process.env.NODE_ENV === "test");
}

/**
 * Return the only research network states that may be used by production code.
 *
 * Windows AppContainer/WFP enforcement is intentionally not inferred from an
 * environment variable, an ACL, or a prompt. A future implementation must
 * supply a native launcher or broker that can be independently verified here.
 */
export function inspectResearchNetworkBoundary(): ResearchNetworkBoundary {
  if (isTestOnlyBypassEnabled()) {
    return {
      status: "blocked",
      platform: process.platform,
      mechanism: "test-only-fake-process-boundary",
      providerEgress: "none",
      childProcessCoverage: "not-verified",
      reason: "Synthetic tests may exercise orchestration with a fake OpenCode process; this is not production network isolation.",
      testOnly: true,
    };
  }
  return {
    status: "blocked",
    platform: process.platform,
    mechanism: process.platform === "win32" ? "no-provisioned-windows-os-network-boundary" : "no-provisioned-os-network-boundary",
    providerEgress: "broker-required",
    childProcessCoverage: "not-verified",
    reason: process.platform === "win32"
      ? "Windows researcher launch is blocked because this per-user installation has no verified AppContainer/WFP/broker boundary. RYZE_NETWORK_POLICY is metadata only."
      : "Researcher launch is blocked because no OS network namespace, sandbox, or broker boundary is provisioned.",
  };
}

export function assertResearchNetworkBoundary(): ResearchNetworkBoundary {
  const boundary = inspectResearchNetworkBoundary();
  if (boundary.testOnly) return boundary;
  if (boundary.status !== "enforced") throw new Error(`Researcher network boundary unavailable: ${boundary.reason}`);
  return boundary;
}
