# RyzeFramework project stage alignment report

**Date:** 18 December 2026  
**Repository:** `mohdnurkhairulnizam/RyzeFramework`  
**Branch:** `WS2`  
**Purpose:** Establish one shared vocabulary and one honest status view for the origin blueprint, implemented behavior, Stage 3 workstreams, and the expanded OpenCode capability plan.

## Executive decision and current status

Ryze is currently in **Stage 3: Autonomous Skills and Self-Recovery**. Stage 1 and Stage 2 are treated as closed within the owner-approved scopes recorded by the project history. Stage 3 is **incomplete**.

The current project status is:

- **Stage 1:** Closed for sequencing and operational foundation scope. The repository has the local task engine, owner-scoped dashboard and Telegram paths, file handling, logging, bounded execution boundaries, packaging, and validation. Historical residuals remain recorded where they concern the broader origin acceptance scope.
- **Stage 2:** Closed with owner approval for the documented identity and structured-memory signoff scope. SQLite is the authoritative memory store. Memory governance, provenance, classifications, retrieval, versioning, export, restoration, and protected system memory are implemented within that scope.
- **Stage 3:** In progress and incomplete. Registry, governed OpenCode execution slices, self-awareness, bounded repair, recovery evidence, specialist orchestration slices, browser diagnostics, account controls, executable-skill lifecycle slices, and Telegram group listening exist at different evidence levels. The full Stage 3 watchdog, containment, live Windows acceptance, and all workstream gates are not closed.
- **Stage 4:** Future and design-only. It covers Master/Slave duplication, migration, identity lineage, independent operation, memory branching, synchronization, and safe RUN/STOP lifecycle.

### Dated update — bounded Windows migration slice — 20 December 2026

The `gptWS6` branch now contains a bounded private backup/restore implementation for moving Ryze persistent data between compatible Windows installations. It supports SQLite replacement import with rollback, file bytes, local configuration, optional Telegram state, and v2 FreeLLMAPI provider-key migration. Portable JSON remains export-only. Target-Windows and cross-machine acceptance remain pending. The broader Stage 4 design—installation identity and lineage, independent Master/Slave operation, memory branching, synchronization, conflict handling, Google Drive exchange, and full RUN/STOP lifecycle—remains open. See [`stage-4-windows-migration-plan.md`](./stage-4-windows-migration-plan.md).

The owner-confirmed Telegram group-listening behavior is closed for the tested package lineage. It does not close WS2 executable-skill containment or Stage 3.

The latest owner-confirmed group-listening package is `RyzeFramework-Windows-x64-UpdatePackage-ba2a9c9.zip`, revision `ba2a9c9e8352c318c964356fcaf55822971eded8`, SHA-256 `2ab93f2019d90f7a8a9f4bf51492307ead673ae0b4197fc5ddbb86cfecc37243`. Python worker tests passed 11/11, focused server group/timer tests passed 23/23, TypeScript validation passed, and the package audit passed.

## Authority hierarchy

The project uses three documents with different authority levels.

| Authority | Document | Role |
|---|---|---|
| 1 | [`origin-blueprint.md`](./origin-blueprint.md) | Baseline architecture, intended end state, stage purposes, requirements, and completion criteria. It is preserved verbatim. |
| 2 | [`blueprint-implementation.md`](./blueprint-implementation.md) | Traceability map explaining how the repository implements, narrows, extends, or defers each origin requirement. |
| 3 | [`stage-3-continuation-ledger.md`](./stage-3-continuation-ledger.md) | Current evidence ledger for Stage 3 workstreams, work packages, gates, owner evidence, and open risks. |

The origin blueprint remains the guide. Later implementation decisions may improve the product or make the requirements more operational, but they must be recorded as implementation choices. They must not silently rewrite an origin requirement or convert a partial test into stage completion.

The evidence ledger has priority for current implementation status. Older handoffs and historical notes explain how the project reached the current state, but they do not override the latest ledger or a newer owner-confirmed record.

## Terms used in this report

| Term | Canonical meaning in Ryze | What it is not |
|---|---|---|
| **Stage** | One of the four major architectural outcomes in the origin blueprint. | A single feature, release, or test run. |
| **Phase** | A temporary sequencing label used to group delivery activity inside a stage. | A replacement for a stage completion gate. |
| **Milestone** | A named checkpoint that records a meaningful capability or evidence improvement. | Proof that every requirement in its stage is complete. |
| **Workstream (WS)** | A parallel capability area inside the current Stage 3 program. | An independent stage or a claim that the whole stage is complete. |
| **Work package (WP)** | A bounded implementation unit inside a workstream. | A complete workstream or a general permission grant. |
| **Slice** | A deliberately narrow implementation increment, usually with focused tests and a stated boundary. | A production-wide capability by default. |
| **Gate** | A pass/fail acceptance condition that must be met before a capability can be promoted or a status can be closed. | A design proposal or a green unit-test run by itself. |
| **Checkpoint** | A recorded state, revision, backup, or evidence identity used for comparison, recovery, or audit. | An approval to change unrelated components. |
| **Live acceptance** | Evidence from the intended installed environment and the relevant owner-controlled path. | Synthetic tests, hosted CI, or a package build alone. |
| **Owner-confirmed** | A result reported and identified by the owner from the owner-side environment. | Evidence personally executed by the repository automation. |
| **Closed for sequencing** | The owner has authorized the project to proceed to later work despite residual acceptance items. | All origin criteria passed. |
| **Closed with owner approval** | The defined signoff scope was accepted by the owner, with its evidence boundaries retained. | Every possible production corpus, platform, or integration condition passed. |
| **Incomplete** | One or more required gates or acceptance areas remain open. | A statement that no useful implementation exists. |
| **Design-only** | Architecture or groundwork exists without an accepted operational implementation. | A released feature. |

A status statement must name its scope. For example, “Telegram group listening closed” is precise. “Stage 3 closed” is false at the current state.

## Stage 1 — Foundation and execution engine

### Purpose

The origin purpose of Stage 1 is to establish an authorized task agent. Ryze must receive a request, authenticate its owner and context, interpret the objective, plan work, select models and tools, check permissions, execute within approved boundaries, monitor progress, validate results, record evidence, and return the result.

The origin Stage 1 capability set includes Telegram user-account communication, OpenCode execution, FreeLLMAPI connectivity, Python support, file upload and processing, report and file delivery, permission enforcement, execution logging, error reporting, and result validation.

### Implemented form

Ryze implements this foundation as a single-owner, localhost-oriented Windows application with a dashboard, SQLite persistence, optional OpenCode and FreeLLMAPI connectivity, a Telethon worker bridge, bounded file storage, owner-scoped sessions, execution journals, package/update helpers, and explicit evidence boundaries.

The dashboard and Telegram worker are communication surfaces into the same owner-scoped Ryze system. Telegram is a bridge. It is not the complete capability by itself.

### Status

Stage 1 is **closed for sequencing and operational foundation scope**. The project has moved to Stage 2 and then Stage 3 by owner direction. The historical evidence record retains residual intended-environment checks and earlier partial-closure wording. Those records remain useful because they show what was tested and what was not.

Stage 1 closure does not mean that the full four-stage personal AI described in the origin blueprint already exists. It means the foundation scope is sufficient for the project to proceed while later work continues under separate gates.

## Stage 2 — Identity and advanced memory

### Purpose

Stage 2 establishes a persistent AI identity and structured memory across conversations, sessions, and projects.

The origin model has three primary categories:

- **System Memory:** protected instructions, procedures, architecture, configuration references, tools, skills, permissions, recovery procedures, and identity configuration.
- **Experience Memory:** conversations, tasks, project knowledge, research, solutions, failures, troubleshooting, diagnostics, corrections, lessons, and reusable procedures.
- **Personal Memory:** the AI identity and the owner's profile, kept as separate identities.

The origin model also defines secondary classifications such as episodic, semantic, procedural, preference, and project memory. It requires provenance, source preservation, duplicate and conflict handling, contextual retrieval, export, and restoration.

### Implemented form

SQLite is the current authoritative memory implementation. Ryze provides owner-scoped memory governance, protected System Memory, versioned records, five secondary memory types, provenance, retrieval, duplicate/conflict review, export and restore flows, session summaries, and approved correction or lesson capture.

MemPalace is an optional rebuildable projection boundary. It is not the authority for live memory. This choice improves operational control because the authoritative store, export path, and restoration path remain local and explicit.

### Status

Stage 2 is **closed with owner approval for the documented signoff scope**. The signoff scope includes persistent identity and structured memory governance. The project retains the evidence limits recorded in the implementation map. The final database and retrieval architecture for every future scale or provider scenario is not treated as a universal decision merely because SQLite is authoritative today.

The correction-and-lesson bridge is a Stage 2 memory capability that supplies useful signals to Stage 3. It does not create an additional Stage 3 completion criterion and does not authorize silent learning or automatic permission expansion.

## Stage 3 — Autonomous skills and self-recovery

### Purpose

Stage 3 allows Ryze to gain additional capabilities while protecting the stability of its existing system. It has two linked responsibilities:

1. Govern evolving skills through a protected revision lifecycle.
2. Recover the system through an independent watchdog that can detect failure, preserve diagnostics, restart approved services, roll back authorized revisions, notify the owner, and record the incident.

The origin completion criteria are core and evolving skills, revision management, configuration separation, backup verification, controlled deployment, rollback, an independent watchdog, crash detection, recovery, diagnostics, owner notification, and incident recording.

