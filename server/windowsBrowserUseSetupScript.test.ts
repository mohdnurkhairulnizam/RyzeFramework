import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const browserUseInstaller = readFileSync(path.join(root, "scripts", "windows", "Install-BrowserUse.ps1"), "utf8");
const browserBridgeInstaller = readFileSync(path.join(root, "scripts", "windows", "Setup-BrowserBridge.ps1"), "utf8");

describe("Windows Browser Use setup script", () => {
  it("uses the Browser Use CLI when uvx exists and falls back to isolated Python Playwright when it does not", () => {
    expect(browserUseInstaller).toMatch(/if \(Get-Command uvx -ErrorAction SilentlyContinue\)[\s\S]*?& \$BrowserUse install[\s\S]*?else \{[\s\S]*?& \$Python -m pip install[\s\S]*?& \$Python -m playwright install chromium/s);
    expect(browserUseInstaller).toContain("$Python -m pip install --disable-pip-version-check --no-input \"playwright==$PlaywrightVersion\"");
    expect(browserUseInstaller).toContain("$Python -m playwright install chromium");
    expect(browserUseInstaller).toContain("Could not install Chromium in the Browser Use environment.");
  });

  it("keeps the fallback Playwright version aligned with the already-tested Browser Bridge pin", () => {
    const browserUsePin = browserUseInstaller.match(/\$PlaywrightVersion\s*=\s*"([^"]+)"/)?.[1];
    const browserBridgePin = browserBridgeInstaller.match(/'playwright==([^']+)'/)?.[1];
    expect(browserUsePin).toBeTruthy();
    expect(browserUsePin).toBe(browserBridgePin);
  });
});
