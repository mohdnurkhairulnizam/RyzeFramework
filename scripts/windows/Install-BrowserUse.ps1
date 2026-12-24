$ErrorActionPreference = "Stop"
$Version = "1.0.12"
$PlaywrightVersion = "1.65.3"
$DataRoot = Join-Path $env:LOCALAPPDATA "RyzeFramework"
$RuntimeRoot = Join-Path $DataRoot "browser-use-runtime"
$Python = Join-Path $RuntimeRoot "Scripts\python.exe"
$BrowserUse = Join-Path $RuntimeRoot "Scripts\browser-use.exe"
$PythonBootstrap = Join-Path $DataRoot "mempalace-runtime\venv\Scripts\python.exe"
$PythonBootstrapIsLauncher = $false
if (-not (Test-Path -LiteralPath $PythonBootstrap -PathType Leaf)) {
  $PythonLauncher = Get-Command py.exe -ErrorAction SilentlyContinue
  if ($PythonLauncher) { $PythonBootstrap = $PythonLauncher.Source }
  else {
    $knownLauncher = Join-Path $env:LOCALAPPDATA "Programs\Python\Launcher\py.exe"
    if (Test-Path -LiteralPath $knownLauncher -PathType Leaf) { $PythonBootstrap = $knownLauncher }
  }
  if (-not (Test-Path -LiteralPath $PythonBootstrap -PathType Leaf)) {
    throw "Python 3.12 was not prepared. The Ryze installer normally installs it automatically; rerun the main Ryze installer or updater rather than installing a separate dependency."
  }
  $PythonBootstrapIsLauncher = $true
}

if ($PythonBootstrapIsLauncher) { $BootstrapVersion = (& $PythonBootstrap -3.12 --version 2>&1 | Out-String).Trim() }
else { $BootstrapVersion = (& $PythonBootstrap --version 2>&1 | Out-String).Trim() }
if ($LASTEXITCODE -ne 0 -or $BootstrapVersion -notmatch 'Python 3\.12\.') {
  throw "Browser Use requires the prepared Python 3.12 runtime; found '$BootstrapVersion'. Rerun the main Ryze installer or updater."
}

New-Item -ItemType Directory -Force -Path $DataRoot | Out-Null
if (-not (Test-Path $Python)) {
  if ($PythonBootstrapIsLauncher) { & $PythonBootstrap -3.12 -m venv $RuntimeRoot }
  else { & $PythonBootstrap -m venv $RuntimeRoot }
  if ($LASTEXITCODE -ne 0) { throw "Could not create the Browser Use Python 3.12 environment." }
}

& $Python -m pip install --disable-pip-version-check --no-input "browser-use==$Version"
if ($LASTEXITCODE -ne 0) { throw "Could not install browser-use==$Version." }
if (-not (Test-Path $BrowserUse)) { throw "The pinned Browser Use MCP command was not installed." }

$InstalledVersion = & $Python -c "from importlib.metadata import version; print(version('browser-use'))"
if ($LASTEXITCODE -ne 0 -or $InstalledVersion.Trim() -ne $Version) {
  throw "Browser Use version check failed. Expected $Version, received '$InstalledVersion'."
}

if (Get-Command uvx -ErrorAction SilentlyContinue) {
  Write-Host "Installing the local Chromium browser through the pinned Browser Use CLI."
  & $BrowserUse install
  if ($LASTEXITCODE -ne 0) { throw "Could not install the local Chromium browser for the Browser Use environment." }
} else {
  Write-Host "uvx is not installed; installing pinned Playwright and Chromium in the isolated Browser Use runtime."
  & $Python -m pip install --disable-pip-version-check --no-input "playwright==$PlaywrightVersion"
  if ($LASTEXITCODE -ne 0) { throw "Could not install Playwright==$PlaywrightVersion in the Browser Use environment." }
  & $Python -m playwright install chromium
  if ($LASTEXITCODE -ne 0) { throw "Could not install Chromium in the Browser Use environment." }
}

Write-Host "Installed browser-use==$InstalledVersion in $RuntimeRoot"
Write-Host "Installed Browser Use's local Chromium browser."
Write-Host "Ryze will register the complete Browser Use MCP tool set on its next start."
Write-Host "Browser Use may use this local Chromium browser or its cloud login flow; cloud sign-in remains an owner step if requested."
