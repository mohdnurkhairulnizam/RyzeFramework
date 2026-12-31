[CmdletBinding()]
param(
  [ValidateSet('Status','InstallRuntime','AddModel','SelectModel','Start','Activate','Verify','Stop','Health')]
  [string]$Action = 'Status',
  [string]$RuntimeUri,
  [string]$ExpectedSHA256,
  [string]$ModelSource,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$')]
  [string]$ModelName,
  [ValidateRange(1,4)]
  [int]$Threads = 2,
  [ValidateRange(512,4096)]
  [int]$ContextSize = 2048
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) { throw 'Windows LOCALAPPDATA is unavailable for this account.' }
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework\RyzeTools\KoboldCpp'
$RuntimeRoot = Join-Path $DataRoot 'runtime'
$ModelsRoot = Join-Path $DataRoot 'models'
$ConfigRoot = Join-Path $DataRoot 'config'
$LogRoot = Join-Path $DataRoot 'logs'
$StatePath = Join-Path $ConfigRoot 'state.json'
$PidPath = Join-Path $ConfigRoot 'koboldcpp.pid'
$DefaultHost = '127.0.0.1'
$DefaultPort = 5001
$ProbePort = 5002
$DefaultThreads = 2
$DefaultContextSize = 2048
$DiagnosticTailLines = 25

function Get-LogTail([string]$Path, [int]$Lines = $DiagnosticTailLines) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return '' }
  try { return ((Get-Content -LiteralPath $Path -Tail $Lines -ErrorAction Stop) -join "`n").Trim() } catch { return "<log read failed: $($_.Exception.Message)>" }
}

function Write-ManagerDiagnostic([int]$Port, [string]$Phase, [string]$Message, [hashtable]$Data = @{}) {
  try {
    New-Item -ItemType Directory -Path $LogRoot -Force | Out-Null
    $record = [ordered]@{
      timestamp = (Get-Date).ToUniversalTime().ToString('o')
      action = $Action
      phase = $Phase
      message = $Message
      port = $Port
      modelName = $ModelName
      data = $Data
    }
    $json = $record | ConvertTo-Json -Depth 8 -Compress
    $diagnosticPath = Join-Path $LogRoot ("koboldcpp-$Port-diagnostics.jsonl")
    Add-Content -LiteralPath $diagnosticPath -Value $json -Encoding UTF8
    $statusPath = Join-Path $LogRoot ("koboldcpp-$Port-status.json")
    Set-Content -LiteralPath $statusPath -Value ($record | ConvertTo-Json -Depth 8) -Encoding UTF8
  } catch {
    # Diagnostics must never prevent the manager from performing its primary action.
  }
}

function Get-DefaultState() {
  return [pscustomobject]@{
    format = 'ryze-koboldcpp-state-v1'
    runtimeFile = $null
    activeRuntimeFile = $null
    selectedModel = $null
    activeModel = $null
    threads = $DefaultThreads
    contextSize = $DefaultContextSize
    host = $DefaultHost
    port = $DefaultPort
    cpuOnly = $true
    updatedAt = $null
  }
}

function Read-State() {
  if (-not (Test-Path -LiteralPath $StatePath -PathType Leaf)) { return (Get-DefaultState) }
  try { $state = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json } catch { throw 'KoboldCpp state.json is unreadable; it was not replaced.' }
  if (-not $state -or $state.format -ne 'ryze-koboldcpp-state-v1' -or $state.host -ne $DefaultHost -or [int]$state.port -ne $DefaultPort) {
    throw 'KoboldCpp state.json has an unsupported format or non-loopback endpoint; it was not used or replaced.'
  }
  return $state
}

function Write-State($State) {
  New-Item -ItemType Directory -Path $ConfigRoot -Force | Out-Null
  $State.updatedAt = (Get-Date).ToUniversalTime().ToString('o')
  $temporary = Join-Path $ConfigRoot ('.state-' + [guid]::NewGuid().ToString('N') + '.tmp')
  $temporaryFull = [IO.Path]::GetFullPath($temporary)
  $statePathFull = [IO.Path]::GetFullPath($StatePath)
  $json = $State | ConvertTo-Json -Depth 8
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText($temporaryFull, $json, $encoding)
  try {
    if (Test-Path -LiteralPath $statePathFull -PathType Leaf) {
      try {
        [IO.File]::Replace($temporaryFull, $statePathFull, $null, $true)
      } catch {
        # File.Replace can fail on some Windows filesystem/provider combinations
        # even when both paths are valid. Preserve the old state until the copy succeeds.
        Copy-Item -LiteralPath $temporaryFull -Destination $statePathFull -Force -ErrorAction Stop
        Remove-Item -LiteralPath $temporaryFull -Force -ErrorAction SilentlyContinue
      }
    } else {
      Move-Item -LiteralPath $temporaryFull -Destination $statePathFull -ErrorAction Stop
    }
  } finally {
    if (Test-Path -LiteralPath $temporaryFull -PathType Leaf) { Remove-Item -LiteralPath $temporaryFull -Force -ErrorAction SilentlyContinue }
  }
}

