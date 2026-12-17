[CmdletBinding()]
param(
  [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework'),
  [string]$WorkerRoot = (Join-Path $env:LOCALAPPDATA 'RyzeFramework\telegram-worker'),
  [string]$OutputPath = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Ryze-Telegram-Diagnostic.txt')
)

$ErrorActionPreference = 'Continue'
$lines = [System.Collections.Generic.List[string]]::new()
function Section([string]$Name) {
  [void]$lines.Add('')
  [void]$lines.Add(('=' * 78))
  [void]$lines.Add($Name)
  [void]$lines.Add(('=' * 78))
}
function AddLine([object]$Value = '') {
  if ($null -eq $Value) { [void]$lines.Add(''); return }
  [void]$lines.Add([string]$Value)
}
function AddCommand([string]$Name, [scriptblock]$Command) {
  AddLine("[$Name]")
  try {
    $result = & $Command 2>&1 | Out-String -Width 240
    AddLine($result.TrimEnd())
  } catch {
    AddLine("ERROR: $($_.Exception.Message)")
  }
}

Section 'Ryze Telegram diagnostic'
AddLine("Collected: $(Get-Date -Format o)")
AddLine("Computer: $env:COMPUTERNAME")
AddLine("User: $env:USERDOMAIN\$env:USERNAME")
AddLine("PowerShell: $($PSVersionTable.PSVersion)")
AddLine("InstallDirectory: $InstallDirectory")
AddLine("WorkerRoot: $WorkerRoot")
AddLine("OutputPath: $OutputPath")

Section 'Installation and revision'
AddCommand 'Paths' {
  @(
    "Install exists: $(Test-Path -LiteralPath $InstallDirectory)",
    "Install directory: $InstallDirectory",
    "Worker root exists: $(Test-Path -LiteralPath $WorkerRoot)",
    "Worker entry exists: $(Test-Path -LiteralPath (Join-Path $InstallDirectory 'worker\ryze_telegram_worker.py'))",
    "Official launcher exists: $(Test-Path -LiteralPath (Join-Path $InstallDirectory 'scripts\windows\Start-TelegramWorker.ps1'))",
    "Stop launcher exists: $(Test-Path -LiteralPath (Join-Path $InstallDirectory 'scripts\windows\Stop-Ryze.ps1'))"
  )
}
AddCommand 'Revision files' {
  $files = @(
    (Join-Path $InstallDirectory 'ryze-source-revision.txt'),
    (Join-Path $InstallDirectory 'package-manifest.json'),
    (Join-Path $InstallDirectory 'package-provenance.json')
  )
  foreach ($file in $files) {
    if (Test-Path -LiteralPath $file -PathType Leaf) {
      "--- $file ---"
      Get-Content -LiteralPath $file -Raw
    } else { "MISSING: $file" }
  }
}

Section 'Telegram worker processes'
AddCommand 'Python processes containing the worker entry point' {
  $workers = @(Get-CimInstance Win32_Process | Where-Object {
    $_.CommandLine -and $_.CommandLine -match '(?i)ryze_telegram_worker\.py'
  })
  if ($workers.Count -eq 0) { 'NONE FOUND' }
  else {
    $workers | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine | Format-List | Out-String -Width 240
  }
}
AddCommand 'All Python processes' {
  $python = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '(?i)^pythonw?\.exe$' })
  if ($python.Count -eq 0) { 'NONE FOUND' }
  else { $python | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine | Format-List | Out-String -Width 240 }
}

Section 'Ryze and Telegram lifecycle processes'
AddCommand 'Relevant services and scheduled tasks' {
  'SERVICES:'
  Get-Service | Where-Object { $_.Name -match '(?i)Ryze|Telegram|Node' -or $_.DisplayName -match '(?i)Ryze|Telegram|Node' } |
    Select-Object Status, Name, DisplayName | Format-Table -AutoSize | Out-String -Width 240
  'SCHEDULED TASKS:'
  Get-ScheduledTask | Where-Object { $_.TaskName -match '(?i)Ryze|Telegram|Node' } |
    Select-Object TaskName, TaskPath, State | Format-Table -AutoSize | Out-String -Width 240
}

Section 'Worker files and locks'
AddCommand 'Worker root listing (names and timestamps only)' {
  if (Test-Path -LiteralPath $WorkerRoot) {
    Get-ChildItem -LiteralPath $WorkerRoot -Force | Select-Object Mode, Length, LastWriteTime, Name | Format-Table -AutoSize | Out-String -Width 240
  } else { 'WORKER ROOT MISSING' }
}
AddCommand 'Lock files' {
  $candidates = @(
    (Join-Path $WorkerRoot '*.lock'),
    (Join-Path $InstallDirectory 'worker\*.lock'),
    (Join-Path $env:USERPROFILE '.ryze-telegram-worker.lock'),
    (Join-Path $env:USERPROFILE '.ryze-telegram-worker.lock.lock')
  )
  $found = @(foreach ($pattern in $candidates) { Get-ChildItem -Path $pattern -Force -ErrorAction SilentlyContinue })
  if ($found.Count -eq 0) { 'NO CANDIDATE LOCK FILES FOUND' }
  else { $found | Select-Object FullName, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 240 }
}

Section 'Smoke-test file state'
AddCommand 'Ryze-Test-002 candidates' {
  $tempRoot = [IO.Path]::GetTempPath()
  $candidates = @(
    (Join-Path $tempRoot 'Ryze-Test-002\ryze-live-test-002.txt'),
    (Join-Path $tempRoot 'Ryze-Test-002\safe-note.txt')
  )
  foreach ($file in $candidates) {
    if (Test-Path -LiteralPath $file -PathType Leaf) {
      $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
      $bytes = [IO.File]::ReadAllBytes($file)
      "--- $file ---"
      "Length: $($bytes.Length)"
      "SHA256: $hash"
      "Content:" 
      [IO.File]::ReadAllText($file)
    } else { "MISSING: $file" }
  }
}

Section 'Listening ports'
AddCommand 'Expected local endpoints' {
  $ports = @(3777, 4096, 31415, 3000)
  foreach ($port in $ports) {
    $connections = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    if ($connections.Count -eq 0) { "PORT ${port}: NOT LISTENING" }
    else {
      $connections | Select-Object LocalAddress, LocalPort, OwningProcess | Format-Table -AutoSize | Out-String -Width 240
    }
  }
}

Section 'Launcher excerpts (no environment values)'
AddCommand 'Start-TelegramWorker.ps1 relevant lines' {
  $launcher = Join-Path $InstallDirectory 'scripts\windows\Start-TelegramWorker.ps1'
  if (Test-Path -LiteralPath $launcher) {
    Select-String -LiteralPath $launcher -Pattern 'WorkerRoot|python|ryze_telegram_worker|existingWorkers|Get-CimInstance|Command' |
      ForEach-Object { "{0}: {1}" -f $_.LineNumber, $_.Line.Trim() }
  } else { 'LAUNCHER MISSING' }
}

Section 'Diagnostic conclusion hints'
AddLine('Expected healthy state: exactly one worker process containing ryze_telegram_worker.py; its command line should use the official WorkerRoot .venv Python; no second worker from the installed/application Python path; smoke-test file should either be absent or have the requested exact SHA-256.')
AddLine('This report intentionally does not read worker.env or .env contents.')

$parent = Split-Path -Parent $OutputPath
if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
$lines | Set-Content -LiteralPath $OutputPath -Encoding UTF8
$lines -join [Environment]::NewLine
Write-Host "`nDiagnostic saved to: $OutputPath" -ForegroundColor Green
