# Stage 3 Continuation and Acceptance Ledger

Branch: `WS2` · Repository: https://github.com/mohdnurkhairulnizam/RyzeFramework
Owner: mohdnurkhairulnizam · Last updated: 2026-12-20

This is the single authoritative ledger for the Stage 3 takeover. Read this file and the latest
source before continuing. Older handoff documents are historical evidence; they must not override
the status recorded here.

## 1. Baseline verified at takeover (2026-12-15)

| Item | Value |
|---|---|
| Remote branch head at takeover | `63a99f95b7df0e720274e952ba647e15837fda8e` (same as the known baseline; remote had not advanced) |
| Branch | `ryzegpt` (single-branch clone of origin) |
| Sandbox baseline checks | `pnpm install --frozen-lockfile`, `vitest run` 86 files / 411 tests pass, `tsc --noEmit` pass |
| Owner-reported state | Phase 0 Windows installer installed on HP notebook; Ryze's conversational capability answer was stale ("same toolset as before, no upgrades") |

## 2. Root cause of the stale capability answer (verified in source)

The ordinary conversation path (dashboard **and** Telegram) is `runOpenCodeChat` →
`sendOpenCodePrompt` → OpenCode HTTP API with agent `ryze-agent`. The OpenCode agent can only call
tools that are (a) declared in the generated plugin and (b) allowed by the generated permission
policy (`scripts/windows/ensure-opencode-config.mjs`).

Findings:

1. `ryze_inspect_capabilities` was registered in Ryze's live tool registry (`server/openCodeLiveTools.ts`)
   and served by the bridge (`/api/opencode/v1/tools/execute`), **but it was not declared in the
   generated OpenCode plugin nor in the permission allowlist**. The agent therefore had no
   capability-inspection tool, and the model answered from memory ("same toolset").
2. The `ryze-agent` system prompt contained no instruction to inspect runtime state for capability
   questions, and no runtime identity (version/revision/start time) was injected into prompts.
3. The WP-6 inspection report described registered tools and health, but had no runtime identity,
   no per-capability state model, no persisted snapshot, and no "changes since previous session"
   comparison. A dashboard panel alone could not help a Telegram conversation.
4. The bridge (`isActiveOwnerToolSession`) already allows owner dashboard/Telegram sessions with no
   sub-admin binding; sub-admin sessions are denied, which is preserved.

## 3. Master Stage 3 objectives

Stage 3 = a capable, adaptive, governed personal AI operator. Ryze is the central authority;
OpenCode is the governed execution engine; internal agents are subordinate; external AI platforms
are consultants; Stage 2 memory remains canonical; no agent approves or promotes its own work.

| # | Workstream | Existing work packages | Status (2026-12-15) |
|---|---|---|---|
| WS1 | OpenCode capabilities and permission architecture | WP-8 workspace runner, WP-9 journal/evidence, WP-10 checkpoint/recovery, WP-13 OpenCode-backed execution, WP-14 bounded repair/wake continuation | WP-8/WP-9 implemented + tested; WP-10 first slice implemented; WP-14 bounded repair (primary then repair method, unchanged scope) implemented + tested; governed checkpoint/restore on promotion failure tested; live Windows-install verification pending |
| WS2 | Progressive skill acquisition | WP-1 protected skill registry, catalog browse/proposal, adapter promotion (Milestone 2) | Registry, catalog, declarative activation, rollback implemented + tested. Discovery→evaluation→isolated staging→activation of *executable* skills NOT implemented (declarative only) |
| WS3 | Adaptive problem solving and recovery | WP-7 bounded task-completion loop, `governedRetryCoordinator`, `decideBoundedRetry` | Implemented + tested for allowlisted methods |
| WS4 | Browser and desktop operation | Browser Bridge (public HTTPS retrieval), Milestone 2 approval path | Public page retrieval only; interactive control NOT implemented (honestly reported by inventory) |
| WS5 | Authorized account and service management | Telegram accounts/sub-admins, FreeLLMAPI profiles, execution grants | Telegram + gateway profile management implemented; GitHub/Google/email integration NOT implemented (reported as needs_setup) |
| WS6 | Internal multi-agent orchestration | OpenCode agents/subagents; governed workspaces | Two-role governed specialist workflow implemented and synthetic Telegram acceptance gate passed; live owner-side Windows run pending |
| WS7 | External AI consultation | Not implemented | Immutable contract and bounded HTTPS provider adapter implemented; durable adviser loop, provenance persistence, and Telegram wiring remain pending |
| — | Governed self-improvement (WP-11, WP-12) | Exact proposal (`governedSelfEvolution.ts`), master-code approval, promotion coordinator + revision store | Implemented + tested end to end (see §4, 2026-12-15 milestone C): Telegram `evolve` → isolated workspace → exact diff/proposal → owner approval → isolated candidate → explicit owner `promote` → verified active revision, with checkpoint/rollback, tamper/replay/stale rejection. Not yet exercised against a live Windows install |
| — | Self-awareness | WP-6 + this takeover | Implemented (see §4) |

## 4. Completed in this takeover

### Self-awareness (WS: cross-cutting) — 2026-12-15

- `server/runtimeIdentity.ts`: installed version (`package.json`), source revision
  (`ryze-source-revision.txt` marker → `RYZE_SOURCE_REVISION` env → unknown), build id, application
  start time, non-secret config digest, generated OpenCode profile digest and exposed tool list
  (fails closed if the config contains credential-like keys).
- `server/capabilityInventory.ts`: per-capability states (present_in_source, installed, registered,
  loaded, enabled, configured, connected, authorized, healthy, tested, needs_setup,
  pending_approval, degraded, unavailable, unknown) and derived dispositions (available_now,
  available_after_setup, pending_approval, unavailable, unknown). Covers core AI, OpenCode native
  tools, every registered tool, skills, adapters, browser/desktop, Telegram, files, memory, timers,
  wake loop, database, watchdog, image generation, governed self-evolution, accounts.
- `server/capabilitySnapshot.ts` + `ryze_capability_snapshots` table: bounded, secret-free snapshots
  (max 20 per owner, 64 KiB), comparison against the most recent snapshot from a *different*
  application start; no baseline → states so honestly.
- `server/capabilityIntent.ts`: deterministic natural-language routing (EN + Malay) for capability
  questions; ordinary task requests are not hijacked.
- `server/capabilityAnswer.ts`: plain-language answer with Available now / Available after setup /
  Pending approval / Unavailable / Changes sections, ≤ 3 800 chars.
- `runOpenCodeChat` (shared by dashboard and Telegram) answers capability questions from a fresh
  inspection **before** calling the model; failures fall back to the model. Ordinary prompts are
  prefixed with a bounded `[RYZE RUNTIME CONTEXT]` block. Sub-admin sessions never get owner
  capability answers.
- `ryze_inspect_capabilities` now returns runtime identity, full inventory, and change set.
  OpenCode plugin + permission list updated (generator parity test). `capabilityAwareness` tRPC
  query added for the dashboard.
- Tests: `server/capabilityAwareness.test.ts` (12), `server/capabilityTelegramIntegration.test.ts` (5,
  real worker HTTP inbound path), generator parity; full suite 88 files / 428 tests pass.

### Milestone C — natural-language governed evolution (WP-10/11/12/14) — 2026-12-15

- `server/governedEvolutionWorkspaceRun.ts` (`runGovernedEvolutionProposal`): runs the governed OpenCode
  workspace against the configured approved snapshot, computes changed files inside the owner-named
  allowed paths (max 3 paths), rejects deletions, empty results, >32 files, failed reported tests and
  secret-like content, builds the exact diff and exact self-evolution proposal, then persists it as a
  `tested` proposal. WP-14: one bounded retry with a materially different already-approved method
  (`opencode.run.fixed-json-v1` → `opencode.run.repair-v1`); scope, provider, paths and limits cannot change.
- Telegram (owner private chat only): `/governed-opencode evolve <plain-language goal> --path <file> [--path <file>]`
  creates a task, prepares the proposal and replies with the approval line;
  `/governed-opencode approve ...` (existing) builds a candidate in an isolated copy;
  `/governed-opencode promote <candidateId> <approvalId>` applies it.
- `server/governedCandidatePromotion.ts` (`promoteGovernedCandidate`): verifies candidate manifest and
  every file digest, exact proposal hash, owner-approved status, approval binding, task binding and file
  digests against approved evidence; refuses stale baselines; journals `governed_candidate_promotion`;
  checkpoints the previous active revision; copies verified files into the managed revision store,
  verifies them, switches the active pointer; on any failure restores the previous pointer and records
  `rolled_back` / `promotion_failed`. Promotion is owner-command only; the wake loop never promotes.
- Tests: `server/governedEvolutionFlow.test.ts` (5, synthetic git repo + fake OpenCode + real worker HTTP
  inbound): evolve→approve→candidate→promote with verified file content; repair-method retry; bounded stop;
  tampered candidate / foreign chat / path traversal / missing path rejection; revision-store collision →
  `rolled_back` with pointer unchanged; replay and stale proposals rejected. Full suite 89 files / 433 tests pass.

### Milestone D — durable task outcome semantics — 2026-12-15

- Root cause confirmed in the live source: `runOpenCodeChat` treated any successful OpenCode text
  response as owner-work completion and emitted a misleading success log, even when the model only
  said “Let me check”. Capability inspection errors also silently fell back to model memory.
- Added additive, idempotent task lifecycle persistence: lifecycle state, acceptance criteria,
  execution evidence, next action, stop reason, and separate response/action/task completion times.
  New tasks begin at `RECEIVED`; legacy `status` remains compatible.
- Capability questions complete only after a fresh structured inspection is delivered. Inspection
  failures become `BLOCKED`/`FAILED` with the actual error and a repair next action; model fallback is
  prohibited. Generic model replies are recorded as `RESPONSE_COMPLETED` or `CONTINUING`, never as
  `COMPLETED`, unless verified task evidence exists.
- Evidence: TypeScript check passed; authenticated Telegram capability integration and procedure
  tests passed (23 tests); lifecycle semantics regression tests added. Final validation passed:
  Vitest 90 files / 435 tests, TypeScript check, `build:local`, and Python worker tests 23/23.
  The required two-round actual tool-execution acceptance remains pending. Stage 3 remains incomplete.

### Milestone E — live-test defect correction — 2026-12-16

- Root causes verified from source and synthetic authenticated Telegram/OpenCode traces: broad wording
  such as “Show me what you can do” was not covered by deterministic capability intent routing; the
  HTTP adapter returned only text and discarded structured tool call/result parts; ordinary model text
  and direct legacy task-status writes could therefore leave verified work unclosed or represent failed
  work without a durable recovery state; the inventory also overclaimed `tested` for every registered
  tool. The skill registry remains declarative and does not stage executable skills, and OpenCode is a
  local governed execution engine rather than a user-facing Ryze tool.
- Corrections: broadened exact capability demonstration routing; added bounded OpenCode call/result
  evidence extraction with a text-only compatibility fallback; verified tool-result evidence now closes
  one-step tasks as `COMPLETED`, while incomplete or unverified rounds remain `CONTINUING`; centralized
  legacy `COMPLETED` writes so lifecycle timestamps and terminal state are persisted, and maps legacy
  `FAILED` writes to explicit `BLOCKED` recovery state unless a caller supplies a more specific lifecycle;
  registered capabilities no longer claim `tested` without invocation evidence.
- Integrated evidence added: authenticated owner Telegram path for broad capability wording; synthetic
  nested OpenCode tool-call/result parts with bounded key extraction; parity coverage for generated
  plugin/permission/registry tools including `ryze_inspect_capabilities`; focused suite 6 files/38 tests.
- Validation evidence: full Vitest 90 files/437 tests, `npx tsc --noEmit -p .`, `npm run build:local`,
  `npm run worker:test` (23/23), and `git diff --check` all pass. This correction does not claim a live
  HP Windows 10 run or a real two-round owner OpenCode session; those remain owner-side acceptance work.
- Provenance-matched Windows package: GitHub Actions run `49587136934` succeeded on `windows-2022` for
  revision `ae1a669f5a8628cf4e20be3eaedb2cf035290640`. Installer:
  `51E054BB9F5A8B1571A4258FC78496BB767F334384310583C628AA3AA02F6FA7` (10,192,701 bytes). Source ZIP:
  `10C8FF92B9F2C5CADC118CFB1D4890CEC384C41A499D9DA6AE9CA251F0BCCB81` (8,752,234 bytes). The embedded
  `ryze-source-revision.txt` marker was independently verified as the same full revision.

### WS6 first slice — governed specialist delegation boundary — 2026-12-16

- Added `server/governedSpecialistDelegation.ts`, an owner-bound planner for fixed specialist roles
  (`researcher`, `implementer`, `reviewer`) with bounded workspace paths, explicit permission sets,
  immutable input digest, no inherited permissions, and no external side effects. Researchers are
  read-only; inspect workspaces cannot receive mutation or execution permissions; cross-owner, task,
  or workspace bindings fail closed.
- Added three security regressions and an honest capability-inventory entry. The planner is **not**
  represented as available execution: specialist process spawning, multi-round result collection,
  promotion, and Telegram continuation wiring remain disabled until the next WS6 slice.
- Added a bounded execution seam that accepts only an injected governed runner and returns owner/task/
  workspace-bound evidence with a digest; it does not spawn processes or grant permissions itself.
- Evidence: TypeScript check and focused capability/Telegram/planner suite passed (22 tests).

### WS6 second slice — bounded specialist round coordinator — 2026-12-16

- Added `coordinateSpecialistPlans`, which accepts only pre-built owner/task/workspace-bound plans,
  enforces a hard maximum of three rounds, executes through an injected governed runner, returns a
  structured evidence digest, and converts runner failures into a bounded `blocked` report without
  authorizing retries, process spawning, permission inheritance, promotion, or external effects.
- Each round retains the parent task binding and specialist delegation identifier. A failed round stops
  the sequence; later specialists are not run after an uncertain or failed result.
- Tests: WS6 planner/coordinator, capability-awareness, and continuation suite passed (22 tests), plus
  TypeScript and diff checks. This slice is an execution/evidence coordinator, not a live process
  launcher; production spawning, durable round persistence, Telegram continuation, and promotion remain
  disabled and must not be reported as available.

### WS7 first slice — adviser-only consultation contract — 2026-12-16

- Added `server/governedExternalConsultation.ts`, which creates an immutable owner/task-bound contract
  with a fixed `L0_READ` permission and explicit `mayExecute`, `mayApprove`, `mayPromote`, and
  `externalSideEffects` false flags. Results are accepted only when the consultant, owner/task binding,
  and immutable goal digest match; bounded limitations, sources, and an evidence digest are returned.
- Added capability-inventory reporting that distinguishes this contract/validator from an actual external
  provider or consultation loop. No network/provider call, execution, approval, promotion, or automatic
  external consultation is enabled by this slice.
- Tests: WS7 contract, capability-awareness, and WS6 security suites passed (21 tests), with TypeScript
  and diff checks. WS7 remains incomplete pending a separately governed provider adapter and durable
  adviser loop.

### WS6 third slice — governed OpenCode process composition — 2026-12-16

- Added `server/governedSpecialistRuntime.ts`, connecting eligible (`build`/`repair`) specialist plans
  to the existing `runGovernedOpenCodeProcess` boundary. The launch uses a dedicated workspace manifest,
  fixed non-interactive OpenCode command, owner/task/delegation binding, journal action, cancellation,
  output limits, sanitized evidence, and a bounded specialist summary. Inspect-only plans fail closed
  before process launch.
- Added an integration regression using the real runner composition and a controlled fake process boundary;
  it verifies a launched specialist returns a journal/evidence-bound report and that a researcher plan
  cannot launch through an executable workspace profile.
- Capability inventory now distinguishes process execution support for eligible profiles from the still
  unavailable durable multi-specialist workflow. The WS6 acceptance gate is **not passed**: two-role
  production delegation, durable specialist assignment/state persistence, restart reconciliation,
  correction/reassignment, Telegram continuation, and consolidation through the original owner task are
  still required. No claim of complete WS6 is made.

### Milestone F — live-test tool round-trip and artifact correction — 2026-12-16

