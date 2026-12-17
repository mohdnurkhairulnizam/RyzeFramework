[CmdletBinding()]
param(
  [ValidateSet('check','login','run')]
  [string]$Command = 'check',
  [string]$WorkerRoot = (Join-Path $env:LOCALAPPDATA 'RyzeFramework\telegram-worker')
)

$ErrorActionPreference = 'Stop'
$envFile = Join-Path $WorkerRoot 'worker.env'
$python = Join-Path $WorkerRoot '.venv\Scripts\python.exe'
$entry = Join-Path $PSScriptRoot '..\..\worker\ryze_telegram_worker.py'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Telegram worker is not configured. Prepare it in Ryze Settings -> Telegram account bridge.' }
if (-not (Test-Path -LiteralPath $python)) { throw "Telegram worker Python environment is missing: $python" }
if (-not (Test-Path -LiteralPath $entry)) { throw "Telegram worker entry point is missing: $entry" }

foreach ($line in Get-Content -LiteralPath $envFile) {
  $trimmed = $line.Trim()
  if (!$trimmed -or $trimmed.StartsWith('#') -or $trimmed -notmatch '=') { continue }
  $name, $value = $trimmed.Split('=', 2)
  $name = $name.Trim().TrimStart([char]0xFEFF)
  $value = $value.Trim().Trim('"').Trim("'")
  [Environment]::SetEnvironmentVariable($name, $value, 'Process')
}
$env:PYTHONUNBUFFERED = '1'
$env:NO_PROXY = '127.0.0.1,localhost'

if ($Command -eq 'run') {
  $existingWorkers = @(Get-CimInstance Win32_Process | Where-Object {
    $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -and
    $_.CommandLine -match 'ryze_telegram_worker\.py'
  })
  if ($existingWorkers.Count -gt 0) {
    $details = ($existingWorkers | ForEach-Object { "PID $($_.ProcessId): $($_.CommandLine)" }) -join ' | '
    throw "A Ryze Telegram worker is already running. Refusing to start a duplicate. $details"
  }
}

& $python -u $entry $Command
$exitCode = $LASTEXITCODE
if ($exitCode -ne 0) { throw "Telegram worker '$Command' exited with code $exitCode." }
