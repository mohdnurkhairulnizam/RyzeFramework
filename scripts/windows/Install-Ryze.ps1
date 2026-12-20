[CmdletBinding()]
param(
  [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework'),
  [switch]$InstallMemPalaceRuntime
)

$ErrorActionPreference = 'Stop'
$SourceDirectory = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
function Assert-CriticalDeploymentFiles([string]$RootDirectory, [string]$Context) {
  $manifestPath = Join-Path $RootDirectory 'scripts\windows\restore-deployment-manifest.json'
  if (-not (Test-Path -LiteralPath $manifestPath)) { throw "$Context is missing the critical restore deployment manifest." }
  try { $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json } catch { throw "$Context has an unreadable critical restore deployment manifest." }
  if ($manifest.format -ne 'ryze-critical-deployment-v1' -or -not $manifest.criticalFiles) { throw "$Context has an invalid critical restore deployment manifest." }
  foreach ($entry in @($manifest.criticalFiles)) {
    if ([string]::IsNullOrWhiteSpace($entry.path) -or $entry.sha256 -notmatch '^[0-9A-Fa-f]{64}$') { throw "$Context has an invalid critical restore manifest entry." }
    $filePath = Join-Path $RootDirectory ($entry.path -replace '/', '\')
    if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { throw "$Context is missing required file $($entry.path)." }
    $actualHash = (Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($actualHash -ne $entry.sha256.ToUpperInvariant()) { throw "$Context has an unexpected SHA-256 for $($entry.path)." }
  }
}
Assert-CriticalDeploymentFiles $SourceDirectory 'The extracted installer package'
if (-not [Environment]::Is64BitOperatingSystem) { throw 'Ryze requires 64-bit Windows 10 or newer.' }
if (-not $env:LOCALAPPDATA) { throw 'Windows LOCALAPPDATA is unavailable for this account.' }

if (Test-Path (Join-Path $InstallDirectory '.env')) {
  throw "Local configuration already exists at $InstallDirectory. Install-Ryze.cmd is for first-time installation and will not overwrite it. For an existing installation, extract the ZIP to a temporary folder and run Update-Ryze.cmd. Your current installation and data were not changed."
}
if ((Resolve-Path -LiteralPath $SourceDirectory).Path -eq [IO.Path]::GetFullPath($InstallDirectory)) {
  throw 'Extract the ZIP to a temporary folder; do not install over the extracted package.'
}

function Refresh-ProcessPath {
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $env:Path = (($userPath, $machinePath | Where-Object { $_ }) -join ';')
}

function Add-UserPathEntry([string]$Entry) {
  if ([string]::IsNullOrWhiteSpace($Entry)) { return }
  $normalizedEntry = $Entry.Trim().TrimEnd('\')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @($userPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  if (-not ($entries | Where-Object { $_.Trim().TrimEnd('\') -ieq $normalizedEntry })) {
    $newUserPath = if ($userPath) { "$Entry;$userPath" } else { $Entry }
    [Environment]::SetEnvironmentVariable('Path', $newUserPath, 'User')
  }
  if (-not (($env:Path -split ';') | Where-Object { $_.Trim().TrimEnd('\') -ieq $normalizedEntry })) {
    $env:Path = "$Entry;$env:Path"
  }
}

function Get-SupportedNode {
  $command = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $command) { return $null }
  try {
    $major = [int](& $command.Source -p "Number(process.versions.node.split('.')[0])")
    if ($LASTEXITCODE -eq 0 -and ($major -eq 22 -or $major -eq 24)) { return $command }
  } catch { }
  return $null
}

function Install-OfficialNodePortable {
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
  $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 60
  $release = $index | Where-Object { $_.version -match '^v24\.' -and $_.lts -and $_.files -contains 'win-x64-zip' } | Select-Object -First 1
  if (-not $release) { throw 'The official Node.js index did not list a supported Node 24 Windows x64 ZIP release.' }

  $zipName = "node-$($release.version)-win-x64.zip"
  $releaseUrl = "https://nodejs.org/dist/$($release.version)"
  $downloadDirectory = Join-Path $env:TEMP ("Ryze-Node-" + [guid]::NewGuid().ToString('N'))
  $zipPath = Join-Path $downloadDirectory $zipName
  $checksumPath = Join-Path $downloadDirectory 'SHASUMS256.txt'
  $extractDirectory = Join-Path $downloadDirectory 'extract'
  New-Item -ItemType Directory -Path $downloadDirectory -Force | Out-Null
  try {
    Write-Host "Downloading the official Node.js $($release.version) Windows x64 ZIP and SHA-256 list."
    Invoke-WebRequest -Uri "$releaseUrl/$zipName" -OutFile $zipPath -UseBasicParsing -TimeoutSec 300
    Invoke-WebRequest -Uri "$releaseUrl/SHASUMS256.txt" -OutFile $checksumPath -UseBasicParsing -TimeoutSec 60
    $checksumPattern = '^\s*([0-9A-Fa-f]{64})\s+\*?' + [regex]::Escape($zipName) + '\s*$'
    $checksumLine = Get-Content -LiteralPath $checksumPath | Where-Object { $_ -match $checksumPattern } | Select-Object -First 1
    if (-not $checksumLine) { throw "The official Node.js SHA-256 list did not contain an entry for $zipName." }
    if ($checksumLine -match $checksumPattern) { $expectedHash = $Matches[1].ToUpperInvariant() } else { throw "The official Node.js SHA-256 entry for $zipName was malformed." }
    $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($actualHash -ne $expectedHash) { throw 'The downloaded Node.js ZIP did not match the official SHA-256 checksum.' }

    New-Item -ItemType Directory -Path $extractDirectory -Force | Out-Null
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDirectory -Force
    $archiveDirectoryName = $zipName -replace '\.zip$', ''
    $extractedNodeDirectory = Join-Path $extractDirectory $archiveDirectoryName
    if (-not (Test-Path -LiteralPath (Join-Path $extractedNodeDirectory 'node.exe') -PathType Leaf) -or -not (Test-Path -LiteralPath (Join-Path $extractedNodeDirectory 'npm.cmd') -PathType Leaf)) {
      throw 'The official Node.js ZIP did not contain the expected node.exe and npm.cmd files.'
    }

    $nodeDirectory = Join-Path (Join-Path $env:LOCALAPPDATA 'RyzeFramework\tool-runtimes') $archiveDirectoryName
    New-Item -ItemType Directory -Path (Split-Path -Parent $nodeDirectory) -Force | Out-Null
    if (Test-Path -LiteralPath $nodeDirectory) { Remove-Item -LiteralPath $nodeDirectory -Recurse -Force }
    Move-Item -LiteralPath $extractedNodeDirectory -Destination $nodeDirectory
    Add-UserPathEntry $nodeDirectory
    Refresh-ProcessPath
  } finally {
    if (Test-Path -LiteralPath $downloadDirectory) { Remove-Item -LiteralPath $downloadDirectory -Recurse -Force }
  }

  $installedNode = Get-SupportedNode
  if (-not $installedNode) { throw 'Node.js was downloaded and verified, but the installed runtime did not pass the Node 22/24 version check.' }
  return $installedNode
}

$node = Get-SupportedNode
if (-not $node) {
  $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
  if ($winget) {
    Write-Host 'Node.js 22 or 24 LTS was not found. Trying the user-scoped official Node.js LTS package through winget.'
    & $winget.Source install --id OpenJS.NodeJS.LTS --exact --source winget --scope user --accept-package-agreements --accept-source-agreements --disable-interactivity
    $wingetExitCode = $LASTEXITCODE
    Refresh-ProcessPath
    $node = Get-SupportedNode
    if (-not $node) { Write-Host "winget did not provide a usable Node.js runtime (exit $wingetExitCode); switching to the verified official Node.js ZIP." }
  } else {
    Write-Host 'winget is unavailable; using the verified official Node.js ZIP instead.'
  }
  if (-not $node) {
    try { $node = Install-OfficialNodePortable }
    catch { throw "Automatic Node.js setup failed. The installer tried winget and the verified official Node.js ZIP. $($_.Exception.Message) Check internet access or install Node.js 22/24 LTS manually from https://nodejs.org/ and rerun." }
  }
}
Write-Host "Using Node.js $(& $node.Source --version)."

$packageManifestPath = Join-Path $SourceDirectory 'package.json'
try { $packageManifest = Get-Content -LiteralPath $packageManifestPath -Raw | ConvertFrom-Json } catch { throw 'Could not read the project package.json to determine the required pnpm version.' }
if ($packageManifest.packageManager -match '^pnpm@([0-9]+\.[0-9]+\.[0-9]+)$') {
  $pnpmVersion = $Matches[1]
} else {
  throw 'The project package.json does not contain a pinned pnpm packageManager version.'
}
$pnpm = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
$script:PnpmExecutable = $null
if ($pnpm) {
  $existingPnpmVersion = (& $pnpm.Source --version 2>$null | Out-String).Trim()
  if ($LASTEXITCODE -eq 0 -and $existingPnpmVersion -eq $pnpmVersion) { $script:PnpmExecutable = $pnpm.Source }
}
if (-not $script:PnpmExecutable) {
  $npmCommand = Join-Path (Split-Path -Parent $node.Source) 'npm.cmd'
  if (-not (Test-Path -LiteralPath $npmCommand -PathType Leaf)) {
    $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($npm) { $npmCommand = $npm.Source }
  }
  if (-not (Test-Path -LiteralPath $npmCommand -PathType Leaf)) { throw 'Node.js is available, but npm.cmd was not found to install the project-pinned pnpm version.' }
  Write-Host "Installing the project-pinned pnpm $pnpmVersion using npm."
  $npmPrefix = (& $npmCommand prefix -g 2>&1 | Out-String).Trim().Trim('"')
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($npmPrefix)) { throw 'Could not determine the per-user npm global install folder.' }
  & $npmCommand install --global "pnpm@$pnpmVersion" --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm could not install the required pnpm $pnpmVersion package." }
  Add-UserPathEntry $npmPrefix
  Refresh-ProcessPath
  $pnpmPath = Join-Path $npmPrefix 'pnpm.cmd'
  if (-not (Test-Path -LiteralPath $pnpmPath -PathType Leaf)) {
    $pnpm = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
    if ($pnpm) { $pnpmPath = $pnpm.Source }
  }
  if (-not (Test-Path -LiteralPath $pnpmPath -PathType Leaf)) { throw 'npm completed, but the pinned pnpm.cmd executable was not found.' }
  $installedPnpmVersion = (& $pnpmPath --version 2>$null | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $installedPnpmVersion -ne $pnpmVersion) { throw "pnpm setup did not produce the required version $pnpmVersion." }
  $script:PnpmExecutable = $pnpmPath
}

Write-Host "Using pnpm $pnpmVersion."
Write-Host 'Checking and preparing the Python/MemPalace dependency runtime before any local configuration is written.'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $SourceDirectory 'scripts\windows\Install-MemPalaceRuntime.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Python/MemPalace dependency setup failed. No local .env has been created; resolve the dependency issue and rerun the installer.' }

New-Item -ItemType Directory -Path $InstallDirectory -Force | Out-Null
$excludeDirs = @(
  (Join-Path $SourceDirectory '.git'),
  (Join-Path $SourceDirectory 'node_modules'),
  (Join-Path $SourceDirectory 'dist'),
  (Join-Path $SourceDirectory 'data'),
  (Join-Path $SourceDirectory 'local-storage'),
  (Join-Path $SourceDirectory 'worker\data'),
  (Join-Path $SourceDirectory 'worker\.venv')
)
& robocopy.exe $SourceDirectory $InstallDirectory /E /NFL /NDL /NJH /NJS /NC /NS /XD $excludeDirs /XF '.env' '.env.local'
if ($LASTEXITCODE -ge 8) { throw "Copying the installer files failed (robocopy exit $LASTEXITCODE)." }
Assert-CriticalDeploymentFiles $InstallDirectory 'The installed Ryze files'

Write-Host 'Installing Browser Bridge dependencies, its packaged application, and Chromium.'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory 'scripts\windows\Setup-BrowserBridge.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Automatic Browser Bridge setup failed. Resolve the dependency issue and rerun the installer.' }
Write-Host 'Installing Browser Use, its pinned Chromium browser, and MCP runtime.'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory 'scripts\windows\Install-BrowserUse.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Automatic Browser Use setup failed. Resolve the dependency issue and rerun the installer.' }

function Invoke-Pnpm {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$PnpmArgs)
  if (-not $script:PnpmExecutable) { throw 'The pinned pnpm executable was not initialized.' }
  $previousNodeOptions = $env:NODE_OPTIONS
  try {
    $env:NODE_OPTIONS = if ([string]::IsNullOrWhiteSpace($previousNodeOptions)) { '--max-old-space-size=1536' } else { "$previousNodeOptions --max-old-space-size=1536" }
    Write-Host 'Using a bounded 1536 MiB Node.js heap for the dependency/build command.'
    & $script:PnpmExecutable @PnpmArgs
    if ($LASTEXITCODE -ne 0) { throw "pnpm command failed with exit code $LASTEXITCODE." }
  } finally {
    $env:NODE_OPTIONS = $previousNodeOptions
  }
}

function Assert-SqlitePrebuildPolicy {
  $workspaceConfig = Join-Path $InstallDirectory 'pnpm-workspace.yaml'
  if (-not (Test-Path -LiteralPath $workspaceConfig -PathType Leaf)) {
    throw 'The pnpm workspace policy is missing. Refusing to install dependencies because better-sqlite3 could fall back to node-gyp.'
  }
  $configText = Get-Content -LiteralPath $workspaceConfig -Raw
  if ($configText -notmatch '(?ms)^ignoredBuiltDependencies:\s*\r?\n\s*-\s*better-sqlite3\s*(?:\r?\n|$)') {
    throw 'The pnpm workspace policy does not block better-sqlite3 build scripts. Refusing dependency installation to avoid an unexpected node-gyp build.'
  }
}

Push-Location $InstallDirectory
try {
  Write-Host 'Installing locked application dependencies. Internet access is required for this step.'
  # pnpm-workspace.yaml blocks only better-sqlite3's lifecycle build hook;
  # other approved package setup scripts remain enabled.
  Assert-SqlitePrebuildPolicy
  Invoke-Pnpm install --frozen-lockfile --config.node-linker=hoisted
  Write-Host 'Preparing the OpenCode Windows sidecar.'
  Invoke-Pnpm rebuild @opencode/cli --config.node-linker=hoisted
  Write-Host 'Checking the packaged SQLite runtime; no C++ build tools are required.'
  & node -e "const path=require.resolve('better-sqlite3'); const Database=require('better-sqlite3'); const db=new Database(':memory:'); db.close(); console.log(path);"
  if ($LASTEXITCODE -ne 0) { throw 'The installed dependency layout cannot load better-sqlite3. Retry the installer with security software allowing the install directory.' }
  $openCodeExe = Join-Path $InstallDirectory 'node_modules\@opencode\cli\bin\opencode.exe'
  if (-not (Test-Path -LiteralPath $openCodeExe -PathType Leaf)) {
    throw 'The OpenCode Windows sidecar is missing after dependency installation. The install was not accepted; retry with network access and security software allowing pnpm to finish.'
  }
  Invoke-Pnpm run build:local
  if (-not (Test-Path -LiteralPath (Join-Path $InstallDirectory 'dist\index.js') -PathType Leaf)) {
    throw 'The production server bundle dist\index.js was not created; the installation is incomplete.'
  }

  if (Test-Path '.env') { throw 'Refusing to replace an existing local .env file.' }
  $password = Read-Host 'Create an owner password (6+ characters; a 6-digit PIN is less secure)' -AsSecureString
  $confirmation = Read-Host 'Enter the owner password again' -AsSecureString
  $p1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
  $p2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($confirmation)
  try {
    $plain1 = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p1)
    $plain2 = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p2)
    if ($plain1.Length -lt 6) { throw 'Use at least 6 characters for the owner password.' }
    if ($plain1 -ne $plain2) { throw 'The two password entries did not match.' }
    $passwordBytes = [Text.Encoding]::UTF8.GetBytes($plain1)
    $encodedPassword = [Convert]::ToBase64String($passwordBytes)
    $encodedPassword | & node (Join-Path $InstallDirectory 'scripts\windows\create-local-config.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create local configuration.' }
    [Array]::Clear($passwordBytes, 0, $passwordBytes.Length)
    $encodedPassword = $null
  } finally {
    if ($p1 -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p1) }
    if ($p2 -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p2) }
    if ($passwordBytes) { [Array]::Clear($passwordBytes, 0, $passwordBytes.Length) }
    if ($password) { $password.Dispose() }
    if ($confirmation) { $confirmation.Dispose() }
    $plain1 = $null
    $plain2 = $null
    $passwordBytes = $null
    $encodedPassword = $null
  }

  $identity = (& whoami).Trim()
  $envFile = Join-Path $InstallDirectory '.env'
  & icacls.exe $envFile /inheritance:r /grant:r "${identity}:F" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not restrict access to the local configuration file.' }
  $localData = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
  New-Item -ItemType Directory -Path $localData -Force | Out-Null
  & (Join-Path $PSScriptRoot 'Set-RyzeLocalDataPermissions.ps1') -DataRoot $localData -Force
} finally {
  Pop-Location
}

