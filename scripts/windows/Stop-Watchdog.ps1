[CmdletBinding()]
param(
  [string]$InstallRoot
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($InstallRoot)) {
  $InstallRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
}
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
$WatchdogScript = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'watchdog\ryze_watchdog.py'))

function Get-WatchdogProcess([int]$ProcessId) {
  Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
}
function Test-WatchdogProcess($Candidate) {
  return ($Candidate -and $Candidate.Name -match '^pythonw?\.exe$' -and $Candidate.CommandLine -and
    $Candidate.CommandLine.IndexOf($WatchdogScript, [StringComparison]::OrdinalIgnoreCase) -ge 0)
}

$targets = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { Test-WatchdogProcess -Candidate $_ })
if ($targets.Count -eq 0) {
  Write-Output 'Watchdog is not running.'
  exit 0
}

$failed = $false
foreach ($target in $targets) {
  $targetPid = [int]$target.ProcessId
  $current = Get-WatchdogProcess -ProcessId $targetPid
  if (-not $current) {
    Write-Output "Watchdog PID $targetPid had already exited."
    continue
  }
  if (-not (Test-WatchdogProcess -Candidate $current)) {
    Write-Warning "Watchdog PID $targetPid changed identity; leaving the new process untouched."
    $failed = $true
    continue
  }
  Stop-Process -Id $targetPid -ErrorAction Stop
  $stopped = $false
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    $afterStop = Get-WatchdogProcess -ProcessId $targetPid
    if (-not $afterStop) {
      $stopped = $true
      break
    }
    if (-not (Test-WatchdogProcess -Candidate $afterStop)) {
      Write-Warning "Watchdog PID $targetPid changed identity while stopping; the new process was left untouched."
      $failed = $true
      $stopped = $true
      break
    }
  }
  if (-not $stopped) {
    Write-Warning "Watchdog PID $targetPid did not exit within 10 seconds."
    $failed = $true
  } else {
    Write-Output "Watchdog PID $targetPid stopped."
  }
}

if ($failed) { exit 1 }
exit 0
