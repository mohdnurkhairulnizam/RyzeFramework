[CmdletBinding()]
param([switch]$WatchdogRestart)

$ErrorActionPreference = 'Stop'
if (-not $WatchdogRestart) {
  $StopWatchdogCmd = Join-Path $PSScriptRoot 'Stop-Watchdog.cmd'
  if (Test-Path -LiteralPath $StopWatchdogCmd -PathType Leaf) {
    & $StopWatchdogCmd
    if ($LASTEXITCODE -ne 0) { throw 'The Ryze watchdog could not be stopped cleanly; no Ryze services were intentionally stopped.' }
  }
}
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
$RyzePidFile = Join-Path $DataRoot 'ryze.pid'
$OpenCodePidFile = Join-Path $DataRoot 'opencode.pid'
$stopped = @()
$InstallRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$SidecarManager = Join-Path $InstallRoot 'scripts\windows\Manage-FreeLLMAPI.ps1'
$WorkerEntry = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'worker\ryze_telegram_worker.py'))
$TimerRunnerEntry = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'worker\ryze_timer_runner.py'))
$workerProcesses = @(Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and
  $_.CommandLine.IndexOf($WorkerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0
})
foreach ($workerProcess in $workerProcesses) {
  Stop-Process -Id $workerProcess.ProcessId -Force -ErrorAction Stop
  try { Wait-Process -Id $workerProcess.ProcessId -Timeout 10 -ErrorAction SilentlyContinue } catch { }
  if (Get-Process -Id $workerProcess.ProcessId -ErrorAction SilentlyContinue) {
    throw "Telegram worker PID $($workerProcess.ProcessId) could not be stopped."
  }
  $stopped += 'Telegram worker'
}

$timerProcesses = @(Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and
  $_.CommandLine.IndexOf($TimerRunnerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
  $_.CommandLine -match '(^|\s)run(\s|$)'
})
foreach ($timerProcess in $timerProcesses) {
  Stop-Process -Id $timerProcess.ProcessId -ErrorAction Stop
  try { Wait-Process -Id $timerProcess.ProcessId -Timeout 10 -ErrorAction SilentlyContinue } catch { }
  if (Get-Process -Id $timerProcess.ProcessId -ErrorAction SilentlyContinue) {
    throw "Ryze timer runner PID $($timerProcess.ProcessId) could not be stopped. Scheduled timer data remains saved."
  }
  $stopped += 'Ryze timer runner'
}

if (Test-Path $RyzePidFile) {
  $targetPid = 0
  if (-not [int]::TryParse((Get-Content $RyzePidFile -Raw), [ref]$targetPid) -or $targetPid -le 0) {
    throw 'The saved Ryze process ID is invalid; no process was stopped.'
  }
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
  if (-not $proc) {
    Remove-Item $RyzePidFile -Force
    Write-Host 'The recorded Ryze process has already stopped.'
  } else {
    if ($proc.Name -notmatch '^node(\.exe)?$' -or $proc.CommandLine -notmatch 'dist[\\/]index\.js') {
      throw 'The recorded process does not look like Ryze. No process was stopped; inspect the PID file manually.'
    }
    Stop-Process -Id $targetPid -ErrorAction Stop
    $stillRunning = $false
    for ($i = 0; $i -lt 60; $i++) {
      Start-Sleep -Milliseconds 250
      $current = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
      if (-not $current) { $stillRunning = $false; break }
      if ($current.Name -notmatch '^node(\.exe)?$' -or $current.CommandLine -notmatch 'dist[\\/]index\.js') {
        throw 'The Ryze PID changed identity while stopping; the PID file was preserved for manual inspection.'
      }
      $stillRunning = $true
    }
    if ($stillRunning) { throw "Ryze PID $targetPid did not exit within 15 seconds; its PID file was preserved. Retry after checking the local logs." }
    Remove-Item $RyzePidFile -Force
    $stopped += 'Ryze'
  }
}

if (Test-Path $OpenCodePidFile) {
  $openCodePid = 0
  if (-not [int]::TryParse((Get-Content $OpenCodePidFile -Raw), [ref]$openCodePid) -or $openCodePid -le 0) {
    throw 'The saved OpenCode process ID is invalid; no OpenCode process was stopped.'
  }
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $openCodePid" -ErrorAction SilentlyContinue
  if (-not $proc) {
    Remove-Item $OpenCodePidFile -Force
    Write-Host 'The recorded OpenCode process has already stopped.'
  } else {
    if ($proc.Name -notmatch '^opencode(\.exe)?$' -or $proc.CommandLine -notmatch '\bserve\b') {
      throw 'The recorded OpenCode process does not match the Ryze server. No OpenCode process was stopped.'
    }
    Stop-Process -Id $openCodePid -ErrorAction Stop
    Remove-Item $OpenCodePidFile -Force
    $stopped += 'OpenCode'
  }
}

if (Test-Path -LiteralPath $SidecarManager -PathType Leaf) {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $SidecarManager -Action Stop -InstallDirectory $InstallRoot
  if ($LASTEXITCODE -ne 0) { throw 'The managed FreeLLMAPI sidecar could not be stopped cleanly.' }
  $stopped += 'FreeLLMAPI'
}

if ($stopped.Count -gt 0) { Write-Host ("Stopped: " + ($stopped -join ' and ') + '.') }
elseif (-not (Test-Path $RyzePidFile) -and -not (Test-Path $OpenCodePidFile)) { Write-Host 'Ryze and its OpenCode service are not marked as running.' }
