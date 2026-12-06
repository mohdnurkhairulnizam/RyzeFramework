# Stage 3 Work-Package Coverage Report

**Date:** 1 December 2026  
**Repository:** RyzeFramework  
**Branch:** `feature/mempalace-production-gate`  
**Reference:** `docs/origin-blueprint.md`, Part D — Stage 3, sections 3.1–3.8

## Executive conclusion

Stage 3 is **not complete**. The repository has a meaningful Stage 3 foundation, but most of the origin blueprint's operational promises remain either bounded, synthetic, design-only, or not implemented.

The current Stage 3 work-package map correctly covers:

- protected Core and Evolving Skill records;
- configuration and backup separation;
- controlled deployment and rollback planning;
- independent watchdog design and timing research;
- diagnostic and owner-notification planning.

However, one important cross-stage capability is missing from the current implementation plan:

> **Owner Correction and Learning Loop** — a system mechanism that records when the owner says an answer or diagnosis was wrong, links the correction to the original task, proposes a reusable lesson, submits it through Stage 2 memory governance, and makes the approved lesson available to future planning and interpretation.

This is **not an additional Stage 3 completion criterion stated as a separate item in the origin blueprint**. It is a recommended Stage 2–Stage 3 bridge. Stage 2 explicitly requires Experience Memory to hold user corrections and lessons learned; Stage 3 requires the system to identify capability gaps and propose new skills. The correction loop connects those two requirements. Its approved records should use Stage 2 memory as the authoritative storage and governance layer. It must not silently change permissions, protected System Memory, Telegram transport, or executable skills.

## Origin blueprint requirements

The origin blueprint defines Stage 3 as **Autonomous Skills & Self-Recovery**. It requires:

1. Core and Evolving Skills registration.
2. Skill revision management.
3. Configuration separation.
4. Backup verification.
5. Controlled deployment.
6. Rollback capability.
7. An independent watchdog.
8. Crash detection.
9. Service recovery.
10. Diagnostic preservation.
11. Owner notification.
12. Recovery incident recording.

The blueprint also requires the system to identify capability gaps and propose new skills, while protecting existing operational skills through:

```text
Stable Revision → Backup → New Revision → Isolated Testing → Validation → Approval → Promotion → Monitoring → Rollback
```

The blueprint's Stage 2 memory design is directly relevant. Experience Memory explicitly includes previous conversations, failed approaches, user corrections, lessons learned, and reusable procedures. Stage 2 also requires source preservation, provenance, duplicate detection, conflict handling, versioning, and owner-controlled updates. This is a Stage 2 memory requirement that Stage 3 should consume when identifying capability gaps; it should not be misreported as a new Stage 3 completion bullet.

## Work-package status

### WP-1 — Protected Skill Registry

**Origin coverage:** Core/Evolving Skill registration and skill revision metadata.

**Current status:** **Bounded implementation complete; runtime skill activation not complete.**

The repository contains a protected, owner-scoped SQLite registry design and bounded metadata/validation implementation. It represents skill identity, tier, revision, status, dependencies, permissions, input/output contracts, content hash, validation status, owner approval, and rollback pointers.

The implementation correctly preserves these boundaries:

- Core Skills cannot be silently modified.
- Evolving Skills begin disabled.
- A registry record does not itself grant runtime permissions.
- The model cannot register, promote, or mutate a skill.
- Executable skill loading and autonomous promotion are not enabled.
- SQLite remains authoritative; MemPalace is not the skill authority.

**What remains missing:**

- Actual controlled execution of an approved evolving skill.
- Isolated skill testing against real approved capability behavior.
- Promotion and monitoring of a runtime skill revision.
- Demonstrated rollback of an active skill after a real or synthetic failure.

**Assessment:** The metadata foundation is present. The origin requirement for an operational evolving-skill lifecycle is not yet complete.

### WP-2 — Configuration and Backup Separation

**Origin coverage:** Configuration separation and backup verification.

**Current status:** **Repository/synthetic implementation complete; bounded package validation has owner-reported acceptance.**

