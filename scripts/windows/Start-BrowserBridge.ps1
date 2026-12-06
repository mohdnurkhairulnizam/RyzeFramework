[CmdletBinding()]
param(
  [string]$BridgeDirectory = (Join-Path $env:LOCALAPPDATA 'RyzeFramework\browser-bridge')
)

$ErrorActionPreference = 'Stop'
$python = Get-Command py.exe -ErrorAction SilentlyContinue
$bridgeScript = Join-Path $BridgeDirectory 'browser_bridge.py'
if (-not $python) { throw 'Python 3.12 is required. Run Setup-BrowserBridge.cmd first.' }
if (-not (Test-Path -LiteralPath $bridgeScript -PathType Leaf)) { throw "Owner-reviewed browser_bridge.py is missing: $bridgeScript" }
$version = (& $python.Source -3.12 --version 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $version -notmatch 'Python 3\.12\.') { throw 'Python 3.12 was not found through py.exe -3.12.' }
$existing = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
if ($existing) { throw 'Port 8000 is already in use. Inspect the listener before starting another Browser Bridge.' }
Write-Host 'Starting the owner-reviewed Browser Bridge on http://127.0.0.1:8000 ...'
& $python.Source -3.12 -m uvicorn browser_bridge:app --host 127.0.0.1 --port 8000 --app-dir $BridgeDirectory
