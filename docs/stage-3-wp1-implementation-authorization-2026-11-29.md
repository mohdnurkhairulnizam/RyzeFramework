# Stage 3 WP-1 implementation authorization boundary

**Date prepared:** 29 November 2026  
**Status:** AUTHORIZED — exact owner authorization received
**Stage 2 retention:** Owner-deferred, not passed; Stage 2 remains active/not complete

This document defines the exact scope for the first WP-1 implementation slice. The owner authorized this exact scope and its exclusions in the current conversation. Implementation evidence is recorded in [`stage-3-wp1-implementation-report-2026-11-29.md`](./stage-3-wp1-implementation-report-2026-11-29.md).

## Proposed authorized scope

If approved, implementation may add only the following:

1. A separate SQLite-authoritative protected skill registry schema and additive migration.
2. Immutable skill revision metadata for identity, name, tier, version/revision, status, dependencies, permissions, input/output contracts, content hash, previous revision, validation status/evidence, owner approval metadata, and timestamps.
3. Fail-closed server-side validators for field shape, owner scope, lifecycle transitions, approval/hash matching, permission immutability, dependency/contract immutability, active-revision uniqueness, and rollback-pointer validity.
4. Owner-scoped repository functions and metadata-only read/list inspection.
5. A read-only dashboard/API inspection surface labelled `metadata only`, `not executable`, and `promotion disabled`.
6. Synthetic fixture tests through `validated`; no fixture may be activated or executed.
7. Migration compatibility, export-redaction, owner-isolation, invalid-transition, hash-mismatch, duplicate-active-revision, and rollback-pointer tests.
8. Documentation and sanitized evidence updates for the implementation result.

## Explicitly excluded

Approval does not include:

- Dynamic JavaScript, Python, shell, or skill-payload execution.
- Automatic registration, promotion, activation, rollback, retirement, or self-modification.
- Model or Telegram routes that mutate the registry.
- Watchdog installation or process supervision.
- Agent Factory runtime creation or multi-agent delegation.
- SkillOpt, promptfoo, Inspect AI, LangGraph, WinSW, or other external dependency installation.
- Changes to OpenCode, FreeLLMAPI, Telegram, permissions, approvals, task lifecycle, or existing `ryze_skills` XP/domain behavior.
- MemPalace activation, derived search, provider writes, automatic capture, System Memory projection, or cross-agent sharing.
- Testing with private data, live databases, `.env` files, credentials, backups, Telegram sessions, or the normal Windows profile.
- Stage 2 closure or Stage 3 completion claims.

## Required implementation evidence

The authorized slice must finish with:

- `pnpm run check` PASS.
- Focused WP-1 tests PASS.
- Full `pnpm test -- --run` PASS.
- `pnpm run build:local` PASS.
- `git diff --check` PASS.
- Synthetic migration compatibility and preservation evidence.
- Owner-scope and fail-closed transition evidence.
- Export-redaction evidence.
- Disposable Windows read-only inspection, if separately available; this does not require or authorize normal-profile changes.
- Confirmation that no skill was executed, promoted, or activated.

## Authorization decision

Owner decision recorded in a separate explicit message:

```text
Authorize WP-1 implementation scope exactly as specified in
 docs/stage-3-wp1-implementation-authorization-2026-11-29.md,
including the exclusions and evidence requirements.
```

That exact decision was received; the repository may proceed with the bounded WP-1 metadata/validation implementation only. The repository remains at **WP-1 runtime activation not authorized**.