- Root causes verified from the latest dashboard traces: OpenCode tool parts can carry nested
  `state.status`/`state.output` and `callID`, but the adapter previously inspected only shallow fields;
  dashboard self-assessment wording was not fully routed through deterministic capability inspection;
  dashboard file-generation classification treated any Telegram mention as wholly blocked and discarded
  the generated artifact identifier; generated-note paths did not verify storage read-back; and the
  alternate FreeLLMAPI profile generator lagged behind the primary plugin/permission profile.
- Corrections: bounded nested tool-call/result extraction now preserves call IDs, input/result keys,
  statuses, and verified-result state; task completion correlates results to the originating call and
  keeps unmatched or incomplete rounds resumable; capability routing covers runtime self-assessment and
  tool-testing language; local dashboard Markdown/file creation is allowed without silently authorizing
  Telegram delivery; generated files are read back and byte-verified, and dashboard responses return the
  verified file ID with an explicit no-delivery note; `ryze_generate_note` performs the same verification;
  and FreeLLMAPI-generated OpenCode config now has nine-tool parity and runtime-inspection instructions.
- Integrated regressions cover nested completed tool state/call-ID correlation, owner Telegram capability
  routing, runtime self-assessment wording, generated Markdown with Telegram mention, verified file IDs,
  live-note read-back, bridge boundaries, and lifecycle completion. Focused validation: 8 files / 47 tests.
- Full validation: Vitest 91 files / 441 tests, `npx tsc --noEmit -p .`, `npm run build:local`,
  `npm run worker:test` (23/23), and `git diff --check` all pass. This remains synthetic/integration
  evidence; it does not claim a real owner-side Windows two-round session or Telegram delivery from a
  dashboard-originated request.
- The preceding WS6 execution-wiring gate was intentionally superseded by the production orchestration
  acceptance recorded below; the earlier slice remains historical evidence of the staged implementation.

### WS6 production orchestration acceptance — 2026-12-16

- `server/twoSpecialistOwnerTask.ts` now runs one owner/task-bound parent workflow with a genuinely
  read-only `research` specialist followed by a separate workspace-limited `build` implementer. Each
  governed process receives a distinct delegation and execution identity while retaining the same owner,
  parent task, Telegram delivery binding, source snapshot, and allowlisted paths.
- Durable `ryze_specialist_assignments` records persist both child assignments and validated lifecycle
  transitions (`PLANNED` → `QUEUED` → `RUNNING` → `REVIEWING` → `ACCEPTED`/`BLOCKED`). Wake-loop
  reconciliation marks uncertain running/reviewing work `INTERRUPTED`; parent cancellation requests fan
  out to eligible children and governed abort signals are propagated where supplied.
- Researchers use a non-networked, execution-bounded, filesystem read-only workspace; mutation attempts
  are rejected by the materialized workspace permissions. Implementers are not accepted on exit code alone:
  the governed runner extracts bounded structured evidence, and acceptance requires changed files inside the
  delegated paths whose bytes/digests match the retained workspace plus at least one passed test report.
- Implementer correction/reassignment is capped at three rounds, generates a new delegation/execution
  identity, records the correction reason and round, and stops unchanged repeated failures rather than
  blindly retrying.
- Authenticated owner-private Telegram `/specialists run <goal> --path <relative file>` creates one parent
  task, executes both children through the governed OpenCode boundary, consolidates the two verified reports,
  and queues the final reply to the originating chat. Group, sub-admin, timer, and foreign-chat paths do not
  enter this owner-only workflow.
- Acceptance evidence: controlled fake OpenCode created a real changed file and passed-test report; the
  authenticated worker HTTP path persisted two accepted assignments with distinct execution identities under
  one parent and queued the consolidated same-chat delivery. Focused WS6 validation passed 6 files / 13 tests;
  full validation passed Vitest 96 files / 455 tests, TypeScript, `build:local`, Python worker tests 23/23,
  and `git diff --check`. This is synthetic sandbox/provider-boundary evidence, not an owner-side Windows
  installation claim.

### WS7 second slice — bounded actual provider consultation adapter — 2026-12-16

- Added `server/governedExternalConsultationProvider.ts`, which performs an actual bounded HTTPS POST only
  after the owner-bound immutable consultation contract allowlists the consultant. It enforces HTTPS,
  origin allowlisting, no URL credentials/query/fragment, bounded timeout and response bytes, in-memory
  bearer use, sanitized failure messages, and a fixed read-only request shape carrying the contract goal
  digest and `L0_READ` permission.
- Provider answers, limitations, and sources are passed through `validateConsultantResult`; owner/task/
  consultant/goal-digest mismatch or malformed provenance fails closed. The adapter has no execute, approve,
  promote, workspace, or external-side-effect authority.
- Evidence: 2 provider-boundary files / 5 tests passed with synthetic fetch responses, including successful
  contract-bound output and HTTPS/origin/timeout-shape/response-validation failures. This is an actual
  network-call adapter seam, not yet a durable adviser loop or owner-facing Telegram consultation command;
  WS7 remains incomplete.

## 5. Test evidence commands

```bash
pnpm install --frozen-lockfile
pnpm test            # vitest run
pnpm check           # tsc --noEmit
pnpm build:local
pnpm worker:test     # python worker tests
```

## 6. Known failures / accepted limitations

- No Windows 10 client acceptance performed by the AI. Only owner-reported results are accepted as such.
- Interactive browser/desktop control, external account integrations, and external AI consultation are not
  implemented; they are reported honestly as such. WS6 specialist orchestration is implemented and accepted
  against the synthetic governed boundary, but no owner-side Windows installation run has been performed by
  the AI.
- Timer/watchdog behaviour validated only by owner-reported disposable Windows runs.

## 7. Owner-side actions (collect at final delivery)

1. Install the new Windows release (see final delivery report).
2. Restart Ryze so `Start-Ryze.cmd` regenerates `opencode.json` with `ryze_inspect_capabilities`.
3. Ask Telegram: "Are you aware what you can do? Is there any upgrade? Since last you online?"
4. Restart Ryze, ask "What changed since your last session?" to verify change tracking.

## 8. Final delivery state (superseded; retained as historical baseline)

| Item | Value |
|---|---|
| Branch / remote head | Historical baseline: `ae1a669f5a8628cf4e20be3eaedb2cf035290640`; current verified head is recorded below |
| Commits added in takeover | Historical baseline plus subsequent corrective, WS6 and WS7 contract milestones |
| Windows installer run for `ae1a669` | GitHub Actions run 49587136934 — success |
| Installer SHA-256 | `51E054BB9F5A8B1571A4258FC78496BB767F334384310583C628AA3AA02F6FA7` (10 192 701 bytes) |
| Source package SHA-256 | `10C8FF92B9F2C5CADC118CFB1D4890CEC384C41A499D9DA6AE9CA251F0BCCB81` (8 752 234 bytes), contains `ryze-source-revision.txt` = `ae1a669f5a8628cf4e20be3eaedb2cf035290640` |
| Automated evidence | vitest 90 files / 437 tests pass; `tsc --noEmit` pass; `build:local` pass; worker tests 23 pass |
| Stage 3 disposition | **STAGE 3 INCOMPLETE** — WS6 has an eligible governed OpenCode process-composition slice, but durable multi-specialist assignments, two-role production acceptance, restart recovery, correction/reassignment, Telegram consolidation and parent-task verification remain incomplete. WS7 has only an adviser-only contract/validator. WS4 interactive browser/desktop, WS5 broader account integrations, and WS2 executable skill lifecycle remain incomplete; live Windows acceptance is owner-only |
| Next implementation work | Complete WS6 durable specialist persistence/recovery/Telegram acceptance; then implement WS7 permitted provider interaction, WS4 interactive browser session with owner approval, WS5 account integrations, and WS2 executable skill staging |

### Current verified continuation state — 2026-12-16

| Item | Value |
|---|---|
| Branch / remote head | `ryzegpt` / `85ab2be75984a302c02b18c5d8a53bf1e9aaaf93` (local and origin match) |
| Current WS6 evidence | Real governed OpenCode process composition for eligible build/repair plans; journal, workspace, cancellation, limits, sanitization, and evidence binding tested |
| Current WS6 gate | **NOT PASSED** — no durable specialist assignment table/state machine, two-role owner Telegram acceptance, restart/uncertain duplicate prevention, correction/reassignment loop, or parent consolidation path has been demonstrated |
| Current WS7 evidence | Immutable adviser-only consultation contract and provenance validator; no provider call or durable consultation loop |
| Current automated validation | Vitest 93 files / 448 tests; TypeScript; local build; worker tests 23/23; diff check passed at `85ab2be` |

### WS6 fourth slice — durable specialist assignment state — 2026-12-16

- Added SQLite migration `0026_specialist_assignments` and the `ryzeSpecialistAssignments` model. Each
  assignment persists owner/task/channel binding, delegation and execution identities, workspace and
  manifest/source hashes, profile/capabilities, round/budget, lifecycle state, cancellation request,
  evidence/result/failure fields, next action, dispatch identity, and timestamps.
- Added `server/specialistAssignments.ts` with explicit fail-closed lifecycle transitions, owner-scoped
  creation and updates, idempotent cancellation requests, evidence digests, and restart reconciliation
  that marks running/reviewing children `INTERRUPTED` and prohibits blind relaunch.
- The governed specialist runtime now creates and advances a durable assignment through `PLANNED` →
  `QUEUED` → `RUNNING` → `REVIEWING` → `ACCEPTED` or `BLOCKED`, while retaining the existing governed
  OpenCode journal/evidence boundary. The wake loop invokes assignment reconciliation for every owner.
- Evidence: durable assignment, migration compatibility, runtime composition, cancellation, and wake-loop
  tests pass; full validation is Vitest 94 files / 450 tests, TypeScript, local build, worker tests 23/23,
  and diff checks. WS6 remains incomplete: two-role researcher/implementer Telegram acceptance,
  parent consolidation, correction/reassignment, and complete uncertain-process reconciliation are not
  yet demonstrated.

### WS6 network-boundary remediation — 2026-12-16