### Current implementation shape

Stage 3 is implemented as several bounded workstreams rather than one unrestricted autonomous mode. OpenCode is the governed execution engine. Ryze remains the authority. Internal agents are subordinate. External AI services are consultants. Memory remains canonical in Stage 2 infrastructure. No agent approves or promotes its own work.

The project has also added runtime self-awareness. Ryze can inspect its installed revision, configuration digest, generated OpenCode profile, exposed tools, capability states, setup requirements, pending approvals, and changes since a prior application start. This corrects the earlier stale “same toolset” behavior without granting new permissions merely by describing them.

A bounded Ryze planner/verifier slice now exists for complex dashboard and Telegram chat requests. It validates a structured contract with server-bound owner/task/session and fixed permission/workspace/limit fields, persists the full bounded snapshot and digest before dispatch, rejects duplicate owner/task contracts, records compare-and-set lifecycle transitions, and interrupts uncertain work at application startup without replay. Only explicitly successful terminal tool evidence with exact tool/call correlation can reach verification, and planning/verifying use the same provider instance. The initial single NerdAgent dispatch now carries a server-derived delegation identity (durable contract UUID plus owner/task/session/digest), validated before OpenCode session acquisition and copied into task evidence; this correlation ID grants no permission or independent execution authority. The selectable FreeLLMAPI/Ollama profile still applies to Ryze planning and verification only; NerdAgent/OpenCode still uses its separately configured FreeLLMAPI profile. Planner approvals now carry server-derived contract/task/digest identity; a local loopback HTTP bridge plus dashboard-procedure test covers owner resolution, single-use consumption, stale-contract expiry, and replay/cross-contract denial. A real OpenCode process/plugin/bridge harness now passes on Linux against a scripted local provider, with five unique correlated call IDs. Owner/task-bound active-run cancellation code is now implemented and tested; live interruption and intended Windows/process-tree acceptance remain open. Live remote inference, owner-dashboard interaction, provider unification, bounded correction, and distinct persisted identities for future multi-agent fan-out also remain open.

## Stage 3 workstreams and status

