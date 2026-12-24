import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const browserUseInstaller = readFileSync(path.join(root, "scripts", "windows", "Install-BrowserUse.ps1"), "utf8");
const pythonRuntimeInstaller = readFileSync(path.join(root, "scripts", "windows", "Install-MemPalaceRuntime.ps1"), "utf8");
const ryzeInstaller = readFileSync(path.join(root, "scripts", "windows", "Install-Ryze.ps1"), "utf8");
const ryzeUpdater = readFileSync(path.join(root, "scripts", "windows", "Update-Ryze.ps1"), "utf8");
const ryzeStarter = readFileSync(path.join(root, "scripts", "windows", "Start-Ryze.ps1"), "utf8");

describe("Windows Browser Use setup script", () => {
  it("uses the Browser Use CLI when uvx exists and falls back to isolated Python Playwright when it does not", () => {
    expect(browserUseInstaller).toMatch(/if \(Get-Command uvx -ErrorAction SilentlyContinue\)[\s\S]*?& \$BrowserUse install[\s\S]*?else \{[\s\S]*?& \$Python -m pip install[\s\S]*?& \$Python -m playwright install chromium/s);
    expect(browserUseInstaller).toContain("$Python -m pip install --disable-pip-version-check --no-input \"playwright==$PlaywrightVersion\"");
    expect(browserUseInstaller).toContain("$Python -m playwright install chromium");
    expect(browserUseInstaller).toContain("Could not install Chromium in the Browser Use environment.");
  });

  it("runs Browser Use setup automatically on fresh install and update", () => {
    for (const script of [ryzeInstaller, ryzeUpdater]) {
      expect(script).toMatch(/Install-BrowserUse\.ps1/);
      expect(script).toMatch(/if \(\$LASTEXITCODE -ne 0\) \{ throw 'Automatic Browser Use setup failed/);
    }
  });

  it("automatically installs a signed per-user Python 3.12 runtime when winget is unavailable or fails", () => {
    expect(pythonRuntimeInstaller).toContain("https://www.python.org/ftp/python/$PythonInstallerVersion/python-$PythonInstallerVersion-amd64.exe");
    expect(pythonRuntimeInstaller).toContain("$PythonInstallerVersion = '3.12.10'");
    expect(pythonRuntimeInstaller).toContain("Get-AuthenticodeSignature -FilePath $installerPath");
    expect(pythonRuntimeInstaller).toMatch(/SignerCertificate\.Subject -notmatch '\^CN=Python Software Foundation/);
    expect(pythonRuntimeInstaller).toMatch(/if \(-not \$pythonCommand\) \{\s*try \{ Install-OfficialPython312; \$pythonCommand = Get-Python312 \}/);
    expect(pythonRuntimeInstaller).toContain("InstallAllUsers=0");
    expect(pythonRuntimeInstaller).toContain("Include_launcher=1");
    expect(ryzeInstaller.indexOf("Install-MemPalaceRuntime.ps1")).toBeLessThan(ryzeInstaller.indexOf("Install-BrowserUse.ps1"));
    expect(browserUseInstaller).toContain('mempalace-runtime\\venv\\Scripts\\python.exe');
    expect(browserUseInstaller).toContain('& $PythonBootstrap -m venv $RuntimeRoot');
    expect(browserUseInstaller).toContain("Browser Use requires the prepared Python 3.12 runtime");
  });

  it("waits for the active Browser Use MCP server and keeps Ryze available in degraded mode if it fails", () => {
    expect(ryzeStarter).toContain("/api/mcp");
    expect(ryzeStarter).toContain("/api/experimental/mcp/browser_use/connect");
    expect(ryzeStarter).toMatch(/Browser Use MCP status is '\$browserUseMcpStatus'.*Ryze will continue/s);
    expect(ryzeStarter).toContain("Browser Use MCP: connected in the active OpenCode runtime");
  });
});