function Get-Drive([string]$Path) {
  $driveRoot = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($Path))
  $drive = [IO.DriveInfo]::GetDrives() | Where-Object { [String]::Equals($_.Name, $driveRoot, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
  if (-not $drive -or -not $drive.IsReady) { throw "Could not verify free disk space on $driveRoot." }
  return $drive
}

function Assert-FreeDisk([string]$Path, [long]$RequiredBytes, [string]$Purpose) {
  $drive = Get-Drive $Path
  if ($drive.AvailableFreeSpace -lt $RequiredBytes) {
    $availableGiB = [Math]::Round($drive.AvailableFreeSpace / 1GB, 2)
    $requiredGiB = [Math]::Round($RequiredBytes / 1GB, 2)
    throw "$Purpose requires approximately $requiredGiB GiB free on $($drive.Name); $availableGiB GiB is available. No active model or configuration was changed."
  }
}

function Get-ExpectedRuntimePath([string]$RuntimeFile) {
  if ([string]::IsNullOrWhiteSpace($RuntimeFile) -or $RuntimeFile -notmatch '^koboldcpp-[0-9a-f]{64}\.exe$') { throw 'No integrity-verified KoboldCpp runtime is registered. Run the explicit InstallRuntime action first.' }
  return [IO.Path]::GetFullPath((Join-Path $RuntimeRoot $RuntimeFile))
}

function Get-VerifiedRuntimePath([string]$RuntimeFile) {
  $path = Get-ExpectedRuntimePath $RuntimeFile
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "The registered KoboldCpp runtime is missing: $path" }
  $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $RuntimeFile.Substring('koboldcpp-'.Length, 64)) { throw 'The registered KoboldCpp executable no longer matches its verified SHA-256. No process was started.' }
  return $path
}

function Test-GgufFile([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf) -or [IO.Path]::GetExtension($Path) -ine '.gguf') { return $false }
  $stream = $null
  try {
    $stream = [IO.File]::OpenRead($Path)
    if ($stream.Length -lt 4) { return $false }
    $magic = New-Object byte[] 4
    return ($stream.Read($magic, 0, 4) -eq 4 -and [Text.Encoding]::ASCII.GetString($magic) -eq 'GGUF')
  } catch { return $false } finally { if ($stream) { $stream.Dispose() } }
}

function Get-ExpectedModelPath([string]$Name) {
  if ([string]::IsNullOrWhiteSpace($Name) -or $Name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$') { throw 'ModelName must be a simple model identifier containing only letters, digits, dot, underscore, or hyphen.' }
  $path = Join-Path $ModelsRoot ($Name + '.gguf')
  $root = [IO.Path]::GetFullPath($ModelsRoot).TrimEnd('\') + '\'
  $resolved = [IO.Path]::GetFullPath($path)
  if (-not $resolved.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw 'The requested model path is outside the managed models directory.' }
  return $resolved
}

function Get-ModelPath([string]$Name) {
  $resolved = Get-ExpectedModelPath $Name
  if (-not (Test-GgufFile $resolved)) { throw "The selected model is missing or does not have a GGUF signature: $resolved" }
  return $resolved
}

function Get-AvailableMemoryBytes() {
  try {
    $operatingSystem = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
    $available = [long]$operatingSystem.FreePhysicalMemory * 1KB
  } catch { throw 'Could not measure available physical memory. KoboldCpp activation is blocked rather than guessing.' }
  if ($available -le 0) { throw 'Windows did not report available physical memory. KoboldCpp activation is blocked.' }
  return $available
}

function Assert-ActivationResources([string]$ModelPath) {
  $modelBytes = (Get-Item -LiteralPath $ModelPath -ErrorAction Stop).Length
  $availableBytes = Get-AvailableMemoryBytes
  $requiredMemory = $modelBytes + (2GB)
  if ($availableBytes -lt $requiredMemory) {
    $availableGiB = [Math]::Round($availableBytes / 1GB, 2)
    $requiredGiB = [Math]::Round($requiredMemory / 1GB, 2)
    throw "Insufficient available RAM to activate this model: $availableGiB GiB RAM is currently available; approximately $requiredGiB GiB RAM is required (model size plus 2 GiB headroom). Free hard-drive space does not increase RAM. Close memory-heavy applications or choose a smaller model."
  }
  Assert-FreeDisk $ModelsRoot (1GB) 'KoboldCpp activation safety margin'
}

function Get-Health([int]$Port) {
  $url = "http://$DefaultHost`:$Port/v1/models"
  try {
    $response = Invoke-RestMethod -Uri $url -TimeoutSec 3 -ErrorAction Stop
    # Readiness is an API/process check, not a model-list contract. Some
    # KoboldCpp builds return a valid response with an empty or differently
    # shaped data field while the chat endpoint is already available. Process
    # identity and the actual inference probe remain the authoritative model
    # checks later in activation.
    $models = if ($null -ne $response -and $response.PSObject.Properties.Name -contains 'data') { @($response.data) } else { @() }
    return [pscustomobject]@{ state = 'healthy'; host = $DefaultHost; port = $Port; endpoint = $url; modelCount = $models.Count; apiResponse = 'valid' }
  } catch { return [pscustomobject]@{ state = 'unavailable'; host = $DefaultHost; port = $Port; endpoint = $url; modelCount = 0 } }
}

function Test-ManagedProcess($Candidate, [string]$RuntimePath, [string]$ModelPath, [int]$Port) {
  if (-not $Candidate -or $Candidate.Name -notmatch '^koboldcpp[^\\/]*\.exe$' -or [string]::IsNullOrWhiteSpace($Candidate.CommandLine)) { return $false }
  if ([string]::IsNullOrWhiteSpace($Candidate.ExecutablePath) -or -not [String]::Equals([IO.Path]::GetFullPath($Candidate.ExecutablePath), [IO.Path]::GetFullPath($RuntimePath), [StringComparison]::OrdinalIgnoreCase)) { return $false }
  if ($Candidate.CommandLine.IndexOf($RuntimePath, [StringComparison]::OrdinalIgnoreCase) -lt 0 -or $Candidate.CommandLine.IndexOf($ModelPath, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
  return ($Candidate.CommandLine -match ('--port\s+' + $Port + '($|\s)') -and $Candidate.CommandLine -match '--host\s+127\.0\.0\.1')
}

function Get-ManagedProcesses([string]$RuntimePath, [string]$ModelPath, [int]$Port) {
  @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    Test-ManagedProcess $_ $RuntimePath $ModelPath $Port
  })
}

function Get-ManagedListenerProcess([string]$RuntimePath, [string]$ModelPath, [int]$Port) {
  try {
    $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop)
    foreach ($listener in $listeners) {
      $candidate = Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$listener.OwningProcess)" -ErrorAction SilentlyContinue
      if ($candidate -and (Test-ManagedProcess $candidate $RuntimePath $ModelPath $Port)) { return $candidate }
    }
  } catch { return $null }
  return $null
}

