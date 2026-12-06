[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$PackagePath,
  [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$resolvedPackage = [IO.Path]::GetFullPath($PackagePath)
$normalized = $resolvedPackage.Replace('\', '/').ToLowerInvariant()
$forbiddenRoots = @(
  '/appdata/local/ryzeframework',
  '/appdata/local/programs/ryzeframework',
  '/documents/ryzeframework-backups'
)
if ($forbiddenRoots | Where-Object { $normalized.Contains($_) }) {
  throw 'Refusing to inspect a normal Ryze profile, installed application, or private backup path.'
}
if (-not (Test-Path -LiteralPath $resolvedPackage -PathType Container)) {
  throw 'The WP-2 package path must be an existing extracted disposable directory.'
}

$validator = Join-Path $PSScriptRoot 'validate-backup-package.mjs'
if (-not (Test-Path -LiteralPath $validator -PathType Leaf)) {
  throw "The WP-2 package validator was not found: $validator"
}
$tsx = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'node_modules\.bin\tsx.cmd'
if (-not (Test-Path -LiteralPath $tsx -PathType Leaf)) {
  throw "The installed TSX runtime was not found: $tsx"
}

$result = & $tsx $validator --package $resolvedPackage 2>&1
$exitCode = $LASTEXITCODE
if ([string]::IsNullOrWhiteSpace($OutputPath)) {
  $result | Write-Output
} else {
  $result | Set-Content -LiteralPath $OutputPath -Encoding UTF8
  Get-Content -LiteralPath $OutputPath
}
if ($exitCode -ne 0) { exit $exitCode }
