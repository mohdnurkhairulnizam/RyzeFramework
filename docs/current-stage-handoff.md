

## Telegram replacement package validation — 14 December 2026

The complete validation suite was rerun after the Telegram account replacement fix. Vitest passed **76 files / 368 tests**. The Python worker suite passed **23 tests**. `pnpm check`, `pnpm build:local`, and `git diff --check` passed. The local build retained the existing non-fatal large-bundle warning.

A refreshed Windows source-update ZIP was assembled from the complete current working tree through a temporary Git index, without changing the real Git index. The package audit passed with **521 files**, ZIP integrity, required-file checks, forbidden-data exclusions, Windows path checks, PowerShell ASCII-only and CRLF checks, and both pinned restore-manifest hashes. The package is [`RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip`](/home/ubuntu/work/RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip). Its SHA-256 is `e0c69236aa9a4824c8aadf15c7e7cbf295bc7b38b6a3455365a9be8115261aba`, and its embedded source marker is temporary tree `85fc935fed6c57e25f08c939cc353aa6c2b075f6`.

This is an unsigned Windows source-update ZIP consumed by `Update-Ryze.cmd`, not an MSI installer. It has not been applied to Windows in this checkpoint. The Telegram replacement behavior and native Windows acceptance remain owner-run. No commit or push was made.

## Current owner acceptance — TASK 002 bounded Telegram smoke test — 17 December 2026, 19:54

The owner ran the working `f87710c` Windows package and confirmed through the file-manifest timestamp that `ryze-live-test-002.txt` was newly created at 19:54. The artifact was 125 bytes and matched SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa`. The exact document was delivered to the originating private Telegram chat, acknowledged by Telegram, and followed by Ryze's separate final confirmation.

This bounded Windows/Telegram smoke test is **PASS — owner-confirmed**. It closes the live TASK 002 blocker but is not full WS2 executable-skill acceptance. Keep the overall project disposition **STAGE 3 INCOMPLETE** until the independent Windows executable-skill containment and lifecycle gates are closed.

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
- Hosted Windows CI run 50079788096 (commit 13b377d) green; local 744/17. Owner update package: `RyzeFramework-Windows-x64-UpdatePackage-78dec99.zip`. Live-test guide: `docs/LIVE-TEST-GUIDE-WS2-HyperV-2026-12-17.md`.


## Latest owner acceptance — Telegram group listening — 18 December 2026

The owner confirmed the live Windows flow: `@Ryze_Victus hello` → duration prompt → plain `5min` reply → ordinary unmentioned group messages receive replies. The root cause of the preceding failures was an unconditional `if not is_addressed: return` in the Telegram worker, which prevented pending duration replies and active-window messages from reaching the server. The worker now forwards group text; the server applies the durable listening gate.

Validated package: `RyzeFramework-Windows-x64-UpdatePackage-ba2a9c9.zip`; revision `ba2a9c9e8352c318c964356fcaf55822971eded8`; SHA-256 `2ab93f2019d90f7a8a9f4bf51492307ead673ae0b4197fc5ddbb86cfecc37243`. Python worker 11/11, focused server 23/23, TypeScript and package audit PASS. Preserve the status distinction: Telegram group listening is owner-confirmed, but WS2 executable-skill containment and overall Stage 3 are still incomplete.

## Canonical stage alignment and OpenCode capability plan — 18 December 2026

Use [`project-stage-alignment-report-2026-12-18.md`](./project-stage-alignment-report-2026-12-18.md) as the current terminology and status reference. Stage 1 is closed for sequencing/foundation scope, Stage 2 is closed with owner approval for its documented identity and memory scope, and Stage 3 is incomplete. Stage 4 remains design-only overall; a bounded Windows machine-migration slice is documented in [`stage-4-windows-migration-plan.md`](./stage-4-windows-migration-plan.md), with target-Windows acceptance pending.

The expanded OpenCode plan is recorded there with L0_READ through L6_SELF_EVOLUTION, owner-controlled bounded/owner-authorized/master-owner-unsafe modes, checkpoints, rollback, cancellation, redaction, network controls, emergency stop, and restart reconciliation. Direct-host execution is explicitly uncontained and is not WS2 security evidence. The owner-confirmed Telegram group-listening behavior is closed for the tested package only; WS2 containment and Stage 3 remain open.

## Two-layer Ryze/NerdAgent architecture — 18 December 2026

The owner-approved target is documented in [`ryze-two-layer-ai-architecture.md`](./ryze-two-layer-ai-architecture.md). Ryze is the high-layer AI planner/supervisor and final result layer. NerdAgent is the first governed sub-agent through OpenCode. FreeLLMAPI is a peer model-provider service that can later be replaced or supplemented by Ollama or another owner-approved provider.

The required future flow is Ryze planning model → validated task contract → NerdAgent/OpenCode execution → structured evidence → Ryze verification and final furnishing. The continuation prompt for the next Manus AI is [`NEXT-MANUS-CONTINUATION-PROMPT.md`](./NEXT-MANUS-CONTINUATION-PROMPT.md).


## Cross-cutting Ryze planner lifecycle update — 18 December 2026

The durable planner-contract slice is implemented and pushed on `WS2` at `6ab69e3dd2e19bb56f3fa9ee12d47f1a31081911`. SQLite migration 0030 and a first-class lifecycle store now bind the contract snapshot/digest to the owner, task, session, and provider IDs; persist before OpenCode dispatch; reject duplicate owner/task dispatch; apply guarded terminal transitions; and interrupt uncertain `PREPARED`/`DISPATCHED` work at startup without replay. Evidence acceptance now requires explicit terminal-success status plus matching tool name/call identity. The planner/verifier reuse one provider instance, and unverified complex responses no longer claim success or an undispatched continuation.

Repository evidence: focused tests 46/46; full `pnpm test` 134 files passed / 6 skipped, 787 tests passed / 17 skipped; `pnpm check` passed; `pnpm worker:test` 25/25; runtime migration parsing recognized all 31 migrations and the actual application runner created the new table on a fresh in-memory database; `pnpm exec drizzle-kit check` passed; `pnpm build:local` succeeded with non-fatal bundle-size warnings; `git diff --check` passed. Details and boundaries are in the [Stage 3 continuation ledger](./stage-3-continuation-ledger.md).

This is sandbox/repository evidence, not a Windows package install, owner acceptance, or Hyper-V boundary result. Stage 3 and WS2 remain incomplete. Next work: unify the OpenCode provider profile, add bounded correction/recovery, integrate cancellation and stale-approval/replay guards across active router flows, bind explicit multi-agent delegation identities, package for Windows, and obtain intended-environment owner evidence.


## Single-NerdAgent delegation identity update — 18 December 2026

The single-executor handoff identity slice is implemented and pushed on `WS2` at `6446394069a05abccd935f25ca666fbab12892e5`. The router derives `agentId`, a `delegationId` aliased to the durable contract UUID, and owner/task/session/digest from the persisted contract record. The builder verifies the exact envelope and contract digest before OpenCode session acquisition; the same correlation-only identity is included with the validated prompt and final task evidence, without adding permissions or authority.

Validation: focused planner/store/router suites 24/24; full `pnpm test` 134 files and 788 tests passed, with 6 files/17 tests skipped; `pnpm check`; `pnpm worker:test` 25/25; `pnpm build:local` succeeded with non-fatal bundle-size warnings; `git diff --check` passed. The [Stage 3 continuation ledger](./stage-3-continuation-ledger.md) has exact evidence and limits.

This is a single NerdAgent correlation envelope, not multi-agent assignment or process identity, per-tool attribution, approval-request task binding, or Windows owner acceptance. Next: provider unification, bounded recovery, active cancellation and stale-approval/replay integration, distinct persisted identities for future multi-agent fan-out, package/intended-environment testing, and owner-side evidence. **Stage 3 remains incomplete; direct-host execution remains uncontained and WS2 containment gates remain open.**

## Bounded durable owner-approval expiry — 18 December 2026

Commit `b2398733a184bd0c80352b69fbaf00a133d11255` (`Add bounded expiry to owner approvals`) is pushed to `origin/WS2`; local and remote heads matched and the worktree was clean. Migration `0031_approval_request_expiry` adds indexed `expiresAt`, backfills prior requests to `requestedAt + 15 minutes`, and enforces finite expiry for generic bridge, executable-skill, and account-action approvals. Expired requests cannot be resolved or consumed. Account-action expiry is no later than the prepared-action expiry, and owner-facing responses expose expiry metadata.

Validation: focused suite 5 files / 18 passed; full Vitest 136 files / 794 passed, 6 files / 17 skipped; production migration runner applied and verified all 32/32 migrations on a fresh SQLite database; `pnpm check`, worker tests 25/25, `pnpm build:local`, `drizzle-kit check`, and `git diff --check` passed. Build warnings were non-fatal bundle-size warnings. This is sandbox/repository evidence only: expiry does not bind approval identity to planner task/contract across the router/bridge, and stale-identity/replay integration remains open. Windows owner acceptance, Hyper-V/OS containment, WS2, and Stage 3 remain incomplete; direct-host execution remains uncontained.


## Generic approval persistence expiry integration coverage — 18 December 2026

Test-only commit `599eee27b9c21d412fbfcb8e56bc6cfedf171cbd` (`Test durable approval expiry persistence`) was pushed to `origin/WS2`; local and remote heads matched after push and the worktree was clean. `server/db.approvalRequests.test.ts` exercises the generic approval lifecycle against real in-memory SQLite: finite owner-visible expiry, list filtering, one-time resolution/consumption, expiry rejection for pending and approved rows, and fresh-request replacement. The new suite passed 1 file / 5 tests; existing approval-helper and OpenCode bridge tests passed 2 files / 5 tests; `pnpm check` and `git diff --check` passed. This test-only commit did not rerun the full suite or change application behavior.

Next bounded engineering work may continue the planner/approval task-contract binding investigation, but must derive identity server-side and must not ambiguously reuse OpenCode sessions across concurrent contracts. Approval task/contract binding and stale-identity/replay integration remain open. Intended Windows owner acceptance, Hyper-V/OS containment, and WS2 security gates remain open; direct-host execution remains uncontained. Stage 3 remains incomplete.


## Planner-contract OpenCode session isolation — 18 December 2026

Code commit `f6ae269127eb1ea8515c3ea9927b732ed7f238fc` (`Bind planner dispatches to dedicated OpenCode sessions`) is pushed to `origin/WS2`; remote parity and a clean worktree were verified. Migration `0032_planner_opencode_sessions` stores a dedicated OpenCode session per validated planner contract. Planner bridge identity is derived only from the server-side mapping and integrity-checked contract snapshot, and mapped planner calls are allowed only in `DISPATCHED` status. The plugin supplies no contract ID; ambiguous lookups fail closed. Focused suite passed 5 files / 19 tests; full Vitest passed 138 files / 804 tests (6 files / 17 skipped); all 33 migrations, `pnpm check`, `drizzle-kit check`, worker tests (25/25), `pnpm build:local`, and `git diff --check` passed. Bundle-size warnings were non-fatal.

That checkpoint's next-step note is superseded by the 19 December approval-binding slice below: migration `0033_approval_planner_identity` now persists and validates server-derived task/contract/digest identity, with DB-level stale/replay and cross-contract tests. The next bounded verification is a live OpenCode bridge plus owner-resolution path exercised end-to-end; do not derive identity from plugin-supplied contract IDs or reuse ambiguous sessions. Intended Windows owner acceptance, Hyper-V/OS containment, and other intended-environment gates remain open; direct-host execution remains uncontained. WS2 and Stage 3 remain incomplete.


## Planner approval task/contract identity binding — 19 December 2026

Code commit `077dd7c659b6c41d74a25e826e90515547031f1e` (`Bind planner approvals to durable task identity`) is pushed to `origin/WS2`; remote parity and a clean worktree were verified. Migration `0033_approval_planner_identity` persists contract ID, task ID, and contract digest on planner-bound approval rows. It backfills legacy approvals through trusted owner/session/contract mappings, leaves ordinary rows unbound, and rejects partial or malformed identities. Runtime creation derives identity server-side; resolution/consumption revalidate the contract and lifecycle, stale/tampered rows expire, and one-time consumption requires the exact same still-dispatched contract.

Validation: focused planner approval/migration suite 7 files / 32 tests passed; final full Vitest 139 files / 810 passed, 6 files / 17 skipped; 34 migrations applied; `pnpm check`, `drizzle-kit check`, worker tests (25/25), `pnpm build:local`, and `git diff --check` passed. Build warnings were non-fatal. Next bounded verification should exercise the live OpenCode bridge plus owner resolution path end-to-end, including stale status and replay rejection; current tests establish repository/SQLite lifecycle behavior but are not live owner acceptance. Intended Windows owner acceptance and Hyper-V/OS containment remain open; direct-host execution remains uncontained. Stage 3 remains incomplete.


## Local planner approval bridge/owner-procedure acceptance — 19 December 2026

Test-only code commit `475bbc9290c9cd7141624355f1de937b755413e5` adds `server/openCodePlannerApprovalBridge.test.ts`. The test runs the production bridge route over a real loopback HTTP server and isolated real SQLite database, creates a planner-bound controlled dry-run approval, resolves it through the actual `ryze.resolveApprovalRequest` owner tRPC procedure, and verifies one-time consumption. A replay and a same-input request under another contract return `confirmation_required`, not execution. A terminal planner contract causes owner resolution to fail closed and expire the pending row; subsequent bridge use is blocked. The controlled script simulation never starts a process.

Validation: focused adjacent tests 4 files / 28 tests passed; `pnpm check` passed; `git diff --check` passed. This completes the local bridge/owner-procedure integration-test step; it is not an actual OpenCode process/provider round-trip, owner dashboard interaction, Windows owner acceptance, or containment evidence. The previous handoff's “live bridge plus owner resolution” next-step is therefore satisfied only at the local HTTP/tRPC integration-test level, not at the intended-environment level. Keep intended Windows owner acceptance and Hyper-V/OS containment open, label direct-host execution uncontained, and keep WS2/Stage 3 incomplete. The full suite was not rerun for this test-only slice.


## Real OpenCode integration harness — 19 December 2026

Code commit `44017ab59e56d6ee057db069a6ad19752c4cd7f6` is pushed to `origin/WS2`. The harness now expects the normalized loopback `/v1` base and validates the observed 2/1/2 tool-call pattern with five unique correlated IDs. `pnpm check`, focused planner/bridge tests (4 files / 26 tests), and the conditional real OpenCode run (1 file / 8 tests) passed.

OpenCode v2.3.0, its real agent plugin, the production Ryze bridge, temporary migrated SQLite, and the production task lifecycle ran on Linux arm64. The provider was a scripted local OpenAI-compatible server, with no remote inference. The approval-required tool remained resumable and text-only output did not verify an action. See [`evidence/ws1-live-opencode-2026-12-18.md`](evidence/ws1-live-opencode-2026-12-18.md) and its JSON trace.

The evidence status remains conditional/partial. No live remote inference, owner dashboard interaction, Windows 10 Home acceptance, Telegram delivery, or Hyper-V/OS containment was performed. The result does not close WS2 or Stage 3. Keep direct-host execution labeled uncontained and continue provider unification, bounded recovery, multi-agent identity, and intended-environment acceptance. Owner/task-bound cancellation code is now pushed, but live OpenCode interruption and end-to-end process-tree/Windows acceptance remain unverified.


## Owner/task-bound OpenCode cancellation — 19 December 2026

Code commit `6055cc71c3402e0b1451bae8885103b92df6a053` (`Wire owner cancellation into active OpenCode runs`) is pushed to `origin/WS2`. The owner-scoped cancellation route is bound to an active owner/task run and propagates abort signals through prompt transport and poll delays before requesting OpenCode V2 session interruption. A positive interrupt acknowledgement records planner/task `CANCELLED`; uncertain interruption records planner `INTERRUPTED` and task `BLOCKED`. Neither status verifies completion or triggers automatic replay. The endpoint contract is documented at [OpenCode API](https://opencode.ai/docs/api); no live OpenCode server was used.

`pnpm check` passed; focused tests passed 3 files / 38 tests. The full Vitest run was **not clean**: 139 files passed, 1 failed, 6 skipped (816 passed, 1 failed, 17 skipped). The failure was Chromium startup in `server/governedBrowserIntegration.test.ts`, which passed alone on isolated rerun. This remains repository evidence only. Continue live-interruption verification, dashboard owner acceptance, remote inference, Telegram delivery, Windows owner acceptance, and OS/process-tree containment; Stage 3 remains incomplete and direct-host execution remains uncontained.


## Live OpenCode interruption — 19 December 2026

Code commit `bf04d07d16e8d59f044b1e840b226310fdb079ed` is pushed to `origin/WS2`. The complete real OpenCode acceptance file passed 1 file / 9 tests after a first run exposed and helped fix stale completion timestamps on cancellation. The production owner procedure received OpenCode's positive interruption acknowledgement; the actual OpenCode client then closed its connection to the local provider's deliberately held response. Ryze persisted `FAILED` / `CANCELLED`, cleared action/response/task completion markers, reported no success, and made no repeat provider request. `pnpm check`, focused regressions (3 files / 38 tests), and `git diff --check` passed.

See [`evidence/ws1-live-opencode-2026-12-19.md`](evidence/ws1-live-opencode-2026-12-19.md) and the sibling JSON trace. This used real OpenCode v2.3.0, the real plugin/bridge/task lifecycle, and temporary migrated SQLite on Linux arm64, but the model response came from a controlled local scripted provider; no remote inference was used. Credential-leak counters were zero. The full Vitest suite was not rerun; the earlier full-suite result recorded above in the continuation ledger was not clean.

This closes only the Linux live client-interruption check. It is not proof of process-tree termination, OS containment, dashboard owner interaction, remote-provider behavior, Telegram delivery, or Windows owner acceptance. Hyper-V/OS containment and intended Windows owner evidence remain open; direct-host execution remains uncontained. Keep **Stage 3 and WS2 incomplete**. Next work remains provider unification, bounded correction/recovery, intended Windows owner acceptance, process-tree/containment proof, and the other Stage 3 gates.

## Stage 3 continuation — 26 December 2026

Branch `feature/stage3-koboldcpp-hybrid`; commits `f10ffd6`, `ad12978`, `cea463d`, `9e321a2` pushed on top of handoff `13870a8`. Added: recovery incident → candidate Experience Memory lesson with owner approve/reject (`server/recoveryIncidentLearning.ts`); capability-gap proposal → declarative evolving-skill draft lifecycle (`server/capabilityGapSkillDraft.ts`); pinned core skills registration with reserved IDs (`server/coreSkills.ts`, startup hook in `server/_core/index.ts`); recovery notification delivery derived from Telegram worker command acknowledgements with owner retry (`server/recoveryIncidentNotifications.ts`). The new owner procedures are wired into the dashboard (commit `8c72da9`; type-check and build pass; no browser interaction tested in the sandbox).

Validation: `pnpm check` PASS; `pnpm test` 151 files passed / 7 skipped (958 passed / 23 skipped); `pnpm worker:test` 27/27; `pnpm build:local` PASS; Python watchdog 15/15; `git diff --check` clean. **Stage 3 remains INCOMPLETE.** The completion matrix is [`stage-3-completion-matrix-2026-12-26.md`](./stage-3-completion-matrix-2026-12-26.md). Remaining gates: target-Windows owner-device acceptance for watchdog/crash detection/service recovery/diagnostics/notification delivery/incident recording; WS2 executable-skill containment (Hyper-V/Windows); owner-dashboard UX for the new procedures; the unresolved external Telegram Browser Use / FreeLLMAPI provider incident (not replayed).

## Owner Direct Mode, automations, sub-agents — 26 December 2026 (evening)

Commits `c222f0b` (Owner Direct Mode), `4a0b283` (owner automations: migration 0036, wake-loop execution, three live tools, tRPC), `6bc0690` (owner sub-agents: migration 0037, `ryze_spawn_subagent`/`ryze_subagent_status`, tRPC) pushed to `feature/stage3-koboldcpp-hybrid`. Validation: `pnpm check` PASS; `pnpm test` 154 files passed / 7 skipped (972 passed / 23 skipped); `pnpm build:local` PASS; worker 27/27; Python unittest 27/27. Windows package `release/6bc0690/RyzeFramework-Windows-x64-UpdatePackage-6bc0690.zip` (SHA-256 `f8a63e6f375c487a9aba19e965c07febc57b03d51e13fb5252a7e1c595bf11b8`); owner live test guide [`OWNER-DIRECT-MODE-LIVE-TEST-2026-12-26.md`](./OWNER-DIRECT-MODE-LIVE-TEST-2026-12-26.md). Next: owner runs the guide on Windows and pastes PASS/FAIL evidence; remaining capability gaps are live desktop control beyond window listing, OpenCode-native sub-agent `task` tool, dashboard panels for automations/sub-agents, and WS2 containment. Stage 3 remains INCOMPLETE.

### Owner Windows follow-up — 26 December 2026

Steps 1–2 PASS. Steps 3–7 were provider-blocked: OpenCode reported a provider/model rate limit or model/provider error before the requested tool outcomes. Audit evidence confirms Owner Direct Mode itself was active and `ryze_inspect_capabilities` completed once; the capability-specific checks remain unverified, not failed. Partial automation/sub-agent evidence was preserved and must be reconciled before any retry. Step 8 exposed guide-label drift, not a system failure; the actual migration controls are under **Target Windows computer baseline**. Step 9 was not tested. The live guide was corrected with a provider preflight, retry rules, and the actual migration labels; Stage 3 remains INCOMPLETE.
