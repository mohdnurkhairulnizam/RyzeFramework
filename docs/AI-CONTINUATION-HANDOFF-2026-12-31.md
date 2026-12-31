# Prompt for the next AI — continue Ryze Stage 3 on gptWS6

You are continuing implementation of the existing RyzeFramework Stage 3 blueprint. The owner has connected this GitHub repository to your conversation. **Start by obtaining the latest repository state from GitHub. Do not trust an old checkout, prior task workspace, this prompt's commit hash, or a cached local copy.** The owner wants you to continue the unfinished work, fix the known failures, validate, package, and deliver the result.

## First actions: refresh and establish current state

1. Use the connected repository. Fetch all branches and tags. Check the latest heads and ancestry of `gptWS6`, `main`, and the relevant Stage 3 development branch. Read the current `gptWS6` commit history and status. This handoff was committed on `gptWS6` after baseline `21e79a7c40eda5c096914ea9595dc9f609b9a1ab`; discover its actual commit and the latest branch head from GitHub rather than assuming.
2. Work **only on `gptWS6`**. Never check out, edit, merge into, commit to, or push to `main`. Never force-push. If `origin/gptWS6` advanced, reconcile normally and safely on `gptWS6` before editing.
3. Read `docs/origin-blueprint.md` first and leave it unchanged. Then read this prompt, `docs/stage-3-completion-matrix-2026-12-26.md`, `docs/stage-3-continuation-ledger.md`, `docs/blueprint-implementation.md`, `docs/project-memory.md`, the workstream audit notes and owner runbooks. Newer repository evidence overrides this dated handoff.
4. Check `git status` and preserve all user files and release artifacts. The previous working tree was dirty; this progress commit captures its state. Confirm the pushed tree actually contains this handoff and the documented changes before relying on it.

## Goal and boundaries

Complete **Ryze's existing Stage 3** only. Do not add separately compared capability-expansion products such as Perplexity, Composio, Firecrawl, PostHog, or Playwright MCP as another production browser. Do not replace the architecture or invent new workstreams.

Ryze remains the authority, planner, supervisor, and independent verifier. OpenCode/NerdAgent executes delegated work. Providers confer no permission. Preserve approval and audit boundaries, owner/scope validation, cancellation, no-replay after uncertain dispatch, rollback, immutable evidence, and failure-closed behavior. Direct-host execution is **UNCONTAINED HOST MODE**, not a sandbox or WS2 containment proof. Do not add mouse/keyboard input injection or pixel capture; those are not required Stage 3 scope.

Do not perform real destructive actions, purchases, external submissions, account authorization, or messages to third parties as tests. Use synthetic/disposable fixtures and existing notification approval/test boundaries. Do not claim owner-device, actual Hyper-V, live Telegram, or Windows installation acceptance based on sandbox/CI tests.

## Work already recorded in the progress commit

The prior continuation started from `gptWS6` baseline `21e79a7c40eda5c096914ea9595dc9f609b9a1ab`, verified it matched `origin/gptWS6`, and observed `origin/main` at `64e433b3bf4a335374370f9714e0fa3869af55c2`. No changes were made to `main`. It ported compatible Stage 3 paths from the audited Stage 3 development line while excluding `release/` artifacts and `KOBOLDCPP_BENCHMARK_CONSULTATION_PROMPT.md`.

The changes include Stage 3 dashboard/schema work already present in the audited source; recovery-notification delivery tracking and retry state; protected core/evolving skill registration and lifecycle transactions; SQLite transaction and migration lineage tests; bounded WS3 cancellation, deadline, no-replay, exact lesson CAS and attempt evidence; watchdog process-install identity, diagnostics, outbox and recovery changes; Windows source-package contracts and CI checks; and updates to the matrix, continuation ledger, project memory, and implementation map. `docs/origin-blueprint.md` was left unchanged.

A new safe source-snapshot behavior accepts a pre-existing destination only when it is a regular file with exactly the approved Git commit's size and SHA-256. It never overwrites mismatched data; a mismatch fails closed. The migration fixture now uses actual `ryze_memory` columns (`id,userId,scope,kind,content,tags,outcome`).

The work was committed and pushed so you can continue from GitHub. Re-fetch and verify the actual commit and remote head before assuming delivery succeeded. The evidence log from the prior sandbox task may not have been committed; use the test results below and the updated repository documentation, then repeat checks yourself.

## Confirmed results at the handoff checkpoint

Passed: `pnpm check`; `pnpm build:local` (non-fatal large-chunk warning); `pnpm worker:test` (27/27); `python3 -m py_compile watchdog/ryze_watchdog.py`; package static tests (5/5); migration lineage plus group-session compatibility (5/5); governed source snapshot tests (4/4); final `git diff --check`.

A selected Stage 3 run passed 65/68 tests across 9 files. Its three failures were planner/replay evidence-summary assertions. Snapshot materialization passed its focused suite after the exact-content idempotence correction.

