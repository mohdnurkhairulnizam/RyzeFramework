[CmdletBinding()]
param([switch]$WatchdogRestart)

$ErrorActionPreference = 'Stop'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$env:Path = (($userPath, $machinePath | Where-Object { $_ }) -join ';')
$InstallDirectory = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
$restoreScript = Join-Path $PSScriptRoot 'Apply-RyzeRestore.ps1'
if (Test-Path -LiteralPath (Join-Path $DataRoot 'data\ryze-restore-request.json')) {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $restoreScript -InstallDirectory $InstallDirectory
  if ($LASTEXITCODE -ne 0) { throw 'The requested Ryze restore could not be applied. Live data was preserved; review the restore error before starting again.' }
}
$EnvFile = Join-Path $InstallDirectory '.env'
if (-not (Test-Path $EnvFile)) { throw 'Ryze is not installed. Run Install-Ryze.cmd first.' }
if (-not (Test-Path (Join-Path $InstallDirectory 'dist\index.js'))) { throw 'The Ryze production build is missing. Preserve the local data folder and .env before repairing the installation; do not rerun the installer over existing data.' }

$Logs = Join-Path $DataRoot 'logs'
$Workspace = Join-Path $DataRoot 'opencode-workspace'
New-Item -ItemType Directory -Path $Logs -Force | Out-Null
$RyzePidFile = Join-Path $DataRoot 'ryze.pid'
$OpenCodePidFile = Join-Path $DataRoot 'opencode.pid'
$Port = 3777
$OpenCodePort = 4096

function Read-DotEnvValue([string]$Name) {
  $line = Get-Content -LiteralPath $EnvFile | Where-Object { $_ -match ('^' + [regex]::Escape($Name) + '=') } | Select-Object -Last 1
  if (-not $line) { return '' }
  $value = $line.Substring($Name.Length + 1)
  if ($value.Length -ge 2 -and $value.StartsWith('"') -and $value.EndsWith('"')) {
    try { return ($value | ConvertFrom-Json) } catch { return $value.Trim('"') }
  }
  return $value
}

function Get-OpenCodeHealth([string]$Password) {
  try {
    $auth = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("opencode:$Password"))
    $null = Invoke-RestMethod -Uri "http://127.0.0.1:$OpenCodePort/api/info" -Headers @{ Authorization = "Basic $auth" } -TimeoutSec 2
    return $true
  } catch { return $false }
}

function Get-OpenCodeMcpStatus([string]$Password) {
  try {
    $auth = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("opencode:$Password"))
    $response = Invoke-RestMethod -Uri "http://127.0.0.1:$OpenCodePort/api/mcp" -Headers @{ Authorization = "Basic $auth"; Accept = 'application/json' } -TimeoutSec 4
    if ($response.PSObject.Properties['data']) { $response = $response.data }
    $server = $null
    if ($response -is [System.Collections.IDictionary] -and $response.Contains('browser_use')) { $server = $response['browser_use'] }
    elseif ($response.PSObject.Properties['browser_use']) { $server = $response.PSObject.Properties['browser_use'].Value }
    elseif ($response.PSObject.Properties['servers'] -and $response.servers -is [System.Collections.IDictionary] -and $response.servers.Contains('browser_use')) { $server = $response.servers['browser_use'] }
    elseif ($response -is [array]) { $server = $response | Where-Object { $_.name -eq 'browser_use' } | Select-Object -First 1 }
    if (-not $server) { return 'not_reported' }
    $status = $server.status
    if ($status -isnot [string]) { $status = $status.status }
    if ($status -in @('connected', 'pending', 'disabled', 'failed', 'needs_auth')) { return $status }
    return 'unknown'
  } catch { return 'unavailable' }
}

if (Test-Path $RyzePidFile) {
  $oldPid = 0
  [void][int]::TryParse((Get-Content $RyzePidFile -Raw), [ref]$oldPid)
  if ($oldPid -gt 0 -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
    throw "Ryze may already be running (PID $oldPid). Use Stop-Ryze.cmd before starting another copy."
  }
  Remove-Item $RyzePidFile -Force -ErrorAction SilentlyContinue
}

