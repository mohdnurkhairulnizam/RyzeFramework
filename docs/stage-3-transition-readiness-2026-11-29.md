# Stage 3 transition readiness — 29 November 2026

## Decision

**Stage 3 planning may proceed by owner direction; runtime activation is not started.** Origin blueprint Stage 3 cannot be declared complete because Stage 2 is not formally closed. The generated-summary benchmark is **PASS, owner-reported**. The owner supplied **PASS** for the 10-minute accelerated disposable-Windows synthetic retention run `3beb3d2e19c40aa3`; this is not a literal 30-day observation. The evidence JSON says package `Prep`, while console/authorization identify Fix1; owner review/acceptance remains pending. Gate 1 remains **OPEN**, Stage 2 **ACTIVE / NOT COMPLETE**, and the baseline **UNFROZEN**. WP-2 disposable source-package validation is **PASS — owner-reported** for the exact WinPathFix1 package; this does not close Stage 2.

This document prepares the transition; it does not authorize Stage 3 implementation beyond the separately exact-authorized bounded WP-3 repository/synthetic scope. It does not authorize runtime activation, autonomous skill mutation, a watchdog, production/normal-profile deployment, live restore mutation, unrestricted file creation, or any change to MemPalace authority.

## Stage 2 exit gate

| Gate | Current status | Required closure evidence |
|---|---|---|
| Origin §2.9 to nine-item contract reconciliation | PASS | [`evidence/stage-2-contract-reconciliation-2026-11-29.md`](./evidence/stage-2-contract-reconciliation-2026-11-29.md) |
| Bounded generated Markdown capability | PASS, owner-reported | Exact request completed; distinct Markdown artifact delivered to originating authorized private chat |
| MemPalace Phase 4 hardening | PASS, owner-reported | Exact eight-operation projection-only scope; SQLite authoritative; expiry and rollback verified |
| Derived search | Defined, not enabled | Separate acceptance gate remains closed |
| Ongoing projection policy | Defined, activation not authorized | Any future window requires fresh exact approval |
| Automatic file expiry | **PASS — OWNER-REPORTED ACCELERATED SYNTHETIC ONLY; REVIEW PENDING** | Run `3beb3d2e19c40aa3` reports accelerated marker expiry/control, startup sweep, SQLite integrity/fingerprints, unchanged 30-day production default, and cleanup. This is not a literal 30-day observation. The `Prep`/Fix1 identity mismatch is documented separately; owner review and remaining Stage 2 closure review are pending. Keep Gate 1 OPEN and the baseline unfrozen. |

Stage 3 planning proceeds under the recorded owner-deferred/open Gate 1 exception and the latest owner direction. The owner separately authorized the exact bounded WP-3 repository/synthetic scope in [`stage-3-wp3-implementation-authorization-2026-11-29.md`](./stage-3-wp3-implementation-authorization-2026-11-29.md). Neither direction closes Gate 1 or Stage 2, freezes the Stage 2 baseline, or authorizes runtime activation.

## Origin blueprint Stage 3 scope

The transition target is the origin blueprint's **Autonomous Skills & Self-Recovery** stage, not the project-specific MemPalace Stage 3A label. The origin blueprint requires:

1. Protected Core Skills and separately governed Evolving Skills.
2. A structured skill registry with revision management.
3. Configuration separation and verified backups.
4. Controlled deployment and rollback.
5. An independent watchdog with heartbeat, crash detection, bounded restart policy, and loop protection.
6. Diagnostic preservation, owner notification, and recovery-incident recording.

The origin blueprint completion criteria additionally require service recovery and evidence that the watchdog is independent of the process it supervises.

## Proposed Stage 3 work packages

### 3.1 Skill registry and permission model

Define the skill record, tier, revision, owner approval, permissions, input/output contract, dependency set, rollback pointer, and audit events. Core skills must be protected from autonomous modification. Evolving skills must begin disabled until individually reviewed.

### 3.2 Configuration and backup boundary

Separate immutable application code, reviewed skill definitions, mutable local configuration, runtime state, logs, and backups. Verify backups before use and preserve the existing rule that private backups and credentials are never sent into project evidence.

### 3.3 Controlled deployment and rollback

Use a staged disposable profile first. Require a manifest and checksum for every skill revision. Support prepare, verify, activate, health-check, and rollback states. A failed activation must leave the prior known-good revision available.

### 3.4 Independent watchdog design

Compare Windows Task Scheduler, an independent Python supervisor, and another Windows-compatible service boundary. Select only after testing heartbeat intervals, bounded retries, restart-loop protection, restricted permissions, diagnostic preservation, owner notification, and recovery-incident recording.

