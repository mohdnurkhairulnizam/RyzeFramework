# WP-4 Fix4 — disposable Windows synthetic timing test guide

> **SUPERSEDED — DO NOT RUN FIX4 AGAIN.** Fix4 run `198120928afdbf1e` ended **INVALID** after 4/120 samples with safety-stop code `rolling_mean_over_85`; cleanup succeeded and no timing acceptance metrics were produced. The result is preserved in `docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-198120928afdbf1e.json`. Use the Fix5 guide instead: [`stage-3-wp4-windows-timing-run-guide-fix5-2026-11-30.md`](./stage-3-wp4-windows-timing-run-guide-fix5-2026-11-30.md).

**Authorization:** On 30 November 2026 at `2026-11-30T14:01:05+08:00`, the owner authorized continuation of this bounded WP-4 synthetic test until it is complete. Fix4 is a corrected retry within that same scope. Package SHA-256: `4efb63d09ee946c95661a97e2627af46b464dc1a6897af1652652330965eb7dd`. Package authorization ID: `RYZE-WP4-20261130-FIX4-01`.

**Why Fix4 follows Fix3:** Fix3 run `0fc63bd50078fa85` is **INVALID**, with 37/120 verified samples and no valid timing acceptance result. Its sanitized JSON reports mean CPU 79.143%, p95 85.714%, maximum 100%, a safety-stop flag, and successful cleanup; it does not identify which safety-monitor condition fired. You reported that the laptop stayed responsive, did not feel unusually hot, and you did not press Ctrl+C. The producer pipe-write error came after the supervisor stopped. Changing internet connections should not directly affect the local named pipe, but the available evidence cannot prove the cause.

Fix4 lowers the nominal CPU target from 75% to 68%, without loosening any safety threshold or changing the required measured 65–85% CPU band. On the reported 12 logical processors, this selects 9 workers at the unchanged 90% per-worker duty target. If the measured average is outside 65–85%, the run will be marked invalid; do not add workers or change a safety limit. Fix4 also reports a privacy-safe safety-stop code in the console and sanitized JSON. The Windows test itself has **not** been run for Fix4.

The statement above that Fix4 had not yet run is historical; Fix4 later ran as `198120928afdbf1e` and ended **INVALID** with stop code `rolling_mean_over_85`. See the superseding notice at the top of this file.

## Before you begin

Use a disposable Windows 10/11 profile or VM—not the normal Ryze profile. Use a regular, non-administrator Windows PowerShell 5.1 window. The device must be plugged into AC power, have at least four logical processors, and already have Python 3.8+ with the `py` launcher. Stay with the computer throughout the roughly 65-minute run.

This is a synthetic timing test only. It does not run or install RyzeFramework, access private or live data, install software, change PowerShell execution policy, register a service or scheduled task, or change production settings. Do not reuse the Fix3 package or its temporary folder. If any command stops or reports an error, do not diagnose it or restart the test. Copy all output back to me; I will interpret it and give you the next step.

## 1. Download, verify, and extract Fix4

Download [the Fix4 ZIP](/home/ubuntu/upload/RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix4.zip) into your Windows **Downloads** folder. Open Windows PowerShell 5.1 in the disposable profile/VM. Paste this entire block into that window and press Enter. It checks the ZIP hash, Windows version, Python version, processor count, runner/template hashes, and package authorization before preparing the test folder.