Push-Location $InstallDirectory
try {
  & node (Join-Path $InstallDirectory 'scripts\windows\ensure-opencode-config.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the managed OpenCode configuration.' }
} finally { Pop-Location }

$OpenCodeConfigHashFile = Join-Path $DataRoot 'opencode-config.hash'
$managedPluginFile = Join-Path $DataRoot 'opencode-tool-plugin\index.mjs'
$managedConfigFile = Join-Path $Workspace 'opencode.json'
$managedConfigHash = ''
if ((Test-Path -LiteralPath $managedPluginFile -PathType Leaf) -and (Test-Path -LiteralPath $managedConfigFile -PathType Leaf)) {
  $pluginHash = (Get-FileHash -LiteralPath $managedPluginFile -Algorithm SHA256).Hash
  $configHash = (Get-FileHash -LiteralPath $managedConfigFile -Algorithm SHA256).Hash
  $managedConfigHash = "$pluginHash$configHash"
}
$recordedConfigHash = if (Test-Path -LiteralPath $OpenCodeConfigHashFile -PathType Leaf) { (Get-Content -LiteralPath $OpenCodeConfigHashFile -Raw).Trim() } else { '' }
$managedConfigChanged = ($managedConfigHash.Length -gt 0) -and ($managedConfigHash -ne $recordedConfigHash)

$sidecarManager = Join-Path $InstallDirectory 'scripts\windows\Manage-FreeLLMAPI.ps1'
$sidecarManifest = Join-Path $InstallDirectory 'vendor\freellmapi\runtime-manifest.json'
if ((Test-Path -LiteralPath $sidecarManager -PathType Leaf) -and (Test-Path -LiteralPath $sidecarManifest -PathType Leaf)) {
  Write-Host 'Starting the managed FreeLLMAPI localhost sidecar.'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sidecarManager -Action Start -InstallDirectory $InstallDirectory
  if ($LASTEXITCODE -ne 0) { throw 'The managed FreeLLMAPI sidecar could not be started. Review freellmapi-error.log before starting OpenCode.' }
}

$openCodePassword = Read-DotEnvValue 'RYZE_OPENCODE_SERVER_PASSWORD'
if ($openCodePassword -notmatch '^[a-f0-9]{64}$') { throw 'The protected OpenCode server password is missing or invalid. Preserve the local data and .env before repairing the installation.' }
$freeLlmApiKey = Read-DotEnvValue 'RYZE_FREELLMAPI_API_KEY'
$env:OPENCODE_SERVER_PASSWORD = $openCodePassword
$env:RYZE_FREELLMAPI_API_KEY = $freeLlmApiKey

$openCodeProcess = $null
$openCodeExe = Join-Path $InstallDirectory 'node_modules\@opencode\cli\bin\opencode.exe'
if (-not (Test-Path $openCodeExe)) { throw 'The OpenCode sidecar is missing. Preserve the local data folder and .env before repairing the installation.' }

if (Test-Path $OpenCodePidFile) {
  $oldOpenCodePid = 0
  [void][int]::TryParse((Get-Content $OpenCodePidFile -Raw), [ref]$oldOpenCodePid)
  $oldOpenCode = if ($oldOpenCodePid -gt 0) { Get-CimInstance Win32_Process -Filter "ProcessId = $oldOpenCodePid" -ErrorAction SilentlyContinue } else { $null }
  if ($oldOpenCode) {
    if ($oldOpenCode.Name -notmatch '^opencode(\.exe)?$' -or $oldOpenCode.CommandLine -notmatch '\bserve\b') { throw 'The recorded OpenCode process does not match Ryze. No process was stopped.' }
    if ($managedConfigChanged) {
      # A running OpenCode process keeps the plugin it loaded at startup. A
      # refreshed managed plugin/config would otherwise stay invisible to the
      # model, so the recorded process is stopped and replaced.
      Write-Host 'The managed OpenCode tool configuration changed. Restarting the recorded OpenCode process so the refreshed bounded tools are loaded.'
      Stop-Process -Id $oldOpenCodePid -ErrorAction Stop
      for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        if (-not (Get-Process -Id $oldOpenCodePid -ErrorAction SilentlyContinue)) { break }
      }
      if (Get-Process -Id $oldOpenCodePid -ErrorAction SilentlyContinue) { throw "The recorded OpenCode process (PID $oldOpenCodePid) could not be stopped. Run Stop-Ryze.cmd and retry." }
      Remove-Item $OpenCodePidFile -Force -ErrorAction SilentlyContinue
    } elseif (Get-OpenCodeHealth $openCodePassword) { $openCodeProcess = Get-Process -Id $oldOpenCodePid }
    else { throw 'An OpenCode process is recorded but its authenticated API is not responding. Run Stop-Ryze.cmd and retry.' }
  } else { Remove-Item $OpenCodePidFile -Force -ErrorAction SilentlyContinue }
}

