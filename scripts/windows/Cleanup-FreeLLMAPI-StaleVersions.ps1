[CmdletBinding(SupportsShouldProcess)]
param(
  [string]$SidecarRoot = (Join-Path $env:LOCALAPPDATA 'RyzeFramework\freellmapi-sidecar'),
  [switch]$IncludeRollbackTrees,
  [switch]$RepairAcl
)

$ErrorActionPreference = 'Stop'
$resolvedSidecarRoot = [IO.Path]::GetFullPath($SidecarRoot).TrimEnd('\')
$versionsRoot = Join-Path $resolvedSidecarRoot 'versions'
$dataRoot = Join-Path $resolvedSidecarRoot 'data'
$envPath = Join-Path $resolvedSidecarRoot 'sidecar.env'
$statePath = Join-Path $resolvedSidecarRoot 'state.json'
$pidPath = Join-Path $resolvedSidecarRoot 'freellmapi.pid'

if (-not (Test-Path -LiteralPath $versionsRoot -PathType Container)) {
  Write-Host "No FreeLLMAPI versions directory exists: $versionsRoot"
  exit 0
}

if (Test-Path -LiteralPath $pidPath -PathType Leaf) {
  $sidecarPid = 0
  [void][int]::TryParse((Get-Content -LiteralPath $pidPath -Raw), [ref]$sidecarPid)
  if ($sidecarPid -gt 0 -and (Get-Process -Id $sidecarPid -ErrorAction SilentlyContinue)) {
    throw "The FreeLLMAPI sidecar is still running with PID $sidecarPid. Stop Ryze and the sidecar before cleanup."
  }
}

$protectedPaths = @($resolvedSidecarRoot, $dataRoot, $envPath, $statePath, $pidPath)
Write-Host 'Protected paths (not modified by this script):' -ForegroundColor Cyan
$protectedPaths | ForEach-Object { Write-Host "  $_" }
Write-Host "Provider-key database remains under: $(Join-Path $dataRoot 'freeapi.db')" -ForegroundColor Green

$items = @(Get-ChildItem -LiteralPath $versionsRoot -Force -Directory)
$stale = @($items | Where-Object {
  $_.Name -notin @('current', 'previous') -and
  ($_.Name -match '^\d+\.\d+\.\d+(-|$)' -or $_.Name -like '.staging-*' -or $_.Name -like 'failed-*' -or $_.Name -like 'restore-*' -or ($IncludeRollbackTrees -and $_.Name -like 'previous-*'))
})

if (-not $stale) {
  Write-Host 'No stale FreeLLMAPI runtime directories were found.' -ForegroundColor Green
  exit 0
}

foreach ($item in $stale) {
  $target = [IO.Path]::GetFullPath($item.FullName).TrimEnd('\')
  if ($target -eq $resolvedSidecarRoot -or $target -eq $dataRoot) { throw "Refusing to clean an unsafe path: $target" }
  Write-Host "Stale runtime candidate: $target"
  if ($RepairAcl) {
    & attrib.exe -R "$target\*" /S /D 2>$null | Out-Null
    & icacls.exe $target /reset /T /C
    if ($LASTEXITCODE -ne 0) { Write-Warning "ACL reset reported failure for $target; cleanup will still be attempted." }
  }
  if ($PSCmdlet.ShouldProcess($target, 'Remove stale FreeLLMAPI runtime tree')) {
    Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop
    Write-Host "Removed: $target" -ForegroundColor Green
  }
}

Write-Host ''
Write-Host 'Cleanup completed. The provider-key database, sidecar.env, state.json, and logs were not targeted.' -ForegroundColor Green
