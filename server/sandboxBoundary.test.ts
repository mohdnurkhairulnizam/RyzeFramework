import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  boundaryFromEvidence,
  evaluateSandboxProbe,
  getVerifiedSandboxProvider,
  inspectSandboxBoundary,
  ownerAuthorizedUnsafeBoundary,
  probeSandboxProvider,
  resetSandboxProbeCache,
  type SandboxProbeEvidence,
  type VerifiedSandboxProvider,
} from "./sandboxBoundary";

const allDenied = { tcp: "denied", http: "denied", dns: "denied", externalTcp: "denied", writeOutside: "denied", readProtected: "denied", readGranted: "allowed", writeWritable: "allowed", descendantTcp: "denied", descendantDns: "denied", descendantExternalTcp: "denied", descendantWrite: "denied" };

function fakeProvider(probeJson: Record<string, string>, extra: Partial<VerifiedSandboxProvider> = {}): VerifiedSandboxProvider {
  return {
    id: "linux-netns",
    mechanism: "fake-provider",
    launcherDigest: () => "f".repeat(64),
    run: async request => {
      const isProbe = Boolean(request.args[1]?.includes("RYZE_PROBE_JSON"));
      const stdout = isProbe ? `RYZE_PROBE_JSON:${JSON.stringify(probeJson)}\n` : "";
      if (isProbe && request.env.RYZE_PROBE_WRITABLE) fs.writeFileSync(request.env.RYZE_PROBE_WRITABLE, "x");
      return { status: "succeeded", exitCode: 0, stdout, stderr: "", durationMs: 1, processId: 1 };
    },
    ...extra,
  };
}

describe("sandbox probe evaluation", () => {
  it("accepts a fully isolated observation set", () => {
    const checks = evaluateSandboxProbe(allDenied);
    expect(checks.every(check => check.passed)).toBe(true);
    expect(checks).toHaveLength(12);
  });

  it("fails closed when the sandboxed process reaches the network", () => {
    const checks = evaluateSandboxProbe({ ...allDenied, tcp: "allowed" });
    expect(checks.find(check => check.id === "tcp_loopback_connect")?.passed).toBe(false);
    expect(checks.every(check => check.passed)).toBe(false);
  });

  it("fails closed when a descendant process bypasses the boundary", () => {
    expect(evaluateSandboxProbe({ ...allDenied, descendantTcp: "allowed" }).every(check => check.passed)).toBe(false);
    expect(evaluateSandboxProbe({ ...allDenied, descendantWrite: "allowed" }).every(check => check.passed)).toBe(false);
  });

  it("fails closed when external or descendant DNS/network access is reachable", () => {
    expect(evaluateSandboxProbe({ ...allDenied, externalTcp: "allowed" }).every(check => check.passed)).toBe(false);
    expect(evaluateSandboxProbe({ ...allDenied, descendantDns: "allowed" }).every(check => check.passed)).toBe(false);
    expect(evaluateSandboxProbe({ ...allDenied, descendantExternalTcp: "allowed" }).every(check => check.passed)).toBe(false);
  });

  it("fails closed when the probe produced no observations", () => {
    expect(evaluateSandboxProbe(undefined).every(check => check.passed)).toBe(false);
    expect(evaluateSandboxProbe(undefined).every(check => check.observed === "unknown")).toBe(true);
  });

  it("requires granted paths to remain usable", () => {
    expect(evaluateSandboxProbe({ ...allDenied, readGranted: "denied" }).every(check => check.passed)).toBe(false);
    expect(evaluateSandboxProbe({ ...allDenied, writeWritable: "denied" }).every(check => check.passed)).toBe(false);
  });
});

