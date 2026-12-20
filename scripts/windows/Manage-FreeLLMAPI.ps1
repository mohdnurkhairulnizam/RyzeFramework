[CmdletBinding()]
param(
  [ValidateSet('Install','Verify','Start','Stop','Restart','Health','Status','Doctor','Repair','Rollback','Backup','Restore')]
  [string]$Action = 'Status',
  [string]$RestoreArchive,
  [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework')
)

$ErrorActionPreference = 'Stop'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$env:Path = (($userPath, $machinePath | Where-Object { $_ }) -join ';')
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
function Get-InstalledRuntimeVersion() {
  try { $state = Read-JsonFile $StatePath } catch { return $null }
  if (-not $state -or $state.format -ne 'ryze-freellmapi-state-v2' -or $state.version -notmatch '^\d+\.\d+\.\d+$' -or $state.revision -notmatch '^\d{14}-[0-9a-f]{8}$') { return $null }
  try {
    $item = Get-Item -LiteralPath $CurrentPath -Force -ErrorAction Stop
    $versionsRoot = [IO.Path]::GetFullPath($VersionsRoot).TrimEnd('\') + '\'
    $resolvedCurrent = [IO.Path]::GetFullPath($CurrentPath)
    if (-not $item.PSIsContainer -or -not $resolvedCurrent.StartsWith($versionsRoot, [StringComparison]::OrdinalIgnoreCase)) { return $null }
    $expectedLeaf = [string]$state.version + '-' + [string]$state.revision
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
      $target = @($item.Target | Select-Object -First 1)[0]
      if (-not $target) { return $null }
      $resolvedTarget = [IO.Path]::GetFullPath([string]$target)
      if (-not $resolvedTarget.StartsWith($versionsRoot, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolvedTarget) -ne $expectedLeaf) { return $null }
    }
    return [string]$state.version
  } catch { return $null }
}
function Assert-SidecarInstallSpace() {
  $minimumFreeGiB = 4
  $driveRoot = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($SidecarRoot))
  $drive = [IO.DriveInfo]::GetDrives() | Where-Object { [String]::Equals($_.Name, $driveRoot, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
  if (-not $drive -or -not $drive.IsReady) { throw "Could not verify free space for a new FreeLLMAPI runtime on $driveRoot. No sidecar files were changed." }
  $minimumFreeBytes = [long]$minimumFreeGiB * 1GB
  if ($drive.AvailableFreeSpace -lt $minimumFreeBytes) {
    $availableGiB = [Math]::Round($drive.AvailableFreeSpace / 1GB, 2)
    throw "A new FreeLLMAPI runtime requires at least $minimumFreeGiB GiB free on $driveRoot; $availableGiB GiB is available. Free disk space and retry. The active/previous runtime, provider-key data, sidecar.env, state.json, PID, and logs were not changed."
  }
}
function Read-SidecarEnv() {
  [hashtable]$values = @{}
  if (Test-Path -LiteralPath $SidecarEnv) {
    try { $envLines = @(Get-Content -LiteralPath $SidecarEnv -ErrorAction Stop) }
    catch [System.UnauthorizedAccessException] {
      throw 'FreeLLMAPI sidecar.env exists but cannot be read. Run Manage-FreeLLMAPI.cmd doctor for owner, ACL, attributes, EFS, and elevation evidence; use the explicit Repair action only after reviewing that evidence.'
    }
    foreach ($line in $envLines) {
      if ($line -match '^(\w+)=(.*)$') { $values[$Matches[1]] = $Matches[2] }
    }
  }
  return [hashtable]$values
}
function Assert-SidecarEnvValues($Values, [string]$Context) {
  if ($null -eq $Values -or $Values -isnot [hashtable]) { throw "$Context returned an invalid environment value type; expected a hashtable. The configuration was not replaced and ENCRYPTION_KEY was not generated." }
  return [hashtable]$Values
}
function Repair-ExactFileAcl([string]$Path) {
  $identity = (& whoami).Trim()
  $beforeHash = '<unavailable>'
  try { if (Test-Path -LiteralPath $Path -PathType Leaf -ErrorAction Stop) { $beforeHash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256 -ErrorAction Stop).Hash.ToUpperInvariant() } } catch { }
  Write-Host "Protected configuration SHA-256 before explicit repair: $beforeHash"
  Write-Host "Repairing access to protected FreeLLMAPI configuration file: $Path" -ForegroundColor Yellow
  $attribOutput = @(& attrib.exe -R $Path 2>&1)
  $attribOutput | ForEach-Object { Write-Host $_ }
  $resetOutput = @(& icacls.exe $Path /reset /C 2>&1)
  $resetExit = $LASTEXITCODE
  $resetOutput | ForEach-Object { Write-Host $_ }
  $grantArgs = @($Path, '/grant:r', "${identity}:F", '/C')
  $grantOutput = @(& icacls.exe @grantArgs 2>&1)
  $grantExit = $LASTEXITCODE
  $grantOutput | ForEach-Object { Write-Host $_ }
  if ($resetExit -ne 0 -or $grantExit -ne 0) {
    Write-Host 'The exact file ACL was not sufficient; attempting ownership recovery.' -ForegroundColor Yellow
    $takeownOutput = @(& takeown.exe /F $Path /D Y /A 2>&1)
    $takeownOutput | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw "Could not take ownership of protected FreeLLMAPI configuration file: $Path. Re-run Update-Ryze.cmd as Administrator." }
    $resetOutput = @(& icacls.exe $Path /reset /C 2>&1)
    $resetOutput | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw "Could not reset the ACL on protected FreeLLMAPI configuration file: $Path. Re-run Update-Ryze.cmd as Administrator." }
    $grantOutput = @(& icacls.exe @grantArgs 2>&1)
    $grantOutput | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw "Could not grant the current Windows account access to: $Path. Re-run Update-Ryze.cmd as Administrator." }
  }
  $afterHash = '<unavailable>'
  try { if (Test-Path -LiteralPath $Path -PathType Leaf -ErrorAction Stop) { $afterHash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256 -ErrorAction Stop).Hash.ToUpperInvariant() } } catch { }
  Write-Host "Protected configuration SHA-256 after explicit repair: $afterHash"
}
function Repair-SidecarPermissions() {
  $sidecarExists = Test-Path -LiteralPath $SidecarRoot -PathType Container -ErrorAction SilentlyContinue
  if (-not $sidecarExists) { return }
  $identity = (& whoami).Trim()
  $managedPaths = @(
    [pscustomobject]@{ path = $SidecarRoot; kind = 'container'; required = $true },
    [pscustomobject]@{ path = $LogRoot; kind = 'container'; required = $false },
    [pscustomobject]@{ path = $StatePath; kind = 'file'; required = $false },
    [pscustomobject]@{ path = $PidPath; kind = 'file'; required = $false }
  )
  foreach ($entry in $managedPaths) {
    $managedPath = $entry.path
    $exists = Test-Path -LiteralPath $managedPath -ErrorAction SilentlyContinue
    if (-not $exists -and -not $entry.required) { continue }
    $isContainer = $entry.kind -eq 'container'
    $recurse = $isContainer -and $managedPath -ne $SidecarRoot
    if ($recurse) {
      $attribOutput = @(& attrib.exe -R "$managedPath\*" /S /D 2>&1)
      $attribOutput | ForEach-Object { Write-Host $_ }
    }
    $resetArgs = @($managedPath, '/reset')
    if ($recurse) { $resetArgs += '/T' }
    $resetArgs += @('/C', '/Q')
    $resetOutput = @(& icacls.exe @resetArgs 2>&1)
    $resetExit = $LASTEXITCODE
    $resetOutput | ForEach-Object { Write-Host $_ }
    if ($resetExit -ne 0 -and ($exists -or $entry.required)) {
      Write-Host "ACL reset could not fully repair $managedPath. Attempting ownership recovery; Windows may request administrator approval." -ForegroundColor Yellow
      $takeownArgs = @('/F', $managedPath)
      if ($recurse) { $takeownArgs += '/R' }
      $takeownArgs += @('/D', 'Y', '/A')
      $takeownOutput = @(& takeown.exe @takeownArgs 2>&1)
      $takeownExit = $LASTEXITCODE
      $takeownOutput | ForEach-Object { Write-Host $_ }
      if ($takeownExit -ne 0) { throw "Could not take ownership of protected FreeLLMAPI data path: $managedPath. Re-run Update-Ryze.cmd as Administrator." }
      $resetOutput = @(& icacls.exe @resetArgs 2>&1)
      $resetExit = $LASTEXITCODE
      $resetOutput | ForEach-Object { Write-Host $_ }
      if ($resetExit -ne 0) { throw "Could not reset permissions on protected FreeLLMAPI data path: $managedPath. Re-run Update-Ryze.cmd as Administrator." }
    }
    $grantArgs = @($managedPath, '/inheritance:r', '/grant:r', "${identity}:(OI)(CI)F")
    if ($recurse) { $grantArgs += '/T' }
    $grantArgs += @('/C', '/Q')
    $grantOutput = @(& icacls.exe @grantArgs 2>&1)
    $grantExit = $LASTEXITCODE
    $grantOutput | ForEach-Object { Write-Host $_ }
    if ($grantExit -ne 0 -and ($exists -or $entry.required)) { throw "Could not restore access to protected FreeLLMAPI data path: $managedPath. Re-run Update-Ryze.cmd as Administrator." }
  }
}
function Repair-TreePermissions([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  Repair-SidecarPermissions
  $items = @(Get-ChildItem -LiteralPath $Path -Force -Recurse -ErrorAction Stop)
  foreach ($item in $items) {
    $itemOutput = @(& icacls.exe $item.FullName /reset /C /Q 2>&1)
    $itemExit = $LASTEXITCODE
    $itemOutput | ForEach-Object { Write-Host $_ }
    if ($itemExit -ne 0) { throw "Could not reset ACLs on the FreeLLMAPI runtime item: $($item.FullName)" }
  }
  $treeOutput = @(& icacls.exe $Path /reset /C /Q 2>&1)
  $treeExit = $LASTEXITCODE
  $treeOutput | ForEach-Object { Write-Host $_ }
  if ($treeExit -ne 0) { throw "Could not reset ACLs on the FreeLLMAPI runtime tree: $Path" }
  $identity = (& whoami).Trim()
  $grantOutput = @(& icacls.exe $Path /inheritance:r /grant:r "${identity}:(OI)(CI)F" /T /C /Q 2>&1)
  $grantExit = $LASTEXITCODE
  $grantOutput | ForEach-Object { Write-Host $_ }
  if ($grantExit -ne 0) { throw "Could not restore access to the FreeLLMAPI runtime tree: $Path" }
}
function Ensure-SidecarEnv() {
  New-Item -ItemType Directory -Path $SidecarData,$LogRoot -Force | Out-Null
  if (Test-Path -LiteralPath $SidecarEnv -PathType Leaf) {
    $existing = Assert-SidecarEnvValues (Read-SidecarEnv) 'Read-SidecarEnv'
    if (-not $existing.ContainsKey('ENCRYPTION_KEY') -or $existing.ENCRYPTION_KEY -notmatch '^[0-9a-fA-F]{64}$') { throw 'Existing FreeLLMAPI sidecar.env is missing a valid ENCRYPTION_KEY; it was not replaced. Review it with Doctor or restore an owner backup.' }
    return
  }
  $values = Assert-SidecarEnvValues (Read-SidecarEnv) 'Read-SidecarEnv'
  $key = (& node.exe -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))").Trim()
  if ($LASTEXITCODE -ne 0 -or $key -notmatch '^[0-9a-fA-F]{64}$') { throw 'Could not create the FreeLLMAPI encryption key.' }
  $values['ENCRYPTION_KEY'] = $key
  $values['HOST'] = '127.0.0.1'
  if (-not $values.ContainsKey('PORT')) { $values['PORT'] = '31415' }
  $values['FREEAPI_DB_PATH'] = (Join-Path $SidecarData 'freeapi.db')
  $values['NODE_ENV'] = 'production'
  $lines = @($values.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Key)=$($_.Value)" })
  $lines | Set-Content -LiteralPath $SidecarEnv -Encoding UTF8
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
  if (Test-Path -LiteralPath $PidPath) {
    $recordedPid = 0
    [void][int]::TryParse((Get-Content -LiteralPath $PidPath -Raw), [ref]$recordedPid)
    if ($recordedPid -gt 0) {
      $process = Get-CimInstance Win32_Process -Filter "ProcessId = $recordedPid" -ErrorAction SilentlyContinue
      if (Test-FreeLLMAPIProcess -Candidate $process) { return $process }
    }
    Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
  }
  $entryPoint = [IO.Path]::GetFullPath((Join-Path $CurrentPath 'server\dist\index.js'))
  $orphan = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -match '^node(\.exe)?$' -and $_.CommandLine -and
    $_.CommandLine.IndexOf($entryPoint, [StringComparison]::OrdinalIgnoreCase) -ge 0
  } | Select-Object -First 1)
  if ($orphan.Count -gt 0) { return $orphan[0] }
  return $null
}
function Test-FreeLLMAPIProcess($Candidate) {
  if (-not $Candidate -or $Candidate.Name -notmatch '^node(\.exe)?$' -or [string]::IsNullOrWhiteSpace($Candidate.CommandLine)) { return $false }
  $entryPoint = [IO.Path]::GetFullPath((Join-Path $CurrentPath 'server\dist\index.js'))
  if ($Candidate.CommandLine.IndexOf($entryPoint, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
  # Accept the pre-fix relative launch form for one upgrade cycle, but never
  # accept a PID based on its number alone.
  return ($Candidate.CommandLine -match 'server[\\/]dist[\\/]index\.js')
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
function Get-NativeDiagnostic([string]$FilePath, [string[]]$Arguments) {
  $output = @(& $FilePath @Arguments 2>&1)
  $exitCode = $LASTEXITCODE
  return [pscustomobject]@{ exitCode = $exitCode; output = @($output | ForEach-Object { [string]$_ }) }
}
function Get-PathDiagnostic([string]$Path) {
  $result = [ordered]@{ path = $Path; exists = $false }
  try {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    $result.exists = $true
    $result.attributes = [string]$item.Attributes
    $result.owner = (Get-Acl -LiteralPath $Path -ErrorAction Stop).Owner
    $acl = Get-Acl -LiteralPath $Path -ErrorAction Stop
    $result.aclProtected = [bool]$acl.AreAccessRulesProtected
    $result.acl = @($acl.Access | ForEach-Object {
      [ordered]@{ identity = [string]$_.IdentityReference; type = [string]$_.AccessControlType; rights = [string]$_.FileSystemRights; inherited = [bool]$_.IsInherited; inheritance = [string]$_.InheritanceFlags; propagation = [string]$_.PropagationFlags }
    })
  } catch { $result.error = $_.Exception.Message }
  return [pscustomobject]$result
}
function Test-ReadableFile([string]$Path) {
  $result = [ordered]@{ path = $Path; readable = $false }
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf -ErrorAction SilentlyContinue)) { return [pscustomobject]$result }
  $result.exists = $true
  try {
    $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    try {
      $result.readable = $true
      $sha256 = [Security.Cryptography.SHA256]::Create()
      try { $result.sha256 = ([BitConverter]::ToString($sha256.ComputeHash($stream))).Replace('-', '').ToUpperInvariant() } finally { $sha256.Dispose() }
    } finally { $stream.Dispose() }
  } catch { $result.error = $_.Exception.Message }
  return [pscustomobject]$result
}
function Assert-JunctionTarget([string]$Path) {
  $result = [ordered]@{ path = $Path; exists = $false; safe = $true }
  if (-not (Test-Path -LiteralPath $Path -ErrorAction SilentlyContinue)) { return [pscustomobject]$result }
  try {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    $result.exists = $true
    $result.linkType = [string]$item.LinkType
    $target = @($item.Target | Select-Object -First 1)[0]
    if ($target) {
      $resolved = [IO.Path]::GetFullPath([string]$target)
      $root = [IO.Path]::GetFullPath($VersionsRoot).TrimEnd('\') + '\'
      $result.target = $resolved
      $result.safe = $resolved.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)
      if (-not $result.safe) { $result.error = 'Junction target resolves outside the managed versions directory.' }
    }
  } catch { $result.safe = $false; $result.error = $_.Exception.Message }
  return [pscustomobject]$result
}
function Invoke-Doctor() {
  $admin = $false
  try { $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent()); $admin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) } catch { }
  $identity = Get-NativeDiagnostic 'whoami.exe' @('/user')
  $groups = Get-NativeDiagnostic 'whoami.exe' @('/groups')
  $cipher = if (Test-Path -LiteralPath $SidecarEnv -PathType Leaf -ErrorAction SilentlyContinue) { Get-NativeDiagnostic 'cipher.exe' @('/c', $SidecarEnv) } else { [pscustomobject]@{ exitCode = 0; output = @('sidecar.env is absent; first-run configuration is expected.') } }
  $report = [ordered]@{
    action = 'Doctor'; readOnly = $true; administrator = $admin; userProfile = $env:USERPROFILE; localAppData = $env:LOCALAPPDATA
    whoamiUser = $identity.output; whoamiGroups = $groups.output
    sidecarRoot = Get-PathDiagnostic $SidecarRoot; sidecarEnv = Get-PathDiagnostic $SidecarEnv; sidecarEnvRead = Test-ReadableFile $SidecarEnv
    efs = [ordered]@{ exitCode = $cipher.exitCode; output = $cipher.output }
    data = Get-PathDiagnostic $SidecarData; providerDatabase = Test-ReadableFile (Join-Path $SidecarData 'freeapi.db')
    current = Assert-JunctionTarget $CurrentPath; previous = Assert-JunctionTarget $PreviousPath
  }
  $report | ConvertTo-Json -Depth 12
  $envResult = $report.sidecarEnvRead
  if ($envResult.exists -and -not $envResult.readable) { throw 'Doctor preflight failed: protected sidecar.env exists but cannot be read. Review the owner, ACL, attributes, EFS output, and elevation evidence above; no new runtime was created.' }
  foreach ($junction in @($report.current, $report.previous)) { if (-not $junction.safe) { throw "Doctor preflight failed: unsafe managed junction target at $($junction.path)." } }
}
function Install-Sidecar($Manifest) {
  Assert-NodeRuntime $Manifest
  $archive = Assert-Archive $Manifest
  Invoke-Doctor
  Assert-SidecarInstallSpace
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
      & node.exe -e "const Database=require('better-sqlite3'); const db=new Database(':memory:'); db.close(); console.log('better-sqlite3 binding loaded');"
      if ($LASTEXITCODE -ne 0) { throw 'The FreeLLMAPI runtime cannot load its better-sqlite3 native binding.' }
      & node.exe -e "const esbuild=require('esbuild'); if (!esbuild.version) process.exit(1); console.log('esbuild loaded '+esbuild.version);"
      if ($LASTEXITCODE -ne 0) { throw 'The FreeLLMAPI runtime cannot load its esbuild package.' }
      Ensure-WorkspaceLinks $versionPath
      & npm.cmd run build:server
      if ($LASTEXITCODE -ne 0) { throw 'FreeLLMAPI server build failed.' }
      & npm.cmd run build -w client
      if ($LASTEXITCODE -ne 0) { throw 'FreeLLMAPI dashboard client build failed.' }
    } finally { Pop-Location }
    if (-not (Test-Path -LiteralPath (Join-Path $versionPath 'server\dist\index.js'))) { throw 'The FreeLLMAPI server build did not produce server\dist\index.js.' }
    if (-not (Test-Path -LiteralPath (Join-Path $versionPath 'client\dist\index.html'))) { throw 'The FreeLLMAPI dashboard client build did not produce client\dist\index.html.' }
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
    if (Test-Path -LiteralPath $stagePath) {
      try { Remove-Item -LiteralPath $stagePath -Recurse -Force -ErrorAction Stop }
      catch { Write-Warning "Could not remove this failed FreeLLMAPI staging directory: $stagePath. No protected data path was targeted." }
    }
    if (Test-Path -LiteralPath $versionPath) {
      try { Remove-Item -LiteralPath $versionPath -Recurse -Force -ErrorAction Stop }
      catch { Write-Warning "Could not remove this failed FreeLLMAPI version directory: $versionPath. No active/previous junction or protected data path was targeted." }
    }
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
  $entryPoint = [IO.Path]::GetFullPath((Join-Path $CurrentPath 'server\dist\index.js'))
  $process = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @($entryPoint) -WorkingDirectory $CurrentPath -WindowStyle Hidden -PassThru -RedirectStandardOutput $StdoutLog -RedirectStandardError $StderrLog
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
  $targetPid = [int]$process.ProcessId
  $current = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
  if (-not $current) {
    Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
    Write-Host 'FreeLLMAPI sidecar had already exited.'
    return
  }
  if (-not (Test-FreeLLMAPIProcess -Candidate $current)) {
    throw "The recorded FreeLLMAPI PID $targetPid does not match the managed sidecar; no process was stopped and the PID file was preserved."
  }
  Stop-Process -Id $targetPid -ErrorAction Stop
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    $afterStop = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
    if (-not $afterStop) {
      Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
      Write-Host 'FreeLLMAPI sidecar stopped.'
      return
    }
    if (-not (Test-FreeLLMAPIProcess -Candidate $afterStop)) {
      throw "FreeLLMAPI PID $targetPid changed identity while stopping; the new process was left untouched and the PID file was preserved."
    }
  }
  throw "FreeLLMAPI sidecar PID $targetPid did not exit within 10 seconds; its PID file was preserved."
}
$manifest = Get-Manifest
switch ($Action) {
  'Install' { Install-Sidecar $manifest }
  'Verify' { Assert-NodeRuntime $manifest; Assert-Archive $manifest | Out-Null; if (-not (Test-Path -LiteralPath (Join-Path $CurrentPath 'server\dist\index.js')) -or -not (Test-Path -LiteralPath (Join-Path $CurrentPath 'client\dist\index.html'))) { throw 'The installed FreeLLMAPI runtime or dashboard client is incomplete.' }; Ensure-WorkspaceLinks $CurrentPath; Ensure-SidecarEnv; Write-Host "FreeLLMAPI $($manifest.version) package and installed runtime verified." -ForegroundColor Green }
  'Start' { Start-Sidecar $manifest | ConvertTo-Json -Compress }
  'Stop' { Stop-Sidecar }
  'Restart' { Stop-Sidecar; Start-Sidecar $manifest | ConvertTo-Json -Compress }
  'Health' { Invoke-Health $manifest | ConvertTo-Json -Compress }
  'Doctor' { Invoke-Doctor }
  'Repair' { if (Test-Path -LiteralPath $SidecarEnv -PathType Leaf -ErrorAction SilentlyContinue) { Repair-ExactFileAcl $SidecarEnv }; Repair-SidecarPermissions; Write-Host 'Explicit FreeLLMAPI sidecar ACL repair completed without traversing provider data. Run Doctor and review its evidence before retrying Install or Update.' -ForegroundColor Yellow }
  'Status' {
    $serverComplete = Test-Path -LiteralPath (Join-Path $CurrentPath 'server\dist\index.js')
    $clientComplete = Test-Path -LiteralPath (Join-Path $CurrentPath 'client\dist\index.html')
    [pscustomobject]@{ installed = [bool]$serverComplete; version = $manifest.version; installedVersion = (Get-InstalledRuntimeVersion); runtimeComplete = [bool]($serverComplete -and $clientComplete); running = [bool](Get-RunningProcess); health = (Invoke-Health $manifest).state; port = (Read-SidecarEnv).PORT; providerKeyDatabase = 'FreeLLMAPI sidecar data only' } | ConvertTo-Json -Compress
  }
  'Rollback' { Stop-Sidecar; $previousRuntime = Get-LatestPreviousRuntime; if (-not $previousRuntime) { throw 'No previous FreeLLMAPI sidecar version is available for rollback.' }; $failed = Join-Path $VersionsRoot ("failed-" + (Get-Date -Format 'yyyyMMddHHmmss')); Move-Item -LiteralPath $CurrentPath -Destination $failed; Move-Item -LiteralPath $previousRuntime -Destination $CurrentPath; Ensure-WorkspaceLinks $CurrentPath; Write-Host 'FreeLLMAPI sidecar rolled back to the previous version. Start it again to verify health.' -ForegroundColor Yellow }
  'Backup' { New-Item -ItemType Directory -Path (Join-Path $env:USERPROFILE 'Documents\RyzeFramework-backups\freellmapi-sidecar') -Force | Out-Null; $target = Join-Path (Join-Path $env:USERPROFILE 'Documents\RyzeFramework-backups\freellmapi-sidecar') ("freellmapi-sidecar-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip'); Compress-Archive -Path (Join-Path $SidecarRoot 'data'),$SidecarEnv,$StatePath -DestinationPath $target -CompressionLevel Optimal; Write-Host "Sensitive FreeLLMAPI sidecar backup created: $target" -ForegroundColor Yellow }
  'Restore' { if ([string]::IsNullOrWhiteSpace($RestoreArchive) -or -not (Test-Path -LiteralPath $RestoreArchive -PathType Leaf)) { throw 'Provide an existing sidecar backup ZIP with -RestoreArchive.' }; Stop-Sidecar; $staging = Join-Path $SidecarRoot ('restore-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $staging -Force | Out-Null; Expand-Archive -LiteralPath $RestoreArchive -DestinationPath $staging -Force; if (-not (Test-Path -LiteralPath (Join-Path $staging 'data')) -or -not (Test-Path -LiteralPath (Join-Path $staging 'sidecar.env'))) { Remove-Item $staging -Recurse -Force; throw 'The sidecar backup is missing the required data and protected configuration files.' }; if (Test-Path $SidecarData) { Remove-Item $SidecarData -Recurse -Force }; Move-Item (Join-Path $staging 'data') $SidecarData; Copy-Item (Join-Path $staging 'sidecar.env') $SidecarEnv -Force; if (Test-Path (Join-Path $staging 'state.json')) { Copy-Item (Join-Path $staging 'state.json') $StatePath -Force }; Remove-Item $staging -Recurse -Force; Ensure-SidecarEnv; Write-Host 'FreeLLMAPI sidecar data restored. Start the sidecar and verify its health before using Ryze.' -ForegroundColor Green }
}
