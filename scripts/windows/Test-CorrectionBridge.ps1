[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$InstallDirectory = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Push-Location $InstallDirectory
try {
  Write-Host 'Running disposable correction-bridge smoke test. Your normal SQLite profile and Telegram data are not used.'
  & npx.cmd --yes pnpm@10.18.0 exec tsx scripts/test-correction-bridge.ts
  if ($LASTEXITCODE -ne 0) { throw "Correction bridge smoke test failed with exit code $LASTEXITCODE." }
} finally {
  Pop-Location
}
