# Stage 3 Remaining Work and Stage 2 Correction Contract Plan

**Date:** 1 December 2026  
**Branch:** `feature/mempalace-production-gate`  
**Reference:** `docs/origin-blueprint.md`, Part C §2 and Part D §§3.1–3.8

## 1. Scope and interpretation

The origin blueprint defines Stage 3 as:

> Allow the AI to develop additional capabilities while protecting the stability of its existing system.

This has two halves:

1. controlled growth through Core/Evolving Skills, revision management, validation, approval, promotion, monitoring, and rollback;
2. independent operational recovery through watchdog monitoring, crash detection, bounded restart, diagnostics, notification, and incident recording.

The owner-correction and learning mechanism is not a separate Stage 3 completion bullet. It is a required **Stage 2–Stage 3 bridge**:

- Stage 2 stores user corrections, failed approaches, lessons learned, provenance, versions, and owner-approved memory.
- Stage 3 uses approved lessons to identify capability gaps and propose controlled Evolving Skill improvements.

Telegram remains a communication transport and is outside the learning-contract implementation except as an optional source channel identifier.

## 2. Remaining actionable work packages for Stage 3 completion

### WP-A — Finalize the Stage 2 correction-and-lesson bridge

**Purpose:** Give Stage 3 a trustworthy source of owner corrections, lessons, and capability-gap signals.

**Status:** Missing as a complete cross-stage mechanism.

**Required outcome:** An owner correction can be linked to the original task and answer, reviewed, stored as approved Experience Memory, and later used as evidence for a capability-gap proposal.

**Completion evidence:** Contract tests, owner-scoped isolation tests, duplicate/conflict tests, approval tests, provenance tests, retrieval tests, and a synthetic end-to-end correction-to-capability-gap fixture.

Detailed implementation steps are in Section 3.

### WP-1 — Complete the protected skill lifecycle

**Origin requirements:** Core/Evolving Skill registration and skill revision management.

**Current foundation:** Protected registry metadata and validation exist.

**Remaining implementation:**

1. Define a provider-neutral runtime interface for a skill revision.
2. Require every executable revision to reference an immutable registry record and content hash.
3. Keep Core Skills protected from autonomous mutation.
4. Keep Evolving Skills disabled until exact owner approval.
5. Add isolated execution against synthetic inputs only.
6. Validate input/output contracts, dependencies, permission ceilings, timeouts, and bounded output.
7. Record execution outcomes without storing secrets or private payloads.
8. Add monitoring records linking outcomes to the exact skill revision.
9. Add fail-closed behavior for missing, stale, mismatched, or unapproved revisions.
10. Add rollback-pointer verification and active-revision uniqueness checks.

**Do not implement:** arbitrary code loading, self-modifying skills, model-granted permissions, unrestricted shell access, or automatic promotion.

**Completion evidence:**

- registry and lifecycle tests;
- isolated synthetic skill execution;
- invalid hash/permission/dependency/contract tests;
- approved-revision-only execution test;
- monitoring/outcome test;
- rollback to a previous known-good revision;
- disposable Windows inspection;
- owner approval for the exact revision and permission set.

### WP-2 — Complete the versioned configuration and backup boundary

**Origin requirements:** Configuration separation and backup verification.

**Current foundation:** Package/configuration separation and forbidden-content validation exist.

**Remaining implementation:**

1. Define an authoritative ownership map for code, skill definitions, mutable configuration, runtime state, logs, backups, and memory exports.
2. Define a versioned configuration schema and immutable configuration revision record.
3. Separate ordinary configuration from secrets and credentials.
4. Require configuration hashes and compatibility checks before activation.
5. Preserve the last-known-good configuration revision.
6. Define backup contents, manifest fields, hashes, version, source revision, and restore compatibility.
7. Include memory export/backup references in deployment records without embedding private content in evidence.
8. Verify backup integrity before any restore or deployment mutation.
9. Fail closed on missing, malformed, hash-mismatched, incompatible, or secret-containing artifacts.
10. Add synthetic migration tests for old-to-new configuration schemas.

**Completion evidence:**

- configuration ownership and path tests;
- schema migration tests;
- backup manifest/hash tests;
- forbidden-content tests;
- no-mutation-on-failure tests;
- disposable Windows package and configuration inspection;
- recovery test proving the previous configuration remains available.

### WP-3 — Complete controlled deployment and rollback

**Origin requirements:** Controlled deployment and rollback capability.