| Workstream | Purpose | Capability currently present | Closed / ongoing / future status | Evidence and open boundary |
|---|---|---|---|---|
| **WS1 — OpenCode capabilities and permission architecture** | Give Ryze a governed execution boundary with workspace limits, journals, evidence, checkpoints, recovery, OpenCode-backed work, and bounded continuation. | Workspace runner, journal/evidence, checkpoint and restore slices, governed OpenCode execution, bounded repair/wake continuation, generated profile and permission parity, runtime capability inspection. | **Ongoing.** Implemented slices are tested. Live Windows-install verification and the expanded owner-mode acceptance remain open. | Repository tests and synthetic governed flows pass. Direct-host execution is labeled `authorized-unsafe` and has no verified isolation. |
| **WS2 — Progressive skill acquisition** | Discover capability gaps, evaluate proposed skills, stage revisions, obtain exact approval, activate tested revisions, execute them, and roll back safely. | Protected registry, local catalog/proposal flow, declarative activation, executable-skill staging/testing/approval/activation slices, schema-validated bounded run, evidence, cancellation, replay protection, rollback. | **Ongoing and not globally closed.** The owner confirmed a bounded `bounded-math` lifecycle. The Hyper-V VM containment and complete Windows owner-device security gates remain open. | Linux and synthetic evidence is not Windows containment evidence. Direct host mode is available only as an owner-authorized uncontained convenience and is not WS2 security acceptance. |
| **WS3 — Adaptive problem solving and recovery** | Retry bounded tasks with an approved alternative method, stop on uncertainty, preserve evidence, and recover safely. | Bounded task-completion loop and retry coordinator for allowlisted methods. | **Ongoing.** The bounded slice is implemented and tested. Full Stage 3 recovery and watchdog closure remain open. | One bounded repair attempt cannot widen scope, provider, paths, or permissions. |
| **WS4 — Browser and desktop operation** | Provide governed public retrieval, interactive browser operation, and selected desktop inspection or automation. | Browser Bridge public HTTPS retrieval, browser doctor, owner-private browser command path, read-only desktop window metadata inspection. | **Ongoing.** Public retrieval and diagnostics exist. Interactive browser acceptance and desktop input/screen control are incomplete or unavailable. | Browser allowlists and a local browser are setup gates. Desktop input injection and pixel capture are not implemented. |
| **WS5 — Authorized account and service management** | Configure accounts and service profiles through owner-scoped controls and explicit provider permissions. | Telegram account and sub-admin controls, FreeLLMAPI profile management, worker lifecycle controls, owner identity and authorization paths. | **Ongoing.** Telegram and gateway management exist. GitHub, Google, and email integrations are not generally implemented or still require setup. | A configured account is not the same as a connected, authorized, healthy, and tested provider. |
| **WS6 — Internal multi-agent orchestration** | Use governed specialist roles without permission inheritance, uncontrolled spawning, or unverified promotion. | Researcher and implementer roles, bounded workspaces, durable specialist assignments, lifecycle state, cancellation/reconciliation, correction/reassignment limits, owner-task-bound Telegram workflow slices. | **Ongoing.** Production orchestration slices and synthetic acceptance exist. Full Windows network/process containment and complete live owner-side acceptance remain open. | The researcher path fails closed when an independently verified OS network boundary is absent. Windows ACL evidence is filesystem protection only. |
| **WS7 — External AI consultation** | Allow a read-only external adviser to provide bounded information without execution, approval, promotion, or side effects. | Immutable consultation contract, provenance validation, bounded HTTPS provider adapter, HTTPS/origin/timeout/response limits. | **Ongoing.** Adapter seam exists. Durable adviser loop, persistent provenance, owner-facing Telegram command, and full provider acceptance remain future work within Stage 3. | Consultation cannot execute, approve, promote, or grant permissions. |
| **Cross-cutting self-awareness** | Make Ryze answer capability and status questions from live runtime state rather than model memory. | Runtime identity, capability inventory, secret-free snapshots, change comparison, capability routing, plain-language answer, dashboard and Telegram integration. | **Implemented slice; maintained as ongoing Stage 3 infrastructure.** | It reports what is installed, configured, authorized, healthy, and tested. It does not make a capability available. |
| **Cross-cutting Ryze planner and verifier** | Plan complex owner requests, dispatch explicit contracts to NerdAgent, and verify outcomes against the original objective. | Bounded provider profiles for planner/verifier (FreeLLMAPI or loopback-only Ollama), strict planner schema, server-owned contract bindings, durable snapshot/digest and lifecycle record before dispatch, owner/task replay rejection, startup interruption without automatic redispatch, terminal-success and tool/call correlation checks, redacted structured previews, same-instance planner/verifier, server-derived single-NerdAgent delegation identity validated before OpenCode session acquisition and copied into task evidence, independent structured verification, capability-inventory provider status, planner-bound approval identity and local HTTP bridge/owner-procedure acceptance tests, owner/task-bound active-run cancellation code with tested confirmed/uncertain outcomes, and a real Linux OpenCode/plugin/bridge harness using a scripted local provider. | **Initial implementation slices tested; Stage 3 ongoing.** | The harness observed five correlated calls, but used no remote inference. NerdAgent/OpenCode still uses its separate FreeLLMAPI profile; bounded correction, live interruption evidence, distinct persisted identities for future multi-agent fan-out, live remote inference, owner-dashboard interaction, and Windows acceptance remain open. The correlation envelope does not itself prove individual process/tool attribution. Store-level cancellation/replay/reconciliation and local harness evidence do not constitute complete owner-device acceptance. |
| **Cross-cutting governed self-improvement** | Turn an approved capability gap into a bounded proposal, candidate, promotion, checkpoint, and rollback. | Isolated workspace, exact diff/proposal, owner approval, candidate creation, explicit promotion, digest checks, stale/replay/tamper rejection, rollback. | **Implemented and tested slice; Stage 3 remains open.** | Live Windows use and full independent recovery acceptance remain outstanding. |

### Local planner approval bridge/owner-procedure acceptance — 19 December 2026

Test-only code commit `475bbc9290c9cd7141624355f1de937b755413e5` adds `server/openCodePlannerApprovalBridge.test.ts`. Against real temporary SQLite, a loopback HTTP server registers the production OpenCode bridge and the test owner resolves approval through the actual `ryze.resolveApprovalRequest` tRPC procedure. The dry-run-only controlled tool starts no process. The test covers server-derived planner contract/task/digest persistence, owner approval and one-time consumption, stale-contract expiry and bridge rejection, plus same-contract replay and cross-contract attempts returning `confirmation_required` rather than executing.

Focused adjacent regressions passed 4 files / 28 tests; `pnpm check` and `git diff --check` passed. This is local repository integration evidence only, not an actual OpenCode client/provider round-trip, owner dashboard UX, Windows owner acceptance, or containment evidence. Intended Windows owner acceptance and Hyper-V/OS containment remain open; direct-host execution remains uncontained. Stage 3 and WS2 remain incomplete.

### Durable owner-approval expiry — 18 December 2026

Commit `b2398733a184bd0c80352b69fbaf00a133d11255` is pushed to `origin/WS2`. Migration `0031_approval_request_expiry` adds an indexed `expiresAt` and backfills existing approval rows to a 15-minute window. Generic OpenCode bridge, executable-skill, and account-action approvals now fail closed after expiry; account-action expiry is capped by the prepared action's own expiry, and the expiry timestamp is exposed to the owner. Expiration narrows the stale-approval window but does **not** yet bind approvals to planner task/contract identity across the router/approval bridge, nor does it close replay/stale-identity integration.

Repository evidence: focused suite 5 files / 18 tests passed; the production runner applied and verified all 32/32 journaled migrations on a fresh SQLite database, including migration 0031 and its column/index. Full Vitest passed 136 files / 794 tests with 6 files / 17 tests skipped; `pnpm check`, `pnpm worker:test` (25/25), `pnpm build:local`, `pnpm exec drizzle-kit check`, and `git diff --check` passed. The build reported only existing non-fatal bundle-size warnings. No Windows owner-device, Hyper-V, or containment evidence was produced by this slice. Direct-host execution remains uncontained; Stage 3 and WS2 remain incomplete.

### Owner-confirmed Telegram group listening

This is a completed capability slice within the current Stage 3 implementation. The sequence is group-specific:

1. An addressed `@Ryze_Victus` message starts the activation prompt.
2. A plain unmentioned duration such as `5min` completes the pending choice.
3. Ordinary unmentioned group messages are handled while the active timer is valid.
4. The server owns inactive, pending, active, expiry, and reactivation state.
5. The worker forwards group text instead of discarding every unmentioned group event.

The expiry notice and reactivation behavior are implemented and locally tested. The owner-confirmed evidence closes the requested group-listening behavior for the tested Windows package. It is a communication capability and does not close executable-skill containment, the independent watchdog, or Stage 3.

## The expanded OpenCode capability plan

The owner-authorized plan expands Ryze's use of OpenCode by making capability access explicit, inspectable, owner-bound, revocable, and evidence-producing. It does not mean that every OpenCode function should bypass Ryze's controls.

### Capability inventory

Ryze should maintain a versioned inventory of OpenCode capabilities and classify each capability by access consequence:

| Level | Name | Examples | Required treatment |
|---|---|---|---|
| `L0_READ` | Read-only inspection | Runtime state, source inspection, metadata, bounded public retrieval | May be available to approved owner sessions with bounded output and audit records. |
| `L1_LOCAL_WRITE` | Local workspace write | Create or edit an approved file, produce a report, write a test artifact | Must use an owner-bound workspace, path allowlist, size limits, and checkpoint evidence. |
| `L2_EXECUTE` | Process or test execution | Run a test, invoke a bounded tool, execute a skill contract | Must use a declared profile, timeout, cancellation, output limits, and result validation. |
| `L3_NETWORK` | Network access | Approved research or provider call | Must use HTTPS/origin allowlists, bounded requests, secret-safe logs, and a verified network boundary where required. |
| `L4_CREDENTIAL` | Credential-sensitive access | Read or use a configured provider credential | Must use a credential vault or in-memory secret path, least privilege, redaction, and explicit provider scope. |
| `L5_EXTERNAL_ACTION` | Side effects outside Ryze | Send a message, change an account, upload, publish, or modify an external record | Requires exact prepared-action identity, owner approval, idempotency, confirmation evidence, and revocation. |
| `L6_SELF_EVOLUTION` | Change Ryze or its governed skills | Source proposal, candidate revision, promotion, configuration change | Requires clean source identity, isolated workspace, exact diff and digests, owner approval, checkpoint, promotion, verification, and rollback. |

The inventory must distinguish **present in source**, **installed**, **registered**, **loaded**, **enabled**, **configured**, **connected**, **authorized**, **healthy**, **tested**, **pending approval**, **degraded**, and **unavailable**. A registered tool is not automatically tested. A configured provider is not automatically connected. A direct-host execution path is not automatically isolated.

### Owner-controlled capability modes

The planned persistent mode model is:

- **`bounded`:** default deny-all or narrowly allowlisted behavior for ordinary chat and routine operations.
- **`owner-authorized`:** broader owner-session access after the relevant profile, workspace, provider, and approval checks pass.
- **`master-owner-unsafe`:** explicit direct-host execution for owner-authorized work when no verified OS sandbox is available. This mode reports that it is uncontained and keeps the residual host risk visible.

The persistent setting must be disabled or bounded by default unless the owner deliberately selects a broader mode. A deployment may default direct-host execution on when the owner has explicitly chosen that operating policy, as the current Windows follow-up does. The runtime must still identify it as `authorized-unsafe`, preserve audit records, and keep verified Hyper-V evidence separate.

Every non-bounded mode must be:

- Bound to the configured owner identity and installation identity.
- Visible in runtime status and capability answers.
- Recorded in an immutable or append-only audit trail.
- Revocable through an emergency stop or owner control.
- Reconciled after restart so stale approvals do not silently survive a changed identity, source revision, provider, or boundary.

### Controls that remain required

The expanded mode does not remove the following controls:

