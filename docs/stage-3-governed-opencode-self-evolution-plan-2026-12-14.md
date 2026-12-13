# Stage 3 governed OpenCode self-evolution and crash recovery plan

Branch: `feature/stage3-governed-promotion`

Date: 14 December 2026

Status: **Active implementation plan. WP-8 and the first WP-9/WP-10 recovery slice are implemented locally; implementation code remains uncommitted and unpushed.**

## Purpose

Ryze should reuse OpenCode's mature coding-agent capabilities instead of rebuilding a separate Ryze skill for every future capability. OpenCode becomes the bounded builder and repair engine. Ryze remains the owner-scoped governance, workspace, approval, checkpoint, promotion, rollback, wake-loop, memory, and delivery authority.

The target is not unrestricted OpenCode. The target is full useful OpenCode capability inside a controlled self-evolution workspace, with no path for OpenCode to approve or promote its own changes.

## Target flow

```text
Owner request from dashboard or authorized Telegram
  -> Ryze identifies the owner, goal, and capability gap
  -> Ryze creates a bounded self-evolution work package
  -> Ryze creates an isolated OpenCode workspace
  -> OpenCode inspects, edits, tests, builds, repairs, and records evidence
  -> Ryze validates scope, diff, evidence, artifacts, and policy
  -> Ryze prepares an exact promotion proposal
  -> Owner approves that exact proposal with the Settings master code
  -> Ryze creates a checkpoint of the active version
  -> Ryze promotes the approved result
  -> Ryze verifies the promoted capability
  -> Ryze executes the approved user task and delivers the result
  -> Ryze records the complete outcome
```

The approval covers the exact work package, not a blanket authorization for future work. It must remain bound to the proposal ID, proposal hash, goal, changed files, allowed tools, provider boundary, delivery target, limits, and rollback plan.

## Failure, crash, rollback, and recovery flow

Every action that OpenCode or Ryze intends to take must be written to a durable, sanitized execution journal **before** the action is attempted. The journal is append-only for the task and records planned action, policy decision, start time, bounded input digest, workspace, actor, result, and completion time. Raw credentials, master codes, private prompt data, and unrestricted command output must not be written to the journal.

```text
planned action written to journal
  -> policy and scope check
  -> action started and journaled
  -> action completes
       -> result validated
       -> journal marked succeeded
       -> continue
  -> action fails normally
       -> journal marked failed with safe category
       -> inspect prior attempts and logs
       -> retry a different approved method if budget remains
  -> Ryze/OpenCode process crashes
       -> watchdog detects stale heartbeat or process exit
       -> watchdog restarts Ryze only through the bounded lifecycle path
       -> recovery marks in-flight actions as interrupted
       -> Ryze reads the journal, task state, checkpoint, and sanitized logs
       -> Ryze determines whether work is resumable, retryable, or unsafe
       -> restore checkpoint when partial promotion may have occurred
       -> retry only within the original approved scope and remaining budget
       -> otherwise stop safely and report the recovery reason
```

### Required crash rules

1. The watchdog must restart the Ryze runtime, but it must not approve work, widen scope, select a new provider, or execute arbitrary pending tasks.
2. An action is never assumed successful merely because the process crashed after it started. Its journal state becomes `interrupted` until a post-restart verification proves the result.
3. If the interrupted action could have changed the active installation, Ryze must verify the active revision against the checkpoint and restore the checkpoint before retrying.
4. If a checkpoint cannot be verified, Ryze must fail closed and require a new owner-approved recovery proposal.
5. Recovery must read the durable journal and sanitized logs before selecting the next method. It must not blindly repeat the last action.
6. A retry may use only an already-approved method, file scope, provider, credential reference, delivery target, and resource budget.
7. A method that failed or was interrupted must not be repeated unchanged when the failure category indicates that the same action would fail again.
8. Scope change, new dependency, new provider, new credential, changed delivery target, or changed diff requires a new proposal and new master-code approval.
9. Recovery attempts, rollback actions, and watchdog restarts must be recorded as part of the same task audit trail.
10. After the retry budget, time budget, or recovery budget is exhausted, Ryze must stop with bounded failure feedback rather than loop indefinitely.

