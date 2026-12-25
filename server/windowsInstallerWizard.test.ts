import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const inno = readFileSync(new URL("../installer/RyzeFramework.iss", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/windows-installer.yml", import.meta.url), "utf8");

describe("Windows combined installer wizard", () => {
  it("always presents the mode choice before target-directory selection", () => {
    expect(inno).toContain("DisableDirPage=no");
    expect(inno).toContain("UsePreviousAppDir=yes");
    expect(inno).toMatch(/CreateInputOptionPage\(wpWelcome,/);
    expect(inno).toContain("InstallModePage.Add('New installation')");
    expect(inno).toContain("InstallModePage.Add('Update existing installation')");
    expect(inno).toContain("if CurPageID = wpSelectDir then");
  });

  it("dispatches only the selected safe installer path and validates existing configuration", () => {
    expect(inno).toContain("Check: ShouldRunNewInstall");
    expect(inno).toContain("Check: ShouldRunUpdateInstall");
    expect(inno).toContain("if FileExists(AddBackslash(WizardDirValue) + '.env') then");
    expect(inno).toContain("(InstallModePage.SelectedValueIndex = 0) and FileExists(EnvFile)");
    expect(inno).toContain("(InstallModePage.SelectedValueIndex = 1) and not FileExists(EnvFile)");
    expect(inno).toContain("Update-Ryze.ps1");
    expect(inno).toContain("Install-Ryze.ps1");
  });

  it("names the executable as the combined installer and documents all artifact roles", () => {
    expect(inno).toContain("OutputBaseFilename=RyzeFramework-Windows-x64-Installer");
    expect(workflow).toContain("RyzeFramework-Windows-x64-Installer.exe");
    expect(workflow).toContain("RyzeFramework-Windows-x64-Installer-${{ github.sha }}");
    expect(workflow).toContain("README-Installer.txt");
    expect(workflow).toContain("RyzeFramework-source.zip");
    expect(workflow).toContain("RyzeFramework-Windows-x64-UpdatePackage.zip");
    expect(workflow).toContain("New installation");
    expect(workflow).toContain("Update existing installation");
  });
});