if (-not $openCodeProcess) {
  $opencodeOut = Join-Path $Logs 'opencode.log'
  $opencodeErr = Join-Path $Logs 'opencode-error.log'
  $openCodeProcess = Start-Process -FilePath $openCodeExe -ArgumentList @('serve', '--hostname', '127.0.0.1', '--port', "$OpenCodePort") -WorkingDirectory $Workspace -WindowStyle Hidden -PassThru -RedirectStandardOutput $opencodeOut -RedirectStandardError $opencodeErr
  Set-Content -Path $OpenCodePidFile -Value $openCodeProcess.Id -NoNewline
  $openCodeReady = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    $openCodeProcess.Refresh()
    if ($openCodeProcess.HasExited) { break }
    if (Get-OpenCodeHealth $openCodePassword) { $openCodeReady = $true; break }
  }
  if (-not $openCodeReady) {
    if (-not $openCodeProcess.HasExited) { Stop-Process -Id $openCodeProcess.Id -Force -ErrorAction SilentlyContinue }
    Remove-Item $OpenCodePidFile -Force -ErrorAction SilentlyContinue
    $tail = if (Test-Path $opencodeErr) { (Get-Content $opencodeErr -Tail 20) -join "`n" } else { '' }
    throw "OpenCode did not become ready. Review $opencodeErr. $tail"
  }
}

$browserUseProfileConfigured = $false
try {
  $profile = Get-Content -LiteralPath $managedConfigFile -Raw | ConvertFrom-Json
  $browserUseProfileConfigured = $null -ne $profile.mcp.servers.browser_use
} catch { $browserUseProfileConfigured = $false }
if ($browserUseProfileConfigured) {
  $browserUseMcpStatus = 'pending'
  for ($i = 0; $i -lt 20; $i++) {
    $browserUseMcpStatus = Get-OpenCodeMcpStatus $openCodePassword
    if ($browserUseMcpStatus -eq 'connected' -or $browserUseMcpStatus -in @('disabled', 'failed', 'needs_auth')) { break }
    Start-Sleep -Seconds 1
  }
  if ($browserUseMcpStatus -ne 'connected') {
    try {
      $auth = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("opencode:$openCodePassword"))
      $null = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$OpenCodePort/api/experimental/mcp/browser_use/connect" -Headers @{ Authorization = "Basic $auth"; Accept = 'application/json' } -TimeoutSec 5
    } catch { }
    for ($i = 0; $i -lt 20; $i++) {
      $browserUseMcpStatus = Get-OpenCodeMcpStatus $openCodePassword
      if ($browserUseMcpStatus -eq 'connected' -or $browserUseMcpStatus -in @('disabled', 'failed', 'needs_auth')) { break }
      Start-Sleep -Seconds 1
    }
  }
  if ($browserUseMcpStatus -eq 'connected') { Write-Host 'Browser Use MCP: connected in the active OpenCode runtime; test a Browser Use tool call to verify invocation.' -ForegroundColor Green }
  else { Write-Warning "OpenCode is ready, but Browser Use MCP status is '$browserUseMcpStatus'. Ryze will continue; Browser Use tools may be unavailable. Check $Logs\opencode-error.log and refresh Settings after setup." }
}
if ($managedConfigHash.Length -gt 0) { Set-Content -LiteralPath $OpenCodeConfigHashFile -Value $managedConfigHash -NoNewline }

