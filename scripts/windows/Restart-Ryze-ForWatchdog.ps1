[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$InstallRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
$RyzePidFile = Join-Path $DataRoot 'ryze.pid'
$StartScript = Join-Path $PSScriptRoot 'Start-Ryze.ps1'

if (-not (Test-Path -LiteralPath $RyzePidFile -PathType Leaf)) {
  throw 'The Ryze PID file is missing; refusing an unverified restart.'
}
if (-not (Test-Path -LiteralPath $StartScript -PathType Leaf)) {
  throw 'The fixed Ryze start script is missing.'
}

$TargetPid = 0
if (-not [int]::TryParse((Get-Content -LiteralPath $RyzePidFile -Raw).Trim(), [ref]$TargetPid) -or $TargetPid -le 0) {
  throw 'The saved Ryze process ID is invalid; no process was stopped.'
}

$Process = Get-CimInstance Win32_Process -Filter "ProcessId = $TargetPid" -ErrorAction SilentlyContinue
if ($Process) {
  if ($Process.Name -notmatch '^node(\.exe)?$' -or $Process.CommandLine -notmatch 'dist[\\/]index\.js') {
    throw 'The recorded process does not match the installed Ryze server; no process was stopped.'
  }

  Stop-Process -Id $TargetPid -ErrorAction Stop
  $Stopped = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 250
    $Current = Get-CimInstance Win32_Process -Filter "ProcessId = $TargetPid" -ErrorAction SilentlyContinue
    if (-not $Current) {
      $Stopped = $true
      break
    }
    if ($Current.Name -notmatch '^node(\.exe)?$' -or $Current.CommandLine -notmatch 'dist[\\/]index\.js') {
      throw 'The PID identity changed while stopping; refusing to touch the replacement process.'
    }
  }
  if (-not $Stopped) {
    throw "Ryze PID $TargetPid did not exit within 15 seconds."
  }
}

Remove-Item -LiteralPath $RyzePidFile -Force -ErrorAction SilentlyContinue
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $StartScript -WatchdogRestart
$StartExitCode = $LASTEXITCODE
if ($StartExitCode -ne 0) {
  throw "The fixed Ryze start script exited with code $StartExitCode."
}