The work package separates application code, reviewed definitions, mutable configuration, runtime state, logs, and backups. It also defines forbidden content and package validation rules so secrets, databases, Telegram sessions, private files, logs, and prior archives are not placed in distributable source packages.

**What remains missing:**

- A fully operational versioned configuration service used by all relevant runtime components.
- Complete evidence that every production component reads configuration through that boundary.
- Normal-profile operational acceptance for configuration migration, while preserving the existing safety restriction against testing destructive changes on live data.
- A complete memory backup/restore integration for learning candidates and approved lessons.

**Assessment:** The separation and validation foundation is strong, but this is not yet proof that the entire running agent uses a complete versioned configuration lifecycle.

### WP-3 — Controlled Deployment and Rollback

**Origin coverage:** Stable revision preservation, controlled deployment, activation, health check, retention, and rollback.

**Current status:** **Bounded repository/synthetic implementation complete; disposable synthetic Windows acceptance reported; live deployment activation remains disabled.**

The package defines fail-closed prepare, validate, activate, health-check, retain, rollback, and verified states. It requires manifests, hashes, known-good predecessors, no-mutation validation, and failure injection.

**What remains missing:**

- Controlled activation of an actual reviewed evolving skill.
- Demonstrated production-like promotion of a skill revision through the complete lifecycle.
- Runtime rollback of an activated skill or compatible configuration.
- Integration with watchdog recovery without allowing the watchdog to select arbitrary code or revisions.
- Demonstrated preservation and restoration of newer valid memory when an older application revision is restored.

**Assessment:** The deployment state model is present, but the origin blueprint's operational deployment and rollback behavior is not yet accepted.

### WP-4 — Independent Watchdog and Self-Recovery

**Origin coverage:** Independent watchdog, heartbeat, crash detection, service recovery, bounded restart, and loop protection.

**Current status:** **Design prepared; bounded synthetic heartbeat/IPC timing evidence exists; watchdog acceptance is not established.**

The design correctly requires the watchdog to be independent of Ryze, use bounded local IPC, distinguish process exit from heartbeat failure, use monotonic timing, preserve sanitized evidence, limit restart attempts, and enter a circuit-open state after repeated failures.

A bounded Windows functional timing check passed for synthetic heartbeat/IPC behavior. That evidence does not establish Ryze crash detection, controlled process restart, Windows service hosting, circuit-breaker recovery, or production watchdog operation.

**What remains missing:**

- Final hosting decision: Task Scheduler, independent Python supervisor, or reviewed Windows service host.
- Actual watchdog implementation.
- Real Ryze process heartbeat integration.
- Synthetic crash and hang detection against a disposable Ryze-like process.
- Bounded restart and circuit-breaker tests.
- Owner-authorized service or process recovery.
- Recovery integration with WP-3 known-good revision state.

**Assessment:** The design is detailed, but the origin watchdog requirement remains open.

### WP-5 — Diagnostics, Owner Notification, and Recovery Incidents

**Origin coverage:** Diagnostic preservation, owner notification, and recovery incident recording.

**Current status:** **Design prepared; implementation and operational acceptance incomplete.**

The current Stage 3 map identifies sanitized diagnostic fields, incident IDs, recovery outcomes, bounded evidence, notification contracts, and idempotent retry behavior as the WP-5 scope.

**What remains missing:**

- A durable incident record model and implementation.
- A sanitized diagnostic preservation mechanism with retention rules.
- An owner notification implementation tied to the available communication channel.
- Notification acknowledgement and retry behavior.
- Recovery incident replay/idempotence tests.
- A defined path for recording the incident into Experience Memory after the main system becomes available.

**Assessment:** WP-5 is still design-level work.

### Cross-stage bridge — Owner Correction and Learning Loop

**Origin coverage:** This bridge connects the Stage 2 requirements for user corrections and lessons learned with the Stage 3 requirement to identify capability gaps and propose improvements. It is not a separately named Stage 3 completion criterion.

**Current status:** **Missing as an implemented cross-stage mechanism; should be added to the Stage 2 finalization and Stage 3 capability-gap design.**

