[CmdletBinding()]
param(
  [string]$RuntimeRoot = (Join-Path $env:LOCALAPPDATA 'RyzeFramework\mempalace-runtime')
)

$ErrorActionPreference = 'Stop'
$MemPalaceCommit = '4df7b830ff1398332d4118884520a24f1aab9cc1'
$MemPalaceSource = "https://github.com/MemPalace/mempalace/archive/$MemPalaceCommit.zip"
$PythonInstallerVersion = '3.12.10'
$PythonInstallerUrl = "https://www.python.org/ftp/python/$PythonInstallerVersion/python-$PythonInstallerVersion-amd64.exe"
$PythonInstallDirectory = Join-Path $env:LOCALAPPDATA "RyzeFramework\tool-runtimes\python-$PythonInstallerVersion"
$PythonLauncherDirectory = Join-Path $env:LOCALAPPDATA 'Programs\Python\Launcher'

function Get-PythonLauncher {
  $launcher = Get-Command py.exe -ErrorAction SilentlyContinue
  if ($launcher) { return $launcher.Source }
  $knownLauncher = Join-Path $PythonLauncherDirectory 'py.exe'
  if (Test-Path -LiteralPath $knownLauncher -PathType Leaf) { return $knownLauncher }
  $runtimeLauncher = Join-Path $PythonInstallDirectory 'py.exe'
  if (Test-Path -LiteralPath $runtimeLauncher -PathType Leaf) { return $runtimeLauncher }
  return $null
}

function Get-Python312 {
  $launcher = Get-PythonLauncher
  if (-not $launcher) { return $null }
  try {
    $version = (& $launcher -3.12 --version 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and $version -match 'Python 3\.12\.') { return $launcher }
  } catch { }
  return $null
}

function Refresh-ProcessPath {
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $env:Path = (($userPath, $machinePath | Where-Object { $_ }) -join ';')
}

function Add-UserPathEntry([string]$Entry) {
  if ([string]::IsNullOrWhiteSpace($Entry)) { return }
  $normalizedEntry = $Entry.Trim().TrimEnd([char]92)
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @($userPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  if (-not ($entries | Where-Object { $_.Trim().TrimEnd([char]92) -ieq $normalizedEntry })) {
    $newUserPath = if ($userPath) { "$Entry;$userPath" } else { $Entry }
    [Environment]::SetEnvironmentVariable('Path', $newUserPath, 'User')
  }
  if (-not (($env:Path -split ';') | Where-Object { $_.Trim().TrimEnd([char]92) -ieq $normalizedEntry })) { $env:Path = "$Entry;$env:Path" }
}

function Install-OfficialPython312 {
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
  $downloadRoot = Join-Path $env:TEMP ("Ryze-Python-" + [guid]::NewGuid().ToString('N'))
  $installerPath = Join-Path $downloadRoot "python-$PythonInstallerVersion-amd64.exe"
  New-Item -ItemType Directory -Path $downloadRoot -Force | Out-Null
  try {
    Write-Host "Downloading the official Python $PythonInstallerVersion Windows x64 installer."
    Invoke-WebRequest -Uri $PythonInstallerUrl -OutFile $installerPath -UseBasicParsing -TimeoutSec 300
    $signature = Get-AuthenticodeSignature -FilePath $installerPath
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Python Software Foundation(?:,|$)') {
      throw 'The Python installer did not have a valid Authenticode signature from the Python Software Foundation.'
    }

    New-Item -ItemType Directory -Path $PythonInstallDirectory -Force | Out-Null
    $arguments = "/quiet InstallAllUsers=0 TargetDir=`"$PythonInstallDirectory`" Include_launcher=1 InstallLauncherAllUsers=0 PrependPath=1 Include_test=0 Include_doc=0"
    $process = Start-Process -FilePath $installerPath -ArgumentList $arguments -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "The official Python installer failed with exit code $($process.ExitCode)." }

    Add-UserPathEntry $PythonInstallDirectory
    if (Test-Path -LiteralPath (Join-Path $PythonLauncherDirectory 'py.exe') -PathType Leaf) { Add-UserPathEntry $PythonLauncherDirectory }
    Refresh-ProcessPath
  } finally {
    if (Test-Path -LiteralPath $downloadRoot) { Remove-Item -LiteralPath $downloadRoot -Recurse -Force }
  }
}

$pythonCommand = Get-Python312
if (-not $pythonCommand) {
  $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
  if ($winget) {
    Write-Host 'Python 3.12 was not found. Trying the user-scoped Python 3.12 package through winget.'
    $wingetExitCode = 1
    try {
      & $winget.Source install --id Python.Python.3.12 --exact --scope user --accept-package-agreements --accept-source-agreements --disable-interactivity
      $wingetExitCode = $LASTEXITCODE
    } catch { Write-Host "winget could not run ($($_.Exception.Message)); using the verified official Python.org installer." }
    Refresh-ProcessPath
    $pythonCommand = Get-Python312
    if (-not $pythonCommand) { Write-Host "winget did not provide the Python 3.12 launcher (exit $wingetExitCode); using the verified official Python.org installer." }
  } else {
    Write-Host 'winget is unavailable; using the verified official Python.org installer.'
  }
  if (-not $pythonCommand) {
    try { Install-OfficialPython312; $pythonCommand = Get-Python312 }
    catch { throw "Automatic Python 3.12 setup failed. Ryze tried winget and the signed official Python.org installer. $($_.Exception.Message) Check internet access and rerun the Ryze installer; no separate Python installation step is required." }
  }
  if (-not $pythonCommand) { throw 'Python setup completed but the Python 3.12 launcher was not available to this installer process. Restart the installer; no Ryze configuration was written.' }
}

$venv = Join-Path $RuntimeRoot 'venv'
$python = Join-Path $venv 'Scripts\python.exe'
$mempalace = Join-Path $venv 'Scripts\mempalace.exe'
$mcp = Join-Path $venv 'Scripts\mempalace-mcp.exe'
New-Item -ItemType Directory -Path $RuntimeRoot -Force | Out-Null

if (-not (Test-Path -LiteralPath $python)) {
  Write-Host 'Creating the isolated MemPalace Python environment.'
  & $pythonCommand -3.12 -m venv $venv
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the MemPalace Python 3.12 virtual environment.' }
}

Write-Host 'Installing pinned MemPalace v3.12.0 from commit 4df7b830ff1398332d4118884520a24f1aab9cc1.'
& $python -m pip install --disable-pip-version-check --no-input --upgrade pip
if ($LASTEXITCODE -ne 0) { throw 'Could not upgrade pip in the isolated MemPalace environment.' }
& $python -m pip install --disable-pip-version-check --no-input $MemPalaceSource
if ($LASTEXITCODE -ne 0) { throw 'Could not install the pinned MemPalace source revision.' }

if (-not (Test-Path -LiteralPath $mempalace) -or -not (Test-Path -LiteralPath $mcp)) {
  throw "Pinned MemPalace installation did not create the expected CLI/MCP entry points under $venv."
}

Write-Host 'MemPalace runtime dependency check: PASS' -ForegroundColor Green
Write-Host "Python environment: $venv"
Write-Host "MCP executable: $mcp"
Write-Host 'MemPalace remains disabled in normal Ryze routers; this runtime is only prepared for the projection/replay checks.'