The **full Vitest suite failed**: 166 files, 150 passed, 7 skipped, 9 failed; 1,026 tests passed, 23 skipped, 13 failed. Failures included planner/replay, executable skill Linux lifecycle, governed evolution, specialist runtime, Telegram worker integration, Ryze procedures, skill catalog runtime, and two-specialist Telegram acceptance. Some specialist-runtime/acceptance paths fail closed when the actual provider-backed OpenCode gateway is unavailable in the sandbox; do not weaken that control or call it a passing acceptance.

Python discovery command `python3 -m unittest discover -s tests -p 'test_*.py' -v` failed: 54 tests, 8 failures and 1 error, all in the current watchdog test path. Known failing areas: a test refers to an unimported `MAX_STATE_BYTES`; durable cross-boot restart accounting; crash-window attempt/cooldown accounting; proxy-handler construction; retained diagnostic validation; bounded offline outbox retries; exact health-response classification; and attempt charging when process identity cannot be queried. Inspect current source/tests and reproduce each case. Fix implementation or a demonstrably erroneous fixture without weakening safety or simply deleting assertions.

`pnpm exec vitest run server/stage3PlannerReplay.test.ts` failed 2 cases: on transport/model errors after dispatch, returned summaries do not preserve the expected partial-effects and completed-assignment evidence. Preserve exact no-replay behavior while correcting error classification/evidence propagation.

The two-specialist Telegram acceptance was rerun after snapshot repair and now reaches the deliberate explicit block: no real provider-backed OpenCode gateway/launch is available in this environment. Keep it blocked when its prerequisite is genuinely unavailable; do not fake a provider or loosen the fail-closed boundary.

The package static contract suite passed. The Windows package builder requires a committed source revision, so this handoff checkpoint produced no Windows package. Do not install any historical ZIP as a substitute for a package built from the repaired final commit.

## Continue implementation and validation

1. Inspect the current code and tests for all failures above, then also review the partial WS1/WS2 work. Validate Hyper-V provider selection is fail-closed unless enabled, pinned and verified; verify actual non-admin membership and complete NIC inventory, requested-versus-enforced resource limits, bounded worker output schema, and executable lifecycle concurrency. If a requirement cannot safely be finished here, state the exact source gap.
2. Repair the watchdog suite, including `MAX_STATE_BYTES` test visibility and all substantive durability, identity, replay, diagnostic and health assertions. Rerun Python watchdog tests, all Python discovery, `py_compile`, and worker tests.
3. Repair planner/replay evidence propagation and the other Vitest regressions. Run focused planner/replay, skill registry CAS, executable skills, notification, WP-7, watchdog API, backup, Windows package, and deployment suites.
4. Run all supported checks: full `pnpm test`, `pnpm check`, `pnpm build:local`, `pnpm worker:test`, Python discovery, schema/migration checks, Windows static/CI checks, and `git diff --check`. Investigate every failure; do not report a pass based on a command that returned no confirmed exit result.
5. Inspect every diff and untracked file. Confirm no releases/runtime databases/secrets or unrelated capability expansion entered. Keep user data safe and canonical blueprint unchanged.
6. Refresh the Stage 3 matrix, ledger, implementation map, project memory and owner runbooks with exact current commit, command results, and evidence class. Separate repository tests, CI, synthetic Windows, owner-reported, and intended-device evidence.
7. Once coherent changes are validated, create logical commits on `gptWS6`. Fetch/reconcile if the remote advanced. Build the Windows source ZIP from the **exact committed full SHA** with `scripts/package-windows-source.py`; verify ZIP integrity, full revision marker, required acceptance scripts, pinned restore manifest hashes, secrets/runtime exclusions and SHA-256. A package is not installation acceptance.
8. Push normally to `origin/gptWS6`; never force-push. Confirm remote head equals the intended commit and inspect exact-commit CI. Do not push to `main`.
9. Prepare a direct copy/paste target-Windows procedure and link the exact package. Owner gates must be marked `BLOCKED — owner-device evidence required` until actually performed. Include real Hyper-V/containment, controlled deployment and rollback, independent watchdog/crash recovery, diagnostic preservation, and owner-approved private notification delivery.

## Acceptance and final report

Use the twelve criteria in origin §3.8: Core/Evolving Skills registration; skill revision management; configuration separation; backup verification; controlled deployment; rollback; independent watchdog; crash detection; service recovery; diagnostic preservation; owner notification; recovery incident recording. Also report existing workstreams WS1–WS7 and the planner/verifier, self-awareness and governed self-improvement cross-cutting gates. Do not mark a criterion complete just because code exists.

Until every required implementation test and acceptance gate has supporting evidence, do **not** say Stage 3 is complete. If implementation is finished but owner-device evidence is still missing, report exactly: **IMPLEMENTATION COMPLETE; STAGE 3 ACCEPTANCE OPEN**, with every blocked gate named. If implementation tests still fail, say implementation is incomplete and list them. The final report must state the pushed `gptWS6` commit, confirm `main` remained unchanged, enumerate all twelve criteria and workstream statuses, give exact test/build/package/CI results, and provide the owner procedure and exact package when available.
