# Stage 3 WP-3 design review — Controlled Deployment and Rollback

**Date:** 29 November 2026  
**Design status:** Prepared for owner review; implementation not authorized  
**Stage 2:** ACTIVE / NOT COMPLETE; disposable-Windows retention test ongoing  
**WP-2:** Repository/synthetic implementation complete; disposable source-package validation PASS — owner-reported for `RyzeFramework-Windows-WP2-20261129-42abb84-WinPathFix1.zip` (SHA-256 `df26a5912d377f0b1263ee2e27e7eef7553ccd046a7fc486c1861efcf614a50d`)

## Purpose

WP-3 is the origin-blueprint Stage 3 package for controlled deployment and rollback. It maps the required lifecycle `Stable Revision → Backup → New Revision → Isolated Testing → Validation → Approval → Promotion → Monitoring → Rollback` into a bounded, SQLite-authoritative deployment boundary.

This is a design and authorization package only. It does not add deployment code, apply a restore, replace live files, restart Ryze, activate a skill, install a watchdog, or change MemPalace behavior.

## Blueprint mapping

| Origin requirement | WP-3 design treatment | Required evidence |
|---|---|---|
| Skill revision management | Immutable revision/package identity, predecessor pointer, content hash, approval metadata | Repository schema/validator tests; synthetic manifest fixtures |
| Configuration separation | Reviewed immutable package separated from mutable local configuration and runtime state | Package-boundary checks; disposable Windows path checks |
| Backup verification | Verify a known-good source/deployment package before activation | Hash/size/path validation; no-mutation test |
| Controlled deployment | Prepare, validate, activate, health-check, retain, rollback states | State-machine tests and disposable Windows run |
| Rollback capability | Preserve prior known-good revision and restore it after injected failure | Failure-injection and recovery evidence |
| SQLite authority | Deployment metadata and incident state must not replace canonical SQLite memory | Read-only SQLite baseline and post-test fingerprint |
| MemPalace boundary | Optional provider remains disabled; no provider writes or authority changes | `RYZE_MEMPALACE_MODE=disabled`; derived search false |

## Proposed bounded implementation scope

If separately authorized, WP-3 may add only:

1. A pure deployment-plan/state validator for a reviewed package manifest.
2. Immutable package/revision metadata and known-good predecessor references.
3. A prepare/validate/activate/health-check/retain/rollback state model with fail-closed transitions.
4. Read-only preflight checks for package identity, SHA-256 hashes, required files, exclusions, and configuration compatibility.
5. Synthetic failure-injection tests proving the prior known-good revision remains available.
6. A disposable-Windows runner that operates only on an explicit synthetic installation/profile path.
7. Sanitized evidence output containing bounded statuses, counts, hashes, and boolean separation flags.
8. Documentation and acceptance evidence updates.

## Explicit exclusions

WP-3 authorization must not include:

- Automatic skill execution, dynamic code loading, autonomous promotion, or self-modification.
- Watchdog installation, process supervision, service registration, or restart-loop recovery; those belong to WP-4.
- Automatic rollback triggered by a model, provider, or untrusted input.
- Normal-profile or production deployment.
- Live database, `.env`, credentials, private files, logs, backups, or Telegram sessions.
- MemPalace activation, derived search, automatic capture, broad provider writes, System Memory projection, restricted-memory projection, or cross-agent sharing.
- Changes to SQLite authority, live routers, Telegram, OpenCode, FreeLLMAPI, or existing restore behavior unless explicitly listed in a later authorization.
- Unrestricted file creation, shell execution, arbitrary paths, or external delivery.

## Required fail-closed rules

The implementation must stop before mutation when:

- The package manifest is missing, malformed, duplicated, unlisted, unsupported, or hash-mismatched.
- The source revision, predecessor revision, package identity, or approval metadata is invalid.
- Required files are absent or forbidden paths/content are present.
- The target path is the normal profile, live application, private backup root, live database, or provider runtime.
- The prior known-good revision cannot be located and verified.
- The health check fails, times out, or returns malformed status.
- A rollback target is ambiguous or its checksum does not match.
- Cleanup or evidence sanitization fails.

No partial activation may be reported as success. A failed activation must leave the prior known-good revision available and must not silently alter SQLite or private runtime state.

## Proposed state contract

```text
PREPARED
  -> VALIDATED
  -> ACTIVATED
  -> HEALTHY
  -> RETAINED

VALIDATED/ACTIVATED/HEALTHY
  -> ROLLBACK_REQUESTED
  -> ROLLED_BACK
  -> VERIFIED

Any invalid transition or failed check -> FAIL_CLOSED
```

State changes must be explicit, append-only in evidence, and tied to one package identity and source revision. No state transition is an approval to execute arbitrary skill code.

## Acceptance matrix

| Acceptance item | Evidence class | Required result | Boundary |
|---|---|---|---|
| Manifest/revision validation | Repository/synthetic | PASS and fail-closed invalid fixtures | No live paths |
| Configuration/package separation | Repository/synthetic | PASS | No secrets/runtime state |
| Known-good predecessor retention | Synthetic | PASS | Prior revision remains readable |
| Failure-injected activation | Synthetic | PASS | No partial success |
| Rollback target verification | Synthetic | PASS | SHA-256 and identity match |
| SQLite pre/post fingerprint | Disposable Windows | PASS and unchanged for unrelated data | Read-only check only |
| Disposable activation/rollback | Disposable Windows | PASS | Synthetic profile only |
| Sanitized evidence | All | PASS | No private content/raw paths |
| Normal-profile separation | Disposable Windows | `normalProfileAccessed=false` | Explicit temporary path only |
| MemPalace boundary | All | Disabled/no provider access | SQLite authoritative |
| Watchdog behavior | All | NOT RUN / OUT OF SCOPE | WP-4 |
| Skill execution/promotion | All | NOT RUN / OUT OF SCOPE | Future separately authorized work |

## Decision

**Disposition:** Design prepared for owner review. WP-3 implementation is not authorized by this document. A separate explicit owner authorization must name the exact repository files, mutation boundaries, commands, synthetic fixtures, disposable-Windows evidence, and exclusions before implementation begins.