function Get-ManagedProcess($State) {
  if (-not (Test-Path -LiteralPath $PidPath -PathType Leaf)) { return $null }
  $recordedPid = 0
  if (-not [int]::TryParse((Get-Content -LiteralPath $PidPath -Raw), [ref]$recordedPid) -or $recordedPid -le 0) { throw 'The KoboldCpp PID file is invalid; no process was stopped.' }
  $runtimePath = Get-ExpectedRuntimePath ([string]$State.activeRuntimeFile)
  $modelPath = Get-ExpectedModelPath ([string]$State.activeModel)
  $candidate = Get-CimInstance Win32_Process -Filter "ProcessId = $recordedPid" -ErrorAction SilentlyContinue
  $listenerProcess = Get-ManagedListenerProcess $runtimePath $modelPath $DefaultPort
  if ($listenerProcess) {
    # KoboldCpp release launchers can hand the listening API to a child process.
    # Reconcile the PID only after executable, command-line, model, host, port,
    # and actual loopback listener ownership all match.
    Set-Content -LiteralPath $PidPath -Value ([int]$listenerProcess.ProcessId) -NoNewline
    return $listenerProcess
  }
  if ($candidate -and (Test-ManagedProcess $candidate $runtimePath $modelPath $DefaultPort)) { return $candidate }
  if (-not $candidate) { Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue; return $null }
  if (-not (Test-ManagedProcess $candidate $runtimePath $modelPath $DefaultPort)) {
    throw "The recorded KoboldCpp PID $recordedPid does not match the expected executable, model, loopback host, and port, and no verified listener owner was found. No process was stopped; its PID file was preserved."
  }
  return $null
}

function Stop-ProcessByIdentity([int]$ProcessId, [string]$RuntimePath, [string]$ModelPath, [int]$Port, [switch]$ClearPid) {
  $current = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
  if (-not $current) {
    if ($ClearPid) { Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue }
    return
  }
  if (-not (Test-ManagedProcess $current $RuntimePath $ModelPath $Port)) {
    throw "KoboldCpp PID $ProcessId changed identity or failed verification; no process was stopped and the PID file was preserved."
  }
  Stop-Process -Id $ProcessId -ErrorAction Stop
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    $afterStop = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
    if (-not $afterStop) {
      if ($ClearPid) { Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue }
      return
    }
    if (-not (Test-ManagedProcess $afterStop $RuntimePath $ModelPath $Port)) {
      throw "KoboldCpp PID $ProcessId changed identity while stopping; the new process was left untouched and the PID file was preserved."
    }
  }
  throw "KoboldCpp PID $ProcessId did not exit within 10 seconds; its PID file was preserved."
}

function Stop-AllManagedProcesses([string]$RuntimePath, [string]$ModelPath, [int]$Port, [switch]$ClearPid) {
  $processes = @(Get-ManagedProcesses $RuntimePath $ModelPath $Port)
  foreach ($candidate in $processes) {
    Stop-ProcessByIdentity ([int]$candidate.ProcessId) $RuntimePath $ModelPath $Port
  }
  if ($ClearPid) { Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue }
  return $processes.Count
}

function Stop-ManagedProcess($State) {
  $runtimePath = Get-ExpectedRuntimePath ([string]$State.activeRuntimeFile)
  $modelPath = Get-ExpectedModelPath ([string]$State.activeModel)
  $stopped = Stop-AllManagedProcesses $runtimePath $modelPath $DefaultPort -ClearPid
  if ($stopped -eq 0) { Write-Host 'Managed KoboldCpp is not running.'; return }
  Write-Host "Managed KoboldCpp stopped ($stopped matching process instance(s))."
}

