[CmdletBinding()]
param(
  [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework'),
  [switch]$InstallMemPalaceRuntime
)

$ErrorActionPreference = 'Stop'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$env:Path = (($userPath, $machinePath | Where-Object { $_ }) -join ';')
$SourceDirectory = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$EnvFile = Join-Path $InstallDirectory '.env'
function Assert-CriticalDeploymentFiles([string]$RootDirectory, [string]$Context) {
  $manifestPath = Join-Path $RootDirectory 'scripts\windows\restore-deployment-manifest.json'
  if (-not (Test-Path -LiteralPath $manifestPath)) { throw "$Context is missing the critical restore deployment manifest." }
  try { $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json } catch { throw "$Context has an unreadable critical restore deployment manifest." }
  if ($manifest.format -ne 'ryze-critical-deployment-v1' -or -not $manifest.criticalFiles) { throw "$Context has an invalid critical restore deployment manifest." }
  foreach ($entry in @($manifest.criticalFiles)) {
    if ([string]::IsNullOrWhiteSpace($entry.path) -or $entry.sha256 -notmatch '^[0-9A-Fa-f]{64}$') { throw "$Context has an invalid critical restore manifest entry." }
    $filePath = Join-Path $RootDirectory ($entry.path -replace '/', '\')
    if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { throw "$Context is missing required file $($entry.path)." }
    $actualHash = (Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($actualHash -ne $entry.sha256.ToUpperInvariant()) {
      throw "$Context has an unexpected SHA-256 for $($entry.path). Expected $($entry.sha256.ToUpperInvariant()), found $actualHash. No application files were changed. Re-download the original update ZIP; do not re-zip, edit, or re-save the extracted files, because changing their line endings changes the hash."
    }
  }
}
function Assert-SidecarUpdateSpace([string]$SidecarPath) {
  $minimumFreeGiB = 4
  $driveRoot = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($SidecarPath))
  $drive = [IO.DriveInfo]::GetDrives() | Where-Object { [String]::Equals($_.Name, $driveRoot, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
  if (-not $drive -or -not $drive.IsReady) { throw "Could not verify free space for a new FreeLLMAPI runtime on $driveRoot. No application or sidecar files were changed." }
  $minimumFreeBytes = [long]$minimumFreeGiB * 1GB
  if ($drive.AvailableFreeSpace -lt $minimumFreeBytes) {
    $availableGiB = [Math]::Round($drive.AvailableFreeSpace / 1GB, 2)
    throw "A new FreeLLMAPI runtime requires at least $minimumFreeGiB GiB free on $driveRoot; $availableGiB GiB is available. Free disk space and retry. No application files, active/previous runtime, provider-key data, sidecar.env, state.json, PID, or logs were changed."
  }
}
Assert-CriticalDeploymentFiles $SourceDirectory 'The extracted update package'
$sourceRevisionFile = Join-Path $SourceDirectory 'ryze-source-revision.txt'
if (-not (Test-Path -LiteralPath $sourceRevisionFile -PathType Leaf)) {
  throw 'The extracted update package is missing ryze-source-revision.txt. Download the audited RyzeFramework-source.zip and extract it again; no application files were changed.'
}
$sourceRevision = (Get-Content -LiteralPath $sourceRevisionFile -Raw).Trim()
if ($sourceRevision -notmatch '^[0-9a-fA-F]{40}$') {
  throw 'The extracted update package has an invalid ryze-source-revision.txt. Download the audited RyzeFramework-source.zip and extract it again; no application files were changed.'
}
if (-not $env:LOCALAPPDATA) { throw 'Windows LOCALAPPDATA is unavailable for this account.' }
if (-not (Test-Path -LiteralPath $EnvFile)) { throw "No existing Ryze configuration was found at $InstallDirectory. Use Install-Ryze.cmd for a first-time installation." }
if ([IO.Path]::GetFullPath($SourceDirectory) -eq [IO.Path]::GetFullPath($InstallDirectory)) { throw 'Extract the updated ZIP to a temporary folder; do not run the updater from inside the installed folder.' }
if (-not (Test-Path (Join-Path $SourceDirectory 'scripts\windows\ensure-opencode-config.mjs'))) { throw 'The extracted update package is incomplete. Extract the full Windows Installer ZIP and try again.' }

$doctorScript = Join-Path $SourceDirectory 'scripts\windows\Manage-FreeLLMAPI.ps1'
$sidecarManager = $doctorScript
$sidecarWasRunning = $false
$sidecarNeedsUpdate = $false
$sidecarStatus = $null
if (Test-Path -LiteralPath $doctorScript -PathType Leaf) {
  Write-Host 'Running read-only FreeLLMAPI sidecar Doctor before replacing application files.' -ForegroundColor Cyan
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $doctorScript -Action Doctor -InstallDirectory $SourceDirectory
  if ($LASTEXITCODE -ne 0) { throw 'FreeLLMAPI sidecar Doctor failed. No application files or new sidecar runtime were created.' }
}
if (Test-Path -LiteralPath (Join-Path $SourceDirectory 'vendor\freellmapi\runtime-manifest.json') -PathType Leaf) {
  if (-not (Test-Path -LiteralPath $sidecarManager -PathType Leaf)) { throw 'The update package includes FreeLLMAPI but is missing its sidecar manager. No application files were changed.' }
  $statusOutput = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sidecarManager -Action Status -InstallDirectory $SourceDirectory 2>&1)
  if ($LASTEXITCODE -ne 0) { throw 'Could not determine the managed FreeLLMAPI sidecar state before update. No application files were changed.' }
  try { $sidecarStatus = ($statusOutput -join "`n") | ConvertFrom-Json } catch { throw 'The managed FreeLLMAPI sidecar status was not valid JSON. No application files were changed.' }
  $bundledManifest = Get-Content -LiteralPath (Join-Path $SourceDirectory 'vendor\freellmapi\runtime-manifest.json') -Raw | ConvertFrom-Json
  if ($bundledManifest.format -ne 'ryze-freellmapi-runtime-v1' -or $bundledManifest.version -notmatch '^\d+\.\d+\.\d+$') { throw 'The bundled FreeLLMAPI runtime manifest is invalid. No application files were changed.' }
  $sidecarWasRunning = [bool]$sidecarStatus.running
  $sidecarNeedsUpdate = -not ([bool]$sidecarStatus.installed -and [bool]$sidecarStatus.runtimeComplete -and [string]::Equals([string]$sidecarStatus.installedVersion, [string]$bundledManifest.version, [StringComparison]::Ordinal))
  if ($sidecarNeedsUpdate) {
    Write-Host "A new or incomplete FreeLLMAPI runtime is required; checking available space before changing application files."
    Assert-SidecarUpdateSpace (Join-Path $env:LOCALAPPDATA 'RyzeFramework\freellmapi-sidecar')
  } else {
    Write-Host "FreeLLMAPI $($bundledManifest.version) is already installed and complete; its runtime will not be rebuilt."
  }
}

$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
foreach ($pidName in @('ryze.pid', 'opencode.pid')) {
  $pidFile = Join-Path $DataRoot $pidName
  if (Test-Path -LiteralPath $pidFile) {
    $runningPid = 0
    [void][int]::TryParse((Get-Content -LiteralPath $pidFile -Raw), [ref]$runningPid)
    if ($runningPid -gt 0 -and (Get-Process -Id $runningPid -ErrorAction SilentlyContinue)) {
      throw "Ryze or OpenCode is still running (PID $runningPid). Run Stop-Ryze.cmd from the installed folder, then run this updater again."
    }
  }
}

$WorkerEntry = [IO.Path]::GetFullPath((Join-Path $InstallDirectory 'worker\ryze_telegram_worker.py'))
function Get-RyzeTelegramWorkerProcess([int]$ProcessId) {
  Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
}
function Test-RyzeTelegramWorkerProcess($Candidate) {
  return ($Candidate -and $Candidate.Name -match '^pythonw?\.exe$' -and $Candidate.CommandLine -and
    $Candidate.CommandLine.IndexOf($WorkerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0)
}
$workerProcesses = @(Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and
  $_.CommandLine.IndexOf($WorkerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0
})
foreach ($workerProcess in $workerProcesses) {
  $WorkerProcessId = [int]$workerProcess.ProcessId
  $currentWorker = Get-RyzeTelegramWorkerProcess -ProcessId $WorkerProcessId
  if (-not $currentWorker) {
    Write-Host "Telegram worker PID $WorkerProcessId had already exited."
    continue
  }
  if (-not (Test-RyzeTelegramWorkerProcess -Candidate $currentWorker)) {
    Write-Host "Telegram worker PID $WorkerProcessId changed identity; leaving the new process untouched."
    continue
  }
  Write-Host "Stopping the existing Ryze Telegram worker (PID $WorkerProcessId) before replacing worker code."
  try {
    Stop-Process -Id $WorkerProcessId -Force -ErrorAction Stop
  } catch {
    $afterStop = Get-RyzeTelegramWorkerProcess -ProcessId $WorkerProcessId
    if (-not $afterStop) {
      Write-Host "Telegram worker PID $WorkerProcessId exited during shutdown."
      continue
    }
    if (-not (Test-RyzeTelegramWorkerProcess -Candidate $afterStop)) {
      Write-Host "Telegram worker PID $WorkerProcessId changed identity; leaving the new process untouched."
      continue
    }
    throw "Telegram worker PID $WorkerProcessId could not be stopped; no application files were updated."
  }
  try { Wait-Process -Id $WorkerProcessId -Timeout 10 -ErrorAction SilentlyContinue } catch { }
  $afterWait = Get-RyzeTelegramWorkerProcess -ProcessId $WorkerProcessId
  if ($afterWait -and (Test-RyzeTelegramWorkerProcess -Candidate $afterWait)) {
    throw "Telegram worker PID $WorkerProcessId could not be stopped; no application files were updated."
  }
  if ($afterWait) {
    Write-Host "Telegram worker PID $WorkerProcessId changed identity after shutdown; leaving the new process untouched."
  }
}

if ($sidecarNeedsUpdate -and $sidecarWasRunning) {
  Write-Host 'Stopping the managed FreeLLMAPI sidecar before replacing its active runtime.' -ForegroundColor Cyan
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sidecarManager -Action Stop -InstallDirectory $SourceDirectory
  if ($LASTEXITCODE -ne 0) { throw 'The managed FreeLLMAPI sidecar could not be stopped. No application files were changed.' }
  $afterStop = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sidecarManager -Action Status -InstallDirectory $SourceDirectory 2>&1)
  if ($LASTEXITCODE -ne 0) { throw 'Could not verify that the managed FreeLLMAPI sidecar stopped. No application files were changed.' }
  try { $afterStopStatus = ($afterStop -join "`n") | ConvertFrom-Json } catch { throw 'The managed FreeLLMAPI post-stop status was not valid JSON. No application files were changed.' }
  if ([bool]$afterStopStatus.running) { throw 'The managed FreeLLMAPI sidecar is still running. No application files were changed.' }
}

$permissionsScript = Join-Path $SourceDirectory 'scripts\windows\Set-RyzeLocalDataPermissions.ps1'
if (-not (Test-Path -LiteralPath $permissionsScript -PathType Leaf)) { throw 'The update package is missing the local-data permissions repair script. No application files were changed.' }
& $permissionsScript -DataRoot $DataRoot

Write-Host 'This update replaces application code only. It preserves the installed .env, SQLite database, local files, and logs.'
Write-Host 'Back up Ryze first if you have not done so recently.' -ForegroundColor Yellow
$excludeDirs = @(
  (Join-Path $SourceDirectory '.git'),
  (Join-Path $SourceDirectory 'node_modules'),
  (Join-Path $SourceDirectory 'dist'),
  (Join-Path $SourceDirectory 'data'),
  (Join-Path $SourceDirectory 'local-storage'),
  (Join-Path $SourceDirectory 'worker\data'),
  (Join-Path $SourceDirectory 'worker\.venv')
)
$robocopyOutput = @(& robocopy.exe $SourceDirectory $InstallDirectory /E /NFL /NDL /NJH /NJS /NC /NS /XD $excludeDirs /XF '.env' '.env.local' '.env.*.local' 2>&1)
$robocopyExit = $LASTEXITCODE
$robocopyOutput | ForEach-Object { Write-Host $_ }
if ($robocopyExit -ge 8) { throw "Copying update files failed (robocopy exit $robocopyExit). Existing local data and configuration were not changed." }
Assert-CriticalDeploymentFiles $InstallDirectory 'The installed Ryze files after update'
$installedRevisionFile = Join-Path $InstallDirectory 'ryze-source-revision.txt'
Copy-Item -LiteralPath $sourceRevisionFile -Destination $installedRevisionFile -Force
$sourceRevision = (Get-Content -LiteralPath $sourceRevisionFile -Raw).Trim()
$installedRevision = (Get-Content -LiteralPath $installedRevisionFile -Raw).Trim()
if ([string]::IsNullOrWhiteSpace($sourceRevision) -or $sourceRevision -ne $installedRevision) {
  throw 'The installed Ryze source revision marker could not be updated or verified.'
}

$workerTokenLine = Get-Content -LiteralPath $EnvFile | Where-Object { $_ -match '^RYZE_WORKER_TOKEN=' } | Select-Object -First 1
if (-not $workerTokenLine -or [string]::IsNullOrWhiteSpace(($workerTokenLine -replace '^RYZE_WORKER_TOKEN=', '').Trim().Trim('"'))) {
  $workerToken = (& node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))").Trim()
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($workerToken)) { throw 'Could not generate the local Telegram worker token.' }
  Add-Content -LiteralPath $EnvFile -Value "RYZE_WORKER_TOKEN=$workerToken" -Encoding UTF8
  Write-Host 'Added a new local Telegram worker token to the existing configuration. Other configuration and data were preserved.' -ForegroundColor Green
}

function Invoke-Pnpm {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$PnpmArgs)
  $pnpm = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
  if (-not $pnpm) {
    throw 'pnpm.cmd was not found. Install pnpm 10.18.0 with npm.cmd, open a new PowerShell window, and rerun the updater.'
  }
  $previousNodeOptions = $env:NODE_OPTIONS
  try {
    $env:NODE_OPTIONS = if ([string]::IsNullOrWhiteSpace($previousNodeOptions)) { '--max-old-space-size=1536' } else { "$previousNodeOptions --max-old-space-size=1536" }
    Write-Host 'Using a bounded 1536 MiB Node.js heap for the dependency/build command.'
    & $pnpm.Source @PnpmArgs
    if ($LASTEXITCODE -ne 0) { throw "pnpm update command failed with exit code $LASTEXITCODE." }
  } finally {
    $env:NODE_OPTIONS = $previousNodeOptions
  }
}

