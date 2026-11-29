# Stage 3 WP-2 design-package review — Configuration and Backup Separation

**Date:** 29 November 2026  
**Review status:** Authorized; implementation complete for repository/synthetic scope; disposable-Windows acceptance pending
**Prerequisite status:** WP-1 bounded metadata/validation slice complete; Stage 2 remains ACTIVE / NOT COMPLETE

## Package under review

The next Stage 3 package is **WP-2 — Configuration and Backup Separation**, as defined in:

- [`stage-3-design-checkpoint-2026-11-29.md`](./stage-3-design-checkpoint-2026-11-29.md)
- [`stage-3-transition-readiness-2026-11-29.md`](./stage-3-transition-readiness-2026-11-29.md)
- [`stage-3-disposable-synthetic-profile-guide-2026-11-29.md`](./stage-3-disposable-synthetic-profile-guide-2026-11-29.md)

The package is intended to separate application code, reviewed skill definitions, mutable configuration, runtime state, logs, and backups; preserve credential/private-data exclusion; verify backups before use; and remain isolated from the normal Windows profile.

## Review against origin blueprint

| Origin requirement | WP-2 design coverage | Review result |
|---|---|---|
| Configuration separation | Separates immutable code, reviewed definitions, mutable configuration, runtime state, logs, and backups | **Directionally covered; needs exact path and ownership map** |
| Backup verification | Requires verification before use | **Covered in principle; needs manifest, hash, format, and failure contract** |
| Credential/private-data exclusion | Preserves existing exclusion boundary | **Covered in principle; needs automated forbidden-content and package checks** |
| Safe deployment context | Uses a disposable synthetic Windows profile | **Covered; must remain read-only/synthetic until separately authorized** |
| Recovery safety | Does not yet define restore mutation behavior | **Intentionally deferred to WP-3; WP-2 must prove separation without activation** |
| Stage 3 authority boundary | Keeps SQLite authoritative and MemPalace optional | **PASS at design level** |

## Strengths

1. The package is correctly sequenced after WP-1 and before controlled deployment/rollback.
2. It addresses the origin blueprint's configuration-separation and backup-verification criteria without treating MemPalace as an authority.
3. The disposable synthetic-profile requirement is explicit and correctly excludes the normal Windows profile, private credentials, production SQLite, backups, Telegram sessions, and production provider settings.
4. The package can be tested without dynamic skill loading, skill execution, autonomous promotion, watchdog installation, or live provider writes.

## Gaps before implementation authorization

The initial design was not sufficiently exact for implementation approval. The required details are now specified in [`stage-3-wp2-implementation-authorization-2026-11-29.md`](./stage-3-wp2-implementation-authorization-2026-11-29.md), including:

- The precise repository files/components allowed to change.
- The authoritative directory ownership map for application code, skill metadata, mutable configuration, runtime state, logs, and backups on Windows.
- The backup artifact format, manifest fields, hash algorithm, package identity, and versioning rules.
- The exact forbidden paths/content classes, including `.env`, credentials, Telegram sessions, databases, private files, logs, and prior archives where applicable.
- Read-only verification behavior, including fail-closed behavior for missing, mismatched, malformed, or unexpected files.
- Whether restore is out of scope for WP-2 and reserved for WP-3; no restore mutation should be added implicitly.
- The synthetic Windows commands and sanitized evidence fields required for package/exclusion verification.
- The acceptance matrix distinguishing repository, synthetic, disposable-Windows, and owner-reported evidence.
- Cleanup and retention behavior for temporary synthetic backup artifacts.

## Recommended bounded WP-2 scope

If separately authorized, WP-2 should be limited to:

1. Documentation and code-level path/ownership constants for the existing local deployment layout.
2. A read-only backup/package manifest validator that fails closed on hash, path, format, or forbidden-content violations.
3. Synthetic fixtures containing only non-sensitive records and explicitly forbidden sentinel files to verify exclusion.
4. Repository tests for path separation, manifest integrity, forbidden-content detection, and no mutation on validation failure.
5. A disposable Windows read-only inspection of the reviewed source package and synthetic backup boundary, without opening or modifying the normal profile or production data.
6. Sanitized evidence and documentation updates.

The package must not include skill execution, activation, promotion, rollback application, watchdog installation, automatic recovery, unrestricted file creation, live database access, production projection, or MemPalace authority changes.

## Readiness decision

**Design review result: PASS for authorization-package preparation; implementation authorization remains pending.**

The exact WP-2 implementation-authorization document and acceptance matrix were authorized. The repository/synthetic implementation is complete; disposable-Windows inspection remains pending and no normal profile was accessed.

## Preserved status and safety boundaries

- Stage 1 remains **PARTIAL — closed for sequencing, not complete**.
- Stage 2 remains **ACTIVE / NOT COMPLETE**; target-Windows automatic retention remains **OWNER-DEFERRED / OPEN**, not passed.
- Origin Stage 3 runtime activation remains **NOT STARTED / UNAUTHORIZED**.
- SQLite remains authoritative.
- MemPalace remains optional, rebuildable, and disabled by default: `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false`.
- No private data, live database, credentials, `.env`, backups, Telegram sessions, normal Windows profile, or production MemPalace namespace was used in this review.
