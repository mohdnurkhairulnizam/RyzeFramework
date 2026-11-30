# Stage 2 Gate 1 — accelerated synthetic retention Windows guide

**Historical status (30 November 2026):** The one authorized Fix1 Windows run is complete and reported PASS for its bounded accelerated synthetic scope. Do **not** rerun it or reuse its authorization. This document preserves the preparation/run instructions; they are no longer actionable. The supplied evidence JSON says `Prep` in `packageIdentity`, while the console and authorization identify Fix1. The discrepancy is documented separately without editing the original JSON: [`evidence/stage-2-retention-windows-3beb3d2e19c40aa3-reconciliation.md`](./evidence/stage-2-retention-windows-3beb3d2e19c40aa3-reconciliation.md). Gate 1 remains OPEN; Stage 2 remains ACTIVE / NOT COMPLETE; the baseline is not frozen pending owner review/acceptance. This is not a literal 30-day observation.

## What this verifies

The runner uses the shared Ryze file-retention code with an explicit, in-memory **600,000 ms (10-minute)** test policy, while leaving the production default and `RYZE_FILE_RETENTION_DAYS` behavior at 30 days. It creates a new synthetic owner, one synthetic memory item, marker A, and an unrelated control marker B in a generated `%TEMP%` root. It checks marker A before expiry, then uses a fresh synthetic worker process to call the same startup-sweep routine after 10 minutes plus a 60-second grace period. It also checks file metadata/access, storage bytes, the dashboard data-layer response, synthetic Memory Vault records, and read-only SQLite integrity/count/fingerprints.

This is **accelerated synthetic verification, not a literal 30-day observation** and not evidence of a 30-day uninterrupted Windows run. The dashboard check is a data-layer check. No browser/UI is opened or inspected. No normal Ryze profile, `.env`, credentials, Telegram session, live database, backup, personal file, Ryze launcher, production process, Windows service, or scheduled task is used. SQLite remains authoritative; MemPalace and derived search remain disabled.

## 1. Verify and extract the package

Use only the package identity and SHA-256 in the separate final confirmation. In Windows PowerShell 5.1, substitute the exact filename and digest supplied there:

```powershell
$zipPath = Join-Path $env:USERPROFILE 'Downloads\RyzeFramework-Windows-Stage2-Retention-10m-Synthetic-20261130-Prep.zip'
$expected = '838da0c44f68320077f6a8493130ac8c659f95d84e98acb60e560747e0c4c323'
$actual = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $expected.ToLowerInvariant()) { throw "Package SHA-256 mismatch: $actual" }

$extractRoot = Join-Path $env:TEMP ("ryze-retention-package-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $extractRoot | Out-Null
Expand-Archive -LiteralPath $zipPath -DestinationPath $extractRoot -ErrorAction Stop
Get-ChildItem -LiteralPath $extractRoot
```

Stop if the hash does not match. Do not extract over the normal Ryze checkout or installed application.

## 2. Create an isolated checkout at the recorded source baseline

Use a disposable Windows VM or isolated Windows profile, not the normal Ryze profile. In a fresh directory, clone the existing project branch and check out the exact base revision shown below. Do not copy `.env`, credentials, Telegram sessions, databases, backups, or personal files into this checkout.

```powershell
Set-Location -LiteralPath $env:TEMP
$repoRoot = Join-Path $env:TEMP ("RyzeFramework-retention-test-" + [guid]::NewGuid().ToString('N'))
git clone --single-branch --branch feature/mempalace-production-gate https://github.com/mohdnurkhairulnizam/RyzeFramework.git $repoRoot
Set-Location -LiteralPath $repoRoot
git checkout --detach 52b97ef4c172e288d7127ed8edea5226d3682e5c
git status --short --branch
```

Before applying the patch, confirm the checkout is clean and its `HEAD` is exactly `52b97ef4c172e288d7127ed8edea5226d3682e5c`. If the revision cannot be retrieved or the tree is not clean, stop; do not overwrite or discard any local work.