**Current foundation:** Deployment-plan/state validation and synthetic failure-injection foundation exist.

**Remaining implementation:**

1. Bind each deployment to one package identity, source revision, configuration revision, and skill revision.
2. Implement the explicit state machine:

   ```text
   PREPARED → VALIDATED → ACTIVATED → HEALTHY → RETAINED
                         ↘ ROLLBACK_REQUESTED → ROLLED_BACK → VERIFIED
   ```

3. Require backup confirmation before activation.
4. Validate package files, hashes, permissions, dependencies, and contracts before mutation.
5. Activate only the exact approved revision.
6. Run a bounded health check after activation.
7. Retain the prior known-good revision and configuration.
8. Inject failures at validation, activation, health-check, and post-activation stages.
9. Roll back only to a verified predecessor; never choose a revision from model output.
10. Verify SQLite integrity and memory preservation after rollback.
11. Record deployment and rollback events in sanitized evidence.
12. Keep deployment authority separate from MemPalace and from the watchdog.

**Completion evidence:**

- repository state-machine tests;
- synthetic activation and failure-injection tests;
- disposable Windows activation/rollback test;
- unchanged unrelated SQLite fingerprint;
- verified prior-revision availability;
- no partial activation reported as success;
- owner review of the exact deployment policy.

### WP-4 — Implement and accept the independent watchdog

**Origin requirements:** Independent watchdog, crash detection, service recovery, bounded restart, and loop protection.

**Current foundation:** Detailed design and bounded synthetic heartbeat/IPC timing evidence exist; watchdog acceptance is not established.

**Remaining implementation:**

1. Select and document the production host boundary: Task Scheduler, independent Python supervisor, or reviewed Windows service host.
2. Keep the supervisor independent of Ryze and OpenCode.
3. Add a lightweight application-control-loop heartbeat.
4. Bind heartbeats to process identity, sequence number, and authenticated local IPC.
5. Reject stale, replayed, malformed, wrong-instance, or unauthorized heartbeats.
6. Implement the watchdog state machine:

   ```text
   DISABLED → STARTING → HEALTHY → SUSPECT → FAILED → BACKOFF → RESTARTING
                                                    ↘ CIRCUIT_OPEN
   ```

7. Distinguish orderly shutdown, process exit, startup timeout, and heartbeat timeout.
8. Enforce bounded restart count, cooldown, rolling cap, and circuit-open behavior.
9. Persist the watchdog journal durably before a launch attempt.
10. Protect the journal and policy with least-privilege ACLs.
11. Require explicit local owner clearance for circuit reset.
12. Never let the watchdog choose arbitrary executables, revisions, configuration, or rollback targets.
13. Integrate only with WP-3's approved target identity and known-good revision boundary.
14. Test supervisor restart, journal corruption, PID reuse, sleep/resume, clock changes, and concurrent supervisors.

**Completion evidence:**

- fake-clock and state-machine tests;
- disposable process crash/hang tests;
- Windows heartbeat/IPC timing evidence;
- bounded restart and circuit-breaker evidence;
- journal integrity and replay evidence;
- least-privilege/ACL evidence;
- owner notification handoff evidence;
- explicit distinction between synthetic and operational results.

### WP-5 — Complete diagnostics, owner notification, and recovery incidents

**Origin requirements:** Diagnostic preservation, owner notification, and recovery incident recording.

**Current foundation:** Design-level fields and privacy boundaries exist.

**Remaining implementation:**

1. Define a durable sanitized incident record.
2. Use stable incident IDs and recovery episode IDs.
3. Record only bounded operational data: package identity, process identity, failure class, timestamps, state transitions, attempt count, action result, and final state.
4. Exclude prompts, file contents, database rows, credentials, environment variables, Telegram sessions, and private backups.
5. Preserve the required diagnostics before recovery, within bounded size and retention limits.
6. Define owner notification content and channel abstraction.
7. Support notification retry with idempotency keys.
8. Record notification success/failure without duplicating incidents.
9. Record recovery outcomes after the main system becomes available.
10. Convert recovery incidents into Experience Memory candidates through the Stage 2 contract.
11. Add owner-facing inspection of incident status and evidence references.

**Completion evidence:**

- sanitized-record tests;
- redaction and size-limit tests;
- notification retry/idempotence tests;
- recovery outcome tests;
- owner-scoped incident inspection;
- incident-to-Experience-Memory candidate test.

