$ErrorActionPreference = "Stop"
$Version = "1.0.12"
$DataRoot = Join-Path $env:LOCALAPPDATA "RyzeFramework"
$RuntimeRoot = Join-Path $DataRoot "browser-use-runtime"
$Python = Join-Path $RuntimeRoot "Scripts\python.exe"
$BrowserUse = Join-Path $RuntimeRoot "Scripts\browser-use.exe"

if (-not (Get-Command py.exe -ErrorAction SilentlyContinue)) {
  throw "Python Launcher was not found. Install Python 3.12, then run Setup-BrowserUse.cmd again."
}

New-Item -ItemType Directory -Force -Path $DataRoot | Out-Null
if (-not (Test-Path $Python)) {
  & py.exe -3.12 -m venv $RuntimeRoot
  if ($LASTEXITCODE -ne 0) { throw "Could not create the Browser Use Python 3.12 environment." }
}

& $Python -m pip install --disable-pip-version-check --no-input "browser-use==$Version"
if ($LASTEXITCODE -ne 0) { throw "Could not install browser-use==$Version." }
if (-not (Test-Path $BrowserUse)) { throw "The pinned Browser Use MCP command was not installed." }

$InstalledVersion = & $Python -c "from importlib.metadata import version; print(version('browser-use'))"
if ($LASTEXITCODE -ne 0 -or $InstalledVersion.Trim() -ne $Version) {
  throw "Browser Use version check failed. Expected $Version, received '$InstalledVersion'."
}

Write-Host "Installed browser-use==$InstalledVersion in $RuntimeRoot"
Write-Host "Ryze will register the complete Browser Use MCP tool set on its next start."
Write-Host "Browser Use may use a local Chrome/Chromium browser or its cloud login flow."