function Assert-SqlitePrebuildPolicy {
  $workspaceConfig = Join-Path $InstallDirectory 'pnpm-workspace.yaml'
  if (-not (Test-Path -LiteralPath $workspaceConfig -PathType Leaf)) {
    throw 'The pnpm workspace policy is missing. Refusing to update dependencies because better-sqlite3 could fall back to node-gyp.'
  }
  $configText = Get-Content -LiteralPath $workspaceConfig -Raw
  if ($configText -notmatch '(?ms)^ignoredBuiltDependencies:\s*\r?\n\s*-\s*better-sqlite3\s*(?:\r?\n|$)') {
    throw 'The pnpm workspace policy does not block better-sqlite3 build scripts. Refusing dependency update to avoid an unexpected node-gyp build.'
  }
}

function Test-ExistingDependencies {
  $sqliteModule = Join-Path $InstallDirectory 'node_modules\better-sqlite3'
  $openCodeExe = Join-Path $InstallDirectory 'node_modules\@opencode\cli\bin\opencode.exe'
  if (-not (Test-Path -LiteralPath $sqliteModule -PathType Container) -or -not (Test-Path -LiteralPath $openCodeExe -PathType Leaf)) {
    return $false
  }
  Push-Location $InstallDirectory
  try {
    & node -e "const Database=require('better-sqlite3'); const db=new Database(':memory:'); db.close();"
    return ($LASTEXITCODE -eq 0)
  } finally { Pop-Location }
}

