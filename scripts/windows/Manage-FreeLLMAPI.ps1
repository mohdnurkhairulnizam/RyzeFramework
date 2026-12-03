[CmdletBinding()]
param(
  [ValidateSet('Install','Verify','Start','Stop','Restart','Health','Status','Rollback','Backup','Restore')]
  [string]$Action = 'Status',
  [string]$RestoreArchive,
  [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework')
)

$ErrorActionPreference = 'Stop'
$SourceRoot = $InstallDirectory
$ManifestPath = Join-Path $SourceRoot 'vendor\freellmapi\runtime-manifest.json'
$ArchiveRoot = Join-Path $SourceRoot 'vendor\freellmapi'
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
$SidecarRoot = Join-Path $DataRoot 'freellmapi-sidecar'
$VersionsRoot = Join-Path $SidecarRoot 'versions'
$CurrentPath = Join-Path $VersionsRoot 'current'
$PreviousPath = Join-Path $VersionsRoot 'previous'
$SidecarData = Join-Path $SidecarRoot 'data'
$SidecarEnv = Join-Path $SidecarRoot 'sidecar.env'
$StatePath = Join-Path $SidecarRoot 'state.json'
$PidPath = Join-Path $SidecarRoot 'freellmapi.pid'
$LogRoot = Join-Path $DataRoot 'logs'
$StdoutLog = Join-Path $LogRoot 'freellmapi.log'
$StderrLog = Join-Path $LogRoot 'freellmapi-error.log'

function Read-JsonFile([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
  return Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
}
function Write-JsonFile([string]$Path, $Value) {
  $parent = Split-Path -Parent $Path
  New-Item -ItemType Directory -Path $parent -Force | Out-Null
  $Value | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $Path -Encoding UTF8
}
function Get-Manifest() {
  $manifest = Read-JsonFile $ManifestPath
  if (-not $manifest -or $manifest.format -ne 'ryze-freellmapi-runtime-v1') { throw 'The bundled FreeLLMAPI runtime manifest is missing or invalid.' }
  if ($manifest.version -notmatch '^\d+\.\d+\.\d+$' -or $manifest.archiveSha256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'The bundled FreeLLMAPI manifest has an invalid version or checksum.' }
  return $manifest
}
function Assert-NodeRuntime($Manifest) {
  $node = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js 20 through 24 is required for the bundled FreeLLMAPI sidecar.' }
  $major = [int](& node.exe -p "Number(process.versions.node.split('.')[0])")
  if ($major -lt [int]$Manifest.nodeMajorRange[0] -or $major -gt [int]$Manifest.nodeMajorRange[1]) { throw "FreeLLMAPI requires Node.js $($Manifest.nodeMajorRange[0]) through $($Manifest.nodeMajorRange[1]); found $(& node.exe --version)." }
}
function Assert-Archive($Manifest) {
  $archive = Join-Path $ArchiveRoot $Manifest.archive
  if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { throw "The bundled FreeLLMAPI payload is missing: $archive" }
  $actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
  if ($actual -ine $Manifest.archiveSha256) { throw 'The bundled FreeLLMAPI payload checksum does not match the pinned manifest.' }
  return $archive
}
function Read-SidecarEnv() {
  $values = @{}
  if (Test-Path -LiteralPath $SidecarRoot -PathType Container) { Repair-SidecarPermissions }
  if (Test-Path -LiteralPath $SidecarEnv) {
    try { $envLines = @(Get-Content -LiteralPath $SidecarEnv -ErrorAction Stop) }
    catch [System.UnauthorizedAccessException] {
      Repair-ExactFileAcl $SidecarEnv
      $envLines = @(Get-Content -LiteralPath $SidecarEnv -ErrorAction Stop)
    }
    foreach ($line in $envLines) {
      if ($line -match '^(\w+)=(.*)$') { $values[$Matches[1]] = $Matches[2] }
    }
  }
  return $values
}
function Repair-ExactFileAcl([string]$Path) {
  $identity = (& whoami).Trim()
  Write-Host "Repairing access to protected FreeLLMAPI configuration file: $Path" -ForegroundColor Yellow
  & attrib.exe -R $Path 2>$null | Out-Null
  & icacls.exe $Path /reset /C
  $resetExit = $LASTEXITCODE
  $grantArgs = @($Path, '/grant:r', "${identity}:F", '/C')
  & icacls.exe @grantArgs
  $grantExit = $LASTEXITCODE
  if ($resetExit -ne 0 -or $grantExit -ne 0) {
    Write-Host 'The exact file ACL was not sufficient; attempting ownership recovery.' -ForegroundColor Yellow
    & takeown.exe /F $Path /D Y /A
    if ($LASTEXITCODE -ne 0) { throw "Could not take ownership of protected FreeLLMAPI configuration file: $Path. Re-run Update-Ryze.cmd as Administrator." }
    & icacls.exe $Path /reset /C
    if ($LASTEXITCODE -ne 0) { throw "Could not reset the ACL on protected FreeLLMAPI configuration file: $Path. Re-run Update-Ryze.cmd as Administrator." }
    & icacls.exe @grantArgs
    if ($LASTEXITCODE -ne 0) { throw "Could not grant the current Windows account access to: $Path. Re-run Update-Ryze.cmd as Administrator." }
  }
}
function Repair-SidecarPermissions() {
  $sidecarExists = Test-Path -LiteralPath $SidecarRoot -PathType Container -ErrorAction SilentlyContinue
  if (-not $sidecarExists) { return }
  $identity = (& whoami).Trim()
  $managedPaths = @(
    [pscustomobject]@{ path = $SidecarRoot; kind = 'container'; required = $true },
    [pscustomobject]@{ path = $SidecarData; kind = 'container'; required = $false },
    [pscustomobject]@{ path = $LogRoot; kind = 'container'; required = $false },
    [pscustomobject]@{ path = $SidecarEnv; kind = 'file'; required = $false },
    [pscustomobject]@{ path = $StatePath; kind = 'file'; required = $false },
    [pscustomobject]@{ path = $PidPath; kind = 'file'; required = $false }
  )
  foreach ($entry in $managedPaths) {
    $managedPath = $entry.path
    $exists = Test-Path -LiteralPath $managedPath -ErrorAction SilentlyContinue
    if (-not $exists -and -not $entry.required) {
      # Test-Path can return false for a protected file. icacls below is still
      # invoked for sidecar.env/state files so it can repair that exact ACL.
      if ($entry.kind -eq 'file' -and $managedPath -notin @($SidecarEnv, $StatePath, $PidPath)) { continue }
    }
    $isContainer = $entry.kind -eq 'container'
    $recurse = $isContainer -and $managedPath -ne $SidecarRoot
    if ($recurse) { & attrib.exe -R "$managedPath\*" /S /D 2>$null | Out-Null }
    $resetArgs = @($managedPath, '/reset')
    if ($recurse) { $resetArgs += '/T' }
    $resetArgs += @('/C', '/Q')
    & icacls.exe @resetArgs | Out-Null
    if ($LASTEXITCODE -ne 0 -and ($exists -or $entry.required)) {
      Write-Host "ACL reset could not fully repair $managedPath. Attempting ownership recovery; Windows may request administrator approval." -ForegroundColor Yellow
      $takeownArgs = @('/F', $managedPath)
      if ($recurse) { $takeownArgs += '/R' }
      $takeownArgs += @('/D', 'Y', '/A')
      & takeown.exe @takeownArgs | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Could not take ownership of protected FreeLLMAPI data path: $managedPath. Re-run Update-Ryze.cmd as Administrator." }
      & icacls.exe @resetArgs | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Could not reset permissions on protected FreeLLMAPI data path: $managedPath. Re-run Update-Ryze.cmd as Administrator." }
    }
    $grantArgs = @($managedPath, '/inheritance:r', '/grant:r', "${identity}:(OI)(CI)F")
    if ($recurse) { $grantArgs += '/T' }
    $grantArgs += @('/C', '/Q')
    & icacls.exe @grantArgs | Out-Null
    if ($LASTEXITCODE -ne 0 -and ($exists -or $entry.required)) { throw "Could not restore access to protected FreeLLMAPI data path: $managedPath. Re-run Update-Ryze.cmd as Administrator." }
  }
}
function Repair-TreePermissions([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  Repair-SidecarPermissions
  $items = @(Get-ChildItem -LiteralPath $Path -Force -Recurse -ErrorAction Stop)
  foreach ($item in $items) {
    & icacls.exe $item.FullName /reset /C /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not reset ACLs on the FreeLLMAPI runtime item: $($item.FullName)" }
  }
  & icacls.exe $Path /reset /C /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not reset ACLs on the FreeLLMAPI runtime tree: $Path" }
  $identity = (& whoami).Trim()
  & icacls.exe $Path /inheritance:r /grant:r "${identity}:(OI)(CI)F" /T /C /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not restore access to the FreeLLMAPI runtime tree: $Path" }
}
function Ensure-SidecarEnv() {
  # Repair the exact file ACL before Read-SidecarEnv calls Get-Content. A
  # parent-only or post-read repair cannot recover a protected sidecar.env.
  if (Test-Path -LiteralPath $SidecarRoot) { Repair-SidecarPermissions }
  New-Item -ItemType Directory -Path $SidecarData,$LogRoot -Force | Out-Null
  $values = Read-SidecarEnv
  if (-not $values.ContainsKey('ENCRYPTION_KEY') -or $values.ENCRYPTION_KEY -notmatch '^[0-9a-fA-F]{64}$') {
    $key = (& node.exe -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))").Trim()
    if ($LASTEXITCODE -ne 0 -or $key -notmatch '^[0-9a-fA-F]{64}$') { throw 'Could not create the FreeLLMAPI encryption key.' }
    $values['ENCRYPTION_KEY'] = $key
  }
  $values['HOST'] = '127.0.0.1'
  if (-not $values.ContainsKey('PORT')) { $values['PORT'] = '31415' }
  $values['FREEAPI_DB_PATH'] = (Join-Path $SidecarData 'freeapi.db')
  $values['NODE_ENV'] = 'production'
  $lines = @($values.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Key)=$($_.Value)" })
  $lines | Set-Content -LiteralPath $SidecarEnv -Encoding UTF8
  Repair-SidecarPermissions
}
function Ensure-WorkspaceLinks([string]$RuntimePath) {
  $nodeModules = Join-Path $RuntimePath 'node_modules'
  $scope = Join-Path $nodeModules '@freellmapi'
  New-Item -ItemType Directory -Path $scope -Force | Out-Null
  $links = @(
    @{ name = '@freellmapi\shared'; target = 'shared' },
    @{ name = '@freellmapi\server'; target = 'server' },
    @{ name = '@freellmapi\client'; target = 'client' },
    @{ name = 'freellmapi'; target = 'cli' }
  )
  foreach ($link in $links) {
    $linkPath = Join-Path $nodeModules $link.name
    $targetPath = Join-Path $RuntimePath $link.target
    if (-not (Test-Path -LiteralPath $targetPath -PathType Container)) { throw "The FreeLLMAPI workspace target is missing: $targetPath" }
    $existing = Get-Item -LiteralPath $linkPath -Force -ErrorAction SilentlyContinue
    if ($existing) {
      # Do not recurse through a broken junction: Windows may report its old
      # target as missing and leave the link in place. Removing the link
      # itself keeps activation independent of the previous absolute target.
      $attributes = [IO.FileAttributes]$existing.Attributes
      if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        # Do not use Remove-Item here. Windows PowerShell may follow the
        # junction and prompt to delete its children. rmdir removes the
        # directory junction entry itself without traversing its target.
        & cmd.exe /d /c "rmdir `"$linkPath`"" 2>$null | Out-Null
        if (Get-Item -LiteralPath $linkPath -Force -ErrorAction SilentlyContinue) { throw "Could not replace the FreeLLMAPI workspace link: $linkPath" }
      } else {
        throw "Refusing to replace a real directory where a FreeLLMAPI workspace link is expected: $linkPath"
      }
    }
    New-Item -ItemType Junction -Path $linkPath -Target $targetPath -Force | Out-Null
    if (-not (Test-Path -LiteralPath $linkPath -PathType Container)) { throw "The FreeLLMAPI workspace link is missing or unusable: $linkPath" }
  }
}
function Remove-DevelopmentMetadata([string]$RuntimePath) {
  $claudePath = Join-Path $RuntimePath '.claude'
  if (Test-Path -LiteralPath $claudePath) {
    Remove-Item -LiteralPath $claudePath -Recurse -Force -ErrorAction Stop
    if (Test-Path -LiteralPath $claudePath) { throw "Could not remove FreeLLMAPI development metadata: $claudePath" }
  }
}
function Get-LatestPreviousRuntime() {
  $candidate = Get-ChildItem -LiteralPath $VersionsRoot -Directory -Filter 'previous-*' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
  if ($candidate) { return $candidate.FullName }
  if (Test-Path -LiteralPath $PreviousPath -PathType Container) { return $PreviousPath }
  return $null
}
function Get-RunningProcess() {
  if (-not (Test-Path -LiteralPath $PidPath)) { return $null }
  $pid = 0
  [void][int]::TryParse((Get-Content -LiteralPath $PidPath -Raw), [ref]$pid)
  if ($pid -le 0) { return $null }
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $pid" -ErrorAction SilentlyContinue
  if (-not $process) { Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue; return $null }
  if ($process.Name -notmatch '^node(\.exe)?$' -or $process.CommandLine -notmatch 'server[\\/]dist[\\/]index\.js') { throw 'The recorded FreeLLMAPI PID does not match the managed sidecar. No process was stopped.' }
  return $process
}
function Invoke-Health($Manifest) {
  $url = "http://127.0.0.1:$((Read-SidecarEnv).PORT)$($Manifest.healthPath)"
  try {
    $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 4 -ErrorAction Stop
    return [pscustomobject]@{ state = 'healthy'; httpStatus = [int]$response.StatusCode; url = $url }
  } catch {
    $status = 0
    if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
    if ($status -eq 401 -or $status -eq 403) { return [pscustomobject]@{ state = 'healthy-auth-required'; httpStatus = $status; url = $url } }
    return [pscustomobject]@{ state = 'unavailable'; httpStatus = $status; url = $url }
  }
}
function Install-Sidecar($Manifest) {
  Assert-NodeRuntime $Manifest
  $archive = Assert-Archive $Manifest
  if (Test-Path -LiteralPath $SidecarRoot -PathType Container) { Repair-SidecarPermissions }
  New-Item -ItemType Directory -Path $VersionsRoot,$SidecarData,$LogRoot -Force | Out-Null
  $revision = (Get-Date).ToUniversalTime().ToString('yyyyMMddHHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  $versionPath = Join-Path $VersionsRoot ($Manifest.version + '-' + $revision)
  $stagePath = Join-Path $VersionsRoot ('.staging-' + $revision)
  $retainedPreviousPath = Join-Path $VersionsRoot ('previous-' + $revision)
  $currentWasMoved = $false
  New-Item -ItemType Directory -Path $stagePath -Force | Out-Null
  try {
    & tar.exe -xzf $archive -C $stagePath
    if ($LASTEXITCODE -ne 0) { throw 'The FreeLLMAPI source archive could not be extracted.' }
    $extracted = Get-ChildItem -LiteralPath $stagePath -Directory | Select-Object -First 1
    if (-not $extracted) { throw 'The FreeLLMAPI source archive did not contain a source directory.' }
    Remove-DevelopmentMetadata $extracted.FullName
    Move-Item -LiteralPath $extracted.FullName -Destination $versionPath
    Remove-Item -LiteralPath $stagePath -Force -ErrorAction SilentlyContinue
    Push-Location $versionPath
    try {
      Write-Host 'Installing pinned FreeLLMAPI dependencies. Internet access is required.'
      & npm.cmd ci --no-audit --no-fund
      if ($LASTEXITCODE -ne 0) { throw 'FreeLLMAPI dependency installation failed.' }
      Ensure-WorkspaceLinks $versionPath
      & npm.cmd run build:server
      if ($LASTEXITCODE -ne 0) { throw 'FreeLLMAPI server build failed.' }
    } finally { Pop-Location }
    if (-not (Test-Path -LiteralPath (Join-Path $versionPath 'server\dist\index.js'))) { throw 'The FreeLLMAPI server build did not produce server\dist\index.js.' }
    if (Test-Path -LiteralPath $CurrentPath) {
      Move-Item -LiteralPath $CurrentPath -Destination $retainedPreviousPath
      $currentWasMoved = $true
    }
    Move-Item -LiteralPath $versionPath -Destination $CurrentPath
    # Junctions contain absolute Windows targets. Moving the built directory
    # changes its path, so recreate all workspace links at the active path.
    Ensure-WorkspaceLinks $CurrentPath
    Ensure-SidecarEnv
    $previousRuntimeName = $null
    if (Test-Path -LiteralPath $retainedPreviousPath) { $previousRuntimeName = Split-Path -Leaf $retainedPreviousPath }
    Write-JsonFile $StatePath ([pscustomobject]@{ format = 'ryze-freellmapi-state-v2'; version = $Manifest.version; revision = $revision; installedAt = (Get-Date).ToUniversalTime().ToString('o'); port = (Read-SidecarEnv).PORT; database = 'sidecar-data\freeapi.db'; providerKeyAuthority = 'FreeLLMAPI encrypted SQLite database'; previousRuntime = $previousRuntimeName })
    Write-Host "FreeLLMAPI $($Manifest.version) installed as a managed localhost sidecar." -ForegroundColor Green
  } catch {
    if (Test-Path -LiteralPath $stagePath) { Remove-Item -LiteralPath $stagePath -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $versionPath) { Remove-Item -LiteralPath $versionPath -Recurse -Force -ErrorAction SilentlyContinue }
    if ($currentWasMoved -and -not (Test-Path -LiteralPath $CurrentPath) -and (Test-Path -LiteralPath $retainedPreviousPath)) {
      Move-Item -LiteralPath $retainedPreviousPath -Destination $CurrentPath -ErrorAction SilentlyContinue
    }
    throw
  }
}
function Start-Sidecar($Manifest) {
  if (-not (Test-Path -LiteralPath (Join-Path $CurrentPath 'server\dist\index.js'))) { throw 'The managed FreeLLMAPI runtime is not installed. Run Install-FreeLLMAPI.cmd first.' }
  Ensure-WorkspaceLinks $CurrentPath
  Ensure-SidecarEnv
  $existing = Get-RunningProcess
  if ($existing) { return (Invoke-Health $Manifest) }
  $envValues = Read-SidecarEnv
  foreach ($entry in $envValues.GetEnumerator()) { Set-Item -Path ("Env:" + $entry.Key) -Value $entry.Value }
  $process = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @('server\dist\index.js') -WorkingDirectory $CurrentPath -WindowStyle Hidden -PassThru -RedirectStandardOutput $StdoutLog -RedirectStandardError $StderrLog
  Set-Content -LiteralPath $PidPath -Value $process.Id -NoNewline
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    $process.Refresh()
    if ($process.HasExited) { break }
    $health = Invoke-Health $Manifest
    if ($health.state -like 'healthy*') { return $health }
  }
  if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
  $tail = if (Test-Path -LiteralPath $StderrLog) { (Get-Content -LiteralPath $StderrLog -Tail 30) -join "`n" } else { '' }
  throw "FreeLLMAPI sidecar did not become ready. Review $StderrLog. $tail"
}
function Stop-Sidecar() {
  $process = Get-RunningProcess
  if (-not $process) { Write-Host 'FreeLLMAPI sidecar is not marked as running.'; return }
  Stop-Process -Id ([int]$process.ProcessId) -ErrorAction Stop
  try { Wait-Process -Id ([int]$process.ProcessId) -Timeout 10 -ErrorAction SilentlyContinue } catch { }
  if (Get-Process -Id ([int]$process.ProcessId) -ErrorAction SilentlyContinue) { throw 'FreeLLMAPI sidecar did not stop cleanly.' }
  Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
  Write-Host 'FreeLLMAPI sidecar stopped.'
}
$manifest = Get-Manifest
switch ($Action) {
  'Install' { Install-Sidecar $manifest }
  'Verify' { Assert-NodeRuntime $manifest; Assert-Archive $manifest | Out-Null; if (-not (Test-Path -LiteralPath (Join-Path $CurrentPath 'server\dist\index.js'))) { throw 'The installed FreeLLMAPI runtime is incomplete.' }; Ensure-WorkspaceLinks $CurrentPath; Ensure-SidecarEnv; Write-Host "FreeLLMAPI $($manifest.version) package and installed runtime verified." -ForegroundColor Green }
  'Start' { Start-Sidecar $manifest | ConvertTo-Json -Compress }
  'Stop' { Stop-Sidecar }
  'Restart' { Stop-Sidecar; Start-Sidecar $manifest | ConvertTo-Json -Compress }
  'Health' { Invoke-Health $manifest | ConvertTo-Json -Compress }
  'Status' { [pscustomobject]@{ installed = (Test-Path -LiteralPath (Join-Path $CurrentPath 'server\dist\index.js')); version = $manifest.version; running = [bool](Get-RunningProcess); health = (Invoke-Health $manifest).state; port = (Read-SidecarEnv).PORT; providerKeyDatabase = 'FreeLLMAPI sidecar data only' } | ConvertTo-Json -Compress }
  'Rollback' { Stop-Sidecar; $previousRuntime = Get-LatestPreviousRuntime; if (-not $previousRuntime) { throw 'No previous FreeLLMAPI sidecar version is available for rollback.' }; $failed = Join-Path $VersionsRoot ("failed-" + (Get-Date -Format 'yyyyMMddHHmmss')); Move-Item -LiteralPath $CurrentPath -Destination $failed; Move-Item -LiteralPath $previousRuntime -Destination $CurrentPath; Ensure-WorkspaceLinks $CurrentPath; Write-Host 'FreeLLMAPI sidecar rolled back to the previous version. Start it again to verify health.' -ForegroundColor Yellow }
  'Backup' { New-Item -ItemType Directory -Path (Join-Path $env:USERPROFILE 'Documents\RyzeFramework-backups\freellmapi-sidecar') -Force | Out-Null; $target = Join-Path (Join-Path $env:USERPROFILE 'Documents\RyzeFramework-backups\freellmapi-sidecar') ("freellmapi-sidecar-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip'); Compress-Archive -Path (Join-Path $SidecarRoot 'data'),$SidecarEnv,$StatePath -DestinationPath $target -CompressionLevel Optimal; Write-Host "Sensitive FreeLLMAPI sidecar backup created: $target" -ForegroundColor Yellow }
  'Restore' { if ([string]::IsNullOrWhiteSpace($RestoreArchive) -or -not (Test-Path -LiteralPath $RestoreArchive -PathType Leaf)) { throw 'Provide an existing sidecar backup ZIP with -RestoreArchive.' }; Stop-Sidecar; $staging = Join-Path $SidecarRoot ('restore-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $staging -Force | Out-Null; Expand-Archive -LiteralPath $RestoreArchive -DestinationPath $staging -Force; if (-not (Test-Path -LiteralPath (Join-Path $staging 'data')) -or -not (Test-Path -LiteralPath (Join-Path $staging 'sidecar.env'))) { Remove-Item $staging -Recurse -Force; throw 'The sidecar backup is missing the required data and protected configuration files.' }; if (Test-Path $SidecarData) { Remove-Item $SidecarData -Recurse -Force }; Move-Item (Join-Path $staging 'data') $SidecarData; Copy-Item (Join-Path $staging 'sidecar.env') $SidecarEnv -Force; if (Test-Path (Join-Path $staging 'state.json')) { Copy-Item (Join-Path $staging 'state.json') $StatePath -Force }; Remove-Item $staging -Recurse -Force; Ensure-SidecarEnv; Write-Host 'FreeLLMAPI sidecar data restored. Start the sidecar and verify its health before using Ryze.' -ForegroundColor Green }
}
