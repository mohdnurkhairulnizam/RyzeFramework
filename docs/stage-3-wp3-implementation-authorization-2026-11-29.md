# Stage 3 WP-3 implementation authorization boundary

**Date:** 29 November 2026<br>
**Status:** BOUNDED REPOSITORY/SYNTHETIC IMPLEMENTATION COMPLETE; DISPOSABLE-WINDOWS SYNTHETIC PASS OWNER-REPORTED<br>
**Owner authorization:** Exact-scope confirmation received 29 November 2026 at 19:26 +08:00<br>
**Prerequisites/status:** Stage 2 retention remains ONGOING / OPEN; WP-2 disposable source-package validation is PASS — owner-reported for `RyzeFramework-Windows-WP2-20261129-42abb84-WinPathFix1.zip` (SHA-256 `df26a5912d377f0b1263ee2e27e7eef7553ccd046a7fc486c1861efcf614a50d`); WP-3 design review prepared

## Authorization decision

The owner's broad direction to proceed with Stage 3 first authorized planning only. The owner subsequently replied **“Authorize exactly this scope”** to the request presenting this document's full boundary and exclusions. This explicitly authorizes only the repository/synthetic WP-3 work listed below. It does not authorize live deployment, restore mutation, normal-profile changes, or Stage 3 runtime activation. Gate 1 remains OPEN, Stage 2 remains ACTIVE / NOT COMPLETE, and the Stage 2 baseline remains unfrozen.

## Authorized permitted repository scope

Changes are limited to:

- New WP-3 deployment-plan/state validator and pure transition tests.
- New synthetic manifest/revision fixtures under a dedicated test-only path.
- New disposable-Windows validation wrapper under `scripts/windows/`.
- Sanitized WP-3 evidence under `docs/evidence/`.
- This design/authorization document, the handoff, transition-readiness record, and relevant implementation report.

Existing restore/application/runtime files are read-only inspection targets unless a later authorization names them explicitly. No package-script widening is permitted by default.

## Prohibited changes

No changes to SQLite authority, live routers, MemPalace selection, derived search, skill execution, skill promotion, watchdogs, Telegram, OpenCode, FreeLLMAPI, normal-profile configuration, private backup handling, or production deployment are included.

## Required evidence before completion

- Focused WP-3 tests pass.
- Full Vitest, TypeScript, local build, and `git diff --check` pass.
- Valid and invalid manifest/revision fixtures are covered.
- Failure injection proves no partial activation is accepted.
- The prior known-good revision remains available after failed activation.
- Disposable-Windows synthetic deployment/rollback evidence is supplied.
- Pre/post SQLite checks remain unchanged for unrelated data.
- Sanitized evidence proves no normal profile, private backup, live database, credentials, Telegram session, or provider runtime was accessed.
- No skill was executed, promoted, or activated; no watchdog was installed.

## Stop conditions

Stop immediately if the requested work expands to live deployment, normal-profile mutation, restore of private data, automatic recovery, watchdog setup, skill execution, MemPalace enablement, derived search, broad file creation, shell access, or external delivery.

## Owner authorization record

The owner provided the separate exact authorization in this task conversation on 29 November 2026 at 19:26 +08:00:

```text
Authorize exactly this scope.
```

This confirmation is bounded by every permitted path, prohibited change, evidence requirement, and stop condition in this document. It is not authorization to activate Ryze, deploy to a normal profile, or mutate/restore production state.