## Durable task and action states

The self-evolution job should use explicit states:

```text
requested
  -> capability_gap_confirmed
  -> work_package_ready
  -> workspace_created
  -> opencode_running
  -> candidate_ready
  -> evidence_validated
  -> promotion_proposed
  -> owner_approved
  -> checkpointed
  -> promoting
  -> promoted
  -> verifying
  -> executing
  -> delivered
```

Failure and recovery states are first-class:

```text
blocked
  test_failed
  scope_failed
  policy_failed
  opencode_failed
  action_failed
  interrupted
  watchdog_restarted
  recovery_inspection
  rollback_required
  rolled_back
  retry_scheduled
  retry_exhausted
  promotion_failed
  execution_failed
  delivery_failed
  cancelled
```

An action journal entry should include at least:

```text
jobId
proposalId
ownerScope
workspaceId
sequence
actionType
methodKey
inputDigest
allowedScopeDigest
status
startedAt
finishedAt
failureCategory
resultDigest
checkpointId
retryOrdinal
```

## OpenCode workspace boundary

Ryze should launch OpenCode in an isolated, disposable or checkpointed worktree. The active Windows installation, live SQLite database, provider-key database, Telegram session, browser profile, `.env` files, private keys, and raw credentials must not be mounted into the workspace.

The workspace should contain:

```text
self-modification/
  snapshots/       immutable source baseline
  worktrees/       isolated OpenCode worktree
  manifests/       job and policy manifests
  journals/        append-only sanitized action journals
  evidence/        diffs, test reports, build reports, log summaries
  checkpoints/     active-version recovery metadata
  artifacts/      bounded generated outputs
  audit/           sanitized governance records
```

OpenCode may use its native capabilities inside the selected profile:

- `read`, `glob`, and `grep` for inspection.
- `edit`, `write`, and `patch` for candidate changes.
- Approved shell commands for tests and builds.
- Git/worktree operations within the workspace.
- Approved skills, plugins, and MCP servers.
- Approved web, browser, or image capabilities only when the work package declares them.
- Bounded subagents only when the profile permits them.

OpenCode must not:

- Read or write the active installation directly.
- Read raw secrets or provider-key stores.
- Change Ryze authorization, approval, rollback, audit, or watchdog policy in the same ordinary work package.
- Approve its own proposal.
- Promote its own work.
- Expand the allowed paths or tools.
- add a provider or credential silently.
- Deploy or send irreversible external actions without a separate governed workflow.

## Capability profiles

### Inspection profile

Read-only capability and source inspection. No edits, shell mutation, network access, credentials, or promotion.

### Local development profile

Edit and test only inside an isolated worktree. Shell is limited to declared test, type-check, build, and fixture commands. No production data or secrets.

### Governed provider profile

The local development profile plus one declared provider or MCP boundary, one declared credential reference, one declared output type, a cost limit, and a fixed network origin/path contract.

### Disposable runtime profile

Starts only a disposable test runtime with test databases and fixtures. It cannot touch the active installation or production owner data.

### Promotion profile

Not controlled by OpenCode. Ryze performs checkpointing, exact-hash verification, promotion, post-promotion verification, rollback, and delivery.

## Exact approval package

Before owner approval, Ryze must present:

- Goal and requested result.
- Owner and channel scope.
- Baseline source revision.
- Workspace revision.
- Changed files and byte counts.
- Exact diff or a safely reviewable diff artifact.
- Tools, skills, plugins, MCP servers, and provider boundaries used.
- Network origins and credential references, without raw values.
- Commands and tests executed.
- Test, type-check, build, and policy results.
- Artifacts and delivery target.
- Maximum attempts, time, cost, and recovery limits.
- Checkpoint and rollback plan.
- Proposal hash.