function Start-Instance([string]$RuntimePath, [string]$ModelPath, [int]$Port, [int]$ThreadCount, [int]$Context) {
  New-Item -ItemType Directory -Path $LogRoot -Force | Out-Null
  $stdout = Join-Path $LogRoot ("koboldcpp-$Port.log")
  $stderr = Join-Path $LogRoot ("koboldcpp-$Port-error.log")
  $startedAt = Get-Date
  Write-ManagerDiagnostic $Port 'launching' 'Preparing KoboldCpp process.' @{ runtimePath = $RuntimePath; modelPath = $ModelPath; threads = $ThreadCount; contextSize = $Context; stdoutPath = $stdout; stderrPath = $stderr }
  $quotedModel = '"' + $ModelPath.Replace('"', '\"') + '"'
  # Qwen3 request-level chat_template_kwargs requires KoboldCpp Jinja mode.
  # Keep thinking request-scoped so normal conversations are not globally forced
  # into non-thinking mode; the Ryze verification probe disables it explicitly.
  $arguments = @('--model', $quotedModel, '--host', $DefaultHost, '--port', "$Port", '--threads', "$ThreadCount", '--contextsize', "$Context", '--jinja')
  $process = Start-Process -FilePath $RuntimePath -ArgumentList $arguments -WorkingDirectory $RuntimeRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  Write-ManagerDiagnostic $Port 'process_started' 'KoboldCpp process started; waiting for loopback health.' @{ processId = $process.Id; elapsedSeconds = 0; stdoutPath = $stdout; stderrPath = $stderr }
  # Large CPU-only GGUF files can require many minutes before /v1/models is ready.
  # The Node bridge remains finite; this inner wait must not fail first.
  for ($i = 0; $i -lt 1800; $i++) {
    Start-Sleep -Seconds 1
    $process.Refresh()
    if ($process.HasExited) {
      Write-ManagerDiagnostic $Port 'process_exited' 'KoboldCpp exited before /v1/models became healthy.' @{ processId = $process.Id; exitCode = $process.ExitCode; elapsedSeconds = [int]((Get-Date) - $startedAt).TotalSeconds; stdoutTail = (Get-LogTail $stdout); stderrTail = (Get-LogTail $stderr) }
      break
    }
    $health = Get-Health $Port
    if (($i % 15) -eq 0) { Write-ManagerDiagnostic $Port 'waiting_for_health' 'KoboldCpp is still running while /v1/models is unavailable.' @{ processId = $process.Id; health = $health.state; elapsedSeconds = [int]((Get-Date) - $startedAt).TotalSeconds; stdoutTail = (Get-LogTail $stdout); stderrTail = (Get-LogTail $stderr) } }
    if ($health.state -eq 'healthy') {
      $managedProcess = Get-ManagedListenerProcess $RuntimePath $ModelPath $Port
      if (-not $managedProcess) { throw "KoboldCpp API became healthy, but its loopback listener owner did not match the verified runtime and model." }
      Write-ManagerDiagnostic $Port 'healthy' 'KoboldCpp /v1/models became healthy and its listener owner was verified.' @{ processId = $managedProcess.ProcessId; launcherProcessId = $process.Id; elapsedSeconds = [int]((Get-Date) - $startedAt).TotalSeconds; modelCount = $health.modelCount; stdoutTail = (Get-LogTail $stdout); stderrTail = (Get-LogTail $stderr) }
      return $managedProcess
    }
  }
  $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($process.Id)" -ErrorAction SilentlyContinue
  if ($current -and (Test-ManagedProcess $current $RuntimePath $ModelPath $Port)) {
    Stop-ProcessByIdentity $process.Id $RuntimePath $ModelPath $Port
  }
  $stdoutTail = Get-LogTail $stdout
  $stderrTail = Get-LogTail $stderr
  Write-ManagerDiagnostic $Port 'health_timeout' 'KoboldCpp did not become healthy within the PowerShell health wait.' @{ processId = $process.Id; elapsedSeconds = [int]((Get-Date) - $startedAt).TotalSeconds; stdoutTail = $stdoutTail; stderrTail = $stderrTail; diagnosticPath = (Join-Path $LogRoot ("koboldcpp-$Port-diagnostics.jsonl")) }
  throw "KoboldCpp did not become healthy at $DefaultHost`:$Port/v1/models after $([int]((Get-Date) - $startedAt).TotalSeconds) seconds. Diagnostics: $(Join-Path $LogRoot ("koboldcpp-$Port-diagnostics.jsonl")). Review $stderr. $stderrTail"
}

