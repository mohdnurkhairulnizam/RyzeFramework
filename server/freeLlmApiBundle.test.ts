import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

type RuntimeManifest = {
  format: string;
  product: string;
  version: string;
  upstreamRepository: string;
  upstreamCommit: string;
  archive: string;
  archiveSha256: string;
  license: string;
  defaultHost: string;
  defaultPort: number;
  healthPath: string;
};

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const manifestPath = path.join(repositoryRoot, "vendor", "freellmapi", "runtime-manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as RuntimeManifest;
const archivePath = path.join(repositoryRoot, "vendor", "freellmapi", manifest.archive);

describe("bundled FreeLLMAPI runtime boundary", () => {
  it("pins a source payload to a reviewed upstream revision", () => {
    expect(manifest).toMatchObject({
      format: "ryze-freellmapi-runtime-v1",
      product: "FreeLLMAPI",
      version: "0.9.9",
      upstreamRepository: "https://github.com/tashfeenahmed/freellmapi",
      license: "MIT",
      defaultHost: "127.0.0.1",
      defaultPort: 31415,
      healthPath: "/v1/models",
    });
    expect(manifest.upstreamCommit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("matches the checked-in archive checksum and contains the upstream license", () => {
    expect(existsSync(archivePath)).toBe(true);
    const archive = readFileSync(archivePath);
    expect(createHash("sha256").update(archive).digest("hex")).toBe(manifest.archiveSha256);
    const files = execFileSync("tar", ["-tzf", archivePath], { encoding: "utf8" });
    expect(files.split(/\r?\n/).some(file => /(^|\/)LICENSE$/.test(file))).toBe(true);
  });

  it("keeps provider keys outside the Ryze bundle contract", () => {
    const serializedManifest = readFileSync(manifestPath, "utf8");
    expect(serializedManifest).not.toMatch(/api[_-]?key|ENCRYPTION_KEY|freeapi\.db/i);
    expect(manifest.databaseBoundary).toMatch(/separate|FreeLLMAPI/i);
  });

  it("uses unique runtime revisions instead of deleting a same-version tree", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8");
    expect(manager).toContain("$Manifest.version + '-' + $revision");
    expect(manager).toContain("Remove-DevelopmentMetadata $extracted.FullName");
    expect(manager).not.toContain("$versionPath) { Repair-TreePermissions $versionPath; Remove-Item -LiteralPath $versionPath");
  });

  it("repairs protected configuration before reading it and rewires moved Windows junctions", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8");
    expect(manager.indexOf("Repair-SidecarPermissions }\n  if (Test-Path -LiteralPath $SidecarEnv")).toBeGreaterThan(-1);
    expect(manager).toContain("catch [System.UnauthorizedAccessException]");
    expect(manager).toContain("Repair-ExactFileAcl $SidecarEnv");
    expect(manager).toContain("$managedPath -ne $SidecarRoot");
    expect(manager).toContain("$recurse = $isContainer -and $managedPath -ne $SidecarRoot");
    expect(manager).toContain("Ensure-WorkspaceLinks $CurrentPath");
    expect(manager).toContain("cmd.exe /d /c \"rmdir");
    expect(manager).toContain("Junctions contain absolute Windows targets");
    expect(manager).not.toMatch(/Remove-Item -LiteralPath \$linkPath/);
  });

  it("ships a cleanup utility that protects the sidecar data boundary", () => {
    const cleanup = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Cleanup-FreeLLMAPI-StaleVersions.ps1"), "utf8");
    expect(cleanup).toContain("$dataRoot = Join-Path $resolvedSidecarRoot 'data'");
    expect(cleanup).toContain("$_.Name -notin @('current', 'previous')");
    expect(cleanup).toContain("freeapi.db");
    expect(existsSync(path.join(repositoryRoot, "Cleanup-FreeLLMAPI-StaleVersions.cmd"))).toBe(true);
  });
});
