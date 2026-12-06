[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
$ActivityFile = Join-Path $DataRoot 'watchdog\activity.json'
$InstallRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$WatchdogScript = [IO.Path]::GetFullPath((Join-Path $InstallRoot 'watchdog\ryze_watchdog.py'))
$escapedScript = [regex]::Escape($WatchdogScript)
$processes = @(Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and $_.CommandLine -match $escapedScript
})
$heartbeat = $null
$heartbeatError = $null
if (Test-Path -LiteralPath $ActivityFile -PathType Leaf) {
  try {
    if ((Get-Item -LiteralPath $ActivityFile).Length -gt 32768) { throw 'Heartbeat file exceeds the safe size limit.' }
    $heartbeat = Get-Content -LiteralPath $ActivityFile -Raw | ConvertFrom-Json -ErrorAction Stop
  } catch { $heartbeatError = 'Present but unreadable or invalid.' }
}
$ageSeconds = $null
if ($heartbeat -and $heartbeat.updatedAt) {
  try { $ageSeconds = [math]::Round(([DateTimeOffset]::UtcNow - [DateTimeOffset]::Parse($heartbeat.updatedAt).ToUniversalTime()).TotalSeconds) } catch { $heartbeatError = 'Present but has an invalid timestamp.' }
}
$state = if ($processes.Count -gt 0 -and $heartbeat -and $ageSeconds -ge -60 -and $ageSeconds -le 45 -and $processes.ProcessId -contains $heartbeat.pid) { 'Running; fresh heartbeat matches process' }
elseif ($processes.Count -gt 0) { 'Process found; heartbeat missing, stale, or mismatched' }
elseif ($heartbeat) { 'Heartbeat found; watchdog process not detected' }
else { 'Not detected' }
[pscustomobject]@{
  State = $state
  ProcessIds = (($processes | ForEach-Object { $_.ProcessId }) -join ', ')
  HeartbeatAgeSeconds = $ageSeconds
  LastHealthCheck = if ($heartbeat) { $heartbeat.lastCheckAt } else { $null }
  ServiceStatuses = if ($heartbeat) { ($heartbeat.serviceStatuses | ConvertTo-Json -Compress) } else { $null }
  RestartCounts = if ($heartbeat) { ($heartbeat.restartCounts | ConvertTo-Json -Compress) } else { $null }
  HeartbeatNote = $heartbeatError
  ActivityFile = $ActivityFile
} | Format-List