### WP-6 — Capability-gap to Evolving-Skill proposal

This is a Stage 3 implementation slice derived directly from the origin requirement that the AI should identify capability gaps and propose new skills.

**Purpose:** Turn approved lessons and repeated failures into disabled-by-default Evolving Skill proposals.

**Required implementation:**

1. Detect a repeated or owner-confirmed capability gap from approved Experience Memory and task outcomes.
2. Create a proposal containing the gap, rationale, expected behavior, input/output contract, dependencies, permissions, risk ceiling, and validation plan.
3. Link the proposal to the originating corrections, failed tasks, and lessons.
4. Register it as a disabled Evolving Skill revision in WP-1.
5. Require isolated synthetic tests before approval.
6. Require explicit owner approval for activation.
7. Route activation through WP-3.
8. Monitor outcomes and create rollback evidence if the skill underperforms.

**This work package must not:** autonomously activate a skill, expand permissions, modify protected System Memory, or write executable code from an unreviewed model response.

## 3. Detailed Stage 2 correction-and-lesson memory contract

### 3.1 Define the records

Add a correction record separate from the final memory record. A correction is evidence and review material; it is not automatically active memory.

Recommended logical record:

```text
correction_id
owner_id
source_channel
source_task_id
source_session_id
source_message_ref
original_request_ref
original_answer_ref
original_answer_digest
owner_statement
correction_type
candidate_memory_id
candidate_skill_proposal_id
approval_status
review_snapshot
supersedes_correction_id
created_at
reviewed_at
approved_at
outcome_ref
```

Recommended `approval_status` values:

```text
captured → classified → review_required → approved_memory
                              ↘ rejected
                              ↘ superseded
```

The exact database schema may use a separate table or a provider-neutral adapter, but the identity and provenance fields must remain stable.

### 3.2 Define correction categories

Use a bounded enum rather than free-form routing:

- `interpretation_error` — Ryze misunderstood the owner's objective.
- `planning_error` — the objective was understood but the plan was wrong.
- `execution_error` — an approved operation was executed incorrectly.
- `validation_error` — Ryze reported success without adequate proof.
- `factual_correction` — a fact or conclusion was wrong.
- `communication_preference` — the owner wants a different response style.
- `workflow_lesson` — a reusable procedure was learned.
- `safety_boundary_lesson` — the system must preserve a boundary.
- `capability_gap` — the system lacks a needed capability.
- `not_a_correction` — the owner is clarifying or changing the request, not correcting a failure.

The `not_a_correction` category is important so that normal changes of mind do not become false learning records.

### 3.3 Define the capture trigger

The first version should support an explicit owner correction, not automatic harvesting of every conversation.

Examples:

- “That answer was wrong.”
- “You misunderstood me.”
- “That is not the problem.”
- “Do not handle this as Telegram delivery; Telegram is working.”
- “The correct issue is the agent's interpretation.”

Capture should require a resolvable recent task or an explicit task reference. If the system cannot identify what is being corrected, it should ask the owner instead of guessing.

### 3.4 Link the correction to the original evidence

The record must preserve references, not silently copy unlimited private conversation content.

Store:

- original task ID;
- session ID;
- source channel label;
- source message ID or local reference;
- original answer digest;
- bounded answer excerpt only where needed;
- owner correction text;
- timestamp;
- current system revision.

The original task and answer remain the source of truth. A summary or lesson must not replace the original evidence.

### 3.5 Create a candidate lesson

After capture, create a candidate Experience Memory input:

```text
category: experience
memoryType: episodic | semantic | procedural | preference | project
content: concise reusable lesson
sourceRef: correction:<correction_id>
derivedFrom: [task:<task_id>, answer:<answer_ref>]
createdBy: system_process
status: candidate
sensitivity: normal or restricted
```

Examples:

- Interpretation lesson: “Separate transport failures from task-understanding failures before changing delivery code.”
- Workflow lesson: “When the owner requests a new file, identify the requested content and artifact type before selecting a delivery path.”
- Preference lesson: “Explain technical issues in plain language before proposing implementation changes.”

The system should not store the owner's raw correction as a general rule without first producing a bounded reusable lesson.

### 3.6 Run duplicate and conflict review

Use the existing memory governance before activation:

1. Search the same owner scope and memory category/type.
2. Detect exact duplicates.
3. Detect possible conflicts using tags and scope.
4. Preserve related records instead of overwriting them.
5. Require a fresh review if the candidate changed after review.
6. Keep restricted candidates excluded from normal retrieval unless explicitly included.

