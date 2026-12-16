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

export type ResolvedResearchNetworkBoundary = {
  status: "enforced" | "blocked";
  mechanism: string;
  sandbox: { provider: string; mechanism: string; launcherDigest: string; helperDigest: string; probePassed: boolean } | null;
  providerEgress: "broker-required";
  descendantCoverage: "verified" | "not-verified";
  reason?: string;
};

/**
 * Production research boundary resolution (async). It is `enforced` only when the
 * independent OS sandbox probe has demonstrated that sandboxed tool execution has
 * no network, default-deny filesystem access and descendant coverage; provider
 * fetches are then reachable only through the allowlisted egress broker.
 */
export async function resolveResearchNetworkBoundary(): Promise<ResolvedResearchNetworkBoundary> {
  if (process.env.RYZE_FORCE_RESEARCH_BOUNDARY_UNAVAILABLE === "true" && (process.env.VITEST_WORKER_ID || process.env.NODE_ENV === "test")) {
    return { status: "blocked", mechanism: "test-forced-unavailable", sandbox: null, providerEgress: "broker-required", descendantCoverage: "not-verified", reason: "Vitest forced-unavailable seam: no verified researcher boundary in this test." };
  }
  const legacy = inspectResearchNetworkBoundary();
  if (legacy.testOnly) {
    return { status: "blocked", mechanism: "test-only-fake-process-boundary", sandbox: null, providerEgress: "broker-required", descendantCoverage: "not-verified", reason: "Vitest-only seam: not production network isolation." };
  }
  const { inspectSandboxBoundary } = await import("./sandboxBoundary");
  const { sandboxedResearchEvidence } = await import("./governedSandboxedResearch");
  const boundary = await inspectSandboxBoundary();
  const evidence = await sandboxedResearchEvidence();
  if (boundary.status !== "enforced" || !evidence.available) {
    return { status: "blocked", mechanism: boundary.mechanism, sandbox: null, providerEgress: "broker-required", descendantCoverage: "not-verified", reason: boundary.reason ?? "No verified OS sandbox provider for researcher tool execution." };
  }
  return {
    status: "enforced",
    mechanism: `verified-os-sandbox-tool-execution:${evidence.mechanism}+allowlisted-egress-broker`,
    sandbox: { provider: evidence.provider, mechanism: evidence.mechanism, launcherDigest: evidence.launcherDigest, helperDigest: evidence.helperDigest, probePassed: true },
    providerEgress: "broker-required",
    descendantCoverage: "verified",
  };
}
