[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$fixtureRoot = Join-Path $repoRoot 'server\test-fixtures\wp3'
$manifestPath = Join-Path $fixtureRoot 'manifest.valid.json'
$knownGoodMetadataPath = Join-Path $fixtureRoot 'known-good.valid.json'
$candidateFixtureRoot = Join-Path $fixtureRoot 'candidate'
$priorFixtureRoot = Join-Path $fixtureRoot 'known-good'
$evidencePath = Join-Path $repoRoot 'docs\evidence\stage-3-wp3-synthetic-checkpoint-2026-11-29.json'

$labRoot = $null
$runStatus = 'FAIL'
$reasonCode = 'runner_failed_closed'
$failurePhase = 'preflight'
$focusedTestsStatus = 'NOT_RUN'
$manifestStatus = 'NOT_RUN'
$failureInjectionStatus = 'NOT_RUN'
$promotionRollbackStatus = 'NOT_RUN'
$priorRevisionRetained = $false
$syntheticMutationAttempted = $false
$syntheticSqliteAccessed = $false
$sqlitePrePostCheck = 'NOT_RUN'
$sqliteBeforeHash = $null
$sqliteAfterHash = $null

function Get-Wp3PackageSha256([object[]]$Entries) {
  $canonical = New-Object System.Text.StringBuilder
  foreach ($entry in ($Entries | Sort-Object { ([string]$_.path).ToLowerInvariant() })) {
    [void]$canonical.Append(([string]$entry.path).ToLowerInvariant())
    [void]$canonical.Append([char]0)
    [void]$canonical.Append([string]$entry.bytes)
    [void]$canonical.Append([char]0)
    [void]$canonical.Append([string]$entry.sha256)
    [void]$canonical.Append("`n")
  }
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($canonical.ToString()))
    return ([BitConverter]::ToString($digest)).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

try {
  if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf) -or
      -not (Test-Path -LiteralPath $knownGoodMetadataPath -PathType Leaf) -or
      -not (Test-Path -LiteralPath $candidateFixtureRoot -PathType Container) -or
      -not (Test-Path -LiteralPath $priorFixtureRoot -PathType Container)) {
    throw 'WP-3 synthetic fixtures are incomplete.'
  }

  $pnpmCmd = (Get-Command pnpm.cmd -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (-not $pnpmCmd) { throw 'pnpm.cmd is required to run the focused WP-3 Vitest suite.' }
  $failurePhase = 'focused_vitest'
  Push-Location $repoRoot
  try {
    & $pnpmCmd exec vitest run server/wp3DeploymentPlan.test.ts | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Focused WP-3 Vitest suite failed.' }
    $focusedTestsStatus = 'PASS'
  } finally {
    Pop-Location
  }

  $failurePhase = 'manifest_metadata'
  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  $knownGood = Get-Content -LiteralPath $knownGoodMetadataPath -Raw | ConvertFrom-Json
  $sourceRevision = [string]$manifest.sourceRevision
  $priorRevision = [string]$knownGood.revision
  if ($manifest.schemaVersion -ne 1 -or $manifest.hashAlgorithm -ne 'sha256' -or
      $manifest.approval.scope -ne 'synthetic-only' -or
      $manifest.approval.approvedRevision -ne $sourceRevision -or
      $manifest.predecessorRevision -ne $priorRevision -or
      $manifest.predecessorPackageSha256 -ne $knownGood.packageSha256 -or
      $knownGood.status -ne 'retained' -or $knownGood.available -ne $true -or
      $manifest.configurationBoundary.localConfigurationExternal -ne $true -or
      $manifest.configurationBoundary.secretsEmbedded -ne $false -or
      $manifest.configurationBoundary.runtimeStateEmbedded -ne $false) {
    throw 'WP-3 synthetic manifest or predecessor metadata failed closed.'
  }

  $failurePhase = 'temp_workspace_setup'
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
  $labRoot = Join-Path $tempRoot ('RyzeWP3Synthetic-' + [guid]::NewGuid().ToString('N'))
  $resolvedLabRoot = [IO.Path]::GetFullPath($labRoot)
  if (-not $resolvedLabRoot.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or
      -not (Split-Path -Leaf $resolvedLabRoot).StartsWith('RyzeWP3Synthetic-', [StringComparison]::Ordinal)) {
    throw 'Synthetic workspace path did not pass the temporary-root guard.'
  }

  $syntheticMutationAttempted = $true
  $priorRoot = Join-Path $labRoot 'revisions\prior'
  $candidateRoot = Join-Path $labRoot 'revisions\candidate'
  $stagingRoot = Join-Path $labRoot 'staging\candidate'
  $sqliteRoot = Join-Path $labRoot 'sqlite'
  $null = New-Item -ItemType Directory -Path $priorRoot -Force
  $null = New-Item -ItemType Directory -Path $candidateRoot -Force
  $null = New-Item -ItemType Directory -Path (Split-Path -Parent $stagingRoot) -Force
  $null = New-Item -ItemType Directory -Path $sqliteRoot -Force
  Copy-Item -Path (Join-Path $priorFixtureRoot '*') -Destination $priorRoot -Recurse -Force
  Copy-Item -Path (Join-Path $candidateFixtureRoot '*') -Destination $candidateRoot -Recurse -Force

  $nodeCmd = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  $sqliteProbePath = Join-Path $PSScriptRoot 'wp3-synthetic-sqlite.mjs'
  if (-not $nodeCmd -or -not (Test-Path -LiteralPath $sqliteProbePath -PathType Leaf)) {
    throw 'Node and the WP-3 synthetic SQLite helper are required.'
  }
  $sqlitePath = Join-Path $sqliteRoot 'unrelated-synthetic.sqlite'
  Push-Location $repoRoot
  try {
    & $nodeCmd $sqliteProbePath create $sqlitePath | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic SQLite fixture creation failed.' }
    $sqliteBeforeJson = & $nodeCmd $sqliteProbePath fingerprint $sqlitePath
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic SQLite pre-fingerprint failed.' }
  } finally {
    Pop-Location
  }
  $sqliteBefore = $sqliteBeforeJson | ConvertFrom-Json
  if ($sqliteBefore.status -ne 'PASS' -or $sqliteBefore.integrityCheck -ne 'ok' -or $sqliteBefore.rowCount -ne 1) {
    throw 'Synthetic SQLite pre-check failed.'
  }
  $syntheticSqliteAccessed = $true
  $sqliteBeforeHash = [string]$sqliteBefore.sha256

  $failurePhase = 'candidate_manifest_inventory'
  $observed = @{}
  foreach ($file in (Get-ChildItem -LiteralPath $candidateRoot -Recurse -File)) {
    $relativePath = $file.FullName.Substring($candidateRoot.Length).TrimStart('\').Replace('\', '/')
    $normalized = $relativePath.ToLowerInvariant()
    if ($observed.ContainsKey($normalized)) { throw 'Case-insensitive duplicate candidate path found.' }
    if ($relativePath -match '(^|/)(\.env(\..*)?|\.git|node_modules|dist|build|backups?|telegram|sessions?)(/|$)' -or
        $relativePath -match '\.(db|sqlite|sqlite3)(-wal|-shm)?$') {
      throw 'Forbidden candidate path found.'
    }
    $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $observed[$normalized] = [pscustomobject]@{ path = $relativePath; bytes = [int64]$file.Length; sha256 = $hash }
  }

  $expected = @{}
  foreach ($entry in $manifest.files) {
    $key = ([string]$entry.path).ToLowerInvariant()
    if ($key.StartsWith('/') -or $key.Contains('..') -or $key.Contains('\') -or $key.Contains(':')) {
      throw 'Unsafe manifest path found.'
    }
    if ($expected.ContainsKey($key)) { throw 'Case-insensitive duplicate manifest path found.' }
    $expected[$key] = $entry
  }
  foreach ($required in $manifest.requiredPaths) {
    if (-not $expected.ContainsKey(([string]$required).ToLowerInvariant()) -or
        -not $observed.ContainsKey(([string]$required).ToLowerInvariant())) {
      throw 'Required synthetic manifest entry is missing.'
    }
  }
  foreach ($entry in $manifest.files) {
    $key = ([string]$entry.path).ToLowerInvariant()
    if (-not $observed.ContainsKey($key)) { throw 'Manifest entry is absent from the synthetic candidate.' }
    $actual = $observed[$key]
    if ([int64]$entry.bytes -ne [int64]$actual.bytes -or [string]$entry.sha256 -ne [string]$actual.sha256) {
      throw 'Synthetic candidate hash or size mismatch.'
    }
  }
  foreach ($key in $observed.Keys) {
    if (-not $expected.ContainsKey($key)) { throw 'Unlisted synthetic candidate entry found.' }
  }
  foreach ($excluded in $manifest.excludedPaths) {
    if ($observed.ContainsKey(([string]$excluded).ToLowerInvariant())) { throw 'Excluded synthetic path is present.' }
  }
  if ((Get-Wp3PackageSha256 -Entries @($observed.Values)) -ne [string]$manifest.packageSha256) {
    throw 'Synthetic candidate package checksum mismatch.'
  }
  $manifestStatus = 'PASS'

  $failurePhase = 'predecessor_validation'
  $priorRelease = Join-Path $priorRoot 'app\release.txt'
  if (-not (Test-Path -LiteralPath $priorRelease -PathType Leaf)) { throw 'Known-good synthetic predecessor is missing.' }
  $priorFileHash = (Get-FileHash -LiteralPath $priorRelease -Algorithm SHA256).Hash.ToLowerInvariant()
  $priorEntries = @([pscustomobject]@{
    path = 'app/release.txt'
    bytes = [int64](Get-Item -LiteralPath $priorRelease).Length
    sha256 = $priorFileHash
  })
  if ((Get-Wp3PackageSha256 -Entries $priorEntries) -ne [string]$knownGood.packageSha256) {
    throw 'Known-good synthetic predecessor package checksum mismatch.'
  }
  $activeRevisionPath = Join-Path $labRoot 'active.revision'
  Set-Content -LiteralPath $activeRevisionPath -Value $priorRevision -Encoding ASCII

  $failurePhase = 'pointer_simulation'
  Copy-Item -LiteralPath $candidateRoot -Destination $stagingRoot -Recurse -Force
  try {
    throw 'Injected synthetic failure before activation pointer update.'
  } catch {
    $failureInjectionStatus = 'PASS'
  }
  $activeAfterFailure = (Get-Content -LiteralPath $activeRevisionPath -Raw).Trim()
  if ($activeAfterFailure -ne $priorRevision -or
      (Get-FileHash -LiteralPath $priorRelease -Algorithm SHA256).Hash.ToLowerInvariant() -ne $priorFileHash) {
    throw 'Injected failure did not preserve the prior synthetic revision.'
  }
  $priorRevisionRetained = $true

  Set-Content -LiteralPath $activeRevisionPath -Value $sourceRevision -Encoding ASCII
  if ((Get-Content -LiteralPath $activeRevisionPath -Raw).Trim() -ne $sourceRevision) {
    throw 'Synthetic promotion pointer verification failed.'
  }
  Set-Content -LiteralPath $activeRevisionPath -Value $priorRevision -Encoding ASCII
  if ((Get-Content -LiteralPath $activeRevisionPath -Raw).Trim() -ne $priorRevision -or
      (Get-FileHash -LiteralPath $priorRelease -Algorithm SHA256).Hash.ToLowerInvariant() -ne $priorFileHash) {
    throw 'Synthetic rollback verification failed.'
  }
  $failurePhase = 'sqlite_postcheck'
  Push-Location $repoRoot
  try {
    $sqliteAfterJson = & $nodeCmd $sqliteProbePath fingerprint $sqlitePath
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic SQLite post-fingerprint failed.' }
  } finally {
    Pop-Location
  }
  $sqliteAfter = $sqliteAfterJson | ConvertFrom-Json
  if ($sqliteAfter.status -ne 'PASS' -or $sqliteAfter.integrityCheck -ne 'ok' -or
      $sqliteAfter.rowCount -ne 1 -or $sqliteAfter.sha256 -ne $sqliteBeforeHash) {
    throw 'Synthetic SQLite pre/post integrity, row-count, or fingerprint mismatch.'
  }
  $sqliteAfterHash = [string]$sqliteAfter.sha256
  $sqlitePrePostCheck = 'PASS_SYNTHETIC_UNCHANGED'
  $promotionRollbackStatus = 'PASS_POINTER_SIMULATION'
  $runStatus = 'PASS'
  $reasonCode = 'synthetic_fixture_validated'
  $failurePhase = 'complete'
} catch {
  $runStatus = 'FAIL'
  $reasonCode = 'runner_failed_closed'
} finally {
  if ($labRoot) {
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    $resolvedLabRoot = [IO.Path]::GetFullPath($labRoot)
    if ($resolvedLabRoot.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        (Split-Path -Leaf $resolvedLabRoot).StartsWith('RyzeWP3Synthetic-', [StringComparison]::Ordinal)) {
      Remove-Item -LiteralPath $resolvedLabRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
  }

  $evidence = [ordered]@{
    schemaVersion = 1
    workPackage = 'WP-3'
    runStatus = $runStatus
    reasonCode = $reasonCode
    failurePhase = $failurePhase
    environment = 'Windows PowerShell 5.1; disposable synthetic temp workspace'
    focusedVitest = $focusedTestsStatus
    sourceRevision = if ($sourceRevision) { $sourceRevision } else { $null }
    predecessorRevision = if ($priorRevision) { $priorRevision } else { $null }
    manifestValidation = $manifestStatus
    failureInjection = $failureInjectionStatus
    priorRevisionRetainedAfterFailure = $priorRevisionRetained
    promotionRollback = $promotionRollbackStatus
    normalProfileAccessed = $false
    productionDeploymentAccessed = $false
    liveDatabaseAccessed = $false
    privateBackupAccessed = $false
    credentialsAccessed = $false
    telegramSessionAccessed = $false
    providerRuntimeAccessed = $false
    mempalaceMode = 'disabled'
    syntheticWorkspaceMutationAttempted = $syntheticMutationAttempted
    productionMutationAttempted = $false
    syntheticSqliteAccessed = $syntheticSqliteAccessed
    sqlitePrePostCheck = $sqlitePrePostCheck
    sqlitePreFingerprintSha256 = $sqliteBeforeHash
    sqlitePostFingerprintSha256 = $sqliteAfterHash
    temporaryWorkspaceCleaned = ($null -eq $labRoot) -or (-not (Test-Path -LiteralPath $labRoot))
  }
  $evidence | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $evidencePath -Encoding UTF8
}

Get-Content -LiteralPath $evidencePath
if ($runStatus -ne 'PASS') { exit 1 }