Push-Location $InstallDirectory
try {
  Assert-SqlitePrebuildPolicy
  if (Test-ExistingDependencies) {
    Write-Host 'Existing locked dependencies are complete and loadable; skipped pnpm install and OpenCode rebuild to avoid unnecessary memory use.' -ForegroundColor Green
  } else {
    Write-Host 'Updating locked application dependencies. Internet access is required.'
    # pnpm-workspace.yaml blocks only better-sqlite3's lifecycle build hook;
    # other approved package setup scripts remain enabled.
    Invoke-Pnpm install --frozen-lockfile --config.node-linker=hoisted --child-concurrency=1 --network-concurrency=1
    Write-Host 'Preparing the OpenCode Windows sidecar.'
    Invoke-Pnpm rebuild @opencode/cli --config.node-linker=hoisted --child-concurrency=1 --network-concurrency=1
  }
  Write-Host 'Checking the packaged SQLite runtime; no C++ build tools are required.'
  & node -e "const path=require.resolve('better-sqlite3'); const Database=require('better-sqlite3'); const db=new Database(':memory:'); db.close(); console.log(path);"
  if ($LASTEXITCODE -ne 0) { throw 'The installed dependency layout cannot load better-sqlite3; the local database was not opened or deleted.' }
  $openCodeExe = Join-Path $InstallDirectory 'node_modules\@opencode\cli\bin\opencode.exe'
  if (-not (Test-Path -LiteralPath $openCodeExe -PathType Leaf)) { throw 'The OpenCode Windows sidecar is missing after dependency installation; the update is incomplete.' }
  Invoke-Pnpm run build:local
  if (-not (Test-Path -LiteralPath (Join-Path $InstallDirectory 'dist\index.js') -PathType Leaf)) { throw 'The production server bundle dist\index.js was not created; the update is incomplete.' }
  if (-not (Test-Path -LiteralPath $EnvFile)) { throw 'The installed .env is missing after updating; stop and preserve the data folder before taking any further action.' }
} finally { Pop-Location }

