/**
 * Independent Hyper-V VM worker probe harness.
 *
 * Run on Windows (hosted CI, self-hosted runner or the owner device):
 *   pnpm exec tsx scripts/sandbox/windows-hyperv-vm-probe.ts
 *
 * Behavior (fail-closed):
 * - If the VM worker provider cannot be created with a complete verified
 *   identity, the harness records a bounded `blocked` report and exits 0 with a
 *   warning. It never claims boundary evidence. Hosted GitHub runners are not
 *   expected to support nested virtualization, so this is the expected result
 *   there.
 * - If a provider IS created, the independent worker probe must pass; any
 *   failed or unknown check exits 1.
 *
 * Only bounded facts, digests and check outcomes are written (no stdout/stderr,
 * no secrets). The report path is $RYZE_HYPERV_VM_PROBE_REPORT or
 * ./windows-hyperv-vm-probe.json.
 */
import fs from "node:fs";
import path from "node:path";
import { createWindowsHypervWorkerProvider, readHypervVmConfig } from "../../server/sandboxHypervWorkerProvider";
import { probeWorkerBoundary } from "../../server/sandboxWorkerBoundaryProbe";
import { workerIdentityDigest } from "../../server/sandboxWorkerHost";

const reportPath = process.env.RYZE_HYPERV_VM_PROBE_REPORT ?? path.join(process.cwd(), "windows-hyperv-vm-probe.json");
const report: Record<string, unknown> = { version: "ryze-hyperv-vm-probe-v1", platform: process.platform, runner: process.env.RUNNER_NAME ?? "unknown", status: "blocked" };

async function main() {
  if (process.platform !== "win32") {
    report.reason = "This probe must run on Windows.";
  } else {
    const { problem } = readHypervVmConfig();
    if (problem) {
      report.reason = problem;
    } else {
      const provider = await createWindowsHypervWorkerProvider();
      if (!provider) {
        report.reason = "Worker VM identity could not be verified (VM missing, replaced, runtime unreviewed, network attached or configuration incomplete). Boundary evidence is withheld.";
      } else {
        report.identityDigest = workerIdentityDigest(provider.workerIdentity);
        report.workerIdentity = provider.workerIdentity;
        const probe = await probeWorkerBoundary(provider);
        report.status = probe.passed ? "enforced" : "blocked";
        report.probe = { passed: probe.passed, checks: probe.checks, cancellation: probe.cancellation, sourceUnchanged: probe.sourceUnchanged, diagnostics: probe.diagnostics };
      }
    }
  }
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ status: report.status, reason: report.reason ?? null, identityDigest: report.identityDigest ?? null }));
  if (report.status === "enforced") process.exit(0);
  if (report.status === "blocked" && report.probe) process.exit(1);
  console.log("::warning::Hyper-V VM worker boundary not verified on this host; no Windows executable-skill acceptance is claimed.");
  process.exit(0);
}
await main();
