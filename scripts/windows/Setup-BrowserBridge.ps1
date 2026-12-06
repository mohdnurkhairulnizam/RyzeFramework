[CmdletBinding()]
param(
  [string]$BridgeDirectory = (Join-Path $env:LOCALAPPDATA 'RyzeFramework\browser-bridge')
)

$ErrorActionPreference = 'Stop'
$python = Get-Command py.exe -ErrorAction SilentlyContinue
if (-not $python) { throw 'Python 3.12 is required. Install it from https://www.python.org/downloads/windows/ and rerun this setup.' }
$version = (& $python.Source -3.12 --version 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $version -notmatch 'Python 3\.12\.') { throw 'Python 3.12 was not found through py.exe -3.12.' }
New-Item -ItemType Directory -Path $BridgeDirectory -Force | Out-Null
$requirements = Join-Path $BridgeDirectory 'requirements.txt'
@(
  'fastapi==0.165.2'
  'uvicorn==0.55.0'
  'crawl4ai==0.9.6'
  'playwright==1.65.3'
) | Set-Content -LiteralPath $requirements -Encoding UTF8
Write-Host "Installing Browser Bridge dependencies with $version ..."
& $python.Source -3.12 -m pip install --upgrade --requirement $requirements
if ($LASTEXITCODE -ne 0) { throw 'Browser Bridge Python dependencies could not be installed.' }
& $python.Source -3.12 -m playwright install chromium
if ($LASTEXITCODE -ne 0) { throw 'Playwright Chromium could not be installed.' }
$bridgeScript = Join-Path $BridgeDirectory 'browser_bridge.py'
if (-not (Test-Path -LiteralPath $bridgeScript -PathType Leaf)) {
  Write-Warning "Place the owner-reviewed browser_bridge.py at $bridgeScript before starting the bridge. Ryze does not generate or execute bridge code automatically."
}
Write-Host "Browser Bridge setup prepared at $BridgeDirectory" -ForegroundColor Green
Write-Host 'Fixed Ryze adapter contract: http://127.0.0.1:8000 + POST /browse + no credentials.'