```powershell
$ErrorActionPreference = 'Stop'
$zipPath = Join-Path $env:USERPROFILE 'Downloads\RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix4.zip'
$expectedZipHash = '4efb63d09ee946c95661a97e2627af46b464dc1a6897af1652652330965eb7dd'
$authorizationId = 'RYZE-WP4-20261130-FIX4-01'
$extractRoot = Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX4-01'

if (-not (Test-Path -LiteralPath $zipPath)) {
    throw 'STOP: The Fix4 ZIP is not in Downloads. Copy everything PowerShell printed and send it to me.'
}
$zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($zipHash -ne $expectedZipHash) {
    throw 'STOP: This is not the authorized Fix4 ZIP. Copy everything PowerShell printed and send it to me.'
}

$osInfo = Get-CimInstance Win32_OperatingSystem
if ($osInfo.Caption -notmatch 'Windows 10|Windows 11') {
    throw 'STOP: This is not Windows 10 or Windows 11. Copy everything PowerShell printed and send it to me.'
}

$pythonOutput = & py -3 --version 2>&1
$pythonExitCode = $LASTEXITCODE
$pythonText = $pythonOutput -join ' '
$pythonMatch = [regex]::Match($pythonText, 'Python\s+(\d+)\.(\d+)')
if ($pythonExitCode -ne 0 -or -not $pythonMatch.Success) {
    throw 'STOP: Python 3 could not be checked. Copy everything PowerShell printed and send it to me.'
}
$pythonMajor = [int]$pythonMatch.Groups[1].Value
$pythonMinor = [int]$pythonMatch.Groups[2].Value
if ($pythonMajor -lt 3 -or ($pythonMajor -eq 3 -and $pythonMinor -lt 8)) {
    throw 'STOP: Python 3.8 or newer is required. Do not install anything; copy everything PowerShell printed and send it to me.'
}

$logicalProcessors = (Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
if (-not $logicalProcessors -or $logicalProcessors -lt 4) {
    throw 'STOP: At least four logical processors are required. Copy everything PowerShell printed and send it to me.'
}
if (Test-Path -LiteralPath $extractRoot) {
    throw 'STOP: The Fix4 temporary folder already exists. Do not delete or reuse it; copy everything PowerShell printed and send it to me.'
}

New-Item -ItemType Directory -Path $extractRoot | Out-Null
Expand-Archive -LiteralPath $zipPath -DestinationPath $extractRoot -ErrorAction Stop
$runnerPath = Join-Path $extractRoot 'wp4-synthetic-timing.py'
$templatePath = Join-Path $extractRoot 'stage-3-wp4-windows-timing-results-template-2026-11-29.json'
$manifestPath = Join-Path $extractRoot 'package-manifest.json'
if (-not (Test-Path -LiteralPath $runnerPath)) { throw 'STOP: The runner file is missing. Copy everything PowerShell printed and send it to me.' }
if (-not (Test-Path -LiteralPath $templatePath)) { throw 'STOP: The required dated timing template is missing. Copy everything PowerShell printed and send it to me.' }
if (-not (Test-Path -LiteralPath $manifestPath)) { throw 'STOP: The package manifest is missing. Copy everything PowerShell printed and send it to me.' }

$runnerHash = (Get-FileHash -LiteralPath $runnerPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($runnerHash -ne 'fb6c6e6652c12e2f2d5a48a9e1b15d7edde68866c531124a3bb03ea8183b47b3') {
    throw 'STOP: The runner file hash did not match. Copy everything PowerShell printed and send it to me.'
}
$templateHash = (Get-FileHash -LiteralPath $templatePath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($templateHash -ne '3d8d3f4ab7a6f5255548cc9d6e488a5d7bbff132f0d3b2b889f2f89046d841fe') {
    throw 'STOP: The timing template file hash did not match. Copy everything PowerShell printed and send it to me.'
}
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.ownerAuthorization.authorizationId -ne $authorizationId -or -not $manifest.windowsRunAuthorized) {
    throw 'STOP: The package authorization check did not match. Copy everything PowerShell printed and send it to me.'
}
if ($manifest.changedLoadProfile.nominalCpuTargetPercent -ne 68 -or $manifest.changedLoadProfile.workersForReported12LogicalProcessors -ne 9) {
    throw 'STOP: The Fix4 workload check did not match. Copy everything PowerShell printed and send it to me.'
}

Set-Location -LiteralPath $extractRoot
Write-Output 'READY: The Fix4 package and computer checks passed. The runner is prepared.'
```

If you do not see the **READY** message, stop. Do not install anything, change settings, or run the next block. Send me everything PowerShell printed; you do not need to explain it.

## 2. Start the supervisor in PowerShell window 1

Only after the READY message appears, paste this into the **same window**:

```powershell
Set-Location -LiteralPath (Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX4-01')
py -3 .\wp4-synthetic-timing.py supervisor --owner-authorization-id RYZE-WP4-20261130-FIX4-01 --confirm-disposable --confirm-scope
```

Keep the window open. It should report 9 CPU-only workers on the 12-logical-processor machine, then run a five-minute warm-up. The safety stops are unchanged: it will stop if CPU is above 90% for five consecutive minutes, or if the 60-second rolling or measured mean exceeds 85%. Stay with the computer. If it becomes unusually hot or unresponsive, press **Ctrl+C in window 1** and send me everything it printed.

## 3. Start the producer in PowerShell window 2

During the five-minute warm-up, open a **second regular PowerShell 5.1 window** in the same disposable Windows profile/VM. Paste:

```powershell
Set-Location -LiteralPath (Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX4-01')
```

When window 1 prints a command beginning `py -3 .\wp4-synthetic-timing.py producer`, copy that **whole printed command** into window 2 and press Enter immediately. The supervisor allows up to 120 seconds for that connection. Keep both windows open and stay with the computer. The measurement lasts at least one hour after the producer connects; the whole run takes about 65 minutes.

## 4. Send me the result

When the run ends, send me the final console text from window 1 and attach the sanitized `RyzeFramework-WP4-Windows-<run-id>.json` file from Downloads. If it stops or reports an error, `INVALID`, or `FAIL`, stop and send me the output instead. The console/result will include a short safety-stop code if the load monitor stops the test; you do not need to interpret it.

Do not send raw CSV, credentials, `.env`, private data, databases, backups, or Telegram sessions. A `PASS`, if achieved, is limited to this one disposable synthetic timing test. It does not establish WP-4 runtime acceptance or change Gate 1, Stage 1, or Stage 2 status.
