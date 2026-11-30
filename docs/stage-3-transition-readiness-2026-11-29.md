# Stage 3 transition readiness — 29 November 2026

## Decision

**Stage 3 planning may proceed by owner direction; runtime activation is not started.** Origin blueprint Stage 3 cannot be declared complete because Stage 2 is not formally closed. The generated-summary benchmark is **PASS, owner-reported**. The owner supplied **PASS** for the 10-minute accelerated disposable-Windows synthetic retention run `3beb3d2e19c40aa3`; this is not a literal 30-day observation. On 30 November the owner directed conditional closure of the retention decision: revisit only if a retention issue is observed after production. The evidence JSON says package `Prep`, while console/authorization identify Fix1; the discrepancy remains documented and the original JSON unchanged. Gate 1 retention is **CLOSED WITH OWNER CONDITION**, Stage 2 **ACTIVE / NOT COMPLETE**, and the baseline **UNFROZEN** pending the remaining closure review. WP-2 disposable source-package validation is **PASS — owner-reported** for the exact WinPathFix1 package; this does not close Stage 2.

This document prepares the transition; it does not authorize Stage 3 implementation beyond the separately exact-authorized bounded WP-3 repository/synthetic scope. It does not authorize runtime activation, autonomous skill mutation, a watchdog, production/normal-profile deployment, live restore mutation, unrestricted file creation, or any change to MemPalace authority.

## Stage 2 exit gate

| Gate | Current status | Required closure evidence |
|---|---|---|
| Origin §2.9 to nine-item contract reconciliation | PASS | [`evidence/stage-2-contract-reconciliation-2026-11-29.md`](./evidence/stage-2-contract-reconciliation-2026-11-29.md) |
| Bounded generated Markdown capability | PASS, owner-reported | Exact request completed; distinct Markdown artifact delivered to originating authorized private chat |
| MemPalace Phase 4 hardening | PASS, owner-reported | Exact eight-operation projection-only scope; SQLite authoritative; expiry and rollback verified |
| Derived search | Defined, not enabled | Separate acceptance gate remains closed |
| Ongoing projection policy | Defined, activation not authorized | Any future window requires fresh exact approval |
| Automatic file expiry | **CLOSED WITH OWNER CONDITION — OWNER-REPORTED ACCELERATED SYNTHETIC ONLY** | Run `3beb3d2e19c40aa3` reports accelerated marker expiry/control, startup sweep, SQLite integrity/fingerprints, unchanged 30-day production default, and cleanup. This is not a literal 30-day observation. The `Prep`/Fix1 identity mismatch remains documented. The owner directs revisit only if a retention issue is observed after production; the separate remaining Stage 2 closure review is still pending and the baseline remains unfrozen. |

Stage 3 planning proceeds under the owner's direction. Gate 1 retention is now closed with the owner's post-production-issue condition, but Stage 2 remains active and its baseline unfrozen pending the remaining closure review. The owner separately authorized the exact bounded WP-3 repository/synthetic scope in [`stage-3-wp3-implementation-authorization-2026-11-29.md`](./stage-3-wp3-implementation-authorization-2026-11-29.md). This does not close Stage 2, freeze its baseline, or authorize runtime activation.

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

**Current transition status:** Stage 3 planning is proceeding under owner direction; runtime activation is **NOT STARTED / UNAUTHORIZED**. The retention evidence is **CLOSED WITH OWNER CONDITION** as described below; Stage 2 remains **ACTIVE / NOT COMPLETE** and its baseline remains unfrozen pending remaining closure review. WP-1 is complete. WP-2 implementation is complete for its authorized repository/synthetic scope, and disposable source-package validation is **PASS — owner-reported** for the exact `WinPathFix1` ZIP recorded in the WP-2 report and gate checkpoint. This bounded package acceptance does not close Stage 2 or freeze its baseline. WP-3's exact bounded repository/synthetic implementation is complete, and the corrected Windows PowerShell 5.1 runner passed for its disposable synthetic scope, owner-reported at commit `7a72e8f`; the first failed attempt and subsequent correction are documented in the WP-3 report and checkpoint. This does not establish a real deployment/restore or authorize runtime activation. No runtime deployment/restore mutation has occurred or been authorized.

## Current status update — 30 November 2026

This dated update supersedes earlier status language concerning Gate 1 retention. The owner supplied an owner-reported `PASS` for accelerated 10-minute disposable-Windows synthetic run `3beb3d2e19c40aa3` (exit code 0) and has now directed **conditional closure of Gate 1**: revisit the retention issue only if a problem is observed after production. The result is not a literal 30-day observation; production retention remains 30 days. The package-label mismatch (`Prep` in the JSON versus Fix1 in the console/authorization) remains documented, and the original JSON remains unchanged. Gate 1 is **CLOSED WITH OWNER CONDITION**; Stage 2 remains **ACTIVE / NOT COMPLETE** pending its remaining closure review, and the baseline remains **UNFROZEN**.

Stage 1 remains **PARTIAL — closed for sequencing, not complete**; the owner's retention decision does not complete its other origin criteria. WP-4 is separate: attempts `6439dad6148ad185` and `0fc63bd50078fa85` remain **INVALID**; Fix2 stopped before measurement due to the template filename mismatch. Under the owner's task-completion authorization at `2026-11-30T14:01:05+08:00`, Fix4 run `198120928afdbf1e` is **INVALID** after 4/120 samples and the `rolling_mean_over_85` safety stop; CPU mean was 78.5%, p95 99.609%, maximum 100%, and cleanup succeeded. Its unchanged JSON is at `docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-198120928afdbf1e.json`, SHA-256 `0e9cc9239936040b3168fedca8768600c2b9e19c69875e490bd53f886c6c041d`; no timing acceptance metrics exist. Fix5 is **AUTHORIZED / READY / NOT RUN**, SHA-256 `8d4c436147c486f34588deaac1ba01263639af6a80d5afd685699ae095be8426`, ID `RYZE-WP4-20261130-FIX5-01`; it targets 60% nominal CPU (8 workers on exactly 12 logical processors) while preserving the 65–85% measured band and all existing safety limits. No WP-4 timing acceptance, implementation, or runtime activation is implied.