describe("sandbox boundary resolution", () => {
  afterEach(() => resetSandboxProbeCache());

  it("labels owner-authorized direct host execution as uncontained, never as verified isolation", async () => {
    const { createUnsafeHostProvider } = await import("./sandboxUnsafeHostProvider");
    const boundary = ownerAuthorizedUnsafeBoundary(createUnsafeHostProvider(), "Owner policy permits direct execution.");
    expect(boundary.status).toBe("authorized-unsafe");
    expect(boundary.provider).toBe("unsafe-host");
    expect(boundary.providerEgress).toBe("unrestricted-owner-authorized");
    expect(boundary.childProcessCoverage).toBe("not-verified");
    expect(boundary.filesystemIsolation).toBe("not-verified");
    expect(boundary.evidence?.passed).toBe(false);
    expect(boundary.evidence?.diagnostics).toContain("UNCONTAINED HOST MODE");
  });

  it("reports blocked (never enforced) when the probe output is missing", async () => {
    const evidence = await probeSandboxProvider(fakeProvider({}));
    expect(evidence.passed).toBe(false);
    expect(boundaryFromEvidence(evidence).status).toBe("blocked");
  });

  it("marks a boundary enforced only when every check passes and no probe traffic reached the parent", async () => {
    const evidence = await probeSandboxProvider(fakeProvider(allDenied));
    const boundary = boundaryFromEvidence(evidence);
    expect(boundary.status).toBe("enforced");
    expect(boundary.childProcessCoverage).toBe("verified");
    expect(boundary.filesystemIsolation).toBe("verified");
  });

  it("does not treat a probe that reached the parent listener as isolated", async () => {
    // A provider that ignores the boundary: the probe's real TCP/HTTP attempts reach the parent server.
    const unconfined: VerifiedSandboxProvider = {
      id: "linux-netns", mechanism: "unconfined", launcherDigest: () => "a".repeat(64),
      run: async request => {
        const { spawnSync } = await import("node:child_process");
        const result = spawnSync(request.command, request.args, { env: { ...process.env, ...request.env }, encoding: "utf8", timeout: 30_000 });
        return { status: "succeeded", exitCode: result.status, stdout: result.stdout, stderr: result.stderr, durationMs: 1, processId: null };
      },
    };
    const evidence = await probeSandboxProvider(unconfined);
    expect(evidence.passed).toBe(false);
    expect(evidence.checks.find(check => check.id === "tcp_loopback_connect")?.observed).toBe("allowed");
  });
});

describe.skipIf(process.platform !== "linux")("Linux verified sandbox provider", () => {
  afterEach(() => resetSandboxProbeCache());

  it("independently demonstrates network, filesystem and descendant isolation", async () => {
    const boundary = await inspectSandboxBoundary({ force: true });
    if (boundary.mechanism === "no-provisioned-os-sandbox-provider") return;
    expect(boundary.status).toBe("enforced");
    expect(boundary.evidence?.checks.every(check => check.passed)).toBe(true);
    expect(boundary.providerEgress).toBe("broker-required");
    const provider = await getVerifiedSandboxProvider();
    expect(provider?.id).toBe("linux-netns");
  });

  it("runs an allowed command and returns its bounded output", async () => {
    const provider = await getVerifiedSandboxProvider();
    if (!provider) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-sandbox-run-test-"));
    try {
      const result = await provider.run({ command: process.execPath, args: ["-e", "console.log('inside'); require('node:fs').writeFileSync(process.env.HOME + '/out.txt', 'ok')"], cwd: dir, env: {}, readOnlyPaths: [], writablePaths: [dir], timeoutMs: 30_000 });
      expect(result.status).toBe("succeeded");
      expect(result.stdout).toContain("inside");
      expect(fs.readFileSync(path.join(dir, "out.txt"), "utf8")).toBe("ok");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("denies reading the owner's secrets outside the granted roots", async () => {
    const provider = await getVerifiedSandboxProvider();
    if (!provider) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-sandbox-secret-test-"));
    const secret = path.join(dir, "secret.env");
    const writable = path.join(dir, "writable");
    fs.mkdirSync(writable);
    fs.writeFileSync(secret, "TOKEN=abc");
    try {
      const script = `try{require('node:fs').readFileSync(${JSON.stringify(secret)});console.log('READ')}catch{console.log('DENIED')}`;
      const result = await provider.run({ command: process.execPath, args: ["-e", script], cwd: writable, env: {}, readOnlyPaths: [], writablePaths: [writable], timeoutMs: 30_000 });
      expect(result.stdout.trim()).toBe("DENIED");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("terminates the whole process tree on cancellation", async () => {
    const provider = await getVerifiedSandboxProvider();
    if (!provider) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-sandbox-cancel-test-"));
    const controller = new AbortController();
    try {
      const script = "require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>require(\\'node:fs\\').writeFileSync(process.env.HOME+\\'/child.txt\\',\\'alive\\'),1500)'],{stdio:'ignore'});setTimeout(()=>{},20000)";
      const running = provider.run({ command: process.execPath, args: ["-e", script], cwd: dir, env: {}, readOnlyPaths: [], writablePaths: [dir], timeoutMs: 30_000, signal: controller.signal });
      await new Promise(resolve => setTimeout(resolve, 500));
      controller.abort();
      const result = await running;
      expect(result.status).toBe("cancelled");
      await new Promise(resolve => setTimeout(resolve, 2500));
      expect(fs.existsSync(path.join(dir, "child.txt"))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});