- Workspace path and file-count limits.
- Checkpoints before source, configuration, skill, or deployment changes.
- Rollback to the last-known-good revision.
- Timeouts and process-tree cancellation.
- Output-size limits and secret redaction.
- Network origin, protocol, credential, and response limits.
- Prompt-injection and untrusted-content boundaries.
- Exact owner, task, chat, revision, and digest binding.
- Stale-identity, tamper, replay, and approval-reuse rejection.
- Emergency stop and bounded restart behavior.
- Independent watchdog ownership of recovery decisions.
- No self-approval or self-promotion by OpenCode or a specialist agent.

Direct host execution is a capability policy choice, not a security boundary. Hyper-V remains an optional verified boundary. A direct-host run may be useful to the owner, but it must never be reported as sandboxed, contained, or as WS2 security acceptance.

### OpenCode acceptance gates

The implementation plan should be accepted in the following order:

1. **Inventory gate:** generated OpenCode plugin, permission list, live registry, and capability answer agree.
2. **Read gate:** owner-bound inspection works with bounded output and no secret leakage.
3. **Workspace-write gate:** an approved file can be created or changed only inside the declared workspace, with digest evidence.
4. **Bounded-execution gate:** a permitted test or tool runs with timeout, cancellation, output limits, and validated result evidence.
5. **Browser gate:** public retrieval and, separately, interactive browser operation are tested against the exact allowlist and browser identity.
6. **Network gate:** a permitted provider call proves HTTPS, allowlisting, bounded response, credential handling, and descendant coverage.
7. **External-action gate:** a disposable test account proves prepared-action digest binding, owner approval, idempotency, delivery evidence, and revocation.
8. **Self-evolution gate:** a source proposal is isolated, reviewed, approved, checkpointed, promoted, verified, and rolled back in a controlled failure test.
9. **Emergency-stop gate:** active work stops, descendants are cancelled, external action is not repeated, and the incident is recorded.
10. **Restart-reconciliation gate:** after restart, uncertain work is marked interrupted or blocked, stale approvals are refused, and accepted evidence is not relaunched blindly.
11. **Owner-device gate:** the intended Windows installation performs the relevant live flow and records the provider, boundary, revision, package, and evidence identity.

A stage or workstream gate closes only when its required evidence class is satisfied. Unit tests can close a code regression. They cannot close an owner-device or OS-containment gate.

### Upgrade delivered by the plan

The plan upgrades Ryze from a bounded OpenCode integration into a capability-governed operator with a clear separation between inspection, local change, execution, network, credentials, external actions, and self-evolution.

It improves the product in five practical ways:

1. **Clearer authority:** Ryze can state exactly what is available now, what needs setup, what awaits approval, and what is unavailable.
2. **Broader owner-authorized operation:** the owner can deliberately enable stronger OpenCode profiles without pretending that direct host execution is isolated.
3. **Safer change management:** source and skill changes produce exact proposals, checkpoints, evidence, promotion records, and rollback paths.
4. **Better recovery:** timeouts, cancellation, watchdog behavior, restart reconciliation, and incident records make failed work recoverable instead of ambiguous.
5. **Less misleading status:** a capability is not marked available merely because source code or a registry entry exists. It must meet the relevant installation, configuration, authorization, health, and test conditions.

## Stage 4 — Master/Slave duplication, migration, and memory branching

Stage 4 is the future portability and lineage stage. Its purpose is to let the Master installation create a complete Master or Slave copy on external storage, with controlled identity, memory, configuration, skills, dependencies, watchdog settings, recovery utilities, and synchronization metadata.

The target capabilities are:

- Complete system packaging and integrity verification.
- Master or Slave copy selection.
- Unique `system_id`, parent identity, snapshot identity, copy type, and branch identity.
- Independent local configuration, memory, logs, skills, and synchronization queues.
- Safe RUN and STOP procedures for an external installation.
- Separate memory branches with source and snapshot provenance.
- Approved exchange through a synchronization manager rather than a shared live database.
- Conflict handling and privacy classification.
- Credential-safe migration without exposed plaintext secrets.
- Restoration that does not erase newer valid records accidentally.

Stage 4 is not sub-agent orchestration. WS6 handles subordinate specialist roles inside the current system. Stage 4 handles whole-system duplication and independent installations.

No Stage 4 completion claim is permitted for a JSON export, a Git repository, a package build, or an optional memory projection. Those are groundwork only until the complete copy, identity, branch, synchronization, RUN/STOP, and restoration gates are accepted.

## Canonical status statement

Use this statement in future handoffs, release notes, and implementation discussions:

