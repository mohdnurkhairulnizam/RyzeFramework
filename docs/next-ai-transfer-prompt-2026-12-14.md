# RyzeFramework continuation prompt for the next AI

You are continuing development of **RyzeFramework**, a TypeScript/React/Vite/Node application with an Express backend, tRPC, Drizzle ORM, SQLite through `better-sqlite3`, Vitest, and Windows lifecycle scripts.

## Repository and branch

Repository path:

```text
/home/ubuntu/work/ryze
```

Active branch:

```text
feature/stage3-governed-promotion
```

Remote repository:

```text
https://github.com/mohdnurkhairulnizam/RyzeFramework.git
```

The current working tree contains local implementation changes that are intentionally **not committed or pushed**. Do not discard, reset, commit, or push those implementation files unless the owner explicitly authorizes it.

## Read these files first

Read the following files before planning or changing anything:

1. `docs/current-stage-handoff.md` — authoritative project memory and chronology.
2. `docs/stage-3-execution-blueprint-2026-12-12.md` — implemented Stage 3 direction and acceptance boundaries.
3. `docs/stage-3-governed-opencode-self-evolution-plan-2026-12-14.md` — active WP-8 through WP-14 plan.
4. `docs/next-ai-transfer-prompt-2026-12-14.md` — this transfer brief.
5. `server/governedOpenCodeWorkspace.ts`
6. `server/governedOpenCodeRunner.ts`
7. `server/governedActionJournal.ts`
8. `server/governedOpenCodeRecovery.ts`
9. Their corresponding `*.test.ts` files.

Treat the latest WP-8/WP-9 checkpoint in the handoff and blueprint as the current truth. Older entries are historical evidence and must not override the latest status.

## Product direction

Ryze should reuse OpenCode as the bounded builder and repair engine rather than reimplementing every coding, testing, repair, provider, plugin, MCP, research, and artifact capability. Ryze remains the authority for owner identity, policy, scope, workspace boundaries, evidence, approval, checkpointing, rollback, promotion, wake-loop recovery, memory, and delivery.

The target is governed self-evolution. Ryze should eventually inspect its own implementation, prepare bounded changes, run tests and builds, repair failures within limits, show the owner the exact proposed result, obtain one exact owner approval through the Settings-configured master approval code, promote through Ryze, verify the result, and deliver the requested task.

This is not unrestricted self-programming. The following remain prohibited unless separately designed and governed: unrestricted shell, arbitrary filesystem control, generic HTTP, raw credentials, unrestricted network access, automatic deployment, automatic approval, unreviewed promotion, unrestricted browser automation, and unrestricted cross-user learning.

## What is already implemented

Earlier Stage 3 work includes self-capability inspection, the bounded task-completion loop, catalog and adapter governance, the fixed Browser Bridge approval path, general self-modification approvals, the Settings master approval code, the five-second approved-work wake loop, bounded image-proposal execution, Telegram image routing, Windows watchdog lifecycle handling, and owner-reported disposable Windows acceptance for the documented watchdog/lifecycle scope.

The current local implementation adds:

### WP-8: governed OpenCode workspace and process runner

- Isolated governed workspace manifests.
- Allowlisted workspace profiles.
- Protected path validation and cleanup under `governed-workspaces/<workspaceId>` only.
- Sanitized environment names with credential values omitted.
- Fixed command shape:

  ```text
  opencode run --format json <prompt>
  ```

- Execution only from the isolated workspace.
- Prompt and argument bounds.
- Cancellation through `AbortSignal`.
- Profile time limits.
- Output caps and sanitized evidence.
- Process-start failure handling.
- Read-only inspect profile rejects process execution.

### WP-9: durable action journal and first evidence slice

- Pre-action journal entry is written before execution.
- Owner scope, proposal ID, workspace, sequence, method, input digest, allowed-scope digest, checkpoint, retry ordinal, status, bounded evidence, result digest, and failure category are recorded.
- Journal transitions and deletion are guarded by SQLite compatibility triggers.
- Normal failure, timeout, cancellation, output-limit, process-start, and signal-termination outcomes are recorded.
- Evidence is bounded and redacted.

### First WP-10 recovery slice

- Startup recovery converts running actions to `interrupted`.
- Recovery checks the owner, proposal, exact scope, checkpoint, and promotion state.
- Decisions are persisted as `retry_allowed`, `rollback_required`, or `new_proposal_required`.
- No automatic retry is performed yet.
- `rollback_required` is executed only with exact owner/proposal/journal/checkpoint binding.
- Partial promotion states requiring rollback are `checkpointed`, `promoted`, `executed`, and `delivered`.
- Successful rollback removes only the governed workspace and atomically marks the journal and proposal `rolled_back`.
- Rollback failure leaves the action `interrupted` and the proposal unchanged.
- A second startup recovery does not repeat a completed rollback.

## Current validation

The latest local validation passed:

```text
Focused governed OpenCode tests: 21/21
Full Vitest: 74 files, 359 tests
pnpm check: passed
pnpm build:local: passed
 git diff --check: passed
```

The local build has the existing non-fatal large-bundle warning. No Windows package or Windows live acceptance is claimed for this WP-8/WP-9 implementation slice.

## Current working-tree caution

The implementation is local and uncommitted. The known implementation files include:

```text
drizzle/schema.ts
server/_core/index.ts
server/db.ts
server/selfModification.ts
server/governedActionJournal.ts
server/governedOpenCodeRecovery.ts
server/governedOpenCodeRecovery.test.ts
server/governedOpenCodeRunner.ts
server/governedOpenCodeRunner.test.ts
server/governedOpenCodeWorkspace.ts
server/governedOpenCodeWorkspace.test.ts
```

Inspect the diff before modifying these files. Preserve the implementation unless a test or review identifies a concrete defect. Do not stage these implementation files for a documentation-only commit.

## Remaining work in priority order

1. Add a typed evidence collector for exact diffs, changed-file manifests, test reports, type-check reports, build reports, artifacts, sanitized logs, and evidence digests.
2. Add explicit watchdog incident references to the same owner-scoped journal/audit trail.
3. Implement checkpoint creation and active-revision verification before promotion.
4. Implement safe live-installation checkpoint restoration for partial or uncertain promotion, while never allowing OpenCode to restore or promote itself.
5. Implement bounded retry execution using only the original approved method set, scope, provider boundary, delivery target, and remaining budgets. Never retry the same known-bad method unchanged when policy says it should not be repeated.
6. Generate exact self-evolution proposals containing the diff, evidence, tools, provider boundary, artifact manifest, limits, rollback plan, and proposal hash.
7. Integrate the existing general approval panel and Settings master-code workflow with exact self-evolution proposals.
8. Extend OpenCode-backed capability execution beyond the provider-free SVG fixture only through separately declared and approved provider boundaries.
9. Connect bounded repair and wake-loop continuation to the durable recovery state machine.
10. Add Windows packaging and owner-run acceptance only after the sandbox behavior is stable. Do not claim Windows acceptance based on Linux tests.

## Required safety and ownership rules

- Every intended governed action must be journaled before execution.
- OpenCode must not approve, checkpoint, promote, or roll back its own work.
- Do not mount the live Ryze installation, live SQLite database, `.env` files, provider-key database, Telegram sessions, browser profile, or raw credentials into the OpenCode workspace.
- Do not widen an approved scope during repair or retry.
- A new provider, credential, delivery target, changed file scope, changed diff, or changed risk requires a new proposal and new master-code approval.
- The watchdog may restart Ryze through the bounded lifecycle path, but it must not approve work or execute arbitrary pending tasks.
- Historical dashboard notes and older task-specific-code instructions are superseded. The single Settings-configured master approval code is the active approval design.
- Keep historical evidence for audit. Remove or mark obsolete only active instructions that could mislead future work.
- Implementation remains local until the owner explicitly asks for an implementation commit or push.

## Recommended first actions

1. Confirm the branch and inspect `git status`.
2. Read the four project documents listed above.
3. Read the WP-8/WP-9 modules and tests.
4. Run the focused tests before changing code.
5. Review the remaining WP-9 items and choose the smallest bounded implementation slice.
6. Preserve the current implementation and test evidence.
7. Do not ask routine clarification questions when the next bounded action is clear. Report concrete blockers only.

The owner wants implementation carried through to a complete or clearly bounded partial delivery, with internal tests run by the AI. Keep the work local unless the owner explicitly authorizes a remote implementation push.