Write-Host 'Checking and preparing the Python/MemPalace dependency runtime. Existing SQLite data and configuration are not read or changed.'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory 'scripts\windows\Install-MemPalaceRuntime.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Python/MemPalace dependency setup failed. Resolve the dependency issue and rerun the updater.' }

Write-Host 'Checking and preparing the Browser Use MCP runtime and pinned Chromium browser.'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory 'scripts\windows\Install-BrowserUse.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Automatic Browser Use setup failed. Resolve the dependency issue and rerun the updater.' }

if (Test-Path -LiteralPath (Join-Path $InstallDirectory 'vendor\freellmapi\runtime-manifest.json')) {
  if ($sidecarNeedsUpdate) {
    Write-Host 'Updating the pinned FreeLLMAPI Windows sidecar. Existing provider-key data remains in its separate encrypted database.'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory 'scripts\windows\Manage-FreeLLMAPI.ps1') -Action Install -InstallDirectory $InstallDirectory
    if ($LASTEXITCODE -ne 0) { throw 'FreeLLMAPI sidecar update failed. Existing Ryze configuration and data were preserved.' }
    if ($sidecarWasRunning) {
      Write-Host 'Restarting the managed FreeLLMAPI sidecar after the successful update.' -ForegroundColor Cyan
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory 'scripts\windows\Manage-FreeLLMAPI.ps1') -Action Start -InstallDirectory $InstallDirectory
      if ($LASTEXITCODE -ne 0) { throw 'The FreeLLMAPI sidecar was updated but could not be restarted. Review freellmapi-error.log before starting Ryze.' }
    }
  } else {
    Write-Host 'FreeLLMAPI already matches the pinned version and is complete; skipped npm ci and runtime replacement.' -ForegroundColor Green
  }
} else {
  Write-Host 'This update package does not include the FreeLLMAPI sidecar payload; the existing gateway configuration was preserved.' -ForegroundColor Yellow
}

Write-Host ''
Write-Host 'Ryze has been updated. Your existing configuration and local data were preserved.' -ForegroundColor Green
Write-Host "Start it with: $InstallDirectory\Start-Ryze.cmd"
Write-Host 'If FreeLLMAPI was already configured, its upstream provider-key database remains separate and unchanged.'
