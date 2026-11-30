# WP-4 Fix5 — disposable Windows synthetic timing test guide

**Authorization:** The owner authorized continuing this bounded WP-4 synthetic timing test until task completion on 30 November 2026. Fix5 is the next conservative profile within that existing authorization; no additional authorization is being requested. Package authorization ID: `RYZE-WP4-20261130-FIX5-01`. Corrected flat-root package SHA-256: `8d4c436147c486f34588deaac1ba01263639af6a80d5afd685699ae095be8426`.

**Why Fix5 follows Fix4:** Fix4 run `198120928afdbf1e` is **INVALID** after 4/120 samples. Its sanitized result reports mean CPU 78.5%, p95 99.609%, maximum 100%, and safety-stop code `rolling_mean_over_85`; cleanup succeeded. Timing acceptance metrics were not produced. The JSON does not report how the computer felt, so do not infer overheating or unresponsiveness from the safety-stop flag.

Fix5 lowers the nominal CPU target from 68% to 60%, selecting 8 workers on exactly 12 logical processors. It refuses to start unless the machine has exactly 12 logical processors. The per-worker duty, required measured 65–85% CPU band, timing criteria, and every safety stop remain unchanged. This is a lower workload, not a looser acceptance threshold. Fix5 has **not** been run on Windows.

## Before you begin

Use a disposable Windows 10/11 profile or VM—not the normal Ryze profile. Use a regular, non-administrator Windows PowerShell 5.1 window. The device must be plugged into AC power and have Python 3.8+ already available through the `py` launcher. Stay with the computer throughout the roughly 65-minute run.

This synthetic timing test does not run or install RyzeFramework, access private or live data, install software, change PowerShell execution policy, register a service or scheduled task, or change production settings. Do not reuse the Fix3 or Fix4 package or their temporary folders. If any command stops, or if the run prints an error, `INVALID`, or `FAIL`, do not diagnose it or restart the test. Send me all output from both PowerShell windows and attach the sanitized result JSON from Downloads. I will interpret it.

## 1. Download and prepare Fix5

Download [the Fix5 ZIP](/home/ubuntu/upload/RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix5.zip) into your Windows **Downloads** folder. Open Windows PowerShell 5.1 in the disposable profile/VM and paste this whole block into it. Press Enter after pasting:

```powershell
$ErrorActionPreference = 'Stop'
$zipPath = Join-Path $env:USERPROFILE 'Downloads\RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix5.zip'
$expectedZipHash = '8d4c436147c486f34588deaac1ba01263639af6a80d5afd685699ae095be8426'
$authorizationId = 'RYZE-WP4-20261130-FIX5-01'
$extractRoot = Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX5-01'

if (-not (Test-Path -LiteralPath $zipPath)) {
    throw 'STOP: The Fix5 ZIP is not in Downloads. Copy everything PowerShell printed and send it to me.'
}
$zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($zipHash -ne $expectedZipHash) {
    throw 'STOP: This is not the authorized Fix5 ZIP. Copy everything PowerShell printed and send it to me.'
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
if ($logicalProcessors -ne 12) {
    throw 'STOP: Fix5 is calibrated for exactly 12 logical processors. The test was not run. Copy everything PowerShell printed and send it to me.'
}
if (Test-Path -LiteralPath $extractRoot) {
    throw 'STOP: The Fix5 temporary folder already exists. Do not delete or reuse it; copy everything PowerShell printed and send it to me.'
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
if ($runnerHash -ne '6737b25b40aa576e5093ea50ad1d66c290a35443bbf242a07aac6755629148ca') {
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
if ($manifest.changedLoadProfile.nominalCpuTargetPercent -ne 60 -or $manifest.changedLoadProfile.workersForReported12LogicalProcessors -ne 8) {
    throw 'STOP: The Fix5 workload check did not match. Copy everything PowerShell printed and send it to me.'
}

Set-Location -LiteralPath $extractRoot
Write-Output 'READY: The Fix5 package and computer checks passed. The runner is prepared.'
```

**Continue only if PowerShell prints `READY`.** Otherwise stop and send me everything PowerShell printed. Do not change settings, install anything, or run the next block.

## 2. Start the supervisor in PowerShell window 1

Only after the `READY` message appears, paste this into the same window:

```powershell
Set-Location -LiteralPath (Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX5-01')
py -3 .\wp4-synthetic-timing.py supervisor --owner-authorization-id RYZE-WP4-20261130-FIX5-01 --confirm-disposable --confirm-scope
```

Keep the window open. It should report 8 CPU-only workers on the 12-logical-processor machine, followed by a five-minute warm-up. The safety stops are unchanged: the runner stops if total CPU stays above 90% for five consecutive minutes, or if the 60-second rolling or measured mean exceeds 85%. Stay with the computer. If it becomes unusually hot or unresponsive, press **Ctrl+C in window 1** and send me all output from both windows.

## 3. Start the producer in PowerShell window 2

During the warm-up, open a second regular Windows PowerShell 5.1 window in the same disposable profile/VM. Paste:

```powershell
Set-Location -LiteralPath (Join-Path $env:TEMP 'ryze-wp4-runner-RYZE-WP4-20261130-FIX5-01')
```

When window 1 prints a command beginning `py -3 .\wp4-synthetic-timing.py producer`, copy that **whole printed command** into window 2 and press Enter immediately. Do not retype or alter it. The supervisor allows up to 120 seconds for the connection. Keep both windows open and stay with the computer. The measurement lasts at least one hour after the producer connects, so the full run takes about 65 minutes.

## 4. Send the result

When the run ends, send me the final console text from window 1 and attach the sanitized `RyzeFramework-WP4-Windows-<run-id>.json` file from Downloads. If it stops or reports an error, `INVALID`, or `FAIL`, stop and send all output from both windows and the JSON; do not rerun it. You do not need to interpret any stop code.

Do not send raw CSV, credentials, `.env`, private data, databases, backups, or Telegram sessions. A `PASS`, if achieved, applies only to this one disposable synthetic timing test; it does not establish WP-4 runtime acceptance or change Gate 1, Stage 1, or Stage 2 status.
