import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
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

  it("keeps protected configuration repair explicit and rewires moved Windows junctions", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8");
    expect(manager).toContain("'Repair' { if (Test-Path -LiteralPath $SidecarEnv");
    expect(manager).toContain("cannot be read. Run Manage-FreeLLMAPI.cmd doctor");
    expect(manager).toContain("Repair-ExactFileAcl $SidecarEnv");
    expect(manager).toContain("$managedPath -ne $SidecarRoot");
    expect(manager).toContain("$recurse = $isContainer -and $managedPath -ne $SidecarRoot");
    expect(manager).not.toContain("[pscustomobject]@{ path = $SidecarData; kind = 'container'");
    expect(manager).toContain("Ensure-WorkspaceLinks $CurrentPath");
    expect(manager).toContain("cmd.exe /d /c \"rmdir");
    expect(manager).toContain("Junctions contain absolute Windows targets");
    expect(manager).not.toMatch(/Remove-Item -LiteralPath \$linkPath/);
  });

  it("runs a read-only diagnostic preflight before creating a new sidecar tree", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8").replace(/\r\n/g, "\n");
    const update = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Update-Ryze.ps1"), "utf8").replace(/\r\n/g, "\n");
    expect(manager).toContain("ValidateSet('Install','Verify','Start','Stop','Restart','Health','Status','Doctor','Repair','Rollback','Backup','Restore')");
    expect(manager).toContain("function Invoke-Doctor()");
    expect(manager).toContain("[IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)");
    expect(manager).toContain("cipher.exe");
    expect(manager).toContain("$result.aclProtected");
    expect(manager).toContain("$result.safe = $resolved.StartsWith($root");
    expect(manager.indexOf("Invoke-Doctor\n  Assert-SidecarInstallSpace\n  New-Item -ItemType Directory -Path $VersionsRoot")).toBeGreaterThan(-1);
    expect(update).toContain("-Action Doctor -InstallDirectory $SourceDirectory");
    expect(update.indexOf("-Action Doctor -InstallDirectory $SourceDirectory")).toBeLessThan(update.indexOf("robocopy.exe $SourceDirectory"));
  });

  it("skips a complete active runtime at the pinned version and preflights disk before an actual sidecar upgrade", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8").replace(/\r\n/g, "\n");
    const update = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Update-Ryze.ps1"), "utf8").replace(/\r\n/g, "\n");
    expect(manager).toContain("function Get-InstalledRuntimeVersion()");
    expect(manager).toContain("$expectedLeaf = [string]$state.version + '-' + [string]$state.revision");
    expect(manager).toContain("if (-not $item.PSIsContainer -or -not $resolvedCurrent.StartsWith($versionsRoot");
    expect(manager).toContain("if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)");
    expect(manager).toContain("installedVersion = (Get-InstalledRuntimeVersion)");
    expect(manager).toContain("runtimeComplete = [bool]($serverComplete -and $clientComplete)");
    expect(manager).toContain("$minimumFreeGiB = 4");
    expect(manager).toContain("The active/previous runtime, provider-key data, sidecar.env, state.json, PID, and logs were not changed.");
    const cleanupStart = manager.indexOf("} catch {\n    if (Test-Path -LiteralPath $stagePath)");
    const cleanupEnd = manager.indexOf("    throw\n  }\n}", cleanupStart);
    const failedInstallCleanup = manager.slice(cleanupStart, cleanupEnd);
    expect(failedInstallCleanup).toContain("Remove-Item -LiteralPath $stagePath -Recurse -Force -ErrorAction Stop");
    expect(failedInstallCleanup).toContain("Remove-Item -LiteralPath $versionPath -Recurse -Force -ErrorAction Stop");
    expect(failedInstallCleanup).not.toMatch(/Remove-Item[^\r\n]*\$(?:SidecarData|SidecarEnv|StatePath|PidPath|CurrentPath|PreviousPath)/);
    expect(update).toContain("$sidecarNeedsUpdate = -not ([bool]$sidecarStatus.installed -and [bool]$sidecarStatus.runtimeComplete");
    expect(update).toContain("if ($sidecarNeedsUpdate) {");
    expect(update).toContain("Assert-SidecarUpdateSpace (Join-Path $env:LOCALAPPDATA 'RyzeFramework\\freellmapi-sidecar')");
    expect(update).toContain("skipped npm ci and runtime replacement");
    expect(update.indexOf("Assert-SidecarUpdateSpace (Join-Path")).toBeLessThan(update.indexOf("robocopy.exe $SourceDirectory"));
    expect(update).toContain("if ($sidecarNeedsUpdate -and $sidecarWasRunning)");
  });

  it("stops the managed sidecar before update and restores its prior running state", () => {
    const update = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Update-Ryze.ps1"), "utf8").replace(/\r\n/g, "\n");
    expect(update).toContain("$sidecarWasRunning = [bool]$sidecarStatus.running");
    expect(update).toContain("-Action Stop -InstallDirectory $SourceDirectory");
    expect(update).toContain("The managed FreeLLMAPI sidecar is still running");
    expect(update).toContain("-Action Start -InstallDirectory $InstallDirectory");
    expect(update.indexOf("-Action Stop -InstallDirectory $SourceDirectory")).toBeLessThan(update.indexOf("robocopy.exe $SourceDirectory"));
  });

  it("treats stale sidecar PIDs safely and hashes readable files with sharing", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8").replace(/\r\n/g, "\n");
    expect(manager).toContain("Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue");
    expect(manager).toContain("$entryPoint = [IO.Path]::GetFullPath");
    expect(manager).toContain("[IO.FileShare]::ReadWrite");
    expect(manager).toContain("$sha256.ComputeHash($stream)");
    expect(manager).not.toContain("The recorded FreeLLMAPI PID does not match the managed sidecar");
  });

  it("stops the sidecar by verified identity and treats exit races as success", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8").replace(/\r\n/g, "\n");
    expect(manager).toContain("function Test-FreeLLMAPIProcess($Candidate)");
    expect(manager).toContain("if (-not (Test-FreeLLMAPIProcess -Candidate $current))");
    expect(manager).toContain("FreeLLMAPI sidecar had already exited.");
    expect(manager).toContain("FreeLLMAPI PID $targetPid changed identity while stopping");
    expect(manager).toContain("the new process was left untouched and the PID file was preserved");
    expect(manager).toContain("if (-not $afterStop)");
    expect(manager).toContain("Start-Sleep -Milliseconds 250");
    expect(manager).toContain("-ArgumentList @($entryPoint)");
    expect(manager).not.toContain("Get-Process -Id $targetPid");
    expect(manager).not.toContain("The managed FreeLLMAPI sidecar could not be stopped cleanly.");
  });

  it("captures native ACL output instead of returning it from Read-SidecarEnv", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8");
    expect(manager).toContain("[hashtable]$values = @{}");
    expect(manager).toContain("return [hashtable]$values");
    expect(manager).toContain("expected a hashtable");
    expect(manager).toContain("Protected configuration SHA-256 before explicit repair");
    expect(manager).toContain("Protected configuration SHA-256 after explicit repair");
    expect(manager).toContain("if (Test-Path -LiteralPath $SidecarEnv -PathType Leaf)");
    expect(manager).toContain("Existing FreeLLMAPI sidecar.env is missing a valid ENCRYPTION_KEY; it was not replaced.");
    expect(manager).toContain("$resetOutput = @(& icacls.exe $Path /reset /C 2>&1)");
    expect(manager).toContain("$grantOutput = @(& icacls.exe @grantArgs 2>&1)");
    expect(manager).toContain("$takeownOutput = @(& takeown.exe /F $Path /D Y /A 2>&1)");
    expect(manager).toContain("if (-not $exists -and -not $entry.required) { continue }");
    expect(manager).toContain("better-sqlite3 binding loaded");
    expect(manager).toContain("esbuild loaded");
  });

  it("allows native build scripts needed by the Windows runtime", () => {
    const workspace = readFileSync(path.join(repositoryRoot, "pnpm-workspace.yaml"), "utf8");
    expect(workspace).toContain("  - better-sqlite3");
    expect(workspace).toContain("  - esbuild");
  });

  it("keeps the Windows startup sidecar existence check PowerShell-safe", () => {
    const startScript = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Start-Ryze.ps1"), "utf8");
    expect(startScript).toContain("if ((Test-Path -LiteralPath $sidecarManager -PathType Leaf) -and (Test-Path -LiteralPath $sidecarManifest -PathType Leaf))");
    expect(startScript).not.toContain("Test-Path -LiteralPath $sidecarManager -PathType Leaf -and Test-Path -LiteralPath $sidecarManifest");
  });

  it("falls back to a checksum-verified official Node.js ZIP when winget cannot provide one", () => {
    const installer = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Install-Ryze.ps1"), "utf8");
    expect(installer).toContain("Get-Command winget.exe -ErrorAction SilentlyContinue");
    expect(installer).toContain("--id OpenJS.NodeJS.LTS --exact --source winget --scope user");
    expect(installer).toContain("--accept-package-agreements --accept-source-agreements --disable-interactivity");
    expect(installer).toContain("Refresh-ProcessPath");
    expect(installer).toContain("Get-SupportedNode");
    expect(installer).toContain("($major -eq 22 -or $major -eq 24)");
    expect(installer).toContain("https://nodejs.org/dist/index.json");
    expect(installer).toContain("SHASUMS256.txt");
    expect(installer).toContain("Get-FileHash -LiteralPath $zipPath -Algorithm SHA256");
    expect(installer).toContain("Add-UserPathEntry $nodeDirectory");
  });

  it("repairs protected-empty data ACLs without recursively granting directory-only ACEs to files", () => {
    const permissions = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Set-RyzeLocalDataPermissions.ps1"), "utf8");
    const installer = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Install-Ryze.ps1"), "utf8");
    const updater = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Update-Ryze.ps1"), "utf8");
    expect(permissions).toContain("${identity}:(OI)(CI)F");
    expect(permissions).toContain("$DataRoot, '/inheritance:r', '/grant:r'");
    expect(permissions).toContain("@($item.FullName, '/reset', '/C', '/Q')");
    expect(permissions).toContain("if ($item.PSIsContainer) { $resetArgs += @('/T', '/L') }");
    expect(permissions).toContain("& $nodeFile.FullName --version");
    expect(installer).toContain("Set-RyzeLocalDataPermissions.ps1') -DataRoot $localData -Force");
    expect(installer.indexOf("Set-RyzeLocalDataPermissions.ps1")).toBeGreaterThan(installer.indexOf("create-local-config.mjs"));
    expect(updater).toContain("Join-Path $SourceDirectory 'scripts\\windows\\Set-RyzeLocalDataPermissions.ps1'");
    expect(updater).toContain("& $permissionsScript -DataRoot $DataRoot");
    expect(updater.indexOf("Set-RyzeLocalDataPermissions.ps1")).toBeLessThan(updater.indexOf("& node"));
    expect(installer).not.toContain("/grant:r \"${identity}:(OI)(CI)F\" /T");
  });

  it("bootstraps the packageManager-pinned pnpm with npm and uses that exact executable", () => {
    const installer = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Install-Ryze.ps1"), "utf8");
    expect(installer).toContain("$packageManifest.packageManager");
    expect(installer).toContain('install --global "pnpm@$pnpmVersion"');
    expect(installer).toContain("$script:PnpmExecutable = $pnpmPath");
    expect(installer).toContain("& $script:PnpmExecutable @PnpmArgs");
    expect(installer).not.toContain("npx.cmd --yes pnpm@10.18.0 @PnpmArgs");
  });

  it("resolves the pinned Windows pnpm executable directly", () => {
    const installer = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Install-Ryze.ps1"), "utf8");
    expect(installer).toContain("Get-Command pnpm.cmd -ErrorAction SilentlyContinue");
    expect(installer).toContain("& $script:PnpmExecutable @PnpmArgs");
    expect(installer).not.toContain("npx.cmd --yes pnpm@10.18.0 @PnpmArgs");
  });

  it("prepares the Python runtime before allowing local configuration to be created", () => {
    const installer = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Install-Ryze.ps1"), "utf8");
    const pythonSetup = installer.indexOf("Install-MemPalaceRuntime.ps1");
    const localConfig = installer.indexOf("create-local-config.mjs");
    expect(pythonSetup).toBeGreaterThanOrEqual(0);
    expect(localConfig).toBeGreaterThan(pythonSetup);
    expect(installer).toContain("No local .env has been created");
    const pythonInstaller = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Install-MemPalaceRuntime.ps1"), "utf8");
    expect(pythonInstaller).toContain("Refresh-ProcessPath");
  });

  it("refreshes the current user's PATH before starting, updating, or managing sidecars", () => {
    for (const scriptName of ["Start-Ryze.ps1", "Update-Ryze.ps1", "Manage-FreeLLMAPI.ps1"]) {
      const script = readFileSync(path.join(repositoryRoot, "scripts", "windows", scriptName), "utf8");
      expect(script).toContain("[Environment]::GetEnvironmentVariable('Path', 'User')");
      expect(script).toContain("[Environment]::GetEnvironmentVariable('Path', 'Machine')");
      expect(script).toContain("$env:Path = (($userPath, $machinePath | Where-Object { $_ }) -join ';')");
    }
  });

  it("rejects unparenthesized Test-Path conjunctions across every Windows PowerShell script", () => {
    const unsafe: string[] = [];
    for (const scriptPath of readdirSync(path.join(repositoryRoot, "scripts", "windows"))) {
      if (!scriptPath.endsWith(".ps1")) continue;
      const source = readFileSync(path.join(repositoryRoot, "scripts", "windows", scriptPath), "utf8");
      for (const [lineNumber, line] of source.split(/\r?\n/).entries()) {
        if (/Test-Path\s+-LiteralPath[^\r\n]*\s-(?:and|or)\s+Test-Path\s+-LiteralPath/.test(line)) {
          unsafe.push(`${scriptPath}:${lineNumber + 1}`);
        }
      }
    }
    expect(unsafe).toEqual([]);
  });

  it("keeps shipped PowerShell sources ASCII-only for Windows PowerShell 5.1", () => {
    const scriptsDirectory = path.join(repositoryRoot, "scripts", "windows");
    for (const scriptName of readdirSync(scriptsDirectory)) {
      if (!scriptName.endsWith(".ps1")) continue;
      const source = readFileSync(path.join(scriptsDirectory, scriptName));
      expect(source.every((byte) => byte <= 0x7f), `${scriptName} must be ASCII-only`).toBe(true);
    }
  });

  it("handles a Telegram worker exiting during stop/update without touching a reused PID", () => {
    for (const scriptName of ["Stop-Ryze.ps1", "Update-Ryze.ps1"]) {
      const source = readFileSync(path.join(repositoryRoot, "scripts", "windows", scriptName), "utf8");
      expect(source).toContain("function Get-RyzeTelegramWorkerProcess");
      expect(source).toContain("function Test-RyzeTelegramWorkerProcess");
      expect(source).toContain("if (-not $currentWorker)");
      expect(source).toContain("if (-not (Test-RyzeTelegramWorkerProcess -Candidate $currentWorker))");
      expect(source).toContain("if ($afterWait -and (Test-RyzeTelegramWorkerProcess -Candidate $afterWait))");
      expect(source).toContain("leaving the new process untouched.");
      expect(source).not.toContain("if (Get-Process -Id $workerProcess.ProcessId");
    }
    const stop = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Stop-Ryze.ps1"), "utf8");
    expect(stop).toContain("[string]$InstallRoot");
    expect(stop).toContain("if ([string]::IsNullOrWhiteSpace($InstallRoot))");
    expect(stop).toContain("$InstallRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)");
    expect(stop).toContain("Join-Path $InstallRoot 'scripts\\windows\\Stop-Watchdog.cmd'");
    expect(stop).toContain("$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)");
    expect(stop).toContain("function Get-RyzeTimerProcess");
    expect(stop).toContain("function Test-RyzeTimerProcess");
    expect(stop).toContain("Ryze timer runner PID $timerPid had already exited.");
    expect(stop).toContain("Ryze timer runner PID $timerPid changed identity");
    expect(stop).not.toContain("if (Get-Process -Id $timerProcess.ProcessId");
  });

  it("uses a bounded explicit Node heap for Windows dependency and build commands", () => {
    for (const scriptName of ["Install-Ryze.ps1", "Update-Ryze.ps1"]) {
      const source = readFileSync(path.join(repositoryRoot, "scripts", "windows", scriptName), "utf8");
      expect(source).toContain("--max-old-space-size=1536");
      expect(source).toContain("bounded 1536 MiB Node.js heap");
      expect(source).toContain("$env:NODE_OPTIONS = $previousNodeOptions");
    }
    const updater = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Update-Ryze.ps1"), "utf8");
    expect(updater).toContain("function Test-ExistingDependencies");
    expect(updater).toContain("skipped pnpm install and OpenCode rebuild");
    expect(updater).toContain("--child-concurrency=1 --network-concurrency=1");
  });

  it("validates the source revision marker before copying and verifies it after robocopy", () => {
    const updater = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Update-Ryze.ps1"), "utf8").replace(/\r\n/g, "\n");
    const sourceValidation = updater.indexOf("if (-not (Test-Path -LiteralPath $sourceRevisionFile -PathType Leaf))");
    const robocopy = updater.indexOf("robocopy.exe $SourceDirectory");
    const installedManifestValidation = updater.indexOf("Assert-CriticalDeploymentFiles $InstallDirectory");
    const markerCopy = updater.indexOf("Copy-Item -LiteralPath $sourceRevisionFile -Destination $installedRevisionFile -Force");

    expect(sourceValidation).toBeGreaterThan(updater.indexOf("Assert-CriticalDeploymentFiles $SourceDirectory"));
    expect(sourceValidation).toBeLessThan(robocopy);
    expect(updater).toContain("$sourceRevision -notmatch '^[0-9a-fA-F]{40}$'");
    expect(updater).toContain("missing ryze-source-revision.txt. Download the audited RyzeFramework-source.zip");
    expect(updater).toContain("Copy-Item -LiteralPath $sourceRevisionFile -Destination $installedRevisionFile -Force");
    expect(updater).toContain("$sourceRevision -ne $installedRevision");
    expect(markerCopy).toBeGreaterThan(installedManifestValidation);
  });

  it("covers the Windows Start-Ryze.cmd to managed sidecar startup chain", () => {
    const cmd = readFileSync(path.join(repositoryRoot, "Start-Ryze.cmd"), "utf8");
    const startScript = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Start-Ryze.ps1"), "utf8");
    expect(cmd).toContain('set "SCRIPT=%~dp0scripts\\windows\\Start-Ryze.ps1"');
    expect(cmd).toContain('powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%"');
    expect(startScript).toContain("$sidecarManager = Join-Path $InstallDirectory 'scripts\\windows\\Manage-FreeLLMAPI.ps1'");
    expect(startScript).toContain("$sidecarManifest = Join-Path $InstallDirectory 'vendor\\freellmapi\\runtime-manifest.json'");
    expect(startScript).toContain("-File $sidecarManager -Action Start -InstallDirectory $InstallDirectory");
    expect(startScript).toContain("The managed FreeLLMAPI sidecar could not be started");
    expect(startScript).toContain("--max-old-space-size=1536");
    expect(startScript).toContain("The environment is inherited by the");
  });

  it("stops the watchdog through an identity-safe PowerShell helper", () => {
    const cmd = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Stop-Watchdog.cmd"), "utf8");
    const script = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Stop-Watchdog.ps1"), "utf8");
    expect(cmd).toContain("Stop-Watchdog.ps1");
    expect(cmd).toContain("-File \"%STOP_SCRIPT%\"");
    expect(script).toContain("function Test-WatchdogProcess($Candidate)");
    expect(script).toContain("Watchdog PID $targetPid had already exited.");
    expect(script).toContain("changed identity while stopping");
    expect(script).toContain("the new process was left untouched");
    expect(script).toContain("Start-Sleep -Milliseconds 250");
    expect(script).not.toContain("Get-Process -Id $targetPid");
  });

  it("does not use PowerShell's read-only PID automatic variable", () => {
    const manager = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Manage-FreeLLMAPI.ps1"), "utf8");
    expect(manager).toContain("$recordedPid = 0");
    expect(manager).toContain("[ref]$recordedPid");
    expect(manager).toContain('ProcessId = $recordedPid');
    expect(manager).not.toMatch(/\$pid\s*=/i);
    expect(manager).not.toMatch(/\[ref\]\$pid\b/i);
  });

  it("keeps FreeLLMAPI profile transactions synchronous for better-sqlite3", () => {
    const db = readFileSync(path.join(repositoryRoot, "server", "db.ts"), "utf8");
    expect(db).not.toMatch(/db\.transaction\(async\s+tx\s*=>/);
    expect(db).toContain("tx.insert(ryzeFreeLlmApiProfiles)");
    expect(db).toContain(".onConflictDoUpdate");
    expect(db).toContain(".run();");
  });

  it("ships a cleanup utility that protects the sidecar data boundary", () => {
    const cleanup = readFileSync(path.join(repositoryRoot, "scripts", "windows", "Cleanup-FreeLLMAPI-StaleVersions.ps1"), "utf8");
    expect(cleanup).toContain("$dataRoot = Join-Path $resolvedSidecarRoot 'data'");
    expect(cleanup).toContain("$_.Name -notin @('current', 'previous')");
    expect(cleanup).toContain("freeapi.db");
    expect(existsSync(path.join(repositoryRoot, "Cleanup-FreeLLMAPI-StaleVersions.cmd"))).toBe(true);
  });
});