> RyzeFramework is in Stage 3 of the origin blueprint. Stage 1 is closed for sequencing and foundation scope. Stage 2 is closed with owner approval for its documented identity and memory scope. Stage 3 is incomplete and is being delivered through WS1–WS7 and cross-cutting self-awareness and governed self-improvement slices. The owner-confirmed Telegram group-listening behavior is closed for the tested package lineage. WS2 executable-skill lifecycle code has tested slices, but verified Windows containment, Hyper-V or equivalent owner-device evidence, and related lifecycle gates remain open. Stage 4 is future design work for whole-system duplication, migration, identity lineage, memory branching, synchronization, and safe restoration.

## Terminology rules for future work

1. Name the **stage** when discussing an origin-level outcome.
2. Name the **workstream** when discussing a parallel Stage 3 capability area.
3. Name the **work package** when discussing a bounded implementation unit.
4. Name the **slice** when discussing a narrow code increment.
5. Name the **milestone** when recording a meaningful project checkpoint.
6. Name the **gate** when stating a pass/fail acceptance condition.
7. Name the **evidence class** whenever reporting a result: repository, synthetic, hosted CI, disposable Windows, owner-confirmed, or intended-environment acceptance.
8. State “closed for sequencing” or “closed with owner approval” instead of using “closed” without scope.
9. Keep “implemented,” “tested,” “configured,” “available,” “owner-confirmed,” and “accepted” as separate claims.
10. Never promote a green test, package, or design document into a full stage closure without the stage's own completion criteria and evidence ledger.

## Related records

- [`origin-blueprint.md`](./origin-blueprint.md)
- [`blueprint-implementation.md`](./blueprint-implementation.md)
- [`stage-3-continuation-ledger.md`](./stage-3-continuation-ledger.md)
- [`project-memory.md`](./project-memory.md)
- [`current-stage-handoff.md`](./current-stage-handoff.md)
- [`ws2-status-2026-12-17.md`](./ws2-status-2026-12-17.md)
- [`LIVE-TEST-GUIDE-WS2-HyperV-2026-12-17.md`](./LIVE-TEST-GUIDE-WS2-HyperV-2026-12-17.md)

## Approved refinement: Ryze planner, NerdAgent, and peer model providers

The expanded OpenCode plan is refined by [`ryze-two-layer-ai-architecture.md`](./ryze-two-layer-ai-architecture.md). Ryze is the high-layer AI brain, planner, supervisor, verifier, and final-answer layer. NerdAgent is the first governed sub-agent and uses OpenCode for execution. FreeLLMAPI is a selectable model-provider service beside Ryze and NerdAgent, not the system authority or a parent layer. Ollama and other owner-approved providers should be selectable through a provider-neutral profile boundary.

The target flow is owner request → Ryze-generated task contract → NerdAgent/OpenCode execution → structured evidence → Ryze verification → final user result. This replaces the current simpler pattern in which Ryze primarily performs deterministic routing and context preparation before OpenCode handles most language planning. The target planner must be implemented with deterministic contract validation and must preserve the existing permission, checkpoint, rollback, cancellation, approval, and evidence controls.


### Generic approval persistence regression coverage — 18 December 2026

Test-only commit `599eee27b9c21d412fbfcb8e56bc6cfedf171cbd` (`Test durable approval expiry persistence`) is pushed to `origin/WS2`. The new real-SQLite integration suite passed 1 file / 5 tests for expiry visibility, pending filtering, single-use resolution/consumption, expired-request rejection, and fresh-request replacement. Existing approval-helper and OpenCode bridge tests passed 2 files / 5 tests; `pnpm check` and `git diff --check` passed. This adds regression evidence only; the full suite was not rerun for this test-only change. It does not close planner task/contract approval binding, stale-identity/replay integration, Windows owner acceptance, Hyper-V/OS containment, WS2, or Stage 3. Direct-host execution remains uncontained.


### Planner-contract OpenCode session isolation — 18 December 2026

Commit `f6ae269127eb1ea8515c3ea9927b732ed7f238fc` (`Bind planner dispatches to dedicated OpenCode sessions`) is pushed to `origin/WS2`; local and remote heads matched exactly and the worktree was clean. Migration `0032_planner_opencode_sessions` persists a dedicated OpenCode session per planner contract. Server-side lookup validates the durable contract snapshot/digest and owner/task/session identity; planner bridge calls require the mapped contract to remain `DISPATCHED`, and the plugin supplies no contract ID. Focused integration suite: 5 files / 19 tests passed; full Vitest: 138 files / 804 passed, 6 files / 17 skipped; all 33 migrations verified; `pnpm check`, `drizzle-kit check`, worker tests (25/25), `pnpm build:local`, and `git diff --check` passed. Build warnings were non-fatal bundle-size warnings. This is repository/sandbox evidence only. Approval rows remain unbound to planner task/contract identity, and stale-identity/replay integration remains open. No intended Windows owner, Hyper-V/OS-containment, or intended-environment evidence is claimed; direct-host execution remains uncontained. Stage 3 and WS2 remain incomplete.