- `server/governedResearchNetworkBoundary.ts` now defines an explicit research network-boundary contract. The production researcher launch fails closed before process creation when no independently verified OS boundary or narrowly scoped broker is provisioned. `RYZE_NETWORK_POLICY=deny` is no longer treated as enforcement; it remains metadata only.
- The current Windows per-user/no-elevation target does not have a provisioned AppContainer launcher, Windows Filtering Platform policy, or broker with verified provider allowlisting and descendant coverage. Windows Firewall configuration is not modified by Ryze. The exact current status is `blocked`, mechanism `no-provisioned-windows-os-network-boundary`, provider egress `broker-required`, child-process coverage `not-verified`.
- Filesystem ACL enforcement remains separate: `server/governedOpenCodeWorkspace.ts` reports filesystem-only protection, and the Windows ACL test creates a real `.env` file before applying ACLs, then verifies modification denial and safe cleanup. It does not imply network isolation.
- Synthetic fake-OpenCode tests may opt into `RYZE_ALLOW_UNENFORCED_RESEARCH_FOR_TESTS=true` only inside a Vitest runtime. Their evidence is explicitly labeled `testOnly`, `test-only-fake-process-boundary`, and `childProcessCoverage=not-verified`; this is not production network acceptance.
- Added `server/governedResearchNetworkBoundary.windows.test.ts` and a separate Windows workflow step. It verifies fail-closed behavior before researcher launch on the hosted Windows runner. It does not claim prohibited TCP/UDP/DNS/HTTP operations were executed inside a restricted process because no genuine OS boundary is provisioned.
- Expanded `server/twoSpecialistOwnerTask.test.ts` with researcher failure blocking and cancellation-before-implementer-launch cases. Existing correction/reassignment and restart/cancellation assignment tests remain preserved.
- Validation after this change: focused network/workspace/runtime/Telegram suite 11 tests passed; owner-task suite 4 tests passed; TypeScript check passed. Full Vitest, local build, worker suite, and Windows workflow must be rerun after commit.
- Research basis: Microsoft documents that AppContainer denies network access without the network capability and requires a restricted-token launch ([Launch an AppContainer](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer)); `CreateAppContainerProfile` can return `E_ACCESSDENIED` ([CreateAppContainerProfile](https://learn.microsoft.com/en-us/windows/win32/api/userenv/nf-userenv-createappcontainerprofile)); Windows Firewall policy configuration is administrative and application rules require preconfigured policy for non-administrative users ([netsh advfirewall](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/netsh-advfirewall), [Firewall rules](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/rules)).
- WS6 gate remains **OPEN**. Genuine OS-level network enforcement, descendant network-bypass acceptance, provider-specific allowed egress, and one complete production-composed integrated failure/restart/cancellation acceptance remain outstanding. No full-WS6 claim is made.

### Final verification identity after network-boundary correction — 2026-12-16

The final pushed head is `6f327cc813c3a7d9ebdfc3090ac56a1055d60714`, matching local `HEAD` and `origin/ryzegpt` at the time of artifact creation. Windows specialist security workflow `49683637164` passed ACL acceptance, separate fail-closed network-boundary acceptance, and TypeScript validation. Windows installer workflow `49683637008` passed and built from this exact revision. Final sandbox validation passed Vitest 99 files / 465 tests with 2 conditional skips, TypeScript, local production build, Python worker tests 23/23, and `git diff --check`.

The final installer manifest records revision `6f327cc813c3a7d9ebdfc3090ac56a1055d60714`. Installer SHA-256 is `dd3d42df9163c8843b13b4769b21fbb09b9bce24d800410b67ee6bb36ca020d0`; source ZIP SHA-256 is `9af761ca20ce56977ccb0ae60370639d5b11335630bb4b9d36876cb997d9b581`. These artifacts establish provenance only; they do not close the outstanding genuine OS network-enforcement gate.

### WS6 final network-investigation continuation — 2026-12-16

- Corrected `applyResearchSecurityBoundary()` so Windows grants read/execute to normal source files, denies write/delete across the researcher workspace, and applies an explicit deny-read ACL to an existing `.env` protected file. The Windows test now verifies normal source read access, protected-file read/write denial, write/delete denial, effective `icacls` output containing the deny-read ACE, and cleanup.
- Extended `server/twoSpecialistTelegramAcceptance.test.ts` through the authenticated private Telegram composition. With the production test seam disabled, the researcher fails at the missing OS network boundary; the parent becomes `BLOCKED`, only the researcher assignment is persisted as `BLOCKED`, no implementer assignment launches, and the owner reply is queued. The happy-path test also reconciles restart state and confirms accepted evidence is not relaunched.
- Post-change focused validation: 4 files / 13 tests passed and TypeScript passed. Windows ACL/effective-ACL validation and the separate fail-closed network-boundary acceptance must be rerun on the next pushed commit. WS6 remains open because no real Windows 10 Home OS network boundary or provider-specific broker has been installed and exercised.

### Final continuation verification — 2026-12-16

- Final pushed application-code head is `69c3131a94ba7933c7c15bdc8dc6b42799fe4f9a`, matching `origin/ryzegpt`. Unrelated WS7 files remain unstaged and were not included in the WS6 commits.
- Local final validation passed: Vitest 99 files / 466 tests passed with 2 Windows-only tests skipped on Linux; TypeScript passed; standalone production build passed; Python worker suite passed 23/23; `git diff --check` passed.
- Authenticated Telegram recovery acceptance remains passed in the final suite: researcher boundary unavailable causes a blocked parent, no implementer launch, safe owner rejection, cancellation/reconciliation protections, and accepted evidence retention.
- Windows installer workflow `49687015859` passed for the exact final head. Manifest revision is `69c3131a94ba7933c7c15bdc8dc6b42799fe4f9a`; installer SHA-256 is `cfc0dbbcdc32358ecde78d174fc4d82d043ed31e084dac9c711c3431d62b6ac7`; source ZIP SHA-256 is `d35be5d9220f93a2e0051b25708a6348afcf538ec67a5608ffa35e86ac1f82b7`; update-enabled ZIP SHA-256 is `9cc5b78cef3f1f4b05af5c028bb44c9e096f910a0dda31f9c2224e49597a2ee6`.
- Windows specialist-security workflow `49687015848` was run against the exact final head but failed in the ACL acceptance before the network and TypeScript steps. Earlier runs showed ordinary source read denied after the ACL operation; the final explicit per-file grant attempt was rejected by `icacls` on the hosted Windows runner. This is recorded as an unresolved ACL acceptance discrepancy, not a pass.
- Production researcher execution remains fail-closed. No genuine Windows 10 Home OS network boundary, descendant network-bypass acceptance, or provider-specific broker has been installed and exercised. WS6 gate remains **OPEN** and no full-WS6 claim is made.

### WS6 ACL diagnosis and Windows acceptance — 2026-12-16

- Diagnostic commit `f54a94506a2faeed10ae76a071aa76514f101bf8` captured every `icacls.exe` invocation with sanitized path, exact arguments, exit code, stdout, stderr, and effective ACL snapshots before and after each phase.
- The root cause of the earlier failure was ordering. The recursive command applied a deny ACE to the workspace root before traversing its children. `icacls /T /C` returned exit code 0 while reporting `Failed processing 1 files` and `Access is denied` for the child wildcard. The subsequent per-file command then could not traverse the denied root.
- Commit `2c152fda73917fe20ae8926f44688e1fa1e93d29` corrected the ordering, and commit `7c62db9ab63e49d029f2790ec1fdf864477221df` replaced generic `W,D` with explicit mutation rights (`WD,AD,WA,WEA,DC,DE`). The final Windows acceptance passed with effective source-file read grant, mutation denial, protected `.env` read denial, file-creation denial, deletion denial, and cleanup.
- Windows specialist-security workflow `49692264727` passed all steps: ACL acceptance, separate fail-closed network-boundary acceptance, and TypeScript validation. Windows installer workflow `49692264762` passed for the exact application commit.
- The ACL is filesystem protection only. It is not a process sandbox against a process running as the same user. Microsoft documents that every process for a user receives that user's primary access token, and the owner or an administrative process can alter discretionary ACLs. Researcher execution therefore remains gated by the separate OS network-boundary contract.
- Microsoft documents AppContainer as the mechanism that combines filesystem, network, credential, and process isolation. The Win32 launch requires a restricted AppContainer token through `STARTUPINFOEX` security capabilities. The current Ryze per-user installation has no implemented AppContainer launcher or provider broker.
- Microsoft Job Objects can associate descendants and terminate all processes in the job. Breakaway controls must be configured explicitly, and a native launcher or equivalent implementation is still required. The current Node runner still uses direct `child.kill()` and has not passed a Windows Job Object process-tree acceptance. This remains an open WS6 criterion.
- WS6 remains **OPEN**. The researcher network path is still production fail-closed. The Windows ACL and fail-closed network checks now pass, but genuine provider-allowlisted network execution, AppContainer/restricted-token containment, process-tree Job Object verification, and live owner-side Windows acceptance remain outstanding.

Sources: [Microsoft AppContainer isolation](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation), [Launch an AppContainer](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer), [CreateAppContainerProfile](https://learn.microsoft.com/en-us/windows/win32/api/userenv/nf-userenv-createappcontainerprofile), [Microsoft icacls](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/icacls), [Microsoft access tokens](https://learn.microsoft.com/en-us/windows/win32/secauthz/access-tokens), [Microsoft Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects), and [Microsoft Windows Firewall rules](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/rules).

### WS7 third slice — bounded adviser-loop coordinator — 2026-12-16

- Added `server/governedExternalConsultationLoop.ts`, a bounded maximum-three-round coordinator over the immutable owner/task consultation contract. It persists planned/submitted/result/decision state through an injected store, carries only prior evidence digests between rounds, rejects foreign provenance, supports cancellation/interruption, and stops without changing the owner goal when the budget is exhausted.
- Independent Ryze verification is required before acceptance. Accepted and rejected results can be passed to the canonical Stage 2 memory provider through an explicit recorder hook; the coordinator itself has no execution, approval, promotion, or external-side-effect authority.
- Added four focused tests covering three-round bounded rejection, independent acceptance and evidence recording, interruption, and foreign-provenance failure. Capability inventory now reports the tested coordinator separately from the still-unconfigured provider, durable application store, and Telegram command.
- Validation after this slice: focused WS7 loop suite 4/4 passed, TypeScript check passed, and `git diff --check` passed. WS7 remains incomplete until the coordinator is wired to durable SQLite state, a configured permitted provider, independent source/test verification, and owner-private Telegram interaction.

### WS7 integrity and durable-state correction — 2026-12-16

- Corrected `server/governedExternalConsultation.ts` and the loop to use an independent deep-frozen contract snapshot, a canonical contract digest, and a canonical evidence digest covering consultant identity, owner/task binding, goal digest, answer, limitations, sources, permissions, and authority flags. Provider-supplied arbitrary evidence digests are rejected.
- Corrected cancellation checkpoints before submission, after provider completion, before and after independent verification, and around Stage 2 memory recording. A late provider response cannot become accepted after cancellation. Provider failures after submission are recorded as `uncertain` so restart reconciliation does not blindly replay them.
- Corrected the HTTPS adapter so caller cancellation and timeout cover response-body consumption and bounded body reads are enforced while streaming where a response stream is available.
- Added SQLite migration `0027_governed_external_consultations`, compatibility bootstrap, `SQLiteConsultationStore`, owner/task binding, duplicate prevention, atomic lifecycle transitions, digest-verified retrieval, and restart reconciliation to `INTERRUPTED` without automatic replay. Durable-store tests cover duplicate execution, tamper rejection, terminal transitions, and restart handling.
- Focused validation after this correction: 4 files / 11 tests passed, TypeScript passed, and `git diff --check` passed. The store factory is available to application code, but owner-private Telegram commands, provider configuration, and a genuine independent repository/test verifier remain to be integrated; WS7 is not complete.

### WS7 owner-private Telegram control slice — 2026-12-16

- Added strict owner-private `/consult` parsing and worker routing for `start`, `status`, and `cancel`. Group, sub-admin, timer, and unauthenticated paths do not enter this command branch because it is placed after existing sender authorization and private-chat checks.
- `status` and `cancel` use the durable SQLite consultation record. Cancellation records `INTERRUPTED` and explicitly prevents uncertain provider replay. `start` is fail-closed until an approved provider configuration and independent verifier are present; it does not create a misleading running task or expose credentials.
- Added parser and authenticated durable status/cancellation tests. Focused validation: 4 files / 10 tests passed and TypeScript passed. WS7 still requires a configured permitted provider, real independent verification, and durable start/resume execution wiring.

### WS7 durable integrity and idempotency correction — 2026-12-16

- Added migration `0028_external_consultation_idempotency` and a stable owner-scoped start-request idempotency key. Duplicate consultation IDs or repeated start deliveries now fail closed without preventing intentional consultations that use a different key.
- Hardened `SQLiteConsultationStore` retrieval and updates: every stored contract digest, owner/task binding, parent-task ownership, round order and budget, round evidence digest, accepted-evidence reference, and terminal-state invariant is checked before state is used. Updates are conditional on the prior status inside a SQLite transaction to prevent competing workers from silently overwriting one another.
- Existing `running`/`uncertain` records cannot be reset to `running`; restart reconciliation remains interruption-only and does not replay a submitted provider request.
- Focused validation after this correction: 4 files / 10 tests passed, TypeScript passed, and `git diff --check` passed. Durable start dispatch, configured provider execution, and genuine independent verification remain open.

### WS7 durable start/dispatch and independent verification slice — 2026-12-16

- Added `server/governedExternalConsultationRuntime.ts`. An owner-private start now requires an exact configured HTTPS endpoint/origin, in-memory bearer token, bounded timeout, and consultant id; it creates the owner/task-bound immutable contract and SQLite record before scheduling the provider call. A stable Telegram worker/chat/message idempotency key is checked before parent-task creation, so duplicate deliveries do not create orphan tasks or provider submissions.
- The dispatcher uses the existing bounded provider adapter and consultation loop, keeps active abort controllers for owner cancellation, records accepted adviser evidence through canonical Stage 2 `addMemory`, updates the parent task only from the verified terminal result, and queues the final bounded result to the originating same-chat Telegram target. Provider failures after submission remain `uncertain`; restart reconciliation interrupts them and does not replay them.
- The independent verifier rejects missing limitations, non-HTTPS sources, and answers without explicit evidence/verification language plus uncertainty disclosure. It has no provider, execution, approval, promotion, or credential-reading authority. Capability inventory now reports configured/authorized consultation only when the complete runtime profile is present; otherwise it reports `needs_setup` with the exact missing configuration class.
- Focused validation: 5 files / 22 tests passed and TypeScript passed. Full validation then passed: Vitest 101 files / 471 tests with 2 Windows-only files and 2 tests skipped on Linux; `pnpm check`; `pnpm build:local`; Python worker tests 23/23; and `git diff --check`. The build emitted only the existing chunk-size warnings. The migration/bootstrap path was exercised by the full SQLite-backed suite; pushed-commit identity remains to be recorded after commit.

### WS7 structured evidence and independent-verifier correction — 2026-12-16

- Extended immutable consultant results with bounded `claims`, `disagreements`, and typed `evidence` records (`claim`, `test`, `source`, or `ci`), and included all fields in the canonical evidence digest and durable-store validation. The HTTPS adapter now rejects malformed evidence and passes the structured fields through without exposing credentials.
- Replaced the verifier's prose-keyword heuristic with deterministic acceptance requirements: non-empty claims, limitations, explicit disagreement/none-found disclosure, HTTPS sources, and structured claim/source plus test or CI evidence. Unsupported prose is rejected; accepted results and their structured provenance are recorded in canonical Stage 2 memory and same-chat delivery.
- Added provider normalization and verifier regressions. Focused validation: 6 files / 15 tests passed and TypeScript passed. Full validation passed: Vitest 102 files / 473 tests with 2 Windows-only files and 2 tests skipped on Linux; `pnpm check`; `pnpm build:local`; Python worker tests 23/23; and `git diff --check`. The standalone build retained only the existing chunk-size warnings.

### WS2 executable-skill staging boundary — 2026-12-16

- Added `server/governedExecutableSkillStaging.ts` as an explicit discovery/evaluation boundary for executable catalog skills. It validates owner/skill/source scope, content hash, bounded paths and dependencies, and rejects any permission request above `L0_READ` before evaluation.
- Without an independently verified AppContainer, broker, or equivalent descendant-enforced OS sandbox, staging returns `blocked` and never evaluates or activates code. With an injected verified sandbox, evaluation returns bounded evidence but still returns `activation: disabled`; owner approval and a separate governed activation adapter are not silently granted.
- Capability inventory now reports executable skill installation as `unavailable`, while declarative L0_READ guidance remains the only activatable skill mode. Focused WS2/capability validation: 4 files / 28 tests passed and TypeScript passed. Full validation passed: Vitest 103 files / 476 tests with 2 Windows-only files and 2 tests skipped on Linux; `pnpm check`; `pnpm build:local`; Python worker tests 23/23; and `git diff --check`. This is a fail-closed contract and synthetic boundary test, not production executable-skill acceptance.

### WS7 capability inventory decomposition — 2026-12-16

- Split the aggregate consultation capability into separate inventory entries for the immutable contract, HTTPS provider adapter, durable SQLite store, owner-private Telegram controls, independent structured verifier, dispatch path, and provider configuration. Each entry now reports its own `tested`, `configured`, `enabled`, `connected`, `healthy`, or `needs_setup` evidence instead of implying that a tested contract means live provider availability.
- Focused validation: 3 files / 20 tests passed and TypeScript passed. Latest-head full validation also passed: Vitest 103 files / 476 tests with 2 Windows-only files and 2 tests skipped on Linux; `pnpm check`; `pnpm build:local`; Python worker tests 23/23; and `git diff --check`. The exact provider profile remains unset in this sandbox, so provider configuration and dispatch continue to report `needs_setup`; Stage 3 remains incomplete.


## Windows owner-testing package — revision `d531f3aaa8537c8d18a241a9c4b7244c57785445`

- Remote/local source identity was verified on branch `ryzegpt`; both successful workflows were built from the exact target head. Installer workflow `49718490551` and Windows specialist-security workflow `49718490483` both completed with conclusion `success` and `headSha` `d531f3aaa8537c8d18a241a9c4b7244c57785445`.
- The GitHub Actions source artifact was reused without rebuilding. Its SHA-256 is `98941BFF6423038A92F2E456B0A531B26C43BCD2FE3389154DF588E40A87FBC6` and its size is 8,824,102 bytes.
- The direct update package is `RyzeFramework-Windows-x64-UpdatePackage-d531f3a.zip`. It contains 592 files, places `Update-Ryze.cmd` at the extracted root, removes only the source artifact's outer `RyzeFramework/` directory, and contains no nested archive. Package SHA-256: `5C53035BE0B245758FDFBCB2691439FA473BD405F149B66CF9993409311BAF54`; size: 8,800,449 bytes.
- The package revision marker is exactly `d531f3aaa8537c8d18a241a9c4b7244c57785445`. Required updater files, lockfiles, `ensure-opencode-config.mjs`, `vendor/freellmapi/runtime-manifest.json`, and the critical deployment manifest are present.
- Independent critical-manifest validation passed. `scripts/windows/Apply-RyzeRestore.ps1` matched `099FD1C22CD3C79EED080091D0E9CD3C59B2AE3EEF0B0993400066A5D94949AF`; `scripts/windows/validate-restore-db.mjs` matched `9970E340C722E8A097C4B991F3578E73DBE15A2BACD4964727266FCDA90D0155`.
- The separately delivered first-time installer artifact is `RyzeFramework-Windows-x64-Phase0.exe`, SHA-256 `450F08AA106E092A85B3BE0955DB212C8609FEF3C24BA78037E32997957DC96C`, size 10,229,185 bytes. It is **not for upgrading the existing installation**.
- Owner guide and evidence files were prepared: `LIVE-TEST-GUIDE.md`, `RyzeFramework-Windows-x64-UpdatePackage-d531f3a-SHA256.txt`, and `RyzeFramework-Windows-x64-UpdatePackage-d531f3a-file-listing.txt`.
- The AI did not execute the updater on the HP laptop. Owner-only acceptance remains required: private backup, update, restart, revision check, Telegram connectivity, live smoke tests, log collection, and restore if needed. Stage 3 remains incomplete. The guide records the expected fail-closed outcomes for consultation without setup, researcher execution without a genuine Windows OS network boundary, executable skill activation without a sandbox, and incomplete interactive browser/account integrations.

### Live-test failure investigation and targeted repair — 2026-12-16

Owner-side logs, OpenCode logs, Telegram acknowledgements, execution records, and the owner SQLite database for the reported 15:52–15:56 Malaysia-time test window were not present in the sandbox. The exact per-message live reconstruction remains unavailable and is recorded as unknown rather than inferred from model text.

Source diagnosis confirmed that `server/openCode.ts` polled `/message` with `type=assistant`. OpenCode can return tool calls and results as separate entries, so this filter could discard the structured result required by Ryze task verification. The adapter now polls a bounded unfiltered message list, normalizes standalone tool entries, retains call IDs, and only marks a result verified when a structured payload exists.

The generated Windows plugin previously substituted `opencode-live` when `context.sessionID` was absent. The bridge requires a real owner-bound session mapping, so that fallback could fail with an unbound or unavailable session. The plugin now fails closed when OpenCode does not provide a valid session ID and validates that a completed bridge response contains a result value before handing it back.

A governed `ryze_write_memory` tool is now registered in `server/openCodeLiveTools.ts`, exposed by `scripts/windows/ensure-opencode-config.mjs`, and included in the deny-all/explicit-allow permission profile. It uses `createReviewedMemory` and the active Stage 2 provider, returns duplicate/conflict decisions, reads the stored record back, and reports `canonical-stage2-sqlite`. It does not expose arbitrary database or filesystem mutation.

Telegram text delivery now completes its bound task only after the worker acknowledgement passes destination and content-hash checks. Delivery failures retain sanitized task, chat, source-message, and reply-key correlation fields in the Telegram log. Existing duplicate and restart fail-closed behavior is preserved.

Focused source and integration validation passed: OpenCode adapter, live registry, tool integration, capability parity, and generated Windows-plugin tests passed. The full Vitest suite passed 103 files / 478 tests, with 2 platform-specific Windows tests skipped. TypeScript, local build, Python worker tests (23 tests), and `git diff --check` passed. The owner-side Windows OpenCode plugin loading and real SQLite memory persistence through the live bridge remain owner acceptance requirements.

Security status is unchanged. Arbitrary filesystem access, unrestricted shell/Node execution, researcher network execution without a genuine Windows OS boundary, executable skill activation without independently verified containment, and interactive browser/desktop/account control remain blocked or unimplemented.

FreeLLMAPI/OpenCode errors remain sanitized and fail the task or leave it resumable. No gateway key, provider response body, or owner credential is included in logs or this ledger. The sandbox has no owner-side error trace from which to identify the exact provider status, model, quota, or timeout event.

Current source revision is the post-repair working tree on `ryzegpt`; commit, remote CI workflow results, and any replacement Windows package must be recorded after the changes are committed and pushed. The AI has not executed the updater or claimed live Windows acceptance.

### Release evidence for repair revision `81a1e207f93401bd62677b5f60fc7c8b0cb38307`

The targeted repair was committed as `81a1e207f93401bd62677b5f60fc7c8b0cb38307` and pushed normally to `origin/ryzegpt`. The remote branch was reconciled immediately before commit and matched the local base; no force-push or history rewrite was used.

The full local validation for this revision passed: Vitest 103 files / 478 tests with 2 platform-specific Windows tests skipped; TypeScript check; standalone local build; Python worker tests 23 / 23; and `git diff --check`. The audited Windows source-update package was built from this exact revision with 592 files and no package-audit failures. It is `RyzeFramework-Windows-x64-UpdatePackage-81a1e20.zip`, SHA-256 `43392edf2bbbef5df3c5492c0c946e5c7718606e3a08d3d9f963bf42dfd1997e`, size 8,827,653 bytes. The companion SHA-256 and file-listing artifacts were generated. The updater was not executed.

Windows CI passed for this exact repair revision. Installer workflow runs [49750476759](https://github.com/mohdnurkhairulnizam/RyzeFramework/actions/runs/49750476759) and [49750466359](https://github.com/mohdnurkhairulnizam/RyzeFramework/actions/runs/49750466359) concluded `success`. Specialist-security workflow runs [49750482299](https://github.com/mohdnurkhairulnizam/RyzeFramework/actions/runs/49750482299) and [49750466335](https://github.com/mohdnurkhairulnizam/RyzeFramework/actions/runs/49750466335) concluded `success`. These are repository-runner acceptance results, not evidence that the owner’s laptop was updated or that Telegram/provider live behavior passed.

The replacement owner guide is `LIVE-TEST-GUIDE-81a1e20.md`. It requires a restart of Ryze and OpenCode after update, checks structured tool-result evidence and real session binding, tests canonical SQLite memory write/read-back across separate tasks and duplicate prevention, and keeps researcher, executable-skill, browser/desktop, account, and consultation boundaries explicit. Owner-side live acceptance remains pending. The existing owner logs and database for the 15:52–15:56 Malaysia-time incident remain unavailable, so no exact reconstruction of those executions is claimed.

## Final continuation slice — WS4/WS5 integration and OpenCode Telegram preamble repair — 2026-12-16

- Final pushed application head for this slice: `e76fcb992777330d615108851606c662c871e267`; the current branch head is documentation commit `38145cd`; local `HEAD`, `origin/ryzegpt`, and `origin/ci/ws6` match after normal pushes.
- WS4 wiring completed: governed browser tools are registered in the live OpenCode registry, generated Windows plugin, and explicit permission list; browser runtime initialization and startup reconciliation run in local mode; Telegram `/browser` handling remains owner-private; capability inventory uses the runtime browser contribution. Desktop OS automation remains unavailable and browser owner-origin configuration is required.
- WS5 merged from `ws/ws5` commit `b43cc08e0c273dc706cee65662ad2706093a9fb9` through merge commit `061b460`, then integrated on the final head. Account tools are registered in OpenCode and the generated Windows plugin; account capabilities replace the prior placeholder inventory entries. Telegram `/account` handling is wired for status, pending, request, approve, deny, revoke, and connect-help. `accountActionApproval.ts` binds owner approvals to the exact prepared action/approval id and consumes them once; no raw credential is accepted by Telegram or agent tools.
- OpenCode defect repaired: when an assistant turn contains user-visible preamble text and ends with `finish: "tool-calls"`, polling now continues instead of returning that preamble. This directly addresses the observed Telegram reply `Ryze: Let me check what I actually have access to.` and the dashboard task state `OpenCode returned an incomplete response`. Regression coverage proves the first intermediate turn is skipped and the subsequent final answer is returned.
- Final local validation: Vitest `122` files passed / `5` skipped; `659` tests passed / `14` skipped; focused OpenCode/capability suite `32/32`; focused WS5/WS4/WS6 suite `78/78`; TypeScript passed; diff check passed.
- Exact Windows update package: `release/e76fcb9/RyzeFramework-Windows-x64-UpdatePackage-e76fcb9.zip`, 660 files, SHA-256 `360c1de45474e5492da6868a003ea08bcc47e9f4a0d89362aa285a664df0b386`. The package audit passed with critical restore manifest matches and exact `ryze-source-revision.txt` marker. Owner update execution remains pending.
- Final exact-head GitHub Actions runs triggered by the final push: installer `49806700586`; specialist security `49806700914`. They completed successfully: application-code runs `49806700586` (installer) and `49806700914` (specialist security), followed by documentation-head runs `49806965457` (installer) and `49806965216` (specialist security). These hosted-runner results do not replace owner physical-device acceptance.
- Honest disposition remains **STAGE 3 INCOMPLETE**: WS6 genuine Windows network/process containment and owner acceptance remain open; WS2 executable activation remains fail-closed without independent containment; WS7 live provider configuration/acceptance remains pending; owner physical-device update and Telegram smoke testing remain pending. See `docs/stage-3-final-report-e76fcb9.md` and `docs/LIVE-TEST-GUIDE-e76fcb9.md`.


### Autonomous handoff and TASK 002 routing correction — 2026-12-17

- Latest pushed application revision: `37ae30ccb1ca139b656bc07dd6f61ec6bf838b7f` on `ryzegpt`.
- The bounded smoke-test action now accepts the actual prompt format where the `%TEMP%` directory and filename are specified on separate lines. It deterministically routes to `create_temp_text_file`, bypasses latest-file fixture loading and OpenCode interception, restricts writes to the host temporary root, verifies exact bytes by read-back, persists the exact artifact, and uses same-chat `send_file` acknowledgement evidence.
- Local exact-contract smoke test passed: classification `create_temp_text_file`; filename `ryze-live-test-002.txt`; 124 bytes; SHA-256 `4256dbaf757daebe78257f98347c8a9ed316e9d52c4db5168f8cacb91634665a`.
- The local sandbox cannot perform the real Windows/Telegram acceptance because no authorized Windows worker is available. Telegram delivery remains **NOT RUN / owner-side acceptance pending**. No live success is claimed.
- Latest update package: `RyzeFramework-Windows-x64-UpdatePackage-37ae30c.zip`, 665 files, SHA-256 `729415fac0f938c618d53b6fb80b932762888ad9dbfe6d83723e41fbc9058add`; package audit passed with no failures and critical restore hashes matched.
- A complete autonomous next-agent handoff prompt is delivered as `RyzeFramework-Stage3-Next-Manus-Handoff-Prompt.md`. The next Manus AI must clone `origin/ryzegpt`, continue without routine confirmation stops, fix/verify TASK 002, continue all solvable Stage 3 work, commit/push, rebuild the package, and preserve the honest `STAGE 3 INCOMPLETE` disposition until owner/platform/provider gates actually pass.

### TASK 002 exact-contract repair — 2026-12-17

- Application revision: `8fbe4ed3bedb13a723c8a1d98117f2e58129e2d6` on `ryzegpt` (pushed normally; remote head was `2277179` before this commit, matching the prior handoff).
- Root cause: the previous correction (`37ae30c`) parsed only ```` ```text ```` fenced bodies and a few filename forms. The exact live prompt has an unfenced indented block after “The file must contain exactly the following text:”, CRLF line endings, and the directory and filename on separate lines, so it parsed to `null` and `determineDemoAction` fell through to `generate_note` (or `safe_analysis`).
- Correction: new `server/tempTextFileContract.ts` deterministically parses only the bounded contract (combined or separated `%TEMP%` target, safe child directory, safe `.txt` filename, fenced or indented exact body), rejects traversal, absolute/UNC/multi-level paths, separators, shell metacharacters, non-`.txt` names, control bytes, and oversize bodies, and creates only inside `os.tmpdir()` with exclusive create. Identical existing files are reused; a different existing file is never overwritten (`existing_file_conflict`). Exact bytes and SHA-256 are verified by read-back and again after storage.
- Persistence: `ryze_files.contentHash` (migration `0029_file_content_hash`, plus idempotent bootstrap guard) stores the verified hash with the exact filename, MIME type, byte size, task, owner, and Telegram origin. `server/routers/ryze.ts` records separate `fileCreation` and `telegramDelivery` evidence and milestones: Telegram origin → `CONTINUING` until acknowledged; dashboard origin → `ACTION_COMPLETED` with Telegram explicitly not attempted and a next action; failure → `BLOCKED` with an accurate summary and next action. No persistent memory, skill, or configuration writes occur for this bounded action (the prompt forbids them).
- Delivery: the exact generated file is queued with an accurate caption. A suppressed queue (worker offline/paused) becomes `BLOCKED`, not a false delivery claim. `send_file` completion acknowledgements must match chat, sender, file ID, filename, byte size, MIME type, and content hash (stored bytes re-hashed); only then is the task `COMPLETED` with both evidence fields. Failed acknowledgements retain the verified file as `BLOCKED`. Redelivered Telegram messages never duplicate tasks, files, or commands. The Python worker now sends `senderId` and `originalName` in the acknowledgement; server and worker must be updated together.
- Tests: `server/tempTextFileSmokeTest.test.ts` (24) covers the exact prompt, separated directory/filename lines, wrong-file and fixture non-selection, exact bytes/hash, task binding, same-chat delivery, duplicate prevention, acknowledgement failure, no prompt-content execution, no-overwrite, paused worker, and dashboard no-delivery; `telegramFileTransfer.test.ts` acknowledgement tests extended with wrong-filename/wrong-sender cases; Python worker test added (24 total).
- Validation: Vitest 124 files passed / 5 skipped (liveOpenCodeAcceptance 8 tests need a real provider; four Windows-only files: sandboxBoundary 3, governedExecutableSkills 1, governedOpenCodeWorkspace 1, governedResearchNetworkBoundary 1), 689 tests passed / 14 skipped; `tsc --noEmit` passed; `build:local` passed; Python worker tests 24/24; `git diff --check` passed.
- Windows update package: `release/8fbe4ed/RyzeFramework-Windows-x64-UpdatePackage-8fbe4ed.zip`, 669 files, 9,137,050 bytes, SHA-256 `051ab1d85ed69f76059669f063906211e903ac284b16e5e10ab57d220bb27c14`, revision marker exactly `8fbe4ed3bedb13a723c8a1d98117f2e58129e2d6`, package audit with no failures, critical restore-file hashes matched. Sidecar SHA-256 and file-listing artifacts are in the same directory.
- Hosted Windows CI for `8fbe4ed`: installer workflow `49858748578` succeeded; specialist-security workflow `49858748620` succeeded (it did not yet run the TASK 002 regressions on Windows). Superseded by `5ade3f1` below; the `8fbe4ed` package was removed from the repository to avoid an outdated artifact.
- Owner guide: `docs/LIVE-TEST-GUIDE-5ade3f1.md` (supersedes the `8fbe4ed` guide). Live Windows/Telegram acceptance remains **owner-side pending**. Expected exact file: 125 bytes, SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa` (the `37ae30c` entry's 124-byte/`4256dbaf…` value came from the earlier parser that dropped the trailing newline and is superseded).
- Stage 3 disposition unchanged: **STAGE 3 INCOMPLETE** (WS6 genuine Windows containment/provider broker and owner acceptance, WS2 executable activation, WS7 live provider, WS4/WS5 owner configuration remain open).

### TASK 002 Windows-CI hardening and final package — 2026-12-17

- Final application revision: `5ade3f1b87d0b0fb033a24379b9a6ee01d80b03b` on `ryzegpt` (pushed normally; no force-push). History: `8fbe4ed` (repair) → `d4854a9` (guide, package, ledger, Windows CI step running the TASK 002 regressions and Python worker tests) → `821533e` (parser hardening) → `5ade3f1` (worker timer DB release) → this documentation commit.
- Windows CI findings that the Linux sandbox could not reveal, both fixed and covered by new regressions:
  1. Run `49859748596` (on `d4854a9`) failed `tempTextFileSmokeTest`: the hostile-content test's marker path is a drive-letter path (`C:\…`) on Windows hosts, and the whole-prompt drive/UNC rejection treated body text as a target. `parseTempTextFileRequest` now extracts the exact body first and runs every `%TEMP%`, drive, UNC, path-count and filename check only on the text outside the body span. The indented-body span also now ends at the first non-body line; previously it ran to the end of the prompt, so lines appended after the block were not target-checked (real gap, now covered by a test that rejects drive/UNC/traversal targets after the body and writes drive/UNC/`%TEMP%..\` text inside the body verbatim).
  2. Run `49860830414` (on `821533e`) passed the TASK 002 Vitest step but failed the Python worker tests with `WinError 32`: the local timer API (`worker/ryze_timer_runner.py`) opened `TimerStore` before validating `isGroup`/target, so rejected 400 requests leaked an open SQLite handle. The store is now opened only after validation (cancel payload structure is validated before opening); a new test asserts invalid schedule/list/cancel requests never construct the store.
- Hosted Windows CI for the final revision `5ade3f1`: installer workflow `49861491980` success; specialist-security workflow `49861492045` success on windows-2022 with steps: owner-correction regressions, TASK 002 bounded temp-text-file and Telegram delivery regressions (`tempTextFileSmokeTest`, `telegramFileTransfer`, `ryzeDemo`), Python worker tests (`unittest discover`, 25), AppContainer + Job Object sandbox boundary acceptance, Windows ACL acceptance, network-boundary acceptance, TypeScript validation. These are repository-runner results, not owner-laptop acceptance.
- Local validation at `5ade3f1`: Vitest 124 files passed / 5 skipped (liveOpenCodeAcceptance 8 tests need a real provider; Windows-only sandboxBoundary 3, governedExecutableSkills 1, governedOpenCodeWorkspace 1, governedResearchNetworkBoundary 1 — all run on hosted Windows CI instead), 691 tests passed / 14 skipped; `tsc --noEmit` passed; `build:local` passed; Python worker `unittest discover` 25/25; `git diff --check` passed.
- Windows update package built from the exact pushed revision `5ade3f1b87d0b0fb033a24379b9a6ee01d80b03b` with `scripts/package-windows-source.py`: `release/5ade3f1/RyzeFramework-Windows-x64-UpdatePackage-5ade3f1.zip`, 672 files, 9,149,245 bytes, SHA-256 `276243819e3f59cb105698c76a4d39e2fac7ea5bf2e93076bd6836d35dc87e05`, revision marker exactly `5ade3f1b87d0b0fb033a24379b9a6ee01d80b03b`, package audit with no failures, critical restore-file hashes matched (`Apply-RyzeRestore.ps1` `099FD1C2…49AF`, `validate-restore-db.mjs` `9970E340…D0155`), no runtime data (`.env`, SQLite, WAL/SHM, logs, `data/`, dependencies). Sidecar SHA-256 (`<hash>  release/5ade3f1/<zip>`) and file listing are in the same directory.
- Owner guide: `docs/LIVE-TEST-GUIDE-5ade3f1.md`.
- Stage 3 disposition unchanged: **STAGE 3 INCOMPLETE**. Remaining gates are all external to the sandbox: owner-side Windows update/restart and live Telegram TASK 002 acceptance; WS6 genuine Windows network/process containment and an allowlisted egress broker (researcher execution stays fail-closed); WS2 executable-skill activation without independently verified containment; WS7 live provider configuration/acceptance; WS4 browser origin configuration and WS5 account/OAuth/vault configuration on the owner device. See `docs/stage-3-final-report-5ade3f1.md`.

### TASK 002 live owner test 2026-12-17 07:43 — result and follow-up revision — 2026-12-17

- Owner live result: Telegram replied "Here is the file you requested." with the old fixture `safe-note.txt`; dashboard showed action `safe analysis`, `COMPLETED`, "File delivered to the originating private chat.". This is **NOT owner acceptance**: the attachment was not the generated file, so TASK 002 remains **failing on the owner device**.
- Diagnosis (evidence-based, not a claim about the owner's machine beyond what the output shows): the output matches only the pre-`8fbe4ed` code. In the current code the owner's exact prompt (fenced, 3-space indented ```` ```text ```` body, directory and filename on separate lines, CRLF) parses to `create_temp_text_file` and never produces that caption or the `safe analysis` action. The pre-`37ae30c` parser required `file named:` plus the filename on the same line and a fenced body, so it returned null, `determineDemoAction` returned `safe_analysis`, and the inbound latest-file path queued the fixture with caption "Here is the file you requested." and marked the task COMPLETED. The installed server was therefore not running a current build (the updater writes `ryze-source-revision.txt` and fails loudly, so the marker value is the deciding check). No live success is claimed.
- Real code defects found while reproducing the live prompt (both fixed in `f0680a63bbcedd38f396698457275d076f5fcb07`): (1) a fenced body indented inside a list kept its common 3-space indent, producing 140 bytes instead of the exact 125 bytes — the fenced body now has only its common leading indent removed; (2) Telegram inbound classification could route a parsed temp-text-file contract to `safe_analysis` through generic file/summary context (`fileContext || wantsGeneratedSummaryFile`); the parsed contract now wins first (defense in depth).
- New regressions: the owner's actual fenced, indented prompt (CRLF and LF) parses to exactly 125 bytes / SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa`, and end-to-end over the authenticated Telegram path creates, verifies, persists and queues that exact file with no fixture, no OpenCode call, and no "Here is the file you requested" caption.
- Validation at `f0680a6`: Vitest 124 files passed / 5 skipped, 693 tests passed / 14 skipped (same skip list as the `5ade3f1` entry); `tsc --noEmit` passed; `build:local` passed; Python worker 25/25; `git diff --check` passed. Hosted Windows CI: installer `49935337256` success; specialist-security `49935337323` success (includes the TASK 002 regressions and Python worker tests on windows-2022).
- Windows update package rebuilt from the exact pushed revision `f0680a63bbcedd38f396698457275d076f5fcb07`: `release/f0680a6/RyzeFramework-Windows-x64-UpdatePackage-f0680a6.zip`, 673 files, 9,156,404 bytes, SHA-256 `71fb2ebd9956155b4e253a9eeade1d8bf7e35b6c27d73c37aec95e40bb09c7eb`, revision marker exactly `f0680a63bbcedd38f396698457275d076f5fcb07`, package audit with no failures, critical restore hashes matched. The `5ade3f1` package was removed so only one current artifact exists. Owner guide: `docs/LIVE-TEST-GUIDE-f0680a6.md`, which now includes a pre-flight check that the installed `ryze-source-revision.txt` equals `f0680a6…` and that no stale server process is running.
- Owner rerun result at 07:58: **TASK 002 accepted on the owner device.** Telegram delivered `ryze-live-test-002.txt`; the owner confirmed its content was correct. Telegram reported creation and verification at 125 bytes with SHA-256 prefix `2429dea12612fa88…`; the dashboard activity contains the full hash `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa`, queued same-chat delivery, and `Telegram acknowledged the exact file ... in the originating private chat.` This matches the expected artifact and strict acknowledgement contract. The dashboard summary card is generic (`COMPLETED`, `Reply delivered to the originating private chat`), while its activity log is the authoritative detailed evidence.
- TASK 002 live acceptance is therefore closed for this revision. Stage 3 disposition remains **STAGE 3 INCOMPLETE** only because the independent WS2/WS4/WS5/WS6/WS7 gates below remain open; this is no longer blocked by the owner Windows/Telegram TASK 002 smoke test.


### TASK 002 owner-confirmed new-file manifest evidence and final Telegram confirmation — 2026-12-17 19:54

- The owner confirmed through the Windows file-manifest timestamp that `ryze-live-test-002.txt` was newly created during this run, not reused from an earlier matching file: `text/plain · 125 bytes · 17 Dec 2026, 19:54`.
- The exact artifact remained bound to the expected SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa`. The dashboard activity recorded bounded parsing, exact-file verification, same-chat queueing and Telegram acknowledgement.
- Telegram received the exact document, then Ryze sent the separate final confirmation only after acknowledgement: `Telegram attachment delivery confirmed: ryze-live-test-002.txt (125 bytes, SHA-256 2429dea12612fa88…).`
- TASK 002 bounded Windows/Telegram smoke test: **PASS — owner-confirmed**. Evidence record: [`evidence/task-002-owner-acceptance-2026-12-17-1954.md`](evidence/task-002-owner-acceptance-2026-12-17-1954.md).
- This closes the live Telegram/file blocker for the tested `f87710c` package lineage. It does not close WS2 executable-skill activation, VM containment, descendant-process, network-isolation or full lifecycle gates. Stage 3 remains **INCOMPLETE**.

### WS2 provider-neutral run-bundle hardening — 2026-12-17 continuation

- Implemented the next safe Workstream 1 slice in `server/sandboxRunBundle.ts`: distinct writable `output/` root, versioned `run-request.json`, lowercase SHA-256 validation for revision evidence, recomputable `bundleContentDigest`, and `verifyExecutableSkillRunBundle()` pre-launch tamper verification.
- Focused bundle/boundary tests pass 16/16; TypeScript and diff checks pass. This is repository-only evidence. No Hyper-V VM, NIC, firewall, or Windows provider was enabled or modified, and no executable-skill activation or owner acceptance is claimed.
- Remaining WS2 gates are the real Windows worker/image and identity proofs, independent network/filesystem/descendant/cancellation proofs, complete Windows lifecycle, and owner-device approval/live testing. Stage 3 remains **INCOMPLETE**.

### WS2 dedicated Hyper-V VM worker (commit cd8b559) — 2026-12-17 continuation

- Added the provider-neutral structured run-bundle worker protocol (`ryze-hyperv-worker-protocol-v1`, `server/workerProtocol.ts`) with strict request/response validation, bounded limits and a bounded result file (≤32 KB).
- Added the VM-side runtime `scripts/sandbox/worker/worker.mjs` and the PowerShell Direct launcher `scripts/sandbox/ryze-hyperv-vm-worker.ps1` (ASCII + CRLF; parsed by hosted Windows CI).
- Added the fail-closed `windows-hyperv-vm` provider (`server/sandboxHypervWorkerProvider.ts`): verify-before-use of VM state, generation, secure boot, pinned image digest, pinned Node digest, reviewed worker runtime digest, non-admin account, firewall profiles and absence of network adapters. It never falls back to AppContainer, Job Objects or unrestricted Node.
- Added the independent worker boundary probe (`server/sandboxWorkerBoundaryProbe.ts`) covering 12 observation checks plus cancellation-tree termination; worker identity and probe digest are bound into revision evidence, approval/replay and stale-identity checks (`sandboxWorkerIdentityDigest`, `sandboxBundleDigest`).
- Added `server/sandboxFakeWorkerProvider.ts` (test-only; a regression test proves no production module imports it).
- Validation: full vitest 732 passed / 17 skipped (skips are Windows-only files), `tsc --noEmit` clean, `git diff --check` clean.
- Hosted-CI status: hosted `windows-2022` runners cannot create Hyper-V VMs (run 50063533366), so the probe harness reports `blocked` there by design. Real VM acceptance requires the owner device or a self-hosted nested-virtualization host: see [WS2 owner runbook](ws2-owner-runbook-hyperv-vm-worker.md).
- **WS2 is NOT closed.** The real Windows VM probe, Windows lifecycle and owner-device acceptance evidence are still outstanding.

### Hosted Windows CI evidence for commit 437a27f (run 50068419074) — 2026-12-17

- `Windows specialist security acceptance` run 50068419074 is **green**: PowerShell parse check, worker protocol/runtime/launcher static-rule tests (real `worker.mjs` exercised), independent Hyper-V VM probe harness (`status: blocked`, reason: `RYZE_HYPERV_WORKER_ENABLED=1 required`, bounded artifact `windows-hyperv-vm-probe`), AppContainer + Job Object boundary acceptance, Windows ACL acceptance, Windows network-boundary acceptance and Windows TypeScript validation all passed.
- The AppContainer executable-skill lifecycle step ran as a documented diagnostic (`continue-on-error`): Node still aborts inside AppContainer (exit 134), which is why the approved target is the dedicated Hyper-V VM. This step is replaced by owner-device VM acceptance, not waived as security evidence.
- Hosted-CI result is **not** WS2 VM acceptance evidence: the runner has no nested virtualization, so the probe correctly reports `blocked`. The remaining WS2 Windows gate is the owner-device run in [WS2 owner runbook](ws2-owner-runbook-hyperv-vm-worker.md). Stage 3 remains **INCOMPLETE**.

### WS4 browser and desktop slice — 2026-12-17 continuation

- Added the owner-facing browser configuration doctor (`server/governedBrowserDoctor.ts`) and the owner-private `/browser doctor` command: bounded, advisory report of origin allowlist syntax (invalid entries reported by index/code only, never echoed), executable discovery (Edge/Chrome locations, absolute `RYZE_BROWSER_BINARY` requirement), profile root and test flags. It performs no network access; navigation still fails closed through the runtime policy.
- Added governed read-only desktop window metadata inspection (`server/governedDesktopInspection.ts`): Windows-only, disabled unless `RYZE_DESKTOP_INSPECTION_ENABLED=1`, one fixed bounded PowerShell query (4 s timeout, 64 KB output, 40 entries, sanitized titles). Registered as `ryze_desktop_list_windows` (L0_READ) in the live registry and the Windows OpenCode plugin/permission list.
- Desktop input injection and pixel capture remain unavailable by design (elevation-safe automation requires a signed UIAccess application installed in a protected path; UIPI blocks cross-integrity input). The capability inventory now separates `desktop.window_metadata_inspection` from `browser.desktop_os_automation`.
- Tests: doctor/desktop suite 12/12; browser tools registry 12/12; generator parity tests pass. Full suite and Windows runtime acceptance (owner device) remain as before. Stage 3 remains **INCOMPLETE**.
- Browser runtime hygiene: download bookkeeping tasks can no longer produce unhandled rejections on session close (download progress/attach tasks are caught and drained before the CDP client closes); `downloadStatus` waits up to 3 s for an in-progress download to reach a terminal state. Real-Chromium integration test run 6/6 clean afterwards (previously flaky 1-in-4).
- Hosted Windows CI for commit 13b377d (run 50079788096): green — parse check, worker/launcher static rules, fail-closed probe harness (blocked, no VM), AppContainer boundary, diagnostic AppContainer lifecycle, ACL, network boundary, TypeScript. Local full suite: 744 passed / 17 skipped, `tsc` clean. WS2 VM acceptance remains owner-device only; Stage 3 remains INCOMPLETE.

### Owner live capability smoke test — revision 608299c — 2026-12-18

The owner confirmed that the updated Windows runtime answers the capability question on revision `608299c54137`, reports 37 exposed OpenCode tools, and reports Browser Bridge `prepared=true`, `running=true`, `health=healthy`.

The response also correctly reports interactive browser/desktop control as **available after setup**, desktop OS automation as unavailable, and no declarative skill revisions. This is expected fail-closed behavior: capability reporting is working, but it is not evidence that an interactive Chromium session or a Hyper-V worker was successfully run.

Interpretation: the Windows update and runtime response path are **owner-confirmed PASS**. WS2 remains open until the dedicated Hyper-V VM probe/lifecycle evidence is captured. WS4 remains open until exact browser origins, verified local Chromium, `/browser doctor`, and an owner-visible governed browser session are tested. Stage 3 remains **INCOMPLETE**.

The beginner-friendly copy/paste validator is `scripts/windows/Test-Ryze-Stage3-Gates.ps1`; it stops at the first local failure and labels missing owner prerequisites as `BLOCKED` rather than treating them as a pass.

### Owner copy/paste validator result — revision a04c048 — 2026-12-18

The owner ran `scripts/windows/Test-Ryze-Stage3-Gates.ps1` from `C:\Users\mohdn\AppData\Local\Programs\RyzeFramework`. The revision marker matched `a04c048722a307605ac09f44f2c08a6fcf3ed495`; Node and pnpm were found; the provider-neutral worker protocol/launcher suite passed 3 files and 32 tests; and TypeScript validation passed.

The validator correctly reported WS2 as `BLOCKED` because all dedicated Hyper-V worker settings are absent, including the explicit enable flag, VM name, credential file, pinned image digest, non-admin account, probe host and launcher script. It correctly reported WS4 as `BLOCKED` because `RYZE_BROWSER_ALLOWED_ORIGINS` is not configured, and no interactive browser session was opened. The repeated Hyper-V-unavailable messages in the provider-neutral tests are expected fail-closed diagnostics; those tests are not owner-device Hyper-V acceptance evidence. This is owner-confirmed update and local-validation evidence, but WS2, WS4 and overall Stage 3 remain **INCOMPLETE**.

### Owner-authorized unsafe host execution mode — 2026-12-18

At the owner’s explicit request, added `server/sandboxUnsafeHostProvider.ts` and the opt-in environment flag `RYZE_UNSAFE_HOST_EXECUTION_ENABLED=1`. On Windows, this provider allows the existing governed executable-skill approval/staging/output/timeout flow to run directly with the Ryze process account when the owner deliberately enables the flag. The provider is reported as `unsafe-host` with boundary status `authorized-unsafe`, network status `uncontained`, and no filesystem or network isolation claim.

The default remains fail-closed when the flag is absent. The Windows validator and live guide warn that this mode can access files, processes and network resources available to the Ryze account. Focused validation passed 4 files and 59 tests; TypeScript and diff checks passed. This owner-authorized mode enables local experimentation on Windows Home but is not WS2 security acceptance evidence; WS2 remains **NOT PASSED** and Stage 3 remains **INCOMPLETE**.

### Unsafe host execution default — owner-directed follow-up — 2026-12-18

Per the owner’s follow-up instruction, `RYZE_UNSAFE_HOST_EXECUTION_ENABLED` is now default-on for Windows when absent. Fresh installs and updates therefore do not require an environment command to use owner-authorized direct host execution. Setting the variable to `0` restores fail-closed provider discovery for an owner who wants Hyper-V-only behavior. The runtime still labels the boundary `authorized-unsafe`; this default does not create WS2 security evidence and Stage 3 remains **INCOMPLETE**.


### Owner validator follow-up — authorized-unsafe capability reporting correction — 2026-12-18

- The owner-installed `1aa4d5c9f15b` package correctly selected the Windows `unsafe-host` provider by default, but the package still treated `authorized-unsafe` as unavailable in executable-skill staging and capability inventory. The owner validator therefore reported 6 worker/launcher failures (`no verified OS sandbox provider is available`) although the provider was intentionally active.
- Corrected `server/governedExecutableSkills.ts` so `authorized-unsafe` can proceed through the existing bounded staging/testing flow, evidence is labeled owner-authorized unsafe host execution even when the default-on environment variable is absent, and capability wording explicitly says direct host execution is uncontained rather than verified isolation.
- Corrected `server/capabilityInventory.ts` so `authorized-unsafe` is reported as usable while preserving the provider, mechanism, egress, and isolation details. It does not claim filesystem/network/descendant isolation or WS2 security acceptance.
- Focused validation after the correction: 4 files / 69 tests passed (`capabilityAwareness`, `governedExecutableSkills`, `governedExecutableSkills.worker`, `sandboxBoundary`), TypeScript passed, and `git diff --check` passed in the sandbox. The corrected Windows package and owner-side validator rerun remain required.
- **WS2 remains NOT PASSED and Stage 3 remains INCOMPLETE.** Hyper-V is still the optional verified security boundary; direct host mode is an owner-authorized convenience with residual host-level risk.

### Owner-confirmed executable-skill lifecycle — 2026-12-18 08:42

The owner completed the benign local `bounded-math` lifecycle on the Windows installation. The owner staged `C:\Users\mohdn\AppData\Local\Temp\ryze-bounded-math-live`; Ryze returned `TESTED` with risk `allowed`, denied network attempts, read-only staged source, dedicated writable test workspace, and revision `skill_revision_QqcACtysLEq7KWH_`. The owner requested and recorded approval `approval_8686d24146e34eb7bc0e`, then activated the exact tested revision. Ryze reported approved permissions `L0_READ,L1_LOCAL_WRITE,L2_EXECUTE_SANDBOXED` and `network=none`.

The owner then ran `/skills executable run bounded-math --input '{"value":7}'`. Ryze reported completion for revision `skill_revision_QqcACtysLEq7KWH_`, journal `skill_event_0XQm2BVAJ80xyZpd`, evidence `a839517b99c735e78e489d0f2f49bf4eb5417628530811d22171262b19a0ed29`, and schema-validated output `{"sum":14}`. This is **owner-confirmed PASS for the bounded executable-skill lifecycle and output contract**.

This evidence does not by itself close the dedicated Hyper-V WS2 security gate. If the active provider was `authorized-unsafe`/`unsafe-host`, it remains owner-authorized uncontained execution rather than verified isolation; the owner’s capability/provider report and the Hyper-V worker probe determine the security disposition. WS2 security acceptance and Stage 3 remain open unless the dedicated Hyper-V evidence is separately captured.


## 7. Owner-confirmed Telegram group listening — 2026-12-18

| Evidence | Result |
|---|---|
| Addressed group mention starts activation prompt | PASS — owner-confirmed on Windows |
| Plain unmentioned duration reply (`5min`) activates the pending session | PASS — owner-confirmed after worker forwarding fix |
| Ordinary unmentioned group message during active window receives a response | PASS — owner-confirmed |
| Worker/server boundary | PASS — worker forwards group text; server remains the durable inactive/pending/active gate |
| Expiry and reactivation design | Implemented and locally tested; owner expiry notice evidence remains a separate timing observation |
| Package | `RyzeFramework-Windows-x64-UpdatePackage-ba2a9c9.zip`, SHA-256 `2ab93f2019d90f7a8a9f4bf51492307ead673ae0b4197fc5ddbb86cfecc37243` |
| Revision | `ba2a9c9e8352c318c964356fcaf55822971eded8` |

Focused evidence for this change is Python worker tests 11/11, server group/timer tests 23/23, TypeScript check PASS, and package audit PASS. This closes the requested Telegram group-listening behavior for the tested owner installation. It does not close the independent Windows executable-skill/Hyper-V containment gates, so WS2 and Stage 3 remain incomplete.

## Alignment report and expanded OpenCode capability plan — 2026-12-18

The canonical cross-stage terminology and status report is [`project-stage-alignment-report-2026-12-18.md`](./project-stage-alignment-report-2026-12-18.md). It defines stage, phase, milestone, workstream, work package, slice, gate, checkpoint, evidence class, live acceptance, and scoped closure. It records Stage 1 as closed for sequencing/foundation scope, Stage 2 as closed with owner approval for its documented scope, Stage 3 as incomplete, and Stage 4 as future design work.

The expanded OpenCode plan adds an explicit capability inventory and L0_READ through L6_SELF_EVOLUTION access levels, plus bounded/owner-authorized/master-owner-unsafe profiles. It retains owner binding, auditability, revocation, checkpoints, rollback, process cancellation, output limits, redaction, network controls, stale-identity checks, emergency stop, and restart reconciliation. Direct-host execution is owner-authorized but uncontained; it is not Hyper-V evidence and does not close WS2 or Stage 3.

## Two-layer Ryze AI planner/supervisor direction — 2026-12-18

The approved architecture is recorded in [`ryze-two-layer-ai-architecture.md`](./ryze-two-layer-ai-architecture.md). Ryze is the high-layer AI brain and authority. NerdAgent is the first governed sub-agent through OpenCode. FreeLLMAPI is a replaceable provider service beside both layers; Ollama and other owner-approved providers should use the same provider-profile boundary.

The initial Ryze planner/provider/verifier slice is now implemented as recorded below: complex requests produce a validated goal/task contract, dispatch through NerdAgent/OpenCode, and require correlated structured evidence plus Ryze-side verification before completion. This is not a permission bypass. Existing owner binding, scope limits, approvals, checkpoints, rollback, cancellation, redaction, network controls, and honest Stage 3 gates remain in force. The work listed below remains open and is not implied complete by this first slice.

## Initial Ryze planner/provider/verifier implementation slice — 2026-12-18

Implemented on WS2 in the current sandbox (implementation evidence only; not Windows owner acceptance):

Commit `83e81a418d33182db51bdefcb7b2d5d9458d8f29` (`feat: add bounded Ryze planner and provider profiles`) was pushed to `origin/WS2`. The branch was synchronized with the remote after the push.

- Added a provider-neutral bounded structured-chat interface with FreeLLMAPI and Ollama profiles. Ollama accepts only plain HTTP loopback URLs; provider errors and health statuses are sanitized, response bytes and text are bounded, and the profile reports privacy class, authorization state, capabilities, and health without returning credentials.
- Added a strict bounded planning schema and a complex-request routing heuristic. Ryze sets owner, task, session, planner provider, fixed NerdAgent/OpenCode provider (`freellmapi`), permission, workspace/path policy, limits, and escalation policy itself; malformed output blocks before OpenCode session creation/dispatch. A digest is included in the dispatch prompt and final task evidence.
- Complex chat dispatch now carries the complete bounded contract to NerdAgent/OpenCode (over 5,000 characters is retained, up to a fail-closed 32,000-character ceiling). Owner request and attachment content are bounded, JSON-encoded untrusted data. Simple requests retain the existing path.
- OpenCode evidence now includes bounded result previews with credential-like values redacted. The independent Ryze verifier sees only correlated verified results, is told previews are untrusted data, and cannot accept changed criteria or invented evidence references. Model prose alone, or tool success without a result preview, cannot complete a complex task.
- Added planner-provider health/privacy/authorization status to the runtime capability inventory. `.env.example` documents `RYZE_MODEL_PROVIDER`, `RYZE_OLLAMA_BASE_URL`, and `RYZE_OLLAMA_MODEL` and the planner-only selector boundary.

Final sandbox validation for the initial planner implementation slice: focused provider, planner/verifier, OpenCode evidence/router, and capability-inventory tests passed (48/48); `pnpm check` passed; full `pnpm test` passed (133 files, 769 tests; 6 files / 17 tests skipped, primarily intended-platform/live acceptance); `pnpm worker:test` passed (25/25); `pnpm build:local` succeeded. The build emitted existing-size warnings for the minified browser chunk and server bundle but no build failure. `git diff --check` passed. This was sandbox/build evidence, not a Windows package install or owner-side acceptance result.

## Durable planner contract lifecycle and evidence-hardening slice — 2026-12-18

Implemented on `WS2` and pushed to `origin/WS2` as commit `6ab69e3dd2e19bb56f3fa9ee12d47f1a31081911` (`feat: persist Ryze planner contract lifecycle`). `HEAD` and `origin/WS2` were synchronized at that revision.

- Added SQLite migration `0030_ryze_planner_contracts` and a durable contract table containing owner/task/session binding, contract version and digest, planner and executor provider identifiers, the bounded contract snapshot, lifecycle status, verification-evidence digest, stop reason, and timestamps. Owner/task uniqueness rejects a second contract for the same task rather than replaying dispatch.
- The store validates the snapshot digest and fixed permission/workspace/provider/limit boundary, checks the task and session are still owned by the same owner, applies compare-and-set state transitions, requires evidence digest for `VERIFIED`, redacts credential-like stop-reason text, and rejects terminal-state changes. The router persists `PREPARED` before OpenCode session/dispatch, sets `DISPATCHED` before the provider request, and records `VERIFIED`, `INCOMPLETE`, `BLOCKED`, or `FAILED` outcomes.
- Database bootstrap interrupts any persisted `PREPARED`/`DISPATCHED` work as `INTERRUPTED` before requests can resume; it never blindly resubmits uncertain work. The store's cancellation transition is tested, but no user-facing in-flight cancellation endpoint is wired by this slice.
- Closed a review finding that could treat non-success tool states as verified evidence: only explicit `completed`/`success` result states qualify, and verification requires the tool name plus matching call ID (or one unique same-name call when IDs are absent). Planning and verification reuse the same in-memory provider instance so a reconfiguration cannot silently switch the verifier mid-run. An unverified complex response now returns `success: false`, records `RESPONSE_COMPLETED`, and does not promise an undispatched continuation.
- Focused planner-store/planner-verifier/OpenCode/router tests passed **46/46**. Full `pnpm test` passed **134 files / 787 tests**, with **6 files / 17 tests skipped**. `pnpm check` passed; `pnpm worker:test` passed **25/25**; `pnpm exec drizzle-kit check` passed; the runtime Drizzle reader found **31** migrations and parsed migration 0030 as three SQL statements; the actual application migration runner created `ryze_planner_contracts` on a fresh in-memory SQLite database. `pnpm build:local` succeeded (658.21 kB browser chunk and 1.9 MB server bundle emitted non-fatal size warnings); `git diff --check` passed.

This remains repository/sandbox evidence only. No Windows package was assembled or installed for this revision, and no owner-side Windows or Hyper-V evidence was produced. Remaining work includes unifying the NerdAgent/OpenCode provider with the Ryze planner selector; implementing bounded correction/recovery; integrating cancellation with active router/task execution; exercising restart, stale-approval, and replay handling across the router/approval boundary; adding explicit multi-agent delegation identities and integration evidence; packaging and testing on the intended Windows environment; and closing the owner-side Stage 3 gates. Direct-host execution remains uncontained. Hyper-V remains separate verified-boundary evidence. **Stage 3 remains incomplete.**


## Server-bound single-NerdAgent delegation identity — 2026-12-18

Implemented on `WS2` and pushed to `origin/WS2` as commit `6446394069a05abccd935f25ca666fbab12892e5` (`feat: bind Ryze planner delegation identity`); the branch matched the remote after the push.

- The router now derives the initial single-agent envelope from the row returned by the durable contract store: `agentId=nerdagent`, `delegationId=<contract UUID>`, and the exact owner, task, session, and contract digest. The contract UUID is reused as the delegation correlation ID only for this one NerdAgent dispatch; it does not grant authority.
- Before obtaining or creating an OpenCode session, the prompt builder checks the envelope's exact field set, UUID format, owner/task/session equality, digest format and equality, and recomputed contract digest/provider binding. Extra fields such as permissions are rejected. The envelope accompanies the validated task contract, is described as correlation-only/no-authority in the prompt, and the same server-derived values are copied into final task evidence; the dispatch log records the delegation ID.
- Focused planner, contract-store, and router integration tests passed **24/24**. They cover valid envelope serialization, owner/task/session/digest/ID mismatch rejection, extra-field rejection, contract-row-to-envelope equality, and task-evidence propagation. Full `pnpm test` passed **134 files / 788 tests**, with **6 files / 17 tests skipped**. `pnpm check` passed; `pnpm worker:test` passed **25/25**; `pnpm build:local` succeeded (658.21 kB browser chunk and 1.9 MB server bundle produced non-fatal size warnings); `git diff --check` passed.

This is repository/sandbox evidence, not Windows packaging or owner-side acceptance. It establishes correlation for the single NerdAgent handoff, not persisted specialist assignments for future multi-agent fan-out, an OS/process execution identity, per-tool attribution, or approval-bridge task binding. Distinct multi-agent delegation/execution identities, bounded correction/recovery, OpenCode provider unification, live cancellation integration, stale-approval/replay integration, and intended-environment Windows evidence remain open. Direct-host execution remains uncontained. **Stage 3 and WS2 containment remain incomplete.**

### Bounded durable owner-approval expiry slice — 2026-12-18

Implemented and pushed to `origin/WS2` as `b2398733a184bd0c80352b69fbaf00a133d11255` (`Add bounded expiry to owner approvals`). Local `HEAD` and `origin/WS2` matched after push, with a clean worktree.

- Added SQLite migration `0031_approval_request_expiry`: nullable `expiresAt`, backfill of existing rows to `requestedAt + 15 minutes`, and an expiry index. Generic OpenCode bridge, executable-skill, and account-action approvals now receive finite expiry; expired requests transition to `expired` and cannot be resolved or consumed. Single-use consumption retains conditional status/expiry guards. Account-action approval expiry is capped at the earlier of its own 15-minute TTL or the prepared action's expiry.
- OpenCode approval responses and owner-private account-action request replies expose the expiry timestamp. Missing/null expiry fails closed; this improves staleness bounds but does **not** bind approvals to the durable planner task/contract identity across the router/approval bridge.
- Evidence: focused approval/migration suite 5 files / 18 tests passed; a fresh in-memory database through the production migration runner applied all **32/32** journaled migrations and verified migration 0031, `expiresAt`, and the expiry index. Full Vitest passed **136 files / 794 tests**, with **6 files / 17 tests skipped**. `pnpm check`, `pnpm worker:test` (**25/25**), `pnpm build:local`, `pnpm exec drizzle-kit check`, and `git diff --check` passed. Build emitted only the existing non-fatal bundle-size warnings.
- This remains repository/sandbox evidence. It does not close stale-identity/replay integration at the planner approval boundary, intended Windows owner acceptance, Hyper-V/OS containment, or WS2. Direct-host execution remains uncontained. **Stage 3 remains incomplete.**


### Generic approval persistence expiry integration coverage — 2026-12-18

- Test-only follow-up commit `599eee27b9c21d412fbfcb8e56bc6cfedf171cbd` (`Test durable approval expiry persistence`) was pushed to `origin/WS2`; local `HEAD` and remote branch matched after the push, and the worktree was clean.
- Added `server/db.approvalRequests.test.ts`, a real in-memory SQLite integration suite covering finite owner-visible expiry, pending-list filtering, one-time resolution/consumption, expiry transition and rejection for pending and approved requests, and creation of a fresh request instead of reuse after expiry. No application behavior was changed by this slice.
- Validation for this commit: the new suite passed 1 file / 5 tests; existing `server/approvalRequests.test.ts` and `server/openCodeToolBridge.test.ts` passed 2 files / 5 tests; `pnpm check` and `git diff --check` passed. The full suite was not rerun for this test-only addition; the separate approval-expiry implementation retains its earlier full-suite evidence.
- This is repository/sandbox regression evidence only. Planner task/contract binding across the approval bridge and stale-identity/replay integration remain open. No Windows owner-device, Hyper-V/OS containment, or intended-environment evidence was produced; direct-host execution remains uncontained. **Stage 3 and WS2 remain incomplete.**


### Planner-contract OpenCode session isolation — 18 December 2026

- Code commit `f6ae269127eb1ea8515c3ea9927b732ed7f238fc` (`Bind planner dispatches to dedicated OpenCode sessions`) is pushed to `origin/WS2`. The branch was fetched and confirmed at the expected base before commit; after push local `HEAD` and `origin/WS2` matched exactly, and the worktree was clean.
- Added migration `0032_planner_opencode_sessions` and durable per-contract OpenCode-session mapping. Mapping creation accepts only integrity-validated `PREPARED` planner contracts, rejects session/ownership reuse, and validates the stored contract snapshot/digest plus owner, task, and Ryze-session identities on lookup. Planner dispatch creates a dedicated OpenCode conversation per contract; plugin inputs still carry no contract ID. The bridge derives planner identity server-side and allows mapped planner calls only while the validated contract is `DISPATCHED`; ordinary-session mappings remain supported, ambiguity resolves to no binding, and clearing removes planner mappings too.
- Evidence: focused suite 5 files / 19 tests passed, including real SQLite coverage for distinct per-contract sessions, reuse/ownership rejection, lifecycle lookup, clearing, and tampered-contract rejection. Full Vitest passed 138 files / 804 tests, with 6 files / 17 tests skipped. The production migration runner verified all 33 migrations; `pnpm check`, `pnpm exec drizzle-kit check`, `pnpm worker:test` (25/25), `pnpm build:local`, and `git diff --check` passed. Build emitted existing non-fatal bundle-size warnings.
- This is repository/sandbox evidence only; it is not hosted-CI, Windows owner-device, intended-environment, or OS-containment acceptance. Planner approval rows still lack explicit task/contract identity binding, and stale-identity/replay integration across the approval boundary remains open. Intended Windows owner acceptance and Hyper-V/OS containment remain open; direct-host execution remains uncontained. **Stage 3 and WS2 remain incomplete.**


### Planner approval task/contract identity binding — 19 December 2026

- Code commit `077dd7c659b6c41d74a25e826e90515547031f1e` (`Bind planner approvals to durable task identity`) is pushed to `origin/WS2`. Local `HEAD` and `origin/WS2` matched exactly after push; the worktree was clean.
- Migration `0033_approval_planner_identity` adds nullable `plannerContractId`, `plannerTaskId`, and `plannerContractDigest` to generic approval rows, an owner/status binding index, and SQLite triggers that reject partial or malformed identities. Existing approval rows are backfilled only when trusted planner OpenCode-session, owner, Ryze-session, and contract records join consistently; ordinary legacy requests remain unbound.
- Runtime persistence derives those fields from the server-side OpenCode-session mapping, never from plugin input. Owner resolution and single-use consumption revalidate the contract snapshot/digest, task, owner, session, mapping, and `DISPATCHED` lifecycle. Pending/approved stale or tampered planner requests are expired; consumption is atomic and additionally guarded by the live dispatched contract. Real-SQLite integration tests cover identity persistence, per-contract duplicate isolation, cross-contract replay rejection, one-time consumption, stale lifecycle expiry, partial/tampered identity, and tampered contract snapshots.
- Evidence: focused approval/planner/migration suite 7 files / 32 tests passed. Final full Vitest passed 139 files / 810 tests, with 6 files / 17 tests skipped. The production runner applied all 34 migrations; migration journal indexes are contiguous and the new entry timestamp is newer than all prior entries. `pnpm check`, `pnpm exec drizzle-kit check`, `pnpm worker:test` (25/25), `pnpm build:local`, and `git diff --check` passed. Build emitted existing non-fatal bundle-size warnings.
- This is repository/sandbox evidence, not hosted-CI, live owner-approval UX, Windows owner-device, intended-environment, or OS-containment acceptance. The DB lifecycle is covered; live bridge/owner acceptance remains unverified. Windows owner acceptance and Hyper-V/OS containment remain open; direct-host execution remains uncontained. **Stage 3 and WS2 remain incomplete.**


### Local planner approval bridge/owner-procedure acceptance — 19 December 2026

- Test-only code commit `475bbc9290c9cd7141624355f1de937b755413e5` adds `server/openCodePlannerApprovalBridge.test.ts`. A real loopback HTTP server registers the production OpenCode tool bridge over an isolated temporary SQLite database; the owner decision uses the actual `ryze.resolveApprovalRequest` tRPC procedure and durable owner row.
- The controlled `ryze_simulate_controlled_script` invocation is strictly dry-run and explicitly states that no process was started. The acceptance test verifies server-derived planner contract/task/digest identity, pending confirmation, owner approval, single-use consumption, and that same-input replay and cross-contract attempts return `confirmation_required` rather than executing under the consumed approval. A second test transitions a contract terminal, confirms the owner procedure rejects approval and expires the pending row, and confirms the bridge blocks the terminal planner session.
- Validation: focused adjacent regressions passed 4 files / 28 tests (`openCodePlannerApprovalBridge`, `db.plannerApprovalBinding`, `openCodeToolIntegration`, `governedResearch`); `pnpm check` passed; `git diff --check` passed. The full suite was not rerun for this test-only commit.
- Evidence class and limits: local repository/SQLite/HTTP/tRPC integration test only. No actual OpenCode client process, live provider, production dashboard UX, Windows package, intended-device owner acceptance, or Hyper-V/OS-containment evidence was produced. Windows owner acceptance and Hyper-V/OS containment remain open; direct-host execution remains uncontained. **WS2 and Stage 3 remain incomplete.**


### Real OpenCode planner/bridge integration harness — 19 December 2026

- Code commit `44017ab59e56d6ee057db069a6ad19752c4cd7f6` is pushed to `origin/WS2`. It fixes the harness URL assertion to expect the normalized `/v1` provider path and corrects the evidence predicates to match the live scenarios: 2 calls/results in the first task, 1 in the separate-session retrieval task, and 2 in the duplicate scenario. All 5 captured call IDs are now asserted present and unique.
- Validation: TypeScript passed with `pnpm check`; focused planner/bridge tests passed 4 files / 26 tests; the conditional real OpenCode harness passed 1 file / 8 tests; `git diff --check` passed. The full Vitest suite was not rerun for this harness-only code slice.
- The run used OpenCode v2.3.0 and Node v22.23.4 on Linux arm64. The real `ryze-agent` plugin, production Ryze HTTP bridge, temporary SQLite database created through production migrations, and `runOpenCodeChat` lifecycle ran. The provider was a local scripted OpenAI-compatible streaming server; it recorded 11 requests and performed no remote inference.
- The three memory scenarios completed with structured call/result evidence and canonical SQLite persistence. The approval-required tool remained `CONTINUING` with no result, and text-only output remained unverified as an action. Unauthorized and unmapped bridge sessions were rejected. Credential-leak counters were zero. `callIdCorrelationComplete`, structured call/result capture, and native tool-part observation are true in the corrected evidence.
- Evidence files: [`evidence/ws1-live-opencode-2026-12-18.md`](evidence/ws1-live-opencode-2026-12-18.md) and [`evidence/ws1-live-opencode-2026-12-18.json`](evidence/ws1-live-opencode-2026-12-18.json). The artifact retains status `conditional-partial-known-production-defects`; the two listed defects have fixed-source status, but a live credential-write rejection was not exercised. The status is not an unqualified production or Stage 3 acceptance.
- Scope remains Linux with scripted local inference. No remote-provider inference, owner dashboard UX, Windows 10 Home owner acceptance, Telegram worker/delivery, Hyper-V/OS containment, or process-tree containment was exercised. WS2 and Stage 3 remain incomplete. Open cross-cutting work includes executor-provider unification, bounded correction/recovery, active-run cancellation integration, and distinct persisted identities for future multi-agent delegation. Direct-host execution remains explicitly uncontained.


### Owner/task-bound cancellation for active OpenCode runs — 19 December 2026

- Code commit `6055cc71c3402e0b1451bae8885103b92df6a053` (`Wire owner cancellation into active OpenCode runs`) is pushed to `origin/WS2`; at documentation start, local `HEAD` and the remote branch matched this hash and the worktree was clean.
- The code adds an owner-scoped `cancelOpenCodeTask` route, binds cancellation to the active owner/task run, propagates `AbortSignal` through OpenCode prompt requests and normal/transient polling delays, and requests interruption through the OpenCode V2 endpoint `POST /api/session/{sessionID}/interrupt`. The implementation requires an explicit boolean acknowledgement. Confirmed interruption durably records planner `CANCELLED` and task lifecycle `CANCELLED`; unconfirmed interruption records planner `INTERRUPTED` and task lifecycle `BLOCKED`. Neither outcome is treated as successful verification or automatically replayed. Cancellation is rejected after the OpenCode response reaches verification.
- Source for the V2 endpoint and its `interrupted` boolean response: [OpenCode API documentation](https://opencode.ai/docs/api). This slice has not been exercised against a live OpenCode server; endpoint behavior is implementation/source evidence, not runtime evidence.
- Validation: `pnpm check` passed; focused tests passed 3 files / 38 tests, including poll cancellation, foreign-owner denial, confirmed interruption without verification/replay, and uncertain interruption remaining blocked. The full Vitest run was **not clean**: 139 files passed, 1 failed, and 6 were skipped (816 tests passed, 1 failed, 17 skipped). The failure was a Chromium startup error in `server/governedBrowserIntegration.test.ts`; that test passed when rerun alone. Do not characterize the full-suite run as passing.
- Evidence class and remaining limits: repository tests only. No live OpenCode interruption, dashboard owner interaction, remote inference, Telegram delivery, Windows owner acceptance, or OS/process-tree containment was exercised. Cancellation across the actual provider/process tree and intended Windows owner acceptance remain open. Direct-host execution remains uncontained. Stage 3 and WS2 remain incomplete.


### Live OpenCode interruption acceptance — 19 December 2026

- Code commit `bf04d07d16e8d59f044b1e840b226310fdb079ed` (`Verify live OpenCode interruption handling`) is pushed to `origin/WS2`; local and remote heads matched after the push. The first live attempt exposed a misleading completion timestamp on the cancelled task. The cancellation handler now clears action, response, and task-completion markers before persisting `CANCELLED`/`BLOCKED`.
- The full conditional acceptance file passed: `RYZE_LIVE_OPENCODE=1 pnpm exec vitest run server/liveOpenCodeAcceptance.test.ts --reporter=dot` — 1 file / 9 tests. `pnpm check`, focused regressions (3 files / 38 tests), and `git diff --check` passed. The full suite was not rerun for this slice; the preceding full-suite run recorded above remains not clean.
- The real OpenCode v2.3.0 process, plugin, Ryze bridge, production task lifecycle, and temporary migrated SQLite ran on Linux arm64 with Node v22.23.4. The production owner cancellation procedure returned `providerInterruptionConfirmed: true`; OpenCode closed the one deliberately held local-provider response. The task persisted as `FAILED` / `CANCELLED`, all three action/response/task completion markers were empty, the result was not reported as success, and the scenario made exactly one provider request (no replay). Credential-leak counters were zero.
- Evidence: [`evidence/ws1-live-opencode-2026-12-19.md`](evidence/ws1-live-opencode-2026-12-19.md) and the sibling JSON trace. The provider was a controlled local scripted OpenAI-compatible server; no remote inference was used. The artifact status is `conditional-partial-known-production-defects`, not full Stage 3 acceptance.
- This proves the tested OpenCode client disconnect/cancellation path on Linux only. It does not prove process-tree termination, OS containment, dashboard owner interaction, remote-provider inference, Telegram delivery, or Windows owner-device behavior. Hyper-V/OS containment and intended Windows owner acceptance remain open; direct-host execution remains uncontained. **Stage 3 and WS2 remain incomplete.**


## Timer routing, runner health, and provider diagnostics — 2026-12-20

This repository slice addresses the timer phrase and capability-report findings from the autonomous handoff. The deterministic parser now accepts bounded action-before-delay phrases such as `say hello after 1min` and reminder-before-delay phrases such as `remind me to say hello in 1min`, while preserving the existing delay-first and absolute-time forms. Delays are positive, syntactically exact, and capped at the Python timer runner's 30-day maximum. Owner inbound routing now sends clear-but-unsupported reminder intent to a bounded clarification response instead of ordinary chat; scheduling remains owner-authorized, deterministic, and outside model tool selection. Authenticated Telegram-path tests assert exactly one local timer API request per accepted phrase and no ordinary chat invocation; unsupported reminder language clarifies without scheduling or falling through.

Capability inventory reporting now separates application-native scheduled task processing/wake-loop status from the independent Telegram timer API/Python runner. The runner exposes a minimal loopback-only `/api/timers/v1/health` response identifying only its fixed service name and healthy status; the inventory uses a bounded timeout/response and no credentials, timer records, IDs, paths, or personal data. A healthy wake loop does not imply a healthy Telegram timer runner. This is implementation and synthetic/local test evidence; the intended installed Windows runner's live health and timer delivery were not tested in this environment.

FreeLLMAPI `/models` health now requires bounded OpenAI-compatible catalog JSON (`data` or `models` array with identifiable model entries); HTTP/auth/transport errors remain distinct from invalid discovery responses. Health means catalog endpoint responded with an accepted shape, not that the selected model, `auto` routing, quota, or actual planning inference succeeded. A model adapter's sanitized `invalid_response` during structured completion is now surfaced by the Ryze planner as `invalid_plan`, distinct from `provider_failure`; the owner-safe inventory labels this as discovery health and does not claim actual planning readiness from endpoint health alone. No live credentials, remote inference, raw request/response bodies, quota, or upstream model were inspected here.

Validation on the sandbox/Linux environment: focused Vitest suite 5 files / 67 tests passed (model provider, planner, capability awareness, timer parser, Telegram inbound); full Vitest 140 files passed / 6 files skipped, 832 tests passed / 18 skipped; `pnpm check` passed; `pnpm worker:test` passed 26/26; `pnpm build:local` passed with the existing non-fatal large-bundle warning; `git diff --check` passed. This does not constitute hosted Windows CI, owner-device acceptance, live Telegram expiry/delivery/ack/retry evidence, remote FreeLLMAPI inference, provider unification for NerdAgent/OpenCode, or Hyper-V/process-tree/OS-containment proof.

Stage 3 and WS2 remain **INCOMPLETE**. Independent gates remain open, including intended Windows owner acceptance and Hyper-V or equivalent verified containment/process-tree and network-boundary evidence; safe executable-skill activation under that boundary; full watchdog/recovery and restart/cancellation acceptance; owner-side provider configuration and successful harmless multi-step planning, dispatch, and verification; bounded correction/recovery; Browser Use exact-route acceptance; and other owner-configured account/service gates in the ledger. Next owner-side evidence must identify the installed package/revision and boundary, demonstrate a fresh timer schedule/expiry/Telegram delivery/acknowledgement/retry run, and produce a fresh capability report plus harmless planner/dispatch/verification trace without disclosing credentials or private payloads.


### Windows owner-test package preparation — revision `a3ab28fc2d0d0b6c2cecb69c7334370a06ea5e0e` — 2026-12-20

- Built the Windows source-update ZIP from the exact pushed `WS2` revision using `scripts/package-windows-source.py` / `git archive`; package audit reported 743 files and no failures. ZIP integrity passed; embedded `RyzeFramework/ryze-source-revision.txt` exactly matches `a3ab28fc2d0d0b6c2cecb69c7334370a06ea5e0e`; pinned restore hashes match the manifest. No updater was run.
- Package: [`release/a3ab28f/RyzeFramework-Windows-x64-UpdatePackage-a3ab28f.zip`](../release/a3ab28f/RyzeFramework-Windows-x64-UpdatePackage-a3ab28f.zip), 9,432,919 bytes, SHA-256 `ee689ce26c1dce4a84356005bfb30f77004c65325ef73cfc929a32725758b390`. Checksum and archive listing sidecars are alongside it.
- Added [`docs/LIVE-TEST-GUIDE-a3ab28f.md`](LIVE-TEST-GUIDE-a3ab28f.md), which records backup/update/revision checks and separates timer phrase/delivery/ack/retry observation, provider discovery versus actual inference, and the independent Hyper-V executable-skill containment procedure. No private runtime data or credentials are included.
- This is packaging and owner-test preparation only. No hosted Windows CI result, Windows installation, live timer expiry/delivery/ack/retry, remote inference, or Hyper-V VM/lifecycle observation is claimed. The owner must run the documented procedure on an eligible Windows/Hyper-V host and return sanitized revision/status/evidence categories; Stage 3 and WS2 remain **INCOMPLETE**.


### One-shot pre-dispatch planner-output correction — 2026-12-20

- Added one corrective planner completion when the first returned text is malformed JSON or fails the strict plan schema. The second request reuses the exact same configured provider and original bounded request/attachment metadata; it receives only a bounded list of deterministic schema issue codes, not the rejected response, values, or secrets. Ryze still creates every identity, provider, permission, workspace, limit, and escalation field after schema validation. At most two planner completions occur before a plan is accepted or blocked.
- Provider/transport errors, adapter-level invalid responses, unconfigured providers, verifier failures, all OpenCode dispatches, cancellations, restart-uncertain `DISPATCHED` work, and any other post-dispatch result do not retry. Exhaustion raises `invalid_plan` before durable contract creation or OpenCode session acquisition. The route integration regression verifies no planner-contract row, mapped session, or executor request is created on planning failure. This is pre-dispatch plan correction only, not execution correction/recovery.
- Tests: `server/ryzePlanner.test.ts` and `server/skillCatalogRuntime.test.ts`, 2 files / 22 tests passed. Coverage includes malformed JSON followed by valid output, exact one-repair cap, only schema issue codes passed forward, same-provider and server-owned binding retention, non-retry of provider errors, and no contract/session/dispatch after exhaustion.
- Final validation on the working revision: full Vitest 140 files passed / 6 skipped, 834 tests passed / 18 skipped; `pnpm check` passed; Python worker tests 26/26; `pnpm build:local` passed with existing non-fatal bundle-size warnings; `git diff --check` passed. An initial focused run exposed an old one-response test fixture; the fixture was corrected to exercise cap exhaustion, after which the final focused and full suites passed.
- Updated [`ryze-two-layer-ai-architecture.md`](ryze-two-layer-ai-architecture.md) to distinguish this narrow pre-dispatch repair from still-open bounded execution recovery. Executor-provider unification, actual remote inference, owner-facing/Windows acceptance, and all Hyper-V/process-tree/containment gates remain open. Stage 3 and WS2 remain **INCOMPLETE**.


### Windows owner-test package preparation — revision `4c9e05abed9457fc34d44616b54f6112bb534df6` — 2026-12-20

- Built the existing-install source-update ZIP directly from the exact pushed `WS2` commit using `scripts/package-windows-source.py` and `git archive`, which preserves repository line-ending rules. Package audit reported 746 files and no failures; independent ZIP integrity, embedded full revision marker, both pinned restore-file digests, and checksum-sidecar verification passed. No updater was run.
- Package: [`release/4c9e05a/RyzeFramework-Windows-x64-UpdatePackage-4c9e05a.zip`](../release/4c9e05a/RyzeFramework-Windows-x64-UpdatePackage-4c9e05a.zip), 9,445,694 bytes, SHA-256 `a289a569198e32ee780e4bad6bbd4f0b79035acd3a1142f42e749f56c4b34510`. Checksum and archive-listing sidecars are alongside it.
- Added [`LIVE-TEST-GUIDE-4c9e05a.md`](LIVE-TEST-GUIDE-4c9e05a.md), a revision-specific owner procedure for backup/update/revision checks, timer and delivery observation, provider discovery versus harmless actual inference, and the separate Hyper-V executable-skill containment gate. It documents the new pre-dispatch planner repair without treating it as execution recovery. No credentials or private runtime data are included.
- This is package preparation and audit only. No hosted Windows CI, installation, owner-device execution, timer expiry/delivery/ack/retry, remote inference, or Hyper-V VM/lifecycle observation is claimed. The owner action is to run the guide on the intended Windows installation, return only sanitized revision/result categories, timer delivery/ack/retry observations, and a harmless planner/dispatch/verification trace; the Hyper-V owner runbook remains a separate gate. Stage 3 and WS2 remain **INCOMPLETE**.


### Windows boundary CI direct-host override correction — 2026-12-20

The hosted Windows specialist-security workflow at run `50519743618` on source commit `4c9e05abed9457fc34d44616b54f6112bb534df6` failed only at “Run Windows AppContainer + Job Object sandbox boundary acceptance.” Its assertions observed `authorized-unsafe` / `unsafe-host`, not enforcement. The reason was that Windows runtime discovery defaults to owner-authorized uncontained execution unless `RYZE_UNSAFE_HOST_EXECUTION_ENABLED=0` is explicitly set; the workflow had not disabled that branch for this safe-provider acceptance test.

Updated `.github/workflows/windows-specialist-security.yml` to set that variable to `0` only for the AppContainer/Job Object acceptance step. Follow-up run `50520333680` on `84bebe7cbb3abcda701b534223ecb15db67036a2` completed successfully, including the safe-provider AppContainer/Job Object acceptance. This is hosted CI evidence only: the independent Hyper-V VM probe explicitly reported `blocked` because `RYZE_HYPERV_WORKER_ENABLED=1` was not configured, and the continue-on-error executable-skill diagnostic observed `authorized-unsafe`, not `enforced`. Neither establishes Hyper-V VM/process-tree containment or owner-device acceptance; direct-host execution remains uncontained. Stage 3 and WS2 remain **INCOMPLETE**.


### Late cancellation after governed-run settlement — 2026-12-20

Added a test-only regression to `server/governedOpenCodeRunner.test.ts`: after a fake governed OpenCode child exits successfully, the runner must remove its abort listener; a subsequent abort must not kill the settled child, change the returned success, or alter the durable success journal row. This confirms listener cleanup and settlement ordering only; it does not imply that cancellation rolls back external effects or that a reported process exit proves containment.

Validation: `pnpm vitest run server/governedOpenCodeRunner.test.ts` passed 1 file / 9 tests; `pnpm check` and `git diff --check` passed. No production behavior changed; no full-suite run was needed for this test-only regression. Windows AppContainer and Hyper-V hosted workflows remain subject to their separately recorded status; intended Windows owner acceptance and verified OS/process-tree containment remain open. Stage 3 and WS2 remain **INCOMPLETE**.


### One-shot verifier-output correction — 2026-12-20

Added a separate single correction attempt for returned verifier text that is malformed JSON, schema-invalid, uses altered acceptance criteria, or cites a reference outside the already-correlated evidence set. The retry uses the same provider instance and identical bounded objective, criteria, answer, and evidence; feedback contains only deterministic issue codes, never rejected response values or invented references. Provider/transport failures do not retry. Valid `incomplete` and `rejected` outcomes remain final; a verification repair never reopens or replays executor work. This improves response-format recovery only and does not close bounded execution recovery.

Focused tests passed 2 files / 25 tests, including malformed verifier JSON repaired once, exact retry cap, rejection of invented references without echoing them, and provider failure with no retry. Full Vitest passed 140 files / 838 tests, with 6 files / 18 tests skipped; `pnpm build:local` passed with the existing non-fatal bundle-size warnings; `pnpm check` and `git diff --check` passed. The architecture status now distinguishes both bounded planner/verifier response corrections from still-open execution recovery. If execution recovery is to resume an interrupted or uncertain task, owner policy must define whether to abandon it or authorize a new reviewed task/contract after inspecting evidence; no automatic replay path is introduced. Remote inference, executor-provider unification, Windows owner acceptance, Browser Use exact-route acceptance, and Hyper-V/process-tree/containment gates remain open. Stage 3 and WS2 remain **INCOMPLETE**.


### f500f02 Windows source-update package and subsequent CI evidence — 2026-12-20

Built the Windows x64 source-update ZIP from pushed source revision `f500f0282e77dc3bff62a2b43f3b42562d867e8d` (not an installer). Re-verification passed: 9,458,623 bytes; SHA-256 `01e3a5f7fcfd461d10e43904ffad6d86411f4436aefae5a3860d2446493b39c1`; checksum sidecar match; exact ZIP-entry listing match; ZIP integrity; and embedded `ryze-source-revision.txt` marker. The archive has 804 ZIP entries including directories and 749 regular files, consistent with the package audit. The guide records that both pinned restore-file hashes also passed. Package and sidecars are in `release/f500f02/`; owner steps and SHA-256 are in `docs/LIVE-TEST-GUIDE-f500f02.md`. This is not evidence of installation or execution on an owner device.

All four Windows workflows on the immediately following test/documentation revision `84bebe7cbb3abcda701b534223ecb15db67036a2` completed with workflow conclusion `success`: installer run `50520333681`, Node AppContainer compatibility diagnostic `50520333675`, Hyper-V container compatibility diagnostic `50520333667`, and specialist-security run `50520333680`. In the specialist-security run, the safe-provider AppContainer/Job Object acceptance passed, but the independent Hyper-V VM worker probe was explicitly `blocked` because `RYZE_HYPERV_WORKER_ENABLED=1` was not configured; the continue-on-error executable-skill diagnostic reported `authorized-unsafe`, not enforcement. These results are hosted CI only and do not establish owner installation, Hyper-V VM/process-tree isolation, network isolation, or executable-skill acceptance under an enforced boundary.

Owner-side actions remain open: follow the guide to privately back up, apply the source update, verify the active full revision, and perform safe capability inspection; use fresh disposable private-chat timers to observe delivery, Telegram acceptance, Ryze acknowledgement, and a controlled transient retry; submit one harmless public-file-only provider request and capture bounded planner → dispatch → evidence → verifier outcomes; perform native Browser Use exact-route acceptance; and separately complete the dedicated Hyper-V VM owner runbook with pinned identities, non-admin/no-NIC guest, independent network/process-tree/cancellation observations, and executable-skill lifecycle evidence. Do not expose secrets, private payloads, or identifiers in shared evidence. Remote inference, provider alignment, bounded uncertain-execution recovery, and the other ledger-listed gates remain open. Stage 3 and WS2 remain **INCOMPLETE**.


#### Completed diagnostics on the packaged `f500f02` revision

The three previously pending exact runs are complete: specialist-security `50520736337` (workflow success), Node AppContainer compatibility diagnostic `50520736252` (success), and Hyper-V container compatibility diagnostic `50520736240` (success). In `50520736337`, the AppContainer/Job Object test file passed all 3 tests. The separate VM-worker probe reported `blocked` (`RYZE_HYPERV_WORKER_ENABLED=1` not configured; `identityDigest:null`), and its warning explicitly says the VM boundary was not verified. The continue-on-error executable-skill diagnostic expected `enforced` but observed `authorized-unsafe`; its failure is not converted into acceptance by the enclosing workflow's success. Run `50520736240` is a container compatibility diagnostic (including a pinned worker image build and uploaded diagnostic evidence), not a dedicated Hyper-V VM acceptance. These completed CI results add no owner-device, actual-VM/process-tree, remote-inference, or Browser Use evidence; the open gates and Stage 3 **INCOMPLETE** status are unchanged.


### Make Browser Use Chromium setup independent of a separately installed uvx — 2026-12-20

The owner-provided f500f02 update log showed that `browser-use==1.0.12`, application build, and preceding dependency setup completed, but the shared Windows Browser Use setup stopped when its CLI reported `uvx not found`; the update therefore did not reach its final success message. The underlying updater sequence runs Browser Use preparation on both fresh installs and updates, so this was a first-run prerequisite gap in the common bootstrap, not a database or compile failure. The app source may already have been copied/built when setup stopped; no transactional rollback is claimed.

Updated `scripts/windows/Install-BrowserUse.ps1` so it keeps the Browser Use CLI path when `uvx` exists, and otherwise installs the already-project-pinned `playwright==1.65.3` into the isolated Browser Use Python 3.12 environment and runs `python -m playwright install chromium`. That pin matches the existing Browser Bridge Playwright pin; no global Python environment is modified. Both the first-install path, the updater, and `Setup-BrowserUse.cmd` share this bootstrap. Updated the Windows installation guide and added regression tests for the fallback and pin alignment, plus a Windows installer CI PowerShell parse check.

Local validation: focused regression test passed 1 file / 2 tests; `pnpm check` and `git diff --check` passed. PowerShell is not installed in this Linux sandbox, so the new Windows parser check has not yet run locally. This is a repository fix, not evidence that Chromium installed on the owner's device or that Browser Use native-route acceptance passed. A fresh package must be built from the fix and the owner must rerun it after a private backup; verify the exact revision and full updater success before restarting services. Stage 3 and WS2 remain **INCOMPLETE**.


#### Package and confirmed CI update for `6858aed` — 2026-12-20

The fresh source-update ZIP has now been built from `6858aed12c5c56148e3954254cd50a67951a7c21`; this supersedes the preceding paragraph's then-pending package-build action. Package path: `release/6858aed/RyzeFramework-Windows-x64-UpdatePackage-6858aed.zip`; size 9,472,370 bytes; SHA-256 `4b0ea9f76827c3c909a5a0978782d41d176c185421ec8e38a459bd1e2476542b`; 753 regular files / 809 ZIP entries. Revalidation passed: checksum sidecar matches, full ZIP listing sidecar matches archive entries, ZIP integrity is clean, and the embedded revision marker matches the full source revision. The package builder reported no failures and both pinned restore-file hashes matched. Added revision-specific owner instructions at `docs/LIVE-TEST-GUIDE-6858aed.md`; this update archive is not a first-time installer and the owner must verify a private backup before using it.

Confirmed GitHub Actions for source revision `6858aed12c5c56148e3954254cd50a67951a7c21`: Windows x64 installer run `50569148917` completed successfully, including the Windows PowerShell parse check for `Install-BrowserUse.ps1`, package audit, and x64 installer compilation; Node AppContainer diagnostic run `50569148981` completed successfully for Node 20, 22, and 24. These are CI evidence only, not an owner-device install, actual Hyper-V VM/process-tree proof, or acceptance of the Browser Use native route. At ledger update time, Windows specialist security run `50569148991` and Hyper-V container compatibility diagnostic run `50569148907` were still in progress; no outcome is inferred for either. Local validation on this source revision remains full Vitest 141 files / 840 passed (6 files / 18 skipped), `pnpm check`, and `git diff --check` passing. The owner still must privately back up, run the ZIP, confirm updater success and the exact installed revision before restarting services, and complete the timer, provider, native Browser Use, Hyper-V/containment and other ledger-listed gates. Stage 3 and WS2 remain **INCOMPLETE**.


### Owner-reported Telegram live-test observations — 2026-12-20

The owner supplied a timestamped private-chat transcript covering three checks. No private chat name, message identifier, or timer identifier is retained here, and the transcript does not identify the installed source revision; it is not evidence that the `6858aed` update was installed.

- The owner requested `say hello after 1min`; Ryze acknowledged one timer scheduled for 10:05:59 +08, and a later `Hello! How can I help you?` response appeared at 10:06. This is positive owner-reported evidence consistent with a timer being scheduled and a later response being delivered. The transcript alone does not identify the timer-runner execution/health record, Telegram acceptance receipt, Ryze delivery acknowledgement, or behavior after a controlled transient failure. Timer delivery/ack/retry acceptance therefore remains open.
- A request to remind in 31 days received a safe parse-refusal response with shorter examples and made no claim that a timer had been scheduled. This is evidence of a non-claiming refusal for this request, not proof of the configured 30-day boundary implementation or general boundary coverage.
- For the harmless README/package-manifest verification request, Ryze reported the retained file list empty and capability inspection rejected twice; it did not read the requested files, run or invent commands, or modify files. This is an honest stop, not a successful planner→dispatch→verification test. It surfaces a live workspace-read/capability-inspection availability gap to diagnose with sanitized diagnostics.

At the time this transcript was received, it did not include updater success or the installed revision marker, so the owner install/revision status was then open. The owner later confirmed the updater and installed revision check passed; see the correction below. Stage 3 and WS2 remain **INCOMPLETE**.


#### Owner-confirmed updater and installed-revision status — 2026-12-20 10:44 +08

The owner explicitly confirms that updater success and installed revision verification are **PASS**. This supersedes the earlier open revision status, which was based on the transcript not including the verification. Record the gate as **PASS (owner-confirmed)**. The exact installed marker/full revision was not included in this correction and was not independently inspected by the agent; no further evidence is claimed. Timer delivery acknowledgement/retry, provider planner→dispatch→verification, native Browser Use, Hyper-V/containment and other listed gates remain open. Stage 3 and WS2 remain **INCOMPLETE**.


## gptWS6 continuation checkpoint — 31 December 2026

The fresh clone and ref/ancestry review were performed on `gptWS6`; the checked-out baseline is `21e79a7c40eda5c096914ea9595dc9f609b9a1ab`. `origin/main` was observed at `64e433b3bf4a335374370f9714e0fa3869af55c2`; it was not checked out or changed. The `gptWS6` worktree remains dirty and uncommitted. No push was made. The canonical `docs/origin-blueprint.md` remains unchanged. Stage 3 remains open.

The continuation ported compatible Stage 3 work from the audited development line while excluding `release/` artifacts and the consultation prompt. It added bounded recovery-notification delivery state, watchdog immutable incident intake, SQLite transaction and skill lifecycle CAS regressions, WS3 cancellation/deadline/no-replay handling, exact lesson CAS, watchdog install identity checks, and package/CI source contracts. A safe idempotency correction now accepts a pre-existing workspace source file only when it is a regular file with exact approved length and SHA-256; it never overwrites different data. Migration lineage and group-session compatibility pass 5/5 after correcting the synthetic memory fixture to the real schema.

Current confirmed passes: `pnpm check`; `pnpm build:local`; `pnpm worker:test` (27/27); package static unittest (5/5); migration compatibility (5/5); source snapshot focused suite (4/4). Selected Stage 3 tests pass 65/68 across 9 files. Full Vitest is 150 passed / 7 skipped / 9 failed files, with 1,026 passed / 23 skipped / 13 failed tests. Python test discovery is 54 tests with 8 failures and 1 error. These failures include the watchdog suite, planner/replay evidence summaries, executable skill lifecycle, and other provider/runtime paths. No green full test result is claimed.

The exact current results and command strings are in `../evidence/gptWS6-validation-2026-12-31.md`. Static Windows package tests pass, but the package builder requires a committed revision, so no ZIP was built. No current-head CI run, PowerShell execution, intended-device installation, actual Hyper-V proof, or live Telegram delivery was available. Do not describe the local implementation or Stage 3 acceptance as complete.

Next safe delivery sequence: repair every repository test failure without weakening owner/scope/evidence safeguards; rerun focused and full tests, checks and builds; review and commit coherent changes on `gptWS6`; fetch/reconcile if that branch advances; build the audited package from the exact full commit SHA; verify ZIP integrity, restore hashes, source marker, secrets/runtime exclusions and checksum; push normally only after validation; inspect exact-commit CI; then provide the target-device runbook and mark unavailable owner evidence `BLOCKED — owner-device evidence required`. Never alter `main`.