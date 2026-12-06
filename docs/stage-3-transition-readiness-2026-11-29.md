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


## Latest WP-4 status update — 30 November 2026

This update supersedes earlier statements that Fix5 was not run or that the functional timing check remained wholly invalid. Run `e0628dfbce731cc1` completed 120/120 samples over 3,609.998 seconds with zero missed heartbeats and zero IPC failures. Its schedule, IPC, and combined p99 values (1.7271 ms, 21.9655 ms, 22.3307 ms) were below the 5,000 ms thresholds; maximum combined delay was 22.4276 ms, and pipe security and cleanup passed. The owner clarified that the intended functional question is synthetic Windows heartbeat/IPC operation, not local-model load. Review classification: **PASS for the bounded functional timing check**. The raw JSON remains unchanged and retains overall `INVALID`; mean CPU 64.284% was below the 65% minimum, so the separate high-load comparison is **INVALID / NOT ESTABLISHED**. This is not a functional timing failure and no repeat to meet the CPU band is recommended. See `docs/evidence/stage-3-wp4-windows-timing-review-2026-11-30-e0628dfbce731cc1.md` and the preserved raw JSON.

WP-4 watchdog acceptance remains **NOT ESTABLISHED**: no Ryze process, crash/restart behavior, circuit-breaker journal/clearance, service/task host, or recovery was tested. WP-4 remains distinct from all stage and gate statuses: Stage 1 **PARTIAL**; Gate 1 **CLOSED WITH OWNER CONDITION**; Stage 2 **ACTIVE / NOT COMPLETE**; baseline **UNFROZEN**. Stage 3 planning may continue, but no runtime activation is authorized by the Fix5 test authorization.

Recommended sequence: complete the remaining Stage 2 closure review and separate baseline decision; review/accept a WP-4 design revision that distinguishes functional timing from optional stress characterization; then request fresh exact authorization for a repository-only synthetic watchdog core (state machine, retry/circuit-breaker logic, fake-clock tests). This implementation would not run Ryze, spawn/stop processes, register services/tasks, touch data, or satisfy the broader user-facing Telegram/cloud-agent goal on its own.


## Latest owner decision — Stage 2 closure and baseline reference freeze — 30 November 2026

This section supersedes earlier statements that Stage 2 closure review remained pending or that its baseline was unfrozen. The owner approved Stage 2 closure for the scope in the signoff matrix and the separate documented reference freeze in `docs/evidence/stage-2-baseline-freeze-2026-11-29.json`. Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Gate 1 retention remains **CLOSED WITH OWNER CONDITION**; the owner-reported PASS is a 10-minute accelerated synthetic check, not a literal 30-day observation, and the Prep/Fix1 label discrepancy remains documented.

The frozen Stage 2 reference is the previously recorded package built from `6e41b0b994ff7e024b953a6a46ded58183571b29`, package `RyzeFramework-Windows-Stage2-BoundedFile-DeliveryFix-20261129.zip`, recorded SHA-256 `edd28472204250b405761ee253290a7fea714630b2ee00d584e5668d79b1e1ca`, with pre-existing owner-reported read-only SQLite memory fingerprint `2d12d09fa65578df6e7178bdc209496ecb333de5dc0a913e9f3d45548af49257`. The ZIP is absent in this sandbox and the hash was not recomputed; the fingerprint source does not establish a synthetic profile. No database or private content was accessed during the freeze. This reference is not the current feature-branch tip and does not overwrite later Stage 3 code.

The owner separately authorized OpenCode arbitrary-tool capability work; current OpenCode permissions remain chat-only/deny-all until that work is implemented and tested. Stage 3 remains **INCOMPLETE** and runtime activation **NOT STARTED / NOT AUTHORIZED**. WP-4 Fix5's bounded functional heartbeat/IPC review PASS is not watchdog acceptance; the raw high-load comparison remains INVALID / NOT ESTABLISHED. Next work: the separately authorized OpenCode capability track, then the repository-only synthetic WP-4 watchdog core with fake clocks/events and no real process control or live data. The broader Telegram/cloud-agent goal remains unfinished.
