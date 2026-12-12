[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Start', 'Stop', 'Schedule', 'List', 'Cancel')]
  [string]$Action,
  [ValidateSet('After', 'At')]
  [string]$When,
  [string]$Value,
  [string]$FollowUpPrompt,
  [string]$TelegramUserId,
  [string]$TimerId,
  [string]$WorkerRoot = (Join-Path $env:LOCALAPPDATA 'RyzeFramework\telegram-worker')
)

$ErrorActionPreference = 'Stop'
$envFile = Join-Path $WorkerRoot 'worker.env'
$python = Join-Path $WorkerRoot '.venv\Scripts\python.exe'
$runner = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\worker\ryze_timer_runner.py'))
$allowedEnvironmentNames = @('RYZE_API_BASE_URL', 'RYZE_WORKER_TOKEN', 'RYZE_WORKER_ID')
if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) { throw 'Configure the Ryze Telegram worker first; its protected worker.env supplies the local API token.' }
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'The protected Telegram worker Python environment is missing. Prepare Telegram in Ryze Settings -> Telegram account bridge first.' }
if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) { throw "Ryze timer runner is missing: $runner" }

foreach ($line in Get-Content -LiteralPath $envFile) {
  $trimmed = $line.Trim()
  if (!$trimmed -or $trimmed.StartsWith('#') -or $trimmed -notmatch '=') { continue }
  $name, $valueFromFile = $trimmed.Split('=', 2)
  $name = $name.Trim().TrimStart([char]0xFEFF)
  if ($name -notin $allowedEnvironmentNames) { continue }
  $valueFromFile = $valueFromFile.Trim().Trim('"').Trim("'")
  [Environment]::SetEnvironmentVariable($name, $valueFromFile, 'Process')
}
$env:PYTHONUNBUFFERED = '1'
$env:NO_PROXY = '127.0.0.1,localhost'
if ($env:RYZE_API_BASE_URL -ne 'http://127.0.0.1:3777') { throw 'The timer runner only accepts Ryze at the fixed local address http://127.0.0.1:3777.' }
if ([string]::IsNullOrWhiteSpace($env:RYZE_WORKER_TOKEN)) { throw 'No worker token is available in the protected worker environment.' }

switch ($Action) {
  'Start' {
    $escapedRunner = [regex]::Escape($runner)
    $existing = @(Get-CimInstance Win32_Process | Where-Object {
      $_.Name -match '^python(w)?\.exe$' -and $_.CommandLine -and $_.CommandLine -match $escapedRunner -and $_.CommandLine -match '\brun\b'
    })
    if ($existing.Count) { Write-Host "Ryze timer runner is already running (PID $($existing[0].ProcessId))."; break }
    $stdout = Join-Path $WorkerRoot 'timer-runner.log'
    $stderr = Join-Path $WorkerRoot 'timer-runner-error.log'
    $process = Start-Process -FilePath $python -ArgumentList @('"' + $runner + '"', 'run') -WorkingDirectory $WorkerRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    Start-Sleep -Milliseconds 500
    if (-not (Get-Process -Id $process.Id -ErrorAction SilentlyContinue)) { throw "Timer runner exited during startup. Review $stderr." }
    Write-Host "Ryze timer runner started in the background (PID $($process.Id)). Scheduled events are saved in local SQLite."
  }
  'Stop' {
    $escapedRunner = [regex]::Escape($runner)
    $processes = @(Get-CimInstance Win32_Process | Where-Object {
      $_.Name -match '^python(w)?\.exe$' -and $_.CommandLine -and $_.CommandLine -match $escapedRunner -and $_.CommandLine -match '\brun\b'
    })
    foreach ($process in $processes) { Stop-Process -Id $process.ProcessId -ErrorAction Stop }
    if ($processes.Count) { Write-Host "Stopped only the Ryze timer runner process(es): $(($processes.ProcessId -join ', ')). Pending timers remain saved." }
    else { Write-Host 'No matching Ryze timer runner process was found.' }
  }
  'Schedule' {
    if ($When -notin @('After', 'At') -or [string]::IsNullOrWhiteSpace($Value)) { throw 'For Schedule, supply -When After -Value 10s, or -When At -Value 5am.' }
    if ([string]::IsNullOrWhiteSpace($TelegramUserId) -or $TelegramUserId -notmatch '^\d{1,32}$') { throw 'Supply your numeric Telegram private-chat user ID with -TelegramUserId.' }
    if ([string]::IsNullOrWhiteSpace($FollowUpPrompt)) { throw 'Supply the bounded follow-up text with -FollowUpPrompt.' }
    if ($When -eq 'After') { & $python -u $runner schedule --after $Value --telegram-user-id $TelegramUserId --prompt $FollowUpPrompt }
    else { & $python -u $runner schedule --at $Value --telegram-user-id $TelegramUserId --prompt $FollowUpPrompt }
    if ($LASTEXITCODE -ne 0) { throw 'The timer could not be saved. Check the validation error above.' }
  }
  'List' {
    & $python -u $runner list
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the local timer list.' }
  }
  'Cancel' {
    if ([string]::IsNullOrWhiteSpace($TimerId)) { throw 'Supply -TimerId from the timer list.' }
    & $python -u $runner cancel $TimerId
    if ($LASTEXITCODE -ne 0) { throw 'The timer was not cancelled.' }
  }
}
