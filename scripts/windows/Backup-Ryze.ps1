$ErrorActionPreference = 'Stop'
$InstallDirectory = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$EnvFile = Join-Path $InstallDirectory '.env'
$DataRoot = Join-Path $env:LOCALAPPDATA 'RyzeFramework'
$PidFile = Join-Path $DataRoot 'ryze.pid'
$DatabaseFile = Join-Path $DataRoot 'data\ryze.sqlite'
$FilesDirectory = Join-Path $DataRoot 'files'
$WorkerRoot = Join-Path $DataRoot 'telegram-worker'
$FreeLlmApiRoot = Join-Path $DataRoot 'freellmapi-sidecar'
$VaultKeyRoot = Join-Path $DataRoot 'keys'
$ServicePreferencesFile = Join-Path $DataRoot 'service-start-preferences.json'
$SidecarManager = Join-Path $InstallDirectory 'scripts\windows\Manage-FreeLLMAPI.ps1'

if (-not (Test-Path $EnvFile)) { throw 'Ryze local configuration is missing.' }
if (-not (Test-Path $DatabaseFile)) { throw 'Ryze database does not exist yet; start the app once before creating a backup.' }
$listener = Get-NetTCPConnection -LocalPort 3777 -State Listen -ErrorAction SilentlyContinue
if ($listener) { throw 'A process is listening on Ryze port 3777. Stop Ryze before backing up.' }
if (Test-Path -LiteralPath $SidecarManager -PathType Leaf) {
  $sidecarStatusText = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $SidecarManager -Action Status -InstallDirectory $InstallDirectory
  if ($LASTEXITCODE -ne 0) { throw 'Could not verify FreeLLMAPI sidecar state. Stop Ryze and retry the backup.' }
  try { $sidecarStatus = ($sidecarStatusText | Out-String | ConvertFrom-Json) }
  catch { throw 'Could not parse FreeLLMAPI sidecar state. Stop Ryze and retry the backup.' }
  if ($sidecarStatus.running) { throw 'FreeLLMAPI is still running. Use Stop-Ryze.cmd before backing up so its provider-key database is copied consistently.' }
}
if (Test-Path $PidFile) {
  $runningPid = 0
  [void][int]::TryParse((Get-Content $PidFile -Raw), [ref]$runningPid)
  if ($runningPid -gt 0 -and (Get-Process -Id $runningPid -ErrorAction SilentlyContinue)) {
    throw 'Stop Ryze with Stop-Ryze.cmd before backing up. This keeps the SQLite database consistent.'
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}

$backupRoot = Join-Path $env:USERPROFILE 'Documents\RyzeFramework-backups'
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
$identity = (& whoami).Trim()
& icacls.exe $backupRoot /inheritance:r /grant:r "${identity}:(OI)(CI)F" /T /C | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict access to the backup folder.' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$archive = Join-Path $backupRoot "Ryze-backup-$stamp.zip"
$stage = Join-Path $env:TEMP "Ryze-backup-$stamp"
New-Item -ItemType Directory -Path $stage -Force | Out-Null
& icacls.exe $stage /inheritance:r /grant:r "${identity}:(OI)(CI)F" /T /C | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the temporary backup staging directory.' }
New-Item -ItemType Directory -Path (Join-Path $stage 'data') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'config') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'telegram\data') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'freellmapi') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'keys') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'runtime') -Force | Out-Null
try {
  Copy-Item $DatabaseFile (Join-Path $stage 'data\ryze.sqlite')
  foreach ($sidecar in @("$DatabaseFile-wal", "$DatabaseFile-shm")) {
    if (Test-Path $sidecar) { Copy-Item $sidecar (Join-Path $stage "data\$(Split-Path $sidecar -Leaf)") }
  }
  if (Test-Path $FilesDirectory) { Copy-Item $FilesDirectory (Join-Path $stage 'data\files') -Recurse }
  Copy-Item $EnvFile (Join-Path $stage 'config\app.env')
  $credentialVaultEnvironmentKeyIncluded = $false
  if ($env:RYZE_ACCOUNT_VAULT_KEY) {
    $environmentKey = $env:RYZE_ACCOUNT_VAULT_KEY
    $keyBytes = [Text.Encoding]::UTF8.GetBytes($environmentKey)
    if ($keyBytes.Length -ne 32) {
      if ($environmentKey -notmatch '^[A-Za-z0-9+/]{43}=$') { throw 'The configured account-vault environment key is invalid; no backup was created.' }
      try { $keyBytes = [Convert]::FromBase64String($environmentKey) } catch { throw 'The configured account-vault environment key is invalid; no backup was created.' }
      if ($keyBytes.Length -ne 32 -or [Convert]::ToBase64String($keyBytes) -cne $environmentKey) { throw 'The configured account-vault environment key is invalid; no backup was created.' }
    }
    $encodedVaultKey = [Convert]::ToBase64String($keyBytes)
    $appEnvCopy = Join-Path $stage 'config\app.env'
    $appEnvContent = [IO.File]::ReadAllText($appEnvCopy)
    $vaultKeyLine = "RYZE_ACCOUNT_VAULT_KEY=$encodedVaultKey"
    $vaultKeyPattern = '(?m)^[ \t]*(?:export[ \t]+)?RYZE_ACCOUNT_VAULT_KEY=.*$'
    if ([Text.RegularExpressions.Regex]::IsMatch($appEnvContent, $vaultKeyPattern)) {
      $appEnvContent = [Text.RegularExpressions.Regex]::Replace($appEnvContent, $vaultKeyPattern, $vaultKeyLine)
    } else {
      if ($appEnvContent.Length -gt 0 -and -not $appEnvContent.EndsWith("`n")) { $appEnvContent += "`r`n" }
      $appEnvContent += "$vaultKeyLine`r`n"
    }
    [IO.File]::WriteAllText($appEnvCopy, $appEnvContent, [Text.UTF8Encoding]::new($false))
    $credentialVaultEnvironmentKeyIncluded = $true
  }
  if (Test-Path (Join-Path $WorkerRoot 'worker.env')) { Copy-Item (Join-Path $WorkerRoot 'worker.env') (Join-Path $stage 'telegram\worker.env') }
  foreach ($suffix in @('.session', '.session-wal', '.session-shm', '.session-journal')) {
    $sessionFile = Join-Path $WorkerRoot "data\ryze-user$suffix"
    if (Test-Path $sessionFile) { Copy-Item $sessionFile (Join-Path $stage "telegram\data\ryze-user$suffix") }
  }
  $freeLlmApiData = Join-Path $FreeLlmApiRoot 'data'
  $freeLlmApiConfig = Join-Path $FreeLlmApiRoot 'sidecar.env'
  $freeLlmApiState = Join-Path $FreeLlmApiRoot 'state.json'
  $freeLlmApiIncluded = (Test-Path -LiteralPath (Join-Path $freeLlmApiData 'freeapi.db')) -and (Test-Path -LiteralPath $freeLlmApiConfig)
  if (Test-Path -LiteralPath $freeLlmApiData) { Copy-Item $freeLlmApiData (Join-Path $stage 'freellmapi') -Recurse }
  if (Test-Path -LiteralPath $freeLlmApiConfig) { Copy-Item $freeLlmApiConfig (Join-Path $stage 'freellmapi\sidecar.env') }
  if (Test-Path -LiteralPath $freeLlmApiState) { Copy-Item $freeLlmApiState (Join-Path $stage 'freellmapi\state.json') }
  $credentialVaultKeyFiles = @()
  if (Test-Path -LiteralPath $VaultKeyRoot) {
    Get-ChildItem -LiteralPath $VaultKeyRoot -File | Where-Object { $_.Name -match '^account-vault\.key(\.v[1-9][0-9]*)?$' } | ForEach-Object {
      if ($_.Length -ne 32) { throw "The credential vault key has an invalid size: $($_.Name)" }
      Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $stage "keys\$($_.Name)") -Force
      $credentialVaultKeyFiles += $_.Name
    }
  }
  $servicePreferencesIncluded = Test-Path -LiteralPath $ServicePreferencesFile -PathType Leaf
  if ($servicePreferencesIncluded) { Copy-Item -LiteralPath $ServicePreferencesFile -Destination (Join-Path $stage 'runtime\service-start-preferences.json') -Force }
  @{
    format = 'ryze-private-backup-v3'
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
    warning = 'Private backup may contain owner password hashes, signing secrets, provider API keys, Telegram session credentials, and personal data. Encrypt or physically protect during transfer.'
    entries = @{
      freeLlmApiIncluded = $freeLlmApiIncluded
      credentialVaultKeyFiles = @($credentialVaultKeyFiles | Sort-Object)
      credentialVaultEnvironmentKeyIncluded = $credentialVaultEnvironmentKeyIncluded
      servicePreferencesIncluded = $servicePreferencesIncluded
      telegramConfigIncluded = Test-Path -LiteralPath (Join-Path $stage 'telegram\worker.env')
      appConfigurationIncluded = Test-Path -LiteralPath (Join-Path $stage 'config\app.env')
    }
  } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $stage 'manifest.json') -Encoding UTF8
  Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $archive -CompressionLevel Optimal
  & icacls.exe $archive /inheritance:r /grant:r "${identity}:F" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not restrict access to the backup archive.' }
} finally {
  Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "Backup created: $archive" -ForegroundColor Green
Write-Warning 'This backup may include the database, files, password hash, session-signing secret, account-vault keys, FreeLLMAPI upstream provider-key database and key, and Telegram session. Keep the archive private and encrypt it before copying it to removable or cloud storage.'