function Invoke-InstallRuntime() {
  if ([string]::IsNullOrWhiteSpace($RuntimeUri) -or [string]::IsNullOrWhiteSpace($ExpectedSHA256)) { throw 'InstallRuntime requires both -RuntimeUri and an independently obtained -ExpectedSHA256. Runtime downloads are never implicit.' }
  if ($ExpectedSHA256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'ExpectedSHA256 must contain exactly 64 hexadecimal characters.' }
  $uri = $null
  if (-not [Uri]::TryCreate($RuntimeUri, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne 'https' -or $uri.Host -ine 'github.com' -or $uri.Query -or $uri.Fragment -or $uri.UserInfo) {
    throw 'RuntimeUri must be an HTTPS direct release asset URL on github.com.'
  }
  if ($uri.AbsolutePath -notmatch '^/LostRuins/koboldcpp/releases/download/[^/]+/koboldcpp(?:[_-][A-Za-z0-9._-]+)?\.exe$') {
    throw 'Only a Windows executable asset from the official LostRuins/koboldcpp GitHub Releases path is accepted.'
  }
  Assert-FreeDisk $RuntimeRoot (1GB) 'KoboldCpp runtime installation'
  New-Item -ItemType Directory -Path $RuntimeRoot -Force | Out-Null
  $stage = Join-Path $RuntimeRoot ('.download-' + [guid]::NewGuid().ToString('N') + '.tmp')
  try {
    Write-Host 'Downloading only the explicitly requested official KoboldCpp release executable. KoboldCpp and model downloads are not part of Ryze install/update.'
    Invoke-WebRequest -Uri $uri.AbsoluteUri -OutFile $stage -UseBasicParsing -TimeoutSec 300 -ErrorAction Stop
    $actualHash = (Get-FileHash -LiteralPath $stage -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $ExpectedSHA256.ToLowerInvariant()) { throw 'The KoboldCpp release executable SHA-256 did not match -ExpectedSHA256. The staged executable was discarded and no runtime/configuration was activated.' }
    $fileStream = [IO.File]::OpenRead($stage)
    try {
      $signature = New-Object byte[] 2
      if ($fileStream.Read($signature, 0, 2) -ne 2 -or $signature[0] -ne 0x4D -or $signature[1] -ne 0x5A) { throw 'The downloaded release asset is not a Windows PE executable.' }
    } finally { $fileStream.Dispose() }
    $runtimeFile = 'koboldcpp-' + $actualHash + '.exe'
    $runtimePath = Join-Path $RuntimeRoot $runtimeFile
    if (Test-Path -LiteralPath $runtimePath -PathType Leaf) {
      Remove-Item -LiteralPath $stage -Force
    } else {
      Move-Item -LiteralPath $stage -Destination $runtimePath -ErrorAction Stop
    }
    $state = Read-State
    $state.runtimeFile = $runtimeFile
    if (-not $state.threads -or [int]$state.threads -lt 1 -or [int]$state.threads -gt 4) { $state.threads = $DefaultThreads }
    if (-not $state.contextSize -or [int]$state.contextSize -lt 512 -or [int]$state.contextSize -gt 4096) { $state.contextSize = $DefaultContextSize }
    Write-State $state
    Write-Warning 'Runtime integrity is checked against the operator-supplied SHA-256. This workflow does not independently attest the hash publisher or verify a KoboldCpp release signature.'
    Write-Host "Verified runtime registered: $runtimePath" -ForegroundColor Green
  } finally {
    if (Test-Path -LiteralPath $stage -PathType Leaf) { Remove-Item -LiteralPath $stage -Force -ErrorAction SilentlyContinue }
  }
}

function Invoke-AddModel() {
  if ([string]::IsNullOrWhiteSpace($ModelSource)) { throw 'AddModel requires an explicit local -ModelSource GGUF file; model weights are never downloaded implicitly.' }
  $sourcePath = [IO.Path]::GetFullPath($ModelSource)
  if (-not (Test-GgufFile $sourcePath)) { throw 'ModelSource must be an existing .gguf file with a GGUF signature.' }
  $name = $ModelName
  if ([string]::IsNullOrWhiteSpace($name)) { $name = [IO.Path]::GetFileNameWithoutExtension($sourcePath) }
  if ($name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$') { throw 'The model filename cannot be represented by a safe ModelName. Supply a simple -ModelName.' }
  $file = $name + '.gguf'
  $target = Join-Path $ModelsRoot $file
  $targetFull = [IO.Path]::GetFullPath($target)
  $modelsPrefix = [IO.Path]::GetFullPath($ModelsRoot).TrimEnd('\') + '\'
  if (-not $targetFull.StartsWith($modelsPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'The model destination is outside the managed models directory.' }
  $sourceBytes = (Get-Item -LiteralPath $sourcePath -ErrorAction Stop).Length
  Assert-FreeDisk $ModelsRoot ($sourceBytes + 512MB) 'Explicit model registration'
  New-Item -ItemType Directory -Path $ModelsRoot -Force | Out-Null
  if (Test-Path -LiteralPath $targetFull -PathType Leaf) {
    $existingHash = (Get-FileHash -LiteralPath $targetFull -Algorithm SHA256).Hash
    $sourceHash = (Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash
    if ($existingHash -eq $sourceHash) { Write-Host "This exact model is already registered: $file"; return }
    throw "A different model already uses the identifier '$name'. Existing weights were preserved. Choose another -ModelName."
  }
  $stage = Join-Path $ModelsRoot ('.model-' + [guid]::NewGuid().ToString('N') + '.tmp')
  try {
    Copy-Item -LiteralPath $sourcePath -Destination $stage -ErrorAction Stop
    $sourceHash = (Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash
    $stagedHash = (Get-FileHash -LiteralPath $stage -Algorithm SHA256).Hash
    if ($sourceHash -ne $stagedHash -or -not (Test-GgufFile $stage)) { throw 'The staged model failed integrity or GGUF validation; it was discarded.' }
    Move-Item -LiteralPath $stage -Destination $targetFull -ErrorAction Stop
    Write-Host "Model registered explicitly: $targetFull (SHA-256 $stagedHash)" -ForegroundColor Green
  } finally {
    if (Test-Path -LiteralPath $stage -PathType Leaf) { Remove-Item -LiteralPath $stage -Force -ErrorAction SilentlyContinue }
  }
}

function Invoke-SelectModel() {
  if ([string]::IsNullOrWhiteSpace($ModelName)) { throw 'SelectModel requires an explicit -ModelName that matches an installed GGUF file.' }
  $null = Get-ModelPath $ModelName
  $state = Read-State
  $state.selectedModel = $ModelName
  Write-State $state
  Write-Host "Selected model saved without activation: $ModelName. Use -Action Activate or -Action Start to load it after resource checks."
}

function Test-PortAvailable([int]$Port) {
  $listener = $null
  try {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
    $listener.Start()
    return $true
  } catch { return $false } finally { if ($listener) { $listener.Stop() } }
}

function Get-AvailableProbePort() {
  foreach ($candidate in ($ProbePort..($ProbePort + 8))) {
    if (Test-PortAvailable $candidate) { return $candidate }
  }
  throw "No temporary verification port is available in the range $ProbePort-$($ProbePort + 8); no active model was changed."
}

function Test-ListenerOwnedByProcess([int]$Port, [int]$ProcessId) {
  try {
    $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop)
    return ($listeners | Where-Object { [int]$_.OwningProcess -eq $ProcessId }).Count -gt 0
  } catch { return $false }
}

function Invoke-VerifyModel([string]$RequestedName) {
  $state = Read-State
  $verifyModel = if (-not [string]::IsNullOrWhiteSpace($RequestedName)) { $RequestedName } elseif (-not [string]::IsNullOrWhiteSpace($ModelName)) { $ModelName } else { [string]$state.selectedModel }
  if ([string]::IsNullOrWhiteSpace($verifyModel)) { throw 'Verify requires an explicit -ModelName or a previously selected managed model.' }
  Write-ManagerDiagnostic $ProbePort 'verify_preflight' 'Starting standalone temporary-port model verification.' @{ requestedModel = $verifyModel }
  $runtimePath = Get-VerifiedRuntimePath ([string]$state.runtimeFile)
  $modelPath = Get-ModelPath $verifyModel
  Assert-ActivationResources $modelPath
  $probePort = Get-AvailableProbePort
  Write-ManagerDiagnostic $probePort 'verify_port_selected' 'Temporary verification port selected.' @{ requestedModel = $verifyModel; runtimePath = $runtimePath; modelPath = $modelPath }
  $modelInfo = Get-Item -LiteralPath $modelPath -ErrorAction Stop
  $modelHash = (Get-FileHash -LiteralPath $modelPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $runtimeHash = (Get-FileHash -LiteralPath $runtimePath -Algorithm SHA256).Hash.ToLowerInvariant()
  $threadCount = if ($state.threads -and [int]$state.threads -ge 1 -and [int]$state.threads -le 4) { [int]$state.threads } else { $DefaultThreads }
  $context = if ($state.contextSize -and [int]$state.contextSize -ge 512 -and [int]$state.contextSize -le 4096) { [int]$state.contextSize } else { $DefaultContextSize }
  $probeProcess = $null
  try {
    $probeProcess = Start-Instance $runtimePath $modelPath $probePort $threadCount $context
    $probeCim = Get-CimInstance Win32_Process -Filter "ProcessId = $($probeProcess.ProcessId)" -ErrorAction SilentlyContinue
    if (-not (Test-ManagedProcess $probeCim $runtimePath $modelPath $probePort) -or -not (Test-ListenerOwnedByProcess $probePort $probeProcess.ProcessId)) {
      throw 'Temporary verification process identity or loopback listener ownership could not be verified; the active model was not replaced.'
    }
    Write-ManagerDiagnostic $probePort 'verify_inference' 'Temporary model is healthy; running the inference verification request.' @{ processId = $probeProcess.ProcessId }
    $expected = 'RYZE-LOCAL-INFERENCE-VERIFIED-31'
    $body = @{ model = 'koboldcpp'; temperature = 0; max_tokens = 32; stream = $false; chat_template_kwargs = @{ enable_thinking = $false }; messages = @(
      @{ role = 'system'; content = 'Follow the user instruction exactly. Do not call tools.' },
      @{ role = 'user'; content = "Reply with exactly this code and nothing else: $expected" }
    ) } | ConvertTo-Json -Depth 6 -Compress
    $response = Invoke-RestMethod -Uri "http://$DefaultHost`:$probePort/v1/chat/completions" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 25 -ErrorAction Stop
    $content = $response.choices[0].message.content
    if ($content -isnot [string] -or $content.Length -gt 2000 -or $content -notmatch [regex]::Escape($expected)) {
      throw 'The temporary model did not return the exact inference-verification code; compatibility remains unverified.'
    }
    $probeCim = Get-CimInstance Win32_Process -Filter "ProcessId = $($probeProcess.ProcessId)" -ErrorAction SilentlyContinue
    if (-not (Test-ManagedProcess $probeCim $runtimePath $modelPath $probePort) -or -not (Test-ListenerOwnedByProcess $probePort $probeProcess.ProcessId)) {
      throw 'Temporary inference process identity changed during verification; compatibility remains unverified.'
    }
    if ((Get-FileHash -LiteralPath $modelPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $modelHash -or (Get-FileHash -LiteralPath $runtimePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $runtimeHash) {
      throw 'Model or runtime identity changed during verification; compatibility remains unverified.'
    }
    $versionInfo = [Diagnostics.FileVersionInfo]::GetVersionInfo($runtimePath)
    $runtimeVersion = if (-not [string]::IsNullOrWhiteSpace($versionInfo.ProductVersion)) { $versionInfo.ProductVersion } elseif (-not [string]::IsNullOrWhiteSpace($versionInfo.FileVersion)) { $versionInfo.FileVersion } else { $null }
    $result = [pscustomobject]@{ verified = $true; modelName = $verifyModel; modelSha256 = $modelHash; modelBytes = [long]$modelInfo.Length; runtimeSha256 = $runtimeHash; runtimeVersion = $runtimeVersion }
    Write-ManagerDiagnostic $probePort 'verify_succeeded' 'Standalone inference verification succeeded.' @{ processId = $probeProcess.ProcessId; modelSha256 = $modelHash; modelBytes = [long]$modelInfo.Length }
  } finally {
    if ($probeProcess) {
      $probeCim = Get-CimInstance Win32_Process -Filter "ProcessId = $($probeProcess.ProcessId)" -ErrorAction SilentlyContinue
      if ($probeCim -and -not (Test-ManagedProcess $probeCim $runtimePath $modelPath $probePort)) { throw 'Temporary verification process identity changed before cleanup; it was not stopped and compatibility remains unverified.' }
      Stop-AllManagedProcesses $runtimePath $modelPath $probePort | Out-Null
    }
  }
  $result | ConvertTo-Json -Depth 4 -Compress
}

function Invoke-Activate() {
  $state = Read-State
  $targetModel = if (-not [string]::IsNullOrWhiteSpace($ModelName)) { $ModelName } else { [string]$state.selectedModel }
  if ([string]::IsNullOrWhiteSpace($targetModel)) { throw 'No model is selected. Register a local GGUF model and use SelectModel first.' }
  Write-ManagerDiagnostic $DefaultPort 'activate_preflight' 'Starting activation after resource and identity checks.' @{ requestedModel = $targetModel }
  $runtimeFile = [string]$state.runtimeFile
  $runtimePath = Get-VerifiedRuntimePath $runtimeFile
  $modelPath = Get-ModelPath $targetModel
  # Activate performs one startup and health check below. Do not call Verify
  # here: Verify intentionally starts/stops a separate process, and repeating
  # that full GGUF load made slow CPU activation exceed the manager ceiling.
  $priorState = $state
  $priorProcess = Get-ManagedProcess $priorState
  $threadCount = $Threads
  $context = $ContextSize
  if ($Threads -eq $DefaultThreads -and $state.threads) { $threadCount = [int]$state.threads }
  if ($ContextSize -eq $DefaultContextSize -and $state.contextSize) { $context = [int]$state.contextSize }
  if ($threadCount -lt 1 -or $threadCount -gt 4 -or $context -lt 512 -or $context -gt 4096) { throw 'Saved KoboldCpp resource settings are outside the conservative supported range.' }

  if ($priorProcess -and [String]::Equals([string]$priorState.activeModel, $targetModel, [StringComparison]::OrdinalIgnoreCase) -and [String]::Equals([string]$priorState.activeRuntimeFile, $runtimeFile, [StringComparison]::OrdinalIgnoreCase) -and (Get-Health $DefaultPort).state -eq 'healthy') {
    Write-Host "KoboldCpp already serves $targetModel on $DefaultHost`:$DefaultPort." -ForegroundColor Green
    return
  }
  Assert-ActivationResources $modelPath

  $priorModelPath = $null
  $priorRuntimePath = $null
  $oldStopped = $false
  if ($priorProcess) {
    $priorModelPath = Get-ModelPath ([string]$priorState.activeModel)
    $priorRuntimePath = Get-VerifiedRuntimePath ([string]$priorState.activeRuntimeFile)
    Write-ManagerDiagnostic $DefaultPort 'stopping_previous' 'Stopping the previous managed model before the single replacement startup.' @{ previousModel = $priorState.activeModel; previousProcessId = $priorProcess.ProcessId }
    try {
      Stop-ManagedProcess $priorState
      $oldStopped = $true
      Write-ManagerDiagnostic $DefaultPort 'previous_stopped' 'The previous managed model stopped; starting the requested model once.' @{ previousModel = $priorState.activeModel }
    } catch {
      $stopError = $_.Exception.Message
      $stillManaged = $null
      try { $stillManaged = Get-ManagedProcess $priorState } catch { }
      if (-not $stillManaged -and (Get-Health $DefaultPort).state -eq 'unavailable') {
        try {
          $restored = Start-Instance $priorRuntimePath $priorModelPath $DefaultPort ([int]$priorState.threads) ([int]$priorState.contextSize)
          if ((Get-Health $DefaultPort).state -ne 'healthy') { throw 'The prior model did not become healthy after stop recovery.' }
          Set-Content -LiteralPath $PidPath -Value $restored.ProcessId -NoNewline
          Write-Warning 'The prior KoboldCpp model was restarted after a shutdown error; the requested activation was not applied.'
        } catch { Write-Warning "Could not restore the prior model after its shutdown error: $($_.Exception.Message)" }
      }
      throw "Could not safely stop the current KoboldCpp model; activation aborted: $stopError"
    }
  }

  try {
    Write-ManagerDiagnostic $DefaultPort 'starting_active' 'Starting the requested model on the active loopback port.' @{ requestedModel = $targetModel; threads = $threadCount; contextSize = $context }
    $newProcess = Start-Instance $runtimePath $modelPath $DefaultPort $threadCount $context
    $newCim = Get-CimInstance Win32_Process -Filter "ProcessId = $($newProcess.ProcessId)" -ErrorAction SilentlyContinue
    if (-not (Test-ManagedProcess $newCim $runtimePath $modelPath $DefaultPort) -or (Get-Health $DefaultPort).state -ne 'healthy') { throw 'The selected KoboldCpp process did not pass identity and loopback health verification.' }
    $state.selectedModel = $targetModel
    $state.activeModel = $targetModel
    $state.activeRuntimeFile = $runtimeFile
    $state.threads = $threadCount
    $state.contextSize = $context
    $state.host = $DefaultHost
    $state.port = $DefaultPort
    $state.cpuOnly = $true
    Write-ManagerDiagnostic $DefaultPort 'persisting_state' 'Model is healthy; persisting active state.json.' @{ processId = $newProcess.ProcessId; activeModel = $targetModel }
    Set-Content -LiteralPath $PidPath -Value $newProcess.ProcessId -NoNewline
    Write-State $state
    Write-ManagerDiagnostic $DefaultPort 'activate_succeeded' 'Activation completed and active state was persisted.' @{ processId = $newProcess.ProcessId; activeModel = $targetModel }
    Write-Host "Activated $targetModel on http://$DefaultHost`:$DefaultPort/v1 (CPU-only defaults; $threadCount threads; context $context)." -ForegroundColor Green
  } catch {
    $activationError = $_.Exception.Message
    Write-ManagerDiagnostic $DefaultPort 'activate_failed' 'Activation failed; beginning cleanup and possible rollback.' @{ requestedModel = $targetModel; error = $activationError }
    Stop-AllManagedProcesses $runtimePath $modelPath $DefaultPort -ClearPid | Out-Null
    if ($oldStopped -and $priorRuntimePath -and $priorModelPath) {
      try {
        Write-ManagerDiagnostic $DefaultPort 'rollback_starting' 'Restoring the previous managed model after activation failure.' @{ previousModel = $priorState.activeModel }
        $restored = Start-Instance $priorRuntimePath $priorModelPath $DefaultPort ([int]$priorState.threads) ([int]$priorState.contextSize)
        if ((Get-Health $DefaultPort).state -ne 'healthy') { throw 'The prior model did not become healthy after rollback.' }
        Set-Content -LiteralPath $PidPath -Value $restored.ProcessId -NoNewline
        Write-ManagerDiagnostic $DefaultPort 'rollback_succeeded' 'The previous managed model was restored.' @{ processId = $restored.ProcessId; previousModel = $priorState.activeModel }
        Write-Warning 'The requested model activation failed; the previous model was restored and its saved configuration was retained.'
      } catch {
        Write-ManagerDiagnostic $DefaultPort 'rollback_failed' 'The previous managed model could not be restored.' @{ previousModel = $priorState.activeModel; error = $_.Exception.Message }
        Write-Warning "The new model failed and automatic restart of the previous model also failed: $($_.Exception.Message). Saved previous state.json was not replaced."
      }
    }
    throw "KoboldCpp activation failed: $activationError. The prior state file was not replaced."
  }
}

function Get-InstalledModels() {
  if (-not (Test-Path -LiteralPath $ModelsRoot -PathType Container)) { return @() }
  $items = @(Get-ChildItem -LiteralPath $ModelsRoot -File -Filter '*.gguf' -ErrorAction SilentlyContinue | Where-Object { Test-GgufFile $_.FullName } | ForEach-Object {
    [pscustomobject]@{ name = [IO.Path]::GetFileNameWithoutExtension($_.Name); file = $_.Name; bytes = [long]$_.Length; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(); compatibility = 'GGUF signature verified; model/runtime compatibility not independently established' }
  })
  return $items
}

function Get-Status() {
  $state = Read-State
  $runtimeInstalled = $false
  $runtimeSha256 = $null
  $runtimeVersion = $null
  try {
    $runtimePath = Get-VerifiedRuntimePath ([string]$state.runtimeFile)
    $runtimeInstalled = $true
    $runtimeSha256 = (Get-FileHash -LiteralPath $runtimePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $versionInfo = [Diagnostics.FileVersionInfo]::GetVersionInfo($runtimePath)
    $runtimeVersion = if (-not [string]::IsNullOrWhiteSpace($versionInfo.ProductVersion)) { $versionInfo.ProductVersion } elseif (-not [string]::IsNullOrWhiteSpace($versionInfo.FileVersion)) { $versionInfo.FileVersion } else { $null }
  } catch { }
  $running = $false
  $health = 'unavailable'
  try {
    $process = Get-ManagedProcess $state
    if ($process) { $running = $true; $health = (Get-Health $DefaultPort).state }
  } catch { $health = 'identity-mismatch' }
  [pscustomobject]@{
    sidecarRoot = $DataRoot
    directories = [pscustomobject]@{ runtime = $RuntimeRoot; models = $ModelsRoot; config = $ConfigRoot; logs = $LogRoot }
    runtimeInstalled = $runtimeInstalled
    runtimeFile = $state.runtimeFile
    runtimeSha256 = $runtimeSha256
    runtimeVersion = $runtimeVersion
    running = $running
    health = $health
    host = $DefaultHost
    port = $DefaultPort
    apiBase = "http://$DefaultHost`:$DefaultPort/v1"
    cpuOnly = $true
    defaultThreads = $DefaultThreads
    defaultContextSize = $DefaultContextSize
    threads = $state.threads
    contextSize = $state.contextSize
    selectedModel = $state.selectedModel
    activeModel = if ($running -and $health -eq 'healthy') { $state.activeModel } else { $null }
    models = @(Get-InstalledModels)
    ordinaryRyzeUpdateDownloadsRuntimeOrModels = $false
  } | ConvertTo-Json -Depth 8 -Compress
}

switch ($Action) {
  'Status' { Get-Status }
  'InstallRuntime' { Invoke-InstallRuntime }
  'AddModel' { Invoke-AddModel }
  'SelectModel' { Invoke-SelectModel }
  'Verify' { Invoke-VerifyModel }
  'Start' { Invoke-Activate }
  'Activate' { Invoke-Activate }
  'Stop' { Stop-ManagedProcess (Read-State) }
  'Health' { Get-Health $DefaultPort | ConvertTo-Json -Compress }
}
