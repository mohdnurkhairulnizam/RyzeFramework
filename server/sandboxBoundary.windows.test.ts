import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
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

  it("uses a fresh AppContainer SID per run and removes its temporary ACL grants", async () => {
    const provider = await getVerifiedSandboxProvider();
    expect(provider?.id).toBe("windows-appcontainer-job");
    if (!provider) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ryze-win-sandbox-identity-"));
    try {
      const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const request = {
        command: powershell,
        args: ["-NoProfile", "-NonInteractive", "-Command", "[Console]::Out.Write('identity-check')"],
        cwd: dir,
        env: {},
        readOnlyPaths: [],
        writablePaths: [dir],
        timeoutMs: 30_000,
      };
      const first = await provider.run(request);
      expect(first.status, first.stderr).toBe("succeeded");
      expect(first.sandboxIdentity).toMatch(/^S-1-15-2-/);
      const firstAcl = spawnSync("icacls.exe", [dir], { encoding: "utf8", windowsHide: true });
      expect(firstAcl.status).toBe(0);
      expect(firstAcl.stdout + firstAcl.stderr).not.toContain(first.sandboxIdentity!);

      const second = await provider.run(request);
      expect(second.status, second.stderr).toBe("succeeded");
      expect(second.sandboxIdentity).toMatch(/^S-1-15-2-/);
      expect(second.sandboxIdentity).not.toBe(first.sandboxIdentity);
      const secondAcl = spawnSync("icacls.exe", [dir], { encoding: "utf8", windowsHide: true });
      expect(secondAcl.status).toBe(0);
      expect(secondAcl.stdout + secondAcl.stderr).not.toContain(first.sandboxIdentity!);
      expect(secondAcl.stdout + secondAcl.stderr).not.toContain(second.sandboxIdentity!);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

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
      const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const childScript = path.join(dir, "child.ps1");
      const parentScript = path.join(dir, "parent.ps1");
      const marker = path.join(dir, "child.txt");
      fs.writeFileSync(childScript, "[System.Threading.Thread]::Sleep(4000); [System.IO.File]::WriteAllText($env:RYZE_CHILD_MARKER, 'alive')\n");
      fs.writeFileSync(parentScript, [
        "$info = [System.Diagnostics.ProcessStartInfo]::new()",
        "$info.FileName = $env:RYZE_PROBE_POWERSHELL",
        "$info.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' + [char]34 + $env:RYZE_CHILD_SCRIPT + [char]34",
        "$info.UseShellExecute = $false",
        "$info.CreateNoWindow = $true",
        "[void][System.Diagnostics.Process]::Start($info)",
        "[System.Threading.Thread]::Sleep(60000)",
        "",
      ].join("\n"));
      const running = provider.run({
        command: powershell,
        args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", parentScript],
        cwd: dir,
        env: { TEMP: dir, TMP: dir, RYZE_CHILD_MARKER: marker, RYZE_PROBE_POWERSHELL: powershell, RYZE_CHILD_SCRIPT: childScript },
        readOnlyPaths: [],
        writablePaths: [dir],
        timeoutMs: 90_000,
        signal: controller.signal,
      });
      await new Promise(resolve => setTimeout(resolve, 1500));
      controller.abort();
      const result = await running;
      expect(result.status).toBe("cancelled");
      expect(result.sandboxIdentity).toMatch(/^S-1-15-2-/);
      await new Promise(resolve => setTimeout(resolve, 5000));
      expect(fs.existsSync(marker)).toBe(false);
      const acl = spawnSync("icacls.exe", [dir], { encoding: "utf8", windowsHide: true });
      expect(acl.status).toBe(0);
      expect(acl.stdout + acl.stderr).not.toContain(result.sandboxIdentity!);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