$stdout = Join-Path $Logs 'server.log'
$stderr = Join-Path $Logs 'server-error.log'
# Keep the long-running Ryze server within the same bounded memory policy as
# installation and update commands. The environment is inherited by the
# detached server process and therefore also applies after watchdog restarts.
$previousNodeOptions = $env:NODE_OPTIONS
$env:NODE_OPTIONS = if ([string]::IsNullOrWhiteSpace($previousNodeOptions)) { '--max-old-space-size=1536' } else { "$previousNodeOptions --max-old-space-size=1536" }
$process = Start-Process -FilePath (Get-Command node).Source -ArgumentList @('dist/index.js') -WorkingDirectory $InstallDirectory -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
Set-Content -Path $RyzePidFile -Value $process.Id -NoNewline

$ready = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  $process.Refresh()
  if ($process.HasExited) { break }
  try {
    $response = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2
    if ($response.ok -and $response.localMode) { $ready = $true; break }
  } catch { }
}
if (-not $ready) {
  if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item $RyzePidFile -Force -ErrorAction SilentlyContinue
  $tail = if (Test-Path $stderr) { (Get-Content $stderr -Tail 30) -join "`n" } else { '' }
  throw "Ryze did not become ready. Review $stderr. $tail"
}
$timerManager = Join-Path $PSScriptRoot 'Invoke-RyzeTimer.ps1'
$timerWorkerRoot = Join-Path $DataRoot 'telegram-worker'
if ((Test-Path -LiteralPath $timerManager -PathType Leaf) -and
    (Test-Path -LiteralPath (Join-Path $timerWorkerRoot 'worker.env') -PathType Leaf) -and
    (Test-Path -LiteralPath (Join-Path $timerWorkerRoot '.venv\Scripts\python.exe') -PathType Leaf)) {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $timerManager -Action Start -WorkerRoot $timerWorkerRoot
  if ($LASTEXITCODE -ne 0) { Write-Warning 'Ryze is running, but the optional timer dispatcher did not start. Check timer-runner-error.log.' }
}
if (-not $WatchdogRestart) { Start-Process 'http://127.0.0.1:3777/' }
Write-Host "Ryze dashboard: http://127.0.0.1:$Port/"
Write-Host "OpenCode API: http://127.0.0.1:$OpenCodePort/ (loopback only; authenticated)."
if (Test-Path -LiteralPath $sidecarManifest -PathType Leaf) { Write-Host 'FreeLLMAPI sidecar: http://127.0.0.1:31415/ (loopback only; configure provider keys in its local dashboard).' }
if ([string]::IsNullOrWhiteSpace($freeLlmApiKey)) {
  Write-Host 'AI chat is not configured yet. Open Ryze Settings to add and activate a FreeLLMAPI gateway profile, then restart Ryze.' -ForegroundColor Yellow
} else {
  Write-Host 'FreeLLMAPI key is configured; verify the gateway status in the dashboard.' -ForegroundColor Green
}
Write-Host "Logs: $Logs. Use Stop-Ryze.cmd when finished."
if (-not $WatchdogRestart) {
  $watchdogCmd = Join-Path $PSScriptRoot 'Start-Watchdog.cmd'
  $pythonLauncher = Get-Command py.exe -ErrorAction SilentlyContinue
  $python312Available = $false
  if ($pythonLauncher) {
    try {
      $pythonVersion = & $pythonLauncher.Source -3.12 --version 2>$null
      $python312Available = ($LASTEXITCODE -eq 0 -and "$pythonVersion" -match '^Python 3\.12\.')
    } catch { $python312Available = $false }
  }
  if ((Test-Path -LiteralPath $watchdogCmd -PathType Leaf) -and $python312Available) {
    try {
      $watchdogArgs = '/d /c ""' + $watchdogCmd + '""'
      Start-Process -FilePath (Get-Command cmd.exe).Source -ArgumentList $watchdogArgs -WorkingDirectory $InstallDirectory -WindowStyle Hidden | Out-Null
      Write-Host 'The bounded local watchdog was started.'
    } catch { Write-Warning 'Ryze is running, but the optional watchdog could not be started. Use Start-Watchdog.cmd after checking Python 3.12.' }
  } else { Write-Host 'Python 3.12 was not found; the watchdog was not started.' -ForegroundColor Yellow }
}
