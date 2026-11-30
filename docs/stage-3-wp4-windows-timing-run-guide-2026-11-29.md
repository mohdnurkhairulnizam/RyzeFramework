# WP-4 Fix3 — disposable Windows synthetic timing test guide

> **Superseded:** Fix3 was later run as `0fc63bd50078fa85` and ended **INVALID** after a safety stop. Do not use the Fix3 instructions below. Use the current [Fix4 copy-paste guide](./stage-3-wp4-windows-timing-run-guide-fix4-2026-11-30.md) instead. The remainder of this file is retained as the historical Fix3 guide.

**Authorization:** On 30 November 2026 at `2026-11-30T14:01:05+08:00`, the owner authorized continuation of this bounded WP-4 synthetic test until it is complete. This guide is for corrected package Fix3 only. Package SHA-256: `b9b0ddf9323923ec8a02421f8cf65d63f3876ef7731e8ae3bbff70629398f6c8`. Package run ID: `RYZE-WP4-20261130-FIX3-01`.

**Why Fix3 exists:** The earlier Fix2 invocation stopped before timing because its ZIP named the template differently from the filename the runner expects. Fix3 contains the template under the required dated filename. The runner source and test workload are unchanged. A static sandbox check confirmed the runner’s template lookup finds the bundled file; the Windows test itself has **not** been run.

## Before you begin

Use a disposable Windows 10/11 profile or VM—not the normal Ryze profile. Use a regular, non-administrator PowerShell window. The Windows device must be plugged into AC power, have at least four logical processors, and already have Python 3.8+ with the `py` launcher. Stay with the computer throughout the roughly 65-minute run.

This is a synthetic timing test only. It does not run or install RyzeFramework, touch private or live data, install software, change PowerShell execution policy, register a service or scheduled task, or change production settings. If a command stops or reports an error, do not diagnose it or restart the test. Copy the output back to me; I will interpret it and give you the next step.

## 1. Download, verify, and extract

Download [the Fix3 ZIP](/home/ubuntu/upload/RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix3.zip) into your Windows **Downloads** folder. Open Windows PowerShell 5.1 in the disposable profile/VM. Paste this entire block into that window and press Enter. It checks the ZIP hash, Windows version, Python version, processor count, runner file, template filename, file hashes, and authorization ID. It extracts the package only if all checks pass.

```powershell
$ErrorActionPreference = 'Stop'
$zipPath = Join-Path $env:USERPROFILE 'Downloads\RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix3.zip'
$expectedZipHash = 'b9b0ddf9323923ec8a02421f8cf65d63f3876ef7731e8ae3bbff70629398f6c8'
$authorizationId = 'RYZE-WP4-20261130-FIX3-01'
$extractRoot = Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX3-01'

if (-not (Test-Path -LiteralPath $zipPath)) {
    throw 'STOP: The Fix3 ZIP is not in Downloads. Copy everything PowerShell printed and send it to me.'
}
$zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($zipHash -ne $expectedZipHash) {
    throw "STOP: This is not the authorized Fix3 ZIP. Copy everything PowerShell printed and send it to me."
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
    throw 'STOP: The Fix3 temporary folder already exists. Do not delete or reuse it; copy everything PowerShell printed and send it to me.'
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
if ($runnerHash -ne '68db588ff2352be07b18e27ab12c13c5815362df9f08feb5586fffc5b7746f34') {
    throw 'STOP: The runner file hash did not match. Copy everything PowerShell printed and send it to me.'
}
$templateHash = (Get-FileHash -LiteralPath $templatePath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($templateHash -ne '487dbdb02d91011ed69a1d207c6f85ed735c21102fbf9ba8207d9fe4f7aee9d5') {
    throw 'STOP: The timing template file hash did not match. Copy everything PowerShell printed and send it to me.'
}
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.ownerAuthorization.authorizationId -ne $authorizationId -or -not $manifest.windowsRunAuthorized) {
    throw 'STOP: The package authorization check did not match. Copy everything PowerShell printed and send it to me.'
}

Set-Location -LiteralPath $extractRoot
Write-Output 'READY: The package and computer checks passed. The Fix3 runner is prepared.'
```

If you do not see the READY message, stop. Do not install anything, change settings, or run the next block. Send me everything PowerShell printed; you do not need to explain it.

## 2. Start the supervisor in PowerShell window 1

Only after the READY message appears, paste this into the **same window**:

```powershell
Set-Location -LiteralPath (Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX3-01')
py -3 .\wp4-synthetic-timing.py supervisor --owner-authorization-id RYZE-WP4-20261130-FIX3-01 --confirm-disposable --confirm-scope
```

Keep the window open. The supervisor checks the AC power connection and the restricted local pipe, then starts bounded CPU-only work and a five-minute warm-up. Stay with the computer. If it becomes unusually hot or unresponsive, press **Ctrl+C in window 1** and send me everything it printed. Do not start the test again yourself.

## 3. Start the producer in PowerShell window 2

While the five-minute warm-up is running, open a **second regular PowerShell 5.1 window** in the same disposable Windows profile/VM. Paste:

```powershell
Set-Location -LiteralPath (Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX3-01')
```

When window 1 prints a command beginning with `py -3 .\wp4-synthetic-timing.py producer`, copy that **whole printed command** into window 2 and press Enter. Do not change anything in that printed command. Keep both windows open and stay with the computer. The measurement lasts at least one hour after warm-up; the complete run takes about 65 minutes.

## 4. Send me the result

When the run ends, send me the final console text from window 1 and attach the sanitized `RyzeFramework-WP4-Windows-<run-id>.json` file from Downloads. If anything stops or reports an error, `INVALID`, or `FAIL`, stop and send me the output instead. You do not need to diagnose logs. Don’t send raw CSV, credentials, `.env`, private data, databases, backups, or Telegram sessions.

A `PASS`, if achieved, is limited to this one disposable synthetic timing test. It does not establish WP-4 runtime acceptance or change Gate 1, Stage 1, or Stage 2 status.
