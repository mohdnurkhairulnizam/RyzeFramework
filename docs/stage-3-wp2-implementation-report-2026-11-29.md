# Stage 3 WP-2 implementation report — Configuration and Backup Separation

**Date:** 29 November 2026  
**Authorization:** Exact owner authorization received for `docs/stage-3-wp2-implementation-authorization-2026-11-29.md`  
**Implementation status:** COMPLETE for the authorized repository/synthetic scope  
**Disposable Windows status:** PENDING; no target-Windows profile was accessed from this sandbox  
**Stage 2:** ACTIVE / NOT COMPLETE; automatic retention remains OWNER-DEFERRED / OPEN

## Implemented bounded slice

- Added `server/backupPackageBoundary.ts`, a pure read-only validator for the reviewed `ryze-source-package-v1` source/deployment package contract.
- Added `server/backupPackageBoundary.test.ts` with synthetic fixtures for valid packages, malformed/missing manifests, forbidden paths/content, traversal, unlisted and duplicate entries, missing entries, hash/size mismatches, symlinks, sensitive roots, and no-mutation behavior.
- Added `scripts/windows/validate-backup-package.mjs` and `scripts/windows/Validate-BackupPackage.ps1` for sanitized disposable-package inspection. The PowerShell wrapper rejects normal Ryze/application/backup roots and invokes the installed TSX runtime.
- Kept the existing private runtime backup format and restore application path untouched. WP-2 does not create backups, apply restores, replace SQLite/configuration/files, restart Ryze, or perform rollback mutation.
- Kept SQLite authoritative, MemPalace disabled by default, and all skill execution/promotion/watchdog behavior out of scope.

## Boundary behavior

The validator fails closed for malformed or missing manifests, unsupported package identity/version/hash algorithm, unsafe or duplicate paths, missing/unlisted entries, forbidden environment/credential/database/session/log/archive/private-content classes, symlinks/reparse-like entries, hash/size mismatches, sensitive profile roots, and runtime errors. It emits only bounded JSON evidence and never writes to the inspected package or live Ryze paths.

The source/deployment package and private runtime backup remain separate artifact classes. A private backup may contain sensitive owner material under the existing `ryze-private-backup-v1` flow, but it is not opened, copied, committed, included in source packages, or represented by raw evidence here.

## Validation evidence

| Acceptance item | Evidence class | Result | Evidence |
|---|---|---|---|
| Focused WP-2 tests | Repository/synthetic | **PASS — 12 tests** | `pnpm exec vitest run server/backupPackageBoundary.test.ts --reporter=verbose` |
| Full Vitest | Repository | **PASS — 31 files / 123 tests** | `pnpm test -- --run` |
| TypeScript | Repository | **PASS** | `pnpm run check` |
| Local build | Repository | **PASS** | `pnpm run build:local`; existing non-fatal chunk warning remains |
| Diff hygiene | Repository | **PASS** | `git diff --check` |
| CLI smoke validation | Synthetic | **PASS** | Temporary source package returned `validation=PASS`, `reasonCode=validated`, no-mutation flags false/disabled as required |
| Source-package fail-closed rules | Synthetic | **PASS** | 12 focused tests cover malformed, unsafe, forbidden, unlisted, duplicate, hash, size, symlink, and sensitive-root cases |
| Disposable-Windows inspection | Disposable Windows | **PENDING** | No target-Windows profile was accessed from this sandbox |
| Owner review of sanitized Windows output | Owner-reported | **PENDING** | Requires disposable-Windows run; no private artifact should be supplied |
| Restore mutation | All classes | **NOT RUN / OUT OF SCOPE** | Deferred to WP-3 |
| Skill execution/promotion | All classes | **NOT RUN / OUT OF SCOPE** | Not implemented |
| Watchdog installation/recovery | All classes | **NOT RUN / OUT OF SCOPE** | WP-4, not WP-2 |
| MemPalace behavior | All classes | **PASS boundary** | No provider access; safe defaults remain disabled |

Sanitized evidence is recorded in [`evidence/stage-3-wp2-implementation-2026-11-29.json`](./evidence/stage-3-wp2-implementation-2026-11-29.json).

## Completion classification

WP-2 implementation is **COMPLETE for the authorized repository/synthetic scope**. The implementation does not establish target-Windows acceptance or origin-blueprint Stage 3 completion. Before WP-3 implementation, the disposable Windows source-package inspection should be run and recorded, or explicitly owner-deferred in the relevant signoff matrix.

Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Stage 2 remains **ACTIVE / NOT COMPLETE**. Origin Stage 3 runtime activation remains **NOT STARTED / UNAUTHORIZED**. SQLite remains authoritative; `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false` remain the safe defaults.