## 3. Apply the narrow source patch in the disposable checkout

The package contains a source-only patch for `shared/fileRetention.ts`, `server/fileRetention.ts`, `server/db.ts`, and `server/fileRetention.test.ts`, plus the runner. From the extracted package folder, verify the patch first, then apply it to the clean disposable checkout:

```powershell
$packageRoot = $extractRoot
Set-Location -LiteralPath $repoRoot
git apply --check (Join-Path $packageRoot 'stage2-retention-policy.patch')
if ($LASTEXITCODE -ne 0) { throw 'Source patch precheck failed; stop without applying it.' }
git apply (Join-Path $packageRoot 'stage2-retention-policy.patch')
if ($LASTEXITCODE -ne 0) { throw 'Source patch application failed; stop.' }
New-Item -ItemType Directory -Force -Path '.\scripts\windows' | Out-Null
Copy-Item -LiteralPath (Join-Path $packageRoot 'retention-10m-synthetic.ts') -Destination '.\scripts\windows\retention-10m-synthetic.ts' -ErrorAction Stop
```

Confirm the resulting source diff contains only the four intended policy/test files and the new runner. The patch does not alter the production retention default or add minute parsing to the production setting.

## 4. Install/check dependencies without launching Ryze

Use Node.js 20 or newer and pnpm 10, matching the verified sandbox toolchain. From the disposable checkout:

```powershell
node --version
pnpm --version
pnpm install --frozen-lockfile
```

This prepares project dependencies only; do not use the normal Ryze launcher or start the application. The runner requires the local `tsx` and SQLite dependencies. The runner itself creates a reduced child-process environment, sets explicit database/storage locations under a new generated `%TEMP%` root, and does not load `.env`.

## 5. Wait for exact run confirmation before starting

Do not run the command below until the separate final confirmation provides the exact `--owner-authorization-id` and explicitly authorizes one run using this package hash, in this isolated environment. Preparation approval and package download are not execution approval.

```powershell
$ownerAuthorizationId = 'PASTE-EXACT-OWNER-AUTHORIZATION-ID'
pnpm exec tsx .\scripts\windows\retention-10m-synthetic.ts --confirm-disposable --confirm-scope --owner-authorization-id $ownerAuthorizationId
```

The runner fails closed unless both confirmation flags and a correctly formatted run-specific authorization ID are provided. It refuses non-Windows environments, checks the generated workspace is a fresh direct child of the canonical TEMP directory, and never falls back to the normal Ryze data path. Press **Ctrl+C** to cancel; it will stop the active synthetic child and remove only its generated workspace. If cleanup cannot be verified, result is `INVALID`.

## 6. Interpret the result

The runner writes a sanitized JSON file to the Windows user's `Downloads` directory and prints the outcome. Send back the JSON and short final console summary only. Do not send raw databases, storage files, `.env`, credentials, Telegram sessions, backups, private files, or screenshots containing usernames/private paths.

A valid accelerated `PASS` requires all of the following in JSON: `status: PASS`; `resultLabel: ACCELERATED_SYNTHETIC_10_MINUTES_NOT_30_DAY_OBSERVATION`; marker A accessible before expiry and inaccessible with metadata and bytes removed after the same startup-sweep routine; marker B retained; dashboard data-layer and synthetic Memory Vault checks pass; SQLite `integrity_check` is `ok`; expected file counts and non-file fingerprints match; the production default remains 30 days; and temporary workspace/process cleanup is confirmed. `FAIL` is a completed safe run with a failed retention/data check. `INVALID` means the run, precondition, isolation, integrity, or cleanup could not be established.

Even `PASS` is only accelerated synthetic evidence on the tested Windows build. It does not automatically close Gate 1 or Stage 2, does not freeze the baseline, and is not a literal 30-day observation. Keep Stage 1 **PARTIAL**, Gate 1 **OPEN**, Stage 2 **ACTIVE / NOT COMPLETE**, and the baseline **UNFROZEN** until the sanitized evidence is reviewed and explicitly accepted.
