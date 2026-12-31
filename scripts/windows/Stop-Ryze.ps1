[CmdletBinding()]
param(
  [switch]$WatchdogRestart,
  [string]$InstallRoot
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($InstallRoot)) {
  $InstallRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
}
if (-not $WatchdogRestart) {
  $StopWatchdogCmd = Join-Path $InstallRoot 'scripts\windows\Stop-Watchdog.cmd'
  if (Test-Path -LiteralPath $StopWatchdogCmd -PathType Leaf) {
    & $StopWatchdogCmd
    if ($LASTEXITCODE -ne 0) { throw 'The Ryze watchdog could not be stopped cleanly; no Ryze services were intentionally stopped.' }
  }
}
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
$RyzePidFile = Join-Path $DataRoot 'ryze.pid'
$OpenCodePidFile = Join-Path $DataRoot 'opencode.pid'
$stopped = @()
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
$SidecarManager = Join-Path $InstallRoot 'scripts\windows\Manage-FreeLLMAPI.ps1'
$WorkerEntry = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'worker\ryze_telegram_worker.py'))
$TimerRunnerEntry = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'worker\ryze_timer_runner.py'))
$RyzeEntry = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'dist\index.js'))
$OpenCodeEntry = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'node_modules\@opencode\cli\bin\opencode.exe'))
function Test-ExactCommandPath($Candidate, [string]$ExpectedPath) {
  if (-not $Candidate -or [string]::IsNullOrWhiteSpace($Candidate.CommandLine) -or
      -not (Test-Path -LiteralPath $ExpectedPath -PathType Leaf)) { return $false }
  $matches = @()
  foreach ($token in [regex]::Matches($Candidate.CommandLine, '"(?:[^"]|"")*"|[^\s]+')) {
    $argument = $token.Value.Trim('"').Replace('""', '"')
    try {
      if ([IO.Path]::GetFullPath($argument).Equals($ExpectedPath, [StringComparison]::OrdinalIgnoreCase)) { $matches += $argument }
    } catch { }
  }
  return ($matches.Count -eq 1)
}
function Test-RyzeProcess($Candidate) {
  return ($Candidate -and $Candidate.Name -match '^node(\.exe)?$' -and (Test-ExactCommandPath $Candidate $RyzeEntry))
}
function Test-OpenCodeProcess($Candidate) {
  if (-not $Candidate -or $Candidate.Name -notmatch '^opencode(\.exe)?$' -or
      -not (Test-ExactCommandPath $Candidate $OpenCodeEntry)) { return $false }
  return ($Candidate.CommandLine -match '(?i)"[^" ]+"\s+serve(?:\s|$)')
}
function Get-RyzeTelegramWorkerProcess([int]$ProcessId) {
  Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
}
function Test-RyzeTelegramWorkerProcess($Candidate) {
  return ($Candidate -and $Candidate.Name -match '^pythonw?\.exe$' -and $Candidate.CommandLine -and
    $Candidate.CommandLine.IndexOf($WorkerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0)
}
function Get-RyzeTimerProcess([int]$ProcessId) {
  Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
}
function Test-RyzeTimerProcess($Candidate) {
  return ($Candidate -and $Candidate.Name -match '^pythonw?\.exe$' -and $Candidate.CommandLine -and
    $Candidate.CommandLine.IndexOf($TimerRunnerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
    $Candidate.CommandLine -match '(^|\s)run(\s|$)')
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
  try {
    Stop-Process -Id $WorkerProcessId -Force -ErrorAction Stop
  } catch {
    $afterStop = Get-RyzeTelegramWorkerProcess -ProcessId $WorkerProcessId
    if (-not $afterStop) {
      Write-Host "Telegram worker PID $WorkerProcessId exited during shutdown."
      $stopped += 'Telegram worker'
      continue
    }
    if (-not (Test-RyzeTelegramWorkerProcess -Candidate $afterStop)) {
      Write-Host "Telegram worker PID $WorkerProcessId changed identity; leaving the new process untouched."
      continue
    }
    throw "Telegram worker PID $WorkerProcessId could not be stopped."
  }
  try { Wait-Process -Id $WorkerProcessId -Timeout 10 -ErrorAction SilentlyContinue } catch { }
  $afterWait = Get-RyzeTelegramWorkerProcess -ProcessId $WorkerProcessId
  if ($afterWait -and (Test-RyzeTelegramWorkerProcess -Candidate $afterWait)) {
    throw "Telegram worker PID $WorkerProcessId could not be stopped."
  }
  if ($afterWait) {
    Write-Host "Telegram worker PID $WorkerProcessId changed identity after shutdown; leaving the new process untouched."
  }
  $stopped += 'Telegram worker'
}

$timerProcesses = @(Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and
  $_.CommandLine.IndexOf($TimerRunnerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
  $_.CommandLine -match '(^|\s)run(\s|$)'
})
foreach ($timerProcess in $timerProcesses) {
  $timerPid = [int]$timerProcess.ProcessId
  $currentTimer = Get-RyzeTimerProcess -ProcessId $timerPid
  if (-not $currentTimer) {
    Write-Host "Ryze timer runner PID $timerPid had already exited."
    continue
  }
  if (-not (Test-RyzeTimerProcess -Candidate $currentTimer)) {
    Write-Host "Ryze timer runner PID $timerPid changed identity; leaving the new process untouched."
    continue
  }
  try {
    Stop-Process -Id $timerPid -ErrorAction Stop
  } catch {
    $afterStop = Get-RyzeTimerProcess -ProcessId $timerPid
    if (-not $afterStop) {
      Write-Host "Ryze timer runner PID $timerPid exited during shutdown."
      $stopped += 'Ryze timer runner'
      continue
    }
    if (-not (Test-RyzeTimerProcess -Candidate $afterStop)) {
      Write-Host "Ryze timer runner PID $timerPid changed identity; leaving the new process untouched."
      continue
    }
    throw "Ryze timer runner PID $timerPid could not be stopped. Scheduled timer data remains saved."
  }
  try { Wait-Process -Id $timerPid -Timeout 10 -ErrorAction SilentlyContinue } catch { }
  $afterWait = Get-RyzeTimerProcess -ProcessId $timerPid
  if ($afterWait -and (Test-RyzeTimerProcess -Candidate $afterWait)) {
    throw "Ryze timer runner PID $timerPid could not be stopped. Scheduled timer data remains saved."
  }
  if ($afterWait) {
    Write-Host "Ryze timer runner PID $timerPid changed identity after shutdown; leaving the new process untouched."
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
    if (-not (Test-RyzeProcess $proc)) {
      throw 'The recorded process does not look like Ryze. No process was stopped; inspect the PID file manually.'
    }
    $beforeStop = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
    if (-not $beforeStop) { Remove-Item $RyzePidFile -Force; Write-Host 'The recorded Ryze process exited before shutdown.' }
    elseif (-not (Test-RyzeProcess $beforeStop)) { throw 'The Ryze PID changed identity before shutdown; the PID file was preserved.' }
    else { Stop-Process -Id $targetPid -ErrorAction Stop }
    $stillRunning = $false
    for ($i = 0; $i -lt 60; $i++) {
      Start-Sleep -Milliseconds 250
      $current = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
      if (-not $current) { $stillRunning = $false; break }
      if (-not (Test-RyzeProcess $current)) {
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
    if (-not (Test-OpenCodeProcess $proc)) {
      throw 'The recorded OpenCode process does not match the Ryze server. No OpenCode process was stopped.'
    }
    $beforeStop = Get-CimInstance Win32_Process -Filter "ProcessId = $openCodePid" -ErrorAction SilentlyContinue
    if (-not $beforeStop) { Remove-Item $OpenCodePidFile -Force; Write-Host 'The recorded OpenCode process exited before shutdown.' }
    elseif (-not (Test-OpenCodeProcess $beforeStop)) { throw 'The OpenCode PID changed identity before shutdown; the PID file was preserved.' }
    else { Stop-Process -Id $openCodePid -ErrorAction Stop; Remove-Item $OpenCodePidFile -Force }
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
