[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('I UNDERSTAND THIS RESTARTS RYZE ON A DISPOSABLE INSTALLATION')]
  [string]$ConfirmationPhrase
)

$ErrorActionPreference = 'Stop'
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
$InstallRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$RyzePidFile = Join-Path $DataRoot 'ryze.pid'
$ActivityFile = Join-Path $DataRoot 'watchdog\activity.json'
$WatchdogScript = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'watchdog\ryze_watchdog.py'))
$watchdogPattern = [regex]::Escape($WatchdogScript)

if (-not (Test-Path -LiteralPath $RyzePidFile -PathType Leaf)) { throw 'Ryze PID file is missing. No process was stopped.' }
if (-not (Test-Path -LiteralPath $ActivityFile -PathType Leaf)) { throw 'Watchdog heartbeat is missing. No process was stopped.' }
if ((Get-Item -LiteralPath $ActivityFile).Length -gt 32768) { throw 'Watchdog heartbeat is too large or invalid. No process was stopped.' }
try { $heartbeat = Get-Content -LiteralPath $ActivityFile -Raw | ConvertFrom-Json -ErrorAction Stop } catch { throw 'Watchdog heartbeat is invalid. No process was stopped.' }
$age = ([DateTimeOffset]::UtcNow - [DateTimeOffset]::Parse($heartbeat.updatedAt).ToUniversalTime()).TotalSeconds
if ($age -lt -60 -or $age -gt 45 -or $heartbeat.rollbackRequired -or $heartbeat.activity -eq 'rollback_required') { throw 'Watchdog is stale, clock-skewed, or halted for rollback. No process was stopped.' }
$watchdogs = @(Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and $_.CommandLine -match $watchdogPattern -and $_.ProcessId -eq $heartbeat.pid
})
if ($watchdogs.Count -ne 1) { throw 'Could not verify exactly one live watchdog process matching its heartbeat. No process was stopped.' }

$targetPid = 0
if (-not [int]::TryParse((Get-Content -LiteralPath $RyzePidFile -Raw).Trim(), [ref]$targetPid) -or $targetPid -le 0) { throw 'Ryze PID file is invalid. No process was stopped.' }
$target = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
if (-not $target -or $target.Name -notmatch '^node(\.exe)?$' -or $target.CommandLine -notmatch 'dist[\\/]index\.js') { throw 'The recorded Ryze PID does not match the expected Node/Ryze process. No process was stopped.' }
try { $null = Invoke-RestMethod -Uri 'http://127.0.0.1:3777/health' -TimeoutSec 3 -ErrorAction Stop } catch { throw 'Ryze is not healthy before the test. No process was stopped.' }

Write-Warning 'Disposable installation only. This test intentionally causes the watchdog to restart Ryze. Telegram and browser services may be interrupted during that restart.'
$typed = Read-Host 'Type exactly: I UNDERSTAND THIS RESTARTS RYZE ON A DISPOSABLE INSTALLATION'
if ($typed -cne $ConfirmationPhrase) { throw 'Confirmation did not match. No process was stopped.' }

# Re-check identities immediately before the single-process stop. Never invoke Stop-Ryze.ps1.
$watchdogNow = @(Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and $_.CommandLine -match $watchdogPattern -and $_.ProcessId -eq $heartbeat.pid
})
$targetNow = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
if ($watchdogNow.Count -ne 1 -or -not $targetNow -or $targetNow.Name -notmatch '^node(\.exe)?$' -or $targetNow.CommandLine -notmatch 'dist[\\/]index\.js') { throw 'A process identity changed during confirmation. Nothing was stopped.' }
Stop-Process -Id $targetPid -ErrorAction Stop
$deadline = (Get-Date).AddSeconds(180)
$recovered = $false
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 3
  $watchdogNow = @(Get-CimInstance Win32_Process | Where-Object {
    $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and $_.CommandLine -match $watchdogPattern -and $_.ProcessId -eq $heartbeat.pid
  })
  if ($watchdogNow.Count -ne 1) { throw 'The watchdog process disappeared during the test; it was not stopped by this script.' }
  try {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3777/health' -TimeoutSec 3 -ErrorAction Stop
    if ($health.ok -and $health.localMode) { $recovered = $true; break }
  } catch { }
}
if (-not $recovered) { throw 'Ryze did not report healthy within 180 seconds. The script did not stop the watchdog; inspect Get-WatchdogStatus.ps1 and Ryze logs.' }
Write-Host 'Ryze recovered and its local health endpoint is healthy. The watchdog remained running.' -ForegroundColor Green
