[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$DataRoot,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$DataRoot = [IO.Path]::GetFullPath($DataRoot)
if (-not (Test-Path -LiteralPath $DataRoot -PathType Container)) {
  throw "The Ryze data folder was not found: $DataRoot"
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
if ([string]::IsNullOrWhiteSpace($identity)) { throw 'Could not determine the current Windows account for data-folder permissions.' }

function Test-CurrentUserCanRunNode([string]$Path, [string]$Identity) {
  try { $acl = Get-Acl -LiteralPath $Path -ErrorAction Stop } catch { return $false }
  $requiredRights = [int][Security.AccessControl.FileSystemRights]::ReadAndExecute
  foreach ($rule in $acl.Access) {
    if ($rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow) { continue }
    if (-not [string]::Equals($rule.IdentityReference.Value, $Identity, [StringComparison]::OrdinalIgnoreCase)) { continue }
    $grantedRights = [int]$rule.FileSystemRights
    if (($grantedRights -band $requiredRights) -eq $requiredRights) { return $true }
  }
  return $false
}

function Assert-IcaclsSuccess([string[]]$Output, [int]$ExitCode, [string]$Context) {
  $text = $Output -join "`n"
  if ($ExitCode -ne 0 -or $text -match '(?im)^\s*Failed processing\s+[1-9]\d*\s+files?\b' -or $text -match '(?i)Access is denied') {
    $Output | ForEach-Object { Write-Host $_ }
    throw "Windows could not $Context. No local data contents were changed."
  }
}

$runtimeRoot = Join-Path $DataRoot 'tool-runtimes'
$nodeFiles = @()
$nodeInventoryFailed = $false
if (Test-Path -LiteralPath $runtimeRoot -PathType Container) {
  try {
    $nodeFiles = @(Get-ChildItem -LiteralPath $runtimeRoot -Filter 'node.exe' -File -Recurse -ErrorAction Stop)
  } catch {
    $nodeInventoryFailed = $true
  }
}

$repairMarker = Join-Path $DataRoot '.ryze-local-data-acl-v2'
$needsRepair = [bool]$Force -or -not (Test-Path -LiteralPath $repairMarker -PathType Leaf) -or $nodeInventoryFailed
foreach ($nodeFile in $nodeFiles) {
  if (-not (Test-CurrentUserCanRunNode -Path $nodeFile.FullName -Identity $identity)) { $needsRepair = $true }
}
if (-not $needsRepair) {
  Write-Host 'Ryze local data permissions are current.'
  return
}

Write-Host 'Securing the Ryze data folder and restoring child-file permissions through inheritance.'
$rootArgs = @($DataRoot, '/inheritance:r', '/grant:r', "${identity}:(OI)(CI)F", '/C')
$rootOutput = @(& icacls.exe @rootArgs 2>&1)
$rootExit = $LASTEXITCODE
Assert-IcaclsSuccess -Output $rootOutput -ExitCode $rootExit -Context 'secure the Ryze data-folder root'

$topLevelItems = @(Get-ChildItem -LiteralPath $DataRoot -Force -ErrorAction Stop)
foreach ($item in $topLevelItems) {
  $resetArgs = @($item.FullName, '/reset', '/C', '/Q')
  if ($item.PSIsContainer) { $resetArgs += @('/T', '/L') }
  $resetOutput = @(& icacls.exe @resetArgs 2>&1)
  $resetExit = $LASTEXITCODE
  Assert-IcaclsSuccess -Output $resetOutput -ExitCode $resetExit -Context "restore inherited permissions for $($item.FullName)"
}

if (Test-Path -LiteralPath $runtimeRoot -PathType Container) {
  $nodeFiles = @(Get-ChildItem -LiteralPath $runtimeRoot -Filter 'node.exe' -File -Recurse -ErrorAction Stop)
  foreach ($nodeFile in $nodeFiles) {
    if (-not (Test-CurrentUserCanRunNode -Path $nodeFile.FullName -Identity $identity)) {
      throw "Windows permissions for Node.js are still unusable: $($nodeFile.FullName)"
    }
    try {
      $nodeVersion = (& $nodeFile.FullName --version 2>&1 | Out-String).Trim()
      $nodeExit = $LASTEXITCODE
    } catch {
      throw "Windows still cannot run Node.js at $($nodeFile.FullName) after restoring its permissions. $($_.Exception.Message)"
    }
    if ($nodeExit -ne 0 -or $nodeVersion -notmatch '^v\d+\.\d+\.\d+$') {
      throw "Node.js at $($nodeFile.FullName) did not pass its post-repair launch check. $nodeVersion"
    }
    Write-Host "Node.js permissions and launch check passed: $nodeVersion"
  }
}

[IO.File]::WriteAllText($repairMarker, "ryze-local-data-acl-v2`n", [Text.Encoding]::ASCII)
Write-Host 'Ryze local data permissions were repaired. Database, files, and configuration contents were not changed.' -ForegroundColor Green
