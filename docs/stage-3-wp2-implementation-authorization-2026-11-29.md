# Stage 3 WP-2 implementation authorization boundary

**Date:** 29 November 2026  
**Status:** AUTHORIZED; implementation complete for repository/synthetic scope; disposable-Windows acceptance pending
**Prerequisites:** WP-1 bounded metadata/validation slice complete; Stage 2 remains ACTIVE / NOT COMPLETE; disposable-Windows WP-2 inspection is pending

## Decision boundary

WP-2 is **Configuration and Backup Separation**. This document defines the exact package that may be implemented after separate owner authorization. It does not authorize implementation by itself.

WP-2 has two deliberately separate artifact classes:

1. **Reviewed source/deployment package:** a non-sensitive ZIP or extracted package used for installation/update and disposable-profile testing. It must exclude secrets, runtime databases, Telegram sessions, private files, logs, backups, and build/dependency artifacts.
2. **Private runtime backup:** an owner-protected backup created by the existing Windows backup flow. It may contain the owner's database, configuration, files, password/signing material, and Telegram session material. It must never be committed, included in a source package, copied into evidence, or used as a synthetic fixture.

WP-2 validates separation and package boundaries. It does not apply a restore, replace live data, start a service, activate a skill, install a watchdog, or change MemPalace behavior.

## Exact repository scope permitted to change

If separately authorized, implementation may add or modify only these paths:

### New implementation and test paths

- `server/backupPackageBoundary.ts` — pure, read-only package-manifest and path/content boundary validator.
- `server/backupPackageBoundary.test.ts` — synthetic fixture tests for manifest integrity, path ownership, forbidden entries, and no-mutation behavior.
- `scripts/windows/validate-backup-package.mjs` — non-mutating Node CLI wrapper that reads a package directory/ZIP and prints sanitized JSON only.
- `scripts/windows/Validate-BackupPackage.ps1` — PowerShell wrapper for the CLI; it may select an explicit source package path but may not inspect or copy the normal profile.
- `scripts/windows/backup-package-manifest.json` — reviewed source-package manifest schema/contract, if a committed manifest is needed by the validator.

### Documentation and sanitized evidence paths

- `docs/stage-3-wp2-implementation-authorization-2026-11-29.md`
- `docs/stage-3-wp2-implementation-plan-2026-11-29.md`
- `docs/stage-3-wp2-design-review-2026-11-29.md`
- `docs/current-stage-handoff.md`
- `docs/stage-3-transition-readiness-2026-11-29.md`
- `docs/evidence/stage-3-wp2-*.json` or `.md`, containing only sanitized results.

### Existing paths permitted only for read-only inspection

These files may be read to verify compatibility, but WP-2 must not modify their restore or runtime mutation behavior:

- `scripts/windows/Install-Ryze.ps1`
- `scripts/windows/Update-Ryze.ps1`
- `scripts/windows/Backup-Ryze.ps1`
- `scripts/windows/Apply-RyzeRestore.ps1`
- `scripts/windows/Start-Ryze.ps1`
- `scripts/windows/Stop-Ryze.ps1`
- `scripts/windows/restore-deployment-manifest.json`
- `scripts/windows/validate-restore-db.mjs`
- `server/operationalBaseline.ts`
- `server/_core/env.ts`
- `.gitignore`

### Explicitly prohibited file changes

WP-2 must not modify `drizzle/`, `server/skillRegistry.ts`, skill execution or router code, `server/db.ts` authority boundaries, Telegram worker code, OpenCode/FreeLLMAPI code, MemPalace runtime selection, `Apply-RyzeRestore.ps1`, or `Start-Ryze.ps1` restore application logic.

A package-script change is not permitted unless separately listed in a follow-up authorization. The initial implementation should invoke the validator directly by path to avoid widening the application command surface.

## Windows path and ownership map

The following map is normative for WP-2 validation. Paths are shown relative to the Windows user/profile variables and are not evidence values from a real profile.