Expected outcomes:

- duplicate: link to the existing lesson;
- conflict: stop and request owner decision;
- new: continue to owner approval.

### 3.7 Require owner approval

The approval screen or procedure should show:

- original task and answer reference;
- the owner's correction;
- the proposed reusable lesson;
- category and memory type;
- source and provenance;
- duplicate/conflict results;
- future retrieval scope;
- whether the lesson could later produce a capability-gap proposal.

Approval must bind to a review snapshot. If the candidate, conflicts, or source references change, approval must be rejected and the review repeated.

### 3.8 Activate only approved Experience Memory

After approval:

1. create the versioned Experience Memory record;
2. set `createdBy` to `ryze_candidate_approved` or the equivalent governed value;
3. retain the correction record and source references;
4. mark the candidate approved/activated;
5. enqueue any optional provider projection only through the existing SQLite-authoritative outbox;
6. do not project protected System Memory or restricted records by default.

The approved lesson becomes available to bounded retrieval for future relevant tasks.

### 3.9 Define System Memory promotion separately

An Experience lesson must not automatically become System Memory.

A separate promotion review should require:

- evidence that the lesson is general rather than task-specific;
- evidence from more than one relevant occurrence or explicit owner declaration;
- no conflict with existing System Memory;
- security and permission impact review;
- exact proposed System Memory revision;
- owner confirmation;
- append-first versioning and rollback reference.

The promotion record should link back to the original Experience lessons. If the lesson affects permissions, tools, credentials, external delivery, or protected procedures, it must also pass the relevant Stage 3 skill/deployment gate.

### 3.10 Connect approved lessons to Stage 3 capability proposals

A capability-gap lesson may create a disabled proposal, not an active skill.

The proposal should include:

- capability gap;
- linked corrections and failed tasks;
- expected user outcome;
- proposed skill name and revision;
- permission ceiling;
- dependencies;
- input/output contract;
- synthetic validation cases;
- rollback plan;
- owner approval requirement.

The proposal then enters WP-1 and WP-3. Stage 3 decides whether and how to implement it.

### 3.11 Retrieve lessons during future planning

At planning time:

1. search approved Experience Memory using the task context;
2. retrieve a bounded number of relevant lessons;
3. show provenance and confidence/limitations to the planner;
4. use lessons as guidance, not as permission overrides;
5. record whether a lesson was used;
6. record the task outcome.

A lesson must never override System Memory, permission policy, owner approval, or validation requirements.

### 3.12 Measure whether learning helped

For every material lesson used in a later task, record a bounded outcome:

- applied successfully;
- not applicable;
- contradicted by newer approved information;
- resulted in another correction;
- prevented a known failure;
- uncertain.

Repeated negative outcomes should create a review candidate for the lesson rather than silently rewriting it.

## 4. Recommended execution order

1. Freeze the current Stage 2 memory and safety boundary.
2. Implement the correction record and provider-neutral contract.
3. Add explicit owner correction capture through the dashboard first.
4. Add task/answer linking and provenance.
5. Reuse existing duplicate/conflict/owner approval governance.
6. Store approved lessons as Experience Memory.
7. Add bounded retrieval of approved lessons during planning.
8. Add synthetic correction-to-lesson-to-retrieval tests.
9. Add capability-gap proposals as disabled WP-1 Evolving Skill records.
10. Implement and test isolated skill execution.
11. Complete WP-3 deployment/rollback for a synthetic skill.
12. Complete WP-5 incident recording and link recovery incidents into Experience Memory.
13. Implement WP-4 watchdog only after deployment and incident boundaries are stable.
14. Run the complete Stage 3 acceptance matrix.

## 5. Completion decision

Stage 3 may be declared complete only when the origin criteria are each supported by accepted evidence:

- Core and Evolving Skills registered;
- skill revision management operational;
- configuration separated and versioned;
- backups verified;
- controlled deployment accepted;
- rollback accepted;
- independent watchdog accepted;
- crash detection accepted;
- service recovery accepted;
- diagnostics preserved;
- owner notified;
- recovery incidents recorded.

The correction-and-lesson bridge is necessary supporting architecture, but it must be reported separately as a Stage 2 memory governance and Stage 3 capability-gap integration item, not as an invented replacement for any of the twelve explicit Stage 3 completion criteria.