This is the capability needed for the system to learn when the owner says that an answer, plan, diagnosis, or result was wrong. It is not a Telegram feature. Telegram is only a transport channel through which a correction may arrive.

The bounded lifecycle should be:

```text
Owner correction
  → link to original task and answer
  → classify the correction
  → create a learning candidate
  → check duplicate/conflict
  → owner review
  → approve as Experience Memory
  → retrieve for future relevant tasks
  → measure outcome
  → optionally propose a protected System Memory or skill revision
```

The first implementation should support correction categories such as:

- interpretation error;
- planning error;
- factual correction;
- communication preference;
- workflow lesson;
- safety-boundary lesson;
- capability gap;
- possible evolving-skill proposal.

Each correction candidate should preserve:

- owner ID;
- source channel;
- source task ID;
- original request;
- original answer or diagnosis reference;
- owner correction;
- timestamp;
- category and memory type;
- provenance and related records;
- duplicate/conflict review result;
- approval state;
- resulting memory revision;
- later outcome evidence.

The mechanism must not automatically:

- modify Telegram transport;
- change OpenCode permissions;
- grant a new file, shell, credential, or external-send capability;
- rewrite protected System Memory;
- activate a skill;
- overwrite an existing memory record;
- treat one correction as proof that a general rule is safe.

**Assessment:** This bridge is necessary for the intended evolving behavior, but it is not itself proof of Stage 3 completion. It provides the input to Stage 3's capability-gap and evolving-skill lifecycle.

## Stage 2 integration point

Stage 2 should remain the authoritative memory layer for the correction loop.

The existing Stage 2 implementation already provides important pieces:

- Experience Memory category;
- episodic, semantic, procedural, preference, and project types;
- owner scoping;
- provenance;
- versions and statuses;
- duplicate detection;
- conflict detection;
- owner review;
- restricted-memory handling;
- retrieval context;
- SQLite authority;
- optional, disabled-by-default projection boundaries.

The missing integration is a first-class link between a correction candidate and the task/answer it corrects. The Stage 2 finalization work should therefore define a stable correction/lesson contract, without enabling automatic capture of all private conversations.

Recommended Stage 2 contract additions:

- `correction_id`;
- `source_task_id`;
- `source_answer_ref`;
- `correction_type`;
- `owner_statement`;
- `candidate_memory_id`;
- `approval_status`;
- `approved_by` and `approved_at`;
- `supersedes_memory_id` when applicable;
- `outcome_ref` for later evaluation.

Approved correction lessons should normally become Experience Memory. Only an explicit owner-approved promotion should create or revise protected System Memory. Skill changes must go through WP-1 and WP-3 rather than being written directly from a correction.

## What is missing against the origin blueprint

The following gaps remain after comparing the current work packages with Part D of the origin blueprint:

1. **The Stage 2-to-Stage 3 correction-learning bridge is absent.** The blueprint places corrections and lessons in Experience Memory, while Stage 3 uses capability gaps to propose new skills. The current implementation does not connect those two steps.
2. **Capability-gap detection is not operational.** The blueprint says the system should identify capability gaps and propose new skills. WP-1 records skill metadata, but there is no end-to-end proposal flow from an observed failure or approved lesson to an evolving-skill candidate.
3. **Evolving skills are not executable under controlled promotion.** The registry exists, but runtime loading, isolated execution, promotion, monitoring, and rollback remain future work.
4. **Configuration revision is not fully operationalized.** Separation and validation exist, but a complete versioned configuration lifecycle across all runtime components is not yet demonstrated.
5. **Controlled deployment and rollback are not live capabilities.** The state model and synthetic evidence exist, but no normal operational activation or rollback has been accepted.
6. **The independent watchdog is not accepted.** Timing/IPC evidence is not equivalent to process crash detection, restart, circuit breaking, or recovery.
7. **Recovery incident recording into Experience Memory is not implemented as a complete flow.** WP-5 identifies it, but the connection to approved Experience Memory is missing.
8. **Owner notification is not implemented as a complete, tested recovery feature.** A notification contract exists at design level, but delivery, retry, acknowledgement, and privacy behavior remain open.
9. **Monitoring and outcome measurement are incomplete.** The blueprint requires monitoring after promotion. There is no complete link from future task outcomes back to a skill or lesson revision.
10. **System Memory promotion remains undefined.** The project has protected System Memory and owner-approved writes, but it needs a formal rule for when an approved Experience lesson may be proposed for protected operational memory.
11. **Memory preservation during rollback needs explicit proof.** The origin blueprint warns that restoring an old memory database must not erase newer valid memory. The deployment/rollback work must preserve this separation.
12. **Stage 3 completion evidence remains incomplete.** Repository tests, synthetic tests, disposable Windows tests, and owner-reported operational evidence must remain clearly separated; none can be substituted for the others.