| Boundary | Expected path | Ownership / role | WP-2 treatment |
|---|---|---|---|
| Immutable installed application | `%LOCALAPPDATA%\Programs\RyzeFramework` | Reviewed code, scripts, manifest, `dist`, locked dependencies | Source/deployment package input; no runtime state or secrets allowed in the package |
| Local configuration | `%LOCALAPPDATA%\Programs\RyzeFramework\.env` | Owner-local configuration and signing/password material | Private runtime state; excluded from source packages and evidence |
| Canonical local data root | `%LOCALAPPDATA%\RyzeFramework` | Owner-scoped runtime state root | Never copied from normal profile during WP-2 |
| SQLite database | `%LOCALAPPDATA%\RyzeFramework\data\ryze.sqlite` plus `-wal`/`-shm` sidecars | SQLite authoritative store | Private backup content only; forbidden in source packages/evidence |
| Local file bytes | `%LOCALAPPDATA%\RyzeFramework\files\` | Owner-scoped uploaded/generated file storage | Private content; forbidden in source packages/evidence |
| Runtime logs | `%LOCALAPPDATA%\RyzeFramework\logs\` | Diagnostics/runtime output | Forbidden in source packages/evidence; only sanitized result fields may be retained |
| PID/runtime markers | `%LOCALAPPDATA%\RyzeFramework\ryze.pid` and runtime markers | Ephemeral process state | Forbidden in source packages; no process state is copied into fixtures |
| Telegram worker configuration | `%LOCALAPPDATA%\RyzeFramework\telegram-worker\worker.env` | Private worker credentials/configuration | Private backup content only; forbidden in source packages/evidence |
| Telegram session data | `%LOCALAPPDATA%\RyzeFramework\telegram-worker\data\` and `*.session*` | Private authenticated session | Always forbidden in source packages, fixtures, and evidence |
| Private backup root | `%USERPROFILE%\Documents\RyzeFramework-backups\` | Owner-protected backup area | Must remain outside Git/source packages; WP-2 may verify path policy only |
| Temporary validation workspace | `%TEMP%\Ryze-WP2-*` | Disposable synthetic extraction/staging only | Created only by the explicit validator; deleted in `finally`; never the normal profile |
| MemPalace runtime | `%LOCALAPPDATA%\RyzeFramework\mempalace-runtime\` | Optional rebuildable dependency runtime | Not used by WP-2; safe mode remains disabled |

## Source/deployment package contract

### Package identity and versioning

The reviewed non-sensitive package contract is:

```json
{
  "format": "ryze-source-package-v1",
  "packageId": "ryze-stage3-wp2-source-<date>-<revision>",
  "schemaVersion": 1,
  "sourceRevision": "<40-character Git commit>",
  "createdAt": "<RFC3339 timestamp>",
  "hashAlgorithm": "sha256",
  "entries": []
}
```

Rules:

- `format` and `schemaVersion` must match exactly.
- `packageId` must be non-empty, lowercase ASCII, and contain no path separator; it is an identity label, not a secret.
- `sourceRevision` must be a full 40-character lowercase hexadecimal Git revision for a source package, or the package must fail closed.
- `createdAt` must be a valid RFC3339 timestamp; it is informational and not an authorization lease.
- Every listed file has a normalized forward-slash relative path, `kind` (`file` or `directory`), non-negative `sizeBytes`, and lowercase 64-character SHA-256 for files.
- Paths are sorted lexicographically, unique, relative, and may not contain `..`, drive letters, UNC prefixes, alternate data streams, or NUL bytes.
- The validator must reject an archive or directory with unlisted files, duplicate entries, missing required entries, hash/size mismatches, or unsafe paths.
- Directory entries are structural metadata; a ZIP extractor may omit an empty directory entry. Every listed file remains mandatory and is still checked for exact size and SHA-256.
- A source-package manifest must never contain file contents, environment values, database rows, Telegram IDs, session data, private document text, or credentials.

### Required source-package exclusions

The validator must reject any package containing these paths or classes:

- `.env`, `.env.*`, `app.env`, `worker.env`, credential/key/token/password/secret files.
- `data/`, `local-storage/`, `*.sqlite`, `*.sqlite3`, `*.db`, `ryze.sqlite*`, WAL/SHM sidecars.
- `worker/data/`, `*.session`, `*.session-*`, Telegram session/key material.
- `logs/`, `*.log`, crash dumps, task transcripts, private diagnostic exports.
- `RyzeFramework-backups/`, `*.zip`, `*.7z`, `*.bak`, prior backup archives, restore snapshots, or private export archives.
- `node_modules/`, `.pnpm-store/`, `dist/`, temporary directories, coverage, caches, `.git/`, and editor metadata when the package contract excludes them.
- Private documents, uploaded file bytes, generated user artifacts, and any file whose content matches secret-like or credential-like sentinel patterns.

The source package may include reviewed source, scripts, migrations, tests, documentation, lockfiles, and explicitly reviewed static assets. Dependency installation and build output remain installer-controlled and are not evidence that a package contains private runtime state.

## Private runtime-backup contract

The existing private backup format remains `ryze-private-backup-v1` until a separately authorized migration changes it. WP-2 must not silently change or apply this format.

The existing private backup may contain `data/ryze.sqlite`, SQLite sidecars, `data/files/`, `config/app.env`, `telegram/worker.env`, and Telegram session material. Its manifest must be treated as sensitive metadata. Sanitized WP-2 evidence may report only:

- `format` and schema/version label;
- package basename, not an arbitrary path;
- `entryCount`, `databasePresent`, `configPresent`, `filesPresent`, `telegramMaterialPresent` as booleans;
- bounded byte counts where needed;
- SHA-256 fingerprints only when explicitly required for a synthetic artifact;
- validation result and a bounded reason code.

It must not report database contents, environment values, keys, passwords, session bytes, private filenames, message bodies, or raw paths from a normal profile.

## Fail-closed validator behavior

The validator must return a non-zero exit code and a bounded reason code without writing to the input package or any live Ryze path when it encounters:

- Missing, unreadable, malformed, duplicated, or schema-incompatible manifest.
- Missing required entry, unlisted entry, duplicate path, unsafe path, absolute path, traversal path, or archive path ambiguity.
- Invalid package identity, source revision, timestamp, hash algorithm, hash length, file size, or entry kind.
- SHA-256 or byte-size mismatch.
- Forbidden path, forbidden extension, forbidden sentinel content, symlink/reparse point, alternate data stream, or unexpected archive member.
- A package root outside the explicitly supplied disposable validation root.
- A request to inspect `%LOCALAPPDATA%`, `%USERPROFILE%`, the installed normal Ryze directory, private backup root, live SQLite path, `.env`, Telegram worker path, or production MemPalace path.
- A validator runtime error, unsupported platform assumption, or incomplete cleanup.

Required properties:

- No mutation of the input package, normal profile, live database, configuration, backup folder, logs, or provider runtime.
- No automatic repair, deletion, extraction into a live path, restore request, service restart, ACL change, or backup creation.
- Sanitized diagnostics only; no secret-like values or private content in stdout/stderr.
- Temporary extraction/staging cleanup is attempted and cleanup failure is itself a failed validation result.
- A PASS means only that the explicit source package/synthetic boundary satisfied the WP-2 contract; it does not mean the backup is restored or production-safe.

## Explicit restore boundary

**Restore mutation is deferred to WP-3.** WP-2 may inspect the existing restore manifest and validator for compatibility and may validate a synthetic source-package boundary, but it must not:

- call `requestPrivateRestore`;
- create `ryze-restore-request.json`;
- invoke `Apply-RyzeRestore.ps1`;
- replace `data/ryze.sqlite`, files, `.env`, worker configuration, or sessions;
- perform rollback application or restart Ryze;
- claim restore acceptance.

WP-3 will separately define controlled deployment, activation, restore/rollback mutation, failure injection, and known-good revision preservation.

## Synthetic validation commands

These commands are design-level commands for the separately authorized implementation. They use only repository fixtures and a temporary workspace.

### Linux/repository fixture validation

```bash
pnpm exec vitest run server/backupPackageBoundary.test.ts --reporter=verbose
pnpm run check
pnpm test -- --run
pnpm run build:local
git diff --check
```

The focused tests must create synthetic files only under the test runner's temporary directory and must delete them afterward. They must include valid and invalid manifests, forbidden sentinel paths, hash/size mismatches, traversal paths, unlisted files, and no-mutation assertions.

### Disposable Windows source-package validation

Run only from the disposable profile after extracting the reviewed package to a new temporary directory:

```powershell
Set-Location "$env:LOCALAPPDATA\Programs\RyzeFramework"
$env:RYZE_MEMPALACE_MODE = "disabled"
$env:RYZE_MEMPALACE_SEARCH_DERIVED = "false"
$package = Join-Path $env:TEMP "ryze-wp2-source-package"
$evidence = Join-Path $env:TEMP "ryze-wp2-package-validation.json"
Test-Path -LiteralPath $package
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\scripts\windows\Validate-BackupPackage.ps1 `
  -PackagePath $package `
  -OutputPath $evidence
