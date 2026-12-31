import crypto from "node:crypto";
import { ownerAuthorizedUnsafeBoundary, type VerifiedSandboxProvider } from "./sandboxBoundary";

/**
 * Synthetic provider authorization for Vitest fake-child tests only. The runner
 * enforces that its resolver seam is unavailable outside a Vitest worker, and
 * every returned boundary remains explicitly marked authorized-unsafe.
 */
export function createGovernedTestExecutionFixture() {
  const provider: VerifiedSandboxProvider = {
    id: "unsafe-host",
    mechanism: "owner-authorized-direct-host-execution-uncontained",
    launcherDigest: () => crypto.createHash("sha256").update("test-only-unsafe-host-fixture").digest("hex"),
    run: async () => { throw new Error("The fake-process fixture must never invoke provider.run."); },
  };
  const reason = "TEST ONLY — synthetic fake OpenCode child; not production containment evidence.";
  return {
    boundary: ownerAuthorizedUnsafeBoundary(provider, reason),
    provider,
  };
}