The Settings-configured master approval code is verified only by Ryze. It is never placed in OpenCode context, files, prompts, logs, artifacts, or Telegram messages. Approval is single-use and exact-proposal-bound.

## Recovery decision procedure after restart

After the watchdog restarts Ryze, the recovery worker should:

1. Confirm the owner-scoped job and proposal identity.
2. Load the last durable journal entries.
3. Mark any `started` action without a terminal result as `interrupted`.
4. Read the sanitized task logs and watchdog incident record.
5. Verify the active Ryze revision and checkpoint state.
6. Detect whether the interrupted action was read-only, workspace-only, promotion-related, execution-related, or delivery-related.
7. Reconcile durable task and proposal state with observable artifacts.
8. Roll back a partial promotion before any retry.
9. Select a different already-approved method only if the failure history and remaining budget permit it.
10. Resume at the last safe boundary, not by replaying the entire task blindly.
11. Record the recovery decision and continue through the five-second wake loop only when the job remains exactly owner-approved.
12. Stop and produce bounded failure feedback if evidence is contradictory, the checkpoint is unavailable, or scope would change.

## Work packages

### WP-8 — Governed OpenCode workspace runner

Create isolated worktrees, sanitized manifests, capability profiles, cancellation, time limits, and cleanup. No live-installation access.

### WP-9 — Durable execution journal and evidence collector

Journal every planned and attempted action before execution. Capture sanitized tool actions, commands, outputs, diffs, test results, artifacts, failures, crash markers, watchdog incidents, and recovery decisions.

### WP-10 — Checkpoint, rollback, and crash recovery coordinator

Create a checkpoint before promotion. Verify active revision after promotion. Restore the checkpoint after partial or uncertain promotion. Reconcile interrupted actions after watchdog restart and enforce bounded retry rules.

### WP-11 — Exact self-evolution proposal generator

Convert the OpenCode workspace result into an owner-facing proposal containing the exact diff, evidence, tool profile, provider boundary, artifact manifest, limits, rollback plan, and proposal hash.

### WP-12 — Master approval and governed promotion integration

Extend the current general approval workspace to approve the exact self-evolution proposal with the Settings master code. Keep approval separate from OpenCode and prevent self-approval.

### WP-13 — OpenCode-backed capability execution

Use OpenCode native capabilities for the first governed examples, beginning with image generation and bounded local artifacts. Retain the local SVG recipe as a provider-free fixture and fallback until a real provider boundary is separately approved and tested.

### WP-14 — Autonomous bounded repair and wake-loop continuation

Allow the five-second wake loop to resume only exact approved work after normal failure or watchdog recovery. Enforce method history, attempt limits, time limits, recovery limits, and stop conditions.

## Cleanup and superseded material

The earlier task-specific confirmation-code design is superseded by the Settings master approval code implemented in commit `bbe3f18e095b50ac584b6f93314cd1601e9742ba`. Historical live-test evidence remains in the handoff for audit, but active planning must not instruct an owner to find, generate, or enter a per-task code.

The earlier Browser Bridge dashboard acceptance remains historical evidence for the fixed public-page adapter. It must not be presented as the approval workflow for general self-evolution. General self-evolution uses the separate governed self-modification approval workspace.

The WP-8/WP-9 implementation checkpoint is recorded in the current-stage handoff and implemented blueprint. The implementation has passed sandbox validation but has no Windows package or Windows live acceptance claim. The implementation code remains local until the owner explicitly authorizes an implementation commit or push.

## Stage 3 direction

Stage 3 remains **INCOMPLETE**. WP-8 is implemented. The first WP-9 journal/evidence slice and the first WP-10 rollback-recovery slice are implemented locally. The next implementation work is typed evidence collection, watchdog incident linkage, live-installation checkpoint restoration, bounded retry execution, exact diff proposal generation, and master-code promotion integration. The objective is self-evolution with bounded recovery—not unrestricted self-programming, unrestricted shell, raw credential access, automatic deployment, or unreviewed promotion.