## Recommended Stage 3 sequence

1. Add WP-6 to the Stage 3 design and acceptance map.
2. Finalize the Stage 2 correction/lesson data contract and provenance link.
3. Implement correction capture and candidate creation without automatic activation.
4. Add owner review using the existing duplicate/conflict governance.
5. Retrieve approved lessons during planning and interpretation only when relevant.
6. Add capability-gap proposals that create disabled WP-1 Evolving Skill candidates.
7. Complete WP-5 incident recording so watchdog and recovery events can become Experience Memory after recovery.
8. Finish WP-3 controlled activation/rollback for a synthetic evolving skill.
9. Revisit WP-4 watchdog implementation only after the deployment authority and recovery boundaries are fixed.
10. Add monitoring and outcome evaluation before claiming Stage 3 completion.

## Final status

| Area | Status |
|---|---|
| Stage 3 planning | Proceeding under owner direction |
| WP-1 registry metadata/validation | Bounded implementation complete |
| WP-2 configuration/package boundary | Repository/synthetic complete; owner-reported package acceptance |
| WP-3 deployment/rollback | Bounded repository/synthetic complete; live activation not accepted |
| WP-4 watchdog | Design and bounded timing evidence; watchdog acceptance not established |
| WP-5 diagnostics/notification/incidents | Design only / incomplete |
| Stage 2–Stage 3 correction-learning bridge | Missing; recommended integration work |
| Stage 3 overall | **INCOMPLETE** |
| Stage 3 runtime activation | **Not established** |
| Telegram transport | Stable communication medium; not the missing Stage 3 capability |
| SQLite memory authority | Remains authoritative |
| MemPalace authority | Disabled; optional rebuildable projection only |

## Addendum — WP-5 implementation and release audit, 6 December 2026

This 1 December report is retained as the baseline comparison. Since that baseline, the owner-authorized WP-5 bounded watchdog has been implemented and merged into `main` at `9d4f23ff341ad3d23396a07716aa324e767c85a8`. A final source update ZIP was built from that commit and audited; see [`evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md`](evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md) for the package hash, test results, audit corrections, and Windows acceptance checklist.

Updated status: WP-4/WP-5 have bounded repository implementations and automated tests; neither has target-Windows acceptance. WP-5 now has local JSON diagnostics, append-only SQLite incident recording, a loopback/authenticated intake API, owner-scoped dashboard history, and a bounded notification path. Notification acknowledgement/retry, guaranteed Telegram delivery, and the recovery-to-Experience-Memory flow remain incomplete. Test coverage still does not include every Windows wrapper/lifecycle case, all endpoint denial branches, every package-builder rejection branch, or live delivery.

All twelve Stage 3 §3.8 criteria still require evidence. Runtime evolving-skill execution, isolated validation and owner-approved promotion/rollback/monitoring; complete configuration and memory backup lifecycle; live deployment rollback while preserving newer memory; Windows crash/recovery acceptance; and the Stage 2–Stage 3 correction/learning and capability-gap bridge remain open. Stage 3 therefore remains **INCOMPLETE**. Stage 4 remains **design-only**, with exact Slave restrictions and the Master/Slave versus migration-mode relationship unresolved, alongside portable packaging, credentials, synchronization, branch/conflict, backup/restore, and independent-operation requirements.