### Planner approval task/contract identity binding — 19 December 2026

Commit `077dd7c659b6c41d74a25e826e90515547031f1e` (`Bind planner approvals to durable task identity`) is pushed to `origin/WS2`, with exact local/remote parity and a clean worktree verified. Migration `0033_approval_planner_identity` persists planner contract ID, task ID, and contract digest on approval rows; trusted joins backfill older rows already associated with a planner OpenCode session, while ordinary legacy approvals remain null-bound. The server derives identity from the durable mapping, validates it at owner resolution and consumption, expires stale/tampered requests, and atomically consumes only for the same still-`DISPATCHED` contract. Focused suite passed 7 files / 32 tests; final full Vitest passed 139 files / 810 tests with 6 files / 17 skipped; all 34 migrations, `pnpm check`, `drizzle-kit check`, worker tests (25/25), build, and diff checks passed. Build warnings were non-fatal.

This closes the approval-row task/contract binding code slice and provides repository-level lifecycle/replay evidence, not live owner UX or intended-environment acceptance. Full live bridge/owner verification, intended Windows owner acceptance, and Hyper-V/OS containment remain open. Direct-host execution remains uncontained; Stage 3 and WS2 remain incomplete.


### Real OpenCode process and bridge evidence — 19 December 2026

Harness code commit `44017ab59e56d6ee057db069a6ad19752c4cd7f6` is pushed to `origin/WS2`. A corrected harness run passed 8/8 tests on Linux arm64 using OpenCode v2.3.0, the real `ryze-agent` plugin, production Ryze bridge/task lifecycle, temporary SQLite, and a local scripted streaming provider. No remote inference occurred. Five structured tool-call IDs were captured and correlated across first-write/read, separate-session retrieval, and duplicate handling. Approval-required work stayed `CONTINUING`; text-only output remained unverified.

The artifact status remains `conditional-partial-known-production-defects`, with the two listed source defects marked fixed; a live credential-write rejection was not exercised. Owner dashboard interaction, live remote inference, Windows 10 Home acceptance, Telegram worker delivery, and Hyper-V/OS containment were not tested. This is Linux repository/integration evidence, not intended-environment acceptance. Stage 1 remains closed for foundation sequencing, Stage 2 remains closed with owner approval for its documented identity/memory scope, Stage 3 remains incomplete, and Stage 4 remains future design work. Direct-host execution remains uncontained.


### Owner/task-bound active OpenCode cancellation — 19 December 2026

Code commit `6055cc71c3402e0b1451bae8885103b92df6a053` is pushed to `origin/WS2`. Focused validation passed 3 files / 38 tests and `pnpm check` passed. The full Vitest run was not clean: 139 files passed, 1 failed, 6 skipped (816 passed, 1 failed, 17 skipped), with a Chromium startup failure in `server/governedBrowserIntegration.test.ts`; the same test passed when rerun alone. This is repository/test evidence only.

The code binds cancellation to an owner/task active run, propagates abort signals through OpenCode prompt requests and poll delays, and requests V2 session interruption with a boolean acknowledgement ([OpenCode API](https://opencode.ai/docs/api)). Confirmed interruption records planner/task `CANCELLED`; uncertain interruption records planner `INTERRUPTED` and task `BLOCKED`. Neither verifies completion or automatically replays. Live OpenCode behavior, dashboard owner interaction, Windows owner acceptance, remote inference, Telegram delivery, and OS/process-tree containment remain unverified. Direct-host execution remains uncontained; Stage 3 remains incomplete.


### Live OpenCode interruption evidence — 19 December 2026

Code commit `bf04d07d16e8d59f044b1e840b226310fdb079ed` adds a real-client cancellation check and clears stale completion timestamps in the cancellation record. The complete conditional acceptance file passed 1 file / 9 tests; TypeScript and focused cancellation regressions passed (3 files / 38 tests). OpenCode v2.3.0, the Ryze plugin/bridge, production task lifecycle, and temporary migrated SQLite ran on Linux arm64 with a local scripted provider. The owner procedure received a positive interrupt acknowledgement, the provider connection closed, the task was persisted as `FAILED` / `CANCELLED` without any completion marker or success claim, and exactly one request was made. No remote inference was used.

Detailed records: [`evidence/ws1-live-opencode-2026-12-19.md`](evidence/ws1-live-opencode-2026-12-19.md) and the sibling JSON trace. This closes the Linux live-interruption test only; it does not prove OS/process-tree containment or intended Windows owner acceptance. Dashboard owner interaction, remote-provider inference, Telegram delivery, and Hyper-V/OS containment remain open. Stage 1 stays closed for foundation sequencing, Stage 2 stays closed with owner approval for its documented identity/memory scope, Stage 3 remains incomplete, and Stage 4 remains future design work. Direct-host execution remains uncontained.