The detailed proposal is [`stage-3-wp4-independent-watchdog-design-2026-11-29.md`](./stage-3-wp4-independent-watchdog-design-2026-11-29.md). For a bounded disposable timing prototype only, the current recommendation is a manually launched independent Python supervisor with a local Windows named pipe; production hosting remains undecided. The [prototype plan and draft authorization request](./stage-3-wp4-windows-prototype-plan-2026-11-29.md) and [Windows/Linux comparison template](./evidence/stage-3-wp4-windows-timing-results-template-2026-11-29.json) are prepared. Neither document records owner approval or authorizes a run, implementation, installation, service registration, or runtime recovery.

### 3.5 Acceptance evidence

Every Stage 3 work package must distinguish repository tests, synthetic tests, disposable-Windows tests, and owner-reported operational evidence. No watchdog or autonomous skill claim may be inferred from the existing MemPalace projection tests.

## Non-goals and preserved boundaries

- SQLite remains the operational and authoritative memory store.
- MemPalace remains an optional rebuildable projection; it is not a watchdog, skill registry, rollback authority, or system authority.
- `RYZE_MEMPALACE_MODE=disabled` remains the safe default.
- Derived MemPalace search remains disabled.
- Automatic capture, broad provider writes, System Memory projection, restricted-memory projection, and cross-agent sharing remain disabled.
- Generated-file creation remains restricted to the reviewed bounded Markdown-summary capability.
- No unrestricted shell execution, arbitrary paths, broadcasts, group-chat delivery, or broad skill self-modification is authorized.

## Transition procedure after Stage 2 closure

1. Record the final retention evidence and update the Stage 2 signoff matrix.
2. Obtain an explicit owner decision to start origin blueprint Stage 3 planning.
3. Freeze the Stage 2 baseline commit, package identity, SQLite fingerprint, and active safety boundaries.
4. Create a separate Stage 3 design checkpoint before implementing any watchdog or skill lifecycle code.
5. Review the Stage 3 design against the origin blueprint completion criteria and approve work packages individually.
6. Start with a disposable synthetic profile; do not modify the normal Windows profile or production projection settings.

## Research checkpoint

The requested eight-repository Stage 3 research is recorded in [`stage-3-research-architectural-enhancement-2026-11-29.md`](./stage-3-research-architectural-enhancement-2026-11-29.md). Its recommendation is to preserve Ryze's existing execution and authority boundaries, adapt only selected evaluation, skill-proposal, process-supervision, and orchestration patterns, and implement WP-1 metadata/validation first. The report does not authorize dependency installation or Stage 3 runtime activation.

**Current transition status:** Stage 3 planning is proceeding under owner direction; runtime activation is **NOT STARTED / UNAUTHORIZED**. The disposable-Windows retention test is **ONGOING / OPEN** and Stage 2 remains **ACTIVE / NOT COMPLETE**. WP-1 is complete. WP-2 implementation is complete for its authorized repository/synthetic scope, and disposable source-package validation is **PASS — owner-reported** for the exact `WinPathFix1` ZIP recorded in the WP-2 report and gate checkpoint. This bounded package acceptance does not close Gate 1 or freeze the Stage 2 baseline. WP-3's exact bounded repository/synthetic implementation is complete, and the corrected Windows PowerShell 5.1 runner passed for its disposable synthetic scope, owner-reported at commit `7a72e8f`; the first failed attempt and subsequent correction are documented in the WP-3 report and checkpoint. This does not establish a real deployment/restore or authorize runtime activation. No runtime deployment/restore mutation has occurred or been authorized.

## Current status update — 30 November 2026

This dated update supersedes any earlier status language in this document concerning Gate 1 retention: the owner supplied an owner-reported `PASS` for accelerated 10-minute disposable-Windows synthetic run `3beb3d2e19c40aa3` (exit code 0), but the result is not a literal 30-day observation, the package-label mismatch (`Prep` in the JSON versus Fix1 in the console/authorization) awaits owner review, Gate 1 remains **OPEN**, Stage 2 remains **ACTIVE / NOT COMPLETE**, and the baseline remains **UNFROZEN**. The original sanitized evidence JSON remains unchanged; see the separate reconciliation note.

Stage 1 remains **PARTIAL — closed for sequencing, not complete**. WP-4 is separate: Windows attempt `6439dad6148ad185` remains **INVALID** and the proposed Fix2 retry remains **UNRUN**. Fresh exact run-specific authorization for the exact Fix2 package is required before issuing Windows instructions. A broad request to proceed is not that authorization. No WP-4 acceptance, implementation, or runtime activation is implied by the Stage 2 retention result.