Get-Content -LiteralPath $evidence -Raw
```

The command must not be run with a normal-profile path, `%LOCALAPPDATA%\RyzeFramework\data`, `%LOCALAPPDATA%\Programs\RyzeFramework` as the package input, `%USERPROFILE%\Documents\RyzeFramework-backups`, or any production/provider path. The actual script name and parameters are subject to the separate implementation authorization; this command is the intended contract, not evidence of a run.

## Sanitized evidence fields

The validator output must be JSON with only these fields:

```json
{
  "schemaVersion": 1,
  "packageKind": "source-package",
  "packageId": "ryze-stage3-wp2-source-<date>-<revision>",
  "sourceRevision": "<40-char-sha>",
  "hashAlgorithm": "sha256",
  "validation": "PASS",
  "reasonCode": "validated",
  "entryCount": 0,
  "forbiddenEntryCount": 0,
  "unlistedEntryCount": 0,
  "hashMismatchCount": 0,
  "mutationAttempted": false,
  "normalProfileAccessed": false,
  "liveDatabaseAccessed": false,
  "privateBackupAccessed": false,
  "telegramSessionAccessed": false,
  "mempalaceMode": "disabled",
  "temporaryWorkspaceCleaned": true
}
```

For failures, `validation` is `FAIL`, `reasonCode` is one bounded enum such as `manifest_missing`, `manifest_malformed`, `unsafe_path`, `forbidden_entry`, `unlisted_entry`, `hash_mismatch`, `size_mismatch`, `outside_disposable_root`, `forbidden_profile_access`, or `cleanup_failed`. Counts remain numeric and no raw path or content is emitted.

## Acceptance matrix

| Acceptance item | Evidence class | Required result | Boundary |
|---|---|---|---|
| TypeScript check | Repository | PASS | No Windows or live-data claim |
| Focused boundary tests | Repository | PASS | Synthetic temporary fixtures only |
| Full Vitest suite | Repository | PASS | Existing tests remain green |
| Local production build | Repository | PASS | Existing non-fatal chunk warning may remain |
| Diff hygiene | Repository | PASS | `git diff --check` |
| Manifest schema/version | Synthetic | PASS for valid; fail closed for malformed/unsupported | No private content |
| Entry path normalization | Synthetic | PASS for valid; reject absolute/traversal/ADS/reparse paths | No extraction into live paths |
| Hash and size verification | Synthetic | PASS for valid; reject mismatch | SHA-256 only |
| Forbidden source-package paths | Synthetic | Reject `.env`, credentials, sessions, databases, private files, logs, archives, and excluded artifacts | Sentinel names/content only |
| Unlisted/duplicate entries | Synthetic | Reject before any package action | No mutation |
| No-mutation behavior | Synthetic | Input package and live-like fixture remain byte-identical | No restore or deletion |
| Windows source-package inspection | Disposable Windows | PASS with sanitized JSON | Explicit temp package only |
| Normal-profile separation | Disposable Windows | `normalProfileAccessed=false` | No normal profile/package input |
| SQLite separation | Disposable Windows | `liveDatabaseAccessed=false` | SQLite remains authoritative but unopened |
| Backup-root separation | Disposable Windows | `privateBackupAccessed=false` | Existing private backups not read/copied |
| Telegram separation | Disposable Windows | `telegramSessionAccessed=false` | No worker/session access |
| Cleanup | Disposable Windows | `temporaryWorkspaceCleaned=true` | Cleanup failure is FAIL |
| Owner review of result | Owner-reported | Explicit review of sanitized evidence only | No private artifact transfer |
| Restore mutation | All classes | NOT RUN / OUT OF SCOPE | Deferred to WP-3 |
| Skill execution/promotion | All classes | NOT RUN / OUT OF SCOPE | Deferred and unauthorized |
| Watchdog installation/recovery | All classes | NOT RUN / OUT OF SCOPE | WP-4, not WP-2 |
| MemPalace behavior | All classes | Disabled/no provider access | `RYZE_MEMPALACE_MODE=disabled`; derived search false |

## Stop conditions

Stop and do not continue if the request expands to:

- changing the existing restore application path;
- opening or copying a normal-profile database, `.env`, backup, log, or Telegram session;
- using real credentials or private documents;
- creating a live backup or restore artifact from the normal profile;
- installing or starting a watchdog;
- executing, activating, promoting, or mutating a skill;
- changing MemPalace mode, derived search, provider writes, or live router authority;
- adding arbitrary file creation, shell access, or external delivery.

## Authorization decision

**Authorization recorded:** the owner explicitly authorized this exact WP-2 scope and exclusions. The repository implementation is complete for the repository/synthetic scope; disposable-Windows inspection remains a separate pending evidence row and no normal profile was accessed. Stage 1 remains PARTIAL, Stage 2 remains ACTIVE / NOT COMPLETE with automatic retention OWNER-DEFERRED / OPEN, and origin Stage 3 runtime activation remains NOT STARTED / UNAUTHORIZED.
