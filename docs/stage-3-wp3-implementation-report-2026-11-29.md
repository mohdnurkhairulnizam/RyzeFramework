# Stage 3 WP-3 implementation report — 29 November 2026

**Status:** Bounded repository/synthetic slice implemented; disposable-Windows synthetic acceptance PASS — owner-reported, exact scope only<br>
**Owner authorization:** Exact-scope confirmation received 29 November 2026 at 19:26 +08:00<br>
**Gate 1:** ONGOING / OPEN<br>
**Stage 2:** ACTIVE / NOT COMPLETE; baseline not frozen<br>
**Runtime activation:** NOT STARTED / NOT AUTHORIZED

## Authorized scope and implementation

The owner explicitly replied “Authorize exactly this scope” to the full boundary and exclusions in [`stage-3-wp3-implementation-authorization-2026-11-29.md`](./stage-3-wp3-implementation-authorization-2026-11-29.md). Work is confined to the authorized validator, pure tests, test-only synthetic fixtures, disposable-Windows test runner, and sanitized evidence/status documentation. No existing application, restore, router, package-script, SQLite-authority, or MemPalace runtime file was changed.

Implemented items:

- `server/wp3DeploymentPlan.ts`: pure, metadata-only manifest validator and transition planner. It fails closed on malformed schemas, unsafe/traversal/forbidden paths, case-insensitive duplicates, missing/unlisted entries, hash/size/package digest mismatches, approval/revision mismatch, configuration-boundary violations, and a missing or mismatched retained predecessor. The predecessor revision and package SHA-256 are both bound into the candidate manifest. The module does not access the filesystem, a database, or deployment state.
- `server/wp3DeploymentPlan.test.ts`: tests valid and invalid manifests/revisions, file inventory and checksum failures, forbidden paths, the synthetic-only approval and configuration boundary, invalid transitions, injected pre-promotion failure, and preservation of the prior known-good revision in the pure model.
- `server/test-fixtures/wp3/`: dedicated valid/invalid JSON manifest and revision fixtures, plus non-executable plain-text candidate and predecessor files.
- `scripts/windows/Run-WP3-Synthetic-Deployment.ps1` and `scripts/windows/wp3-synthetic-sqlite.mjs`: a Windows PowerShell 5.1 runner and helper restricted to checked-in synthetic fixtures and a generated `RyzeWP3Synthetic-*` temporary directory. The helper refuses SQLite paths outside that temp workspace or with a different filename. The runner validates fixture checksums, injects a failure before its synthetic revision pointer update, checks that the prior fixture remains intact, simulates promotion/rollback via a temp-only pointer, and fingerprints a separate synthetic SQLite sentinel before/after. It writes only sanitized evidence to the fixed WP-3 evidence file and cleans its generated workspace. This pointer simulation is not a real Ryze deployment or restore.
- [`evidence/stage-3-wp3-synthetic-checkpoint-2026-11-29.json`](./evidence/stage-3-wp3-synthetic-checkpoint-2026-11-29.json): current sandbox evidence, with Windows execution explicitly marked NOT RUN.

No live database, profile, credential, `.env`, private backup, Telegram session, provider runtime, or private memory content was accessed. MemPalace remains disabled by default; SQLite remains authoritative.

## Sandbox validation

| Check | Result | Evidence boundary |
|---|---|---|
| Focused WP-3 Vitest | PASS — 10/10 | Sandbox; pure validator/state planner and fixtures |
| Full Vitest | PASS — 135 tests across 32 files | Sandbox repository suite |
| TypeScript check (`pnpm run check`) | PASS | Sandbox |
| Local build (`pnpm run build:local`) | PASS | Sandbox; existing non-fatal large-chunk warning remains |
| Synthetic SQLite helper smoke test | PASS | Linux sandbox; newly created temp-only synthetic database, identical pre/post fingerprint, cleaned up |
| PowerShell 5.1 runner | PASS — owner-reported, disposable synthetic scope | Corrected commit `7a72e8f`; `failurePhase=complete`, manifest, failure injection, pointer simulation, and unchanged synthetic SQLite checks passed; temp workspace cleaned |
| `git diff --check` | PASS | Initial 17-file implementation patch and the separately checked six-file Windows-compatibility follow-up |

The first owner-reported Windows attempt exited with code 1 and emitted `runStatus=FAIL`, `reasonCode=runner_failed_closed`, `manifestValidation=NOT_RUN`, and `sqlitePrePostCheck=NOT_RUN`. Focused Vitest and the synthetic SQLite pre-check passed, the temp workspace was cleaned, but failure injection, predecessor retention, pointer simulation, and SQLite post-check were not reached. The candidate `.txt` fixture bytes were the likely issue; the repository now pins them to LF and the runner emits a sanitized `failurePhase`. The owner then reran the corrected commit `7a72e8f` in Windows PowerShell 5.1 using the separately authorized process-scoped execution-policy override. That run emitted `runStatus=PASS`, `reasonCode=synthetic_fixture_validated`, `failurePhase=complete`, `manifestValidation=PASS`, `failureInjection=PASS`, `priorRevisionRetainedAfterFailure=true`, `promotionRollback=PASS_POINTER_SIMULATION`, `sqlitePrePostCheck=PASS_SYNTHETIC_UNCHANGED`, identical pre/post SQLite fingerprints, and `temporaryWorkspaceCleaned=true`. This is **PASS — owner-reported for disposable synthetic Windows validation only**.

The prior known-good preservation failure-injection test is a pure transition-model test. The runner's pointer simulation is synthetic only and neither result demonstrates a real deployment, restore, activation, or live SQLite behavior.

## Target-Windows follow-up

The owner ran the following from the fresh disposable checkout at commit `7a72e8f` after installing its Node/pnpm dependencies:

```powershell
.\scripts\windows\Run-WP3-Synthetic-Deployment.ps1
```

The second process-scoped execution-policy override was explicitly authorized for that retry only; no persistent policy change was made. The runner generated sanitized evidence at `docs/evidence/stage-3-wp3-synthetic-checkpoint-2026-11-29.json`. The submitted console output confirms the expected synthetic checks and cleanup. Any future execution-policy override requires fresh explicit authorization. This pointer simulation is not a real deployment or restore; the result does not authorize runtime activation or production changes.

## Preserved gates and non-claims

- Gate 1 file-retention evidence remains **ONGOING / OPEN**, not PASS.
- Stage 2 remains **ACTIVE / NOT COMPLETE**; the baseline remains unfrozen.
- WP-2 PASS remains limited to the exact owner-reported `WinPathFix1` package and its disposable package-validation scope.
- WP-3 repository/synthetic implementation is authorized only within the recorded boundary. Target-Windows runner evidence is pending.
- Stage 3 runtime activation is **NOT STARTED / NOT AUTHORIZED**. No live/normal-profile deployment, restore mutation, process restart, watchdog, skill execution/promotion, or MemPalace enablement was performed or authorized.