Write-Host 'Installing the pinned FreeLLMAPI Windows sidecar. Provider keys remain inside FreeLLMAPI and are not copied into Ryze.'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDirectory 'scripts\windows\Manage-FreeLLMAPI.ps1') -Action Install -InstallDirectory $InstallDirectory
if ($LASTEXITCODE -ne 0) { throw 'FreeLLMAPI sidecar setup failed. Resolve the dependency or package issue and rerun the installer.' }

Write-Host ''
Write-Host 'Ryze local installation is prepared.' -ForegroundColor Green
Write-Host "Start it with: $InstallDirectory\scripts\windows\Start-Ryze.cmd"
Write-Host 'Ryze uses local SQLite and files. The pinned FreeLLMAPI runtime is installed as a separate localhost sidecar.'
Write-Host 'Open FreeLLMAPI on its local dashboard to configure upstream provider keys. In Ryze Settings, save a FreeLLMAPI gateway profile and prepare Telegram; no separate configuration scripts are needed for a new install.'
Write-Host 'Restart Ryze after saving gateway settings. Complete Telegram login in the dashboard, then choose Start receiving to enable automatic receiving after future Ryze restarts.'
Write-Host 'Optional Telegram private-chat replies and source-bound file transfer are supported; verify the new file workflow on target Windows before relying on it.' -ForegroundColor Yellow
