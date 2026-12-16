import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getVerifiedSandboxProvider, inspectSandboxBoundary, resetSandboxProbeCache } from "./sandboxBoundary";

/**
 * Windows acceptance for the AppContainer + Job Object boundary.
 *
 * This runs on the hosted windows-2022 runner. It is repository-runner
 * acceptance, not owner-laptop acceptance.
 */
describe.skipIf(process.platform !== "win32")("Windows AppContainer + Job Object sandbox boundary", () => {
  afterEach(() => resetSandboxProbeCache());

  it("independently demonstrates network, filesystem and descendant isolation", async () => {
    const boundary = await inspectSandboxBoundary({ force: true });
    expect(boundary.status, `${boundary.reason ?? ""} | ${JSON.stringify(boundary.evidence?.checks)}`).toBe("enforced");
    expect(boundary.provider).toBe("windows-appcontainer-job");
    expect(boundary.childProcessCoverage).toBe("verified");
    expect(boundary.filesystemIsolation).toBe("verified");
  }, 180_000);

  it("allows a granted command to run and write only inside its writable root", async () => {
    const provider = await getVerifiedSandboxProvider();
    expect(provider?.id).toBe("windows-appcontainer-job");
    if (!provider) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-win-sandbox-run-"));
    try {
      // Node.js cannot start inside an AppContainer (V8 aborts), so the granted command is PowerShell.
    const script = path.join(dir, "granted.ps1");
    fs.writeFileSync(script, `Write-Output "inside"\n[System.IO.File]::WriteAllText("${path.join(dir, "out.txt").replaceAll("\\", "\\\\")}", "ok")\n`);
    const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const result = await provider.run({ command: powershell, args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], cwd: dir, env: {}, readOnlyPaths: [], writablePaths: [dir], timeoutMs: 60_000 });
      expect(result.status, result.stderr).toBe("succeeded");
      expect(result.stdout).toContain("inside");
      expect(fs.readFileSync(path.join(dir, "out.txt"), "utf8")).toBe("ok");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("terminates the entire descendant tree when the launcher is cancelled", async () => {
    const provider = await getVerifiedSandboxProvider();
    if (!provider) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-win-sandbox-cancel-"));
    const controller = new AbortController();
    try {
      const script = "const {spawn}=require('node:child_process');spawn(process.execPath,['-e',\"setTimeout(()=>require('fs').writeFileSync(process.env.TEMP+'/child.txt','alive'),2500)\"],{stdio:'ignore'});setTimeout(()=>{},60000)";
      const running = provider.run({ command: process.execPath, args: ["-e", script], cwd: dir, env: { TEMP: dir, TMP: dir }, readOnlyPaths: [path.dirname(process.execPath)], writablePaths: [dir], timeoutMs: 90_000, signal: controller.signal });
      await new Promise(resolve => setTimeout(resolve, 1500));
      controller.abort();
      const result = await running;
      expect(result.status).toBe("cancelled");
      await new Promise(resolve => setTimeout(resolve, 5000));
      expect(fs.existsSync(path.join(dir, "child.txt"))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
