# Stage 3 WP-5 — Bounded watchdog repository implementation

**Date:** 6 December 2026  
**Branch:** `feature/durable-owner-continuation`  
**Evidence class:** repository and sandbox only; no Windows acceptance

## Authorized behavior implemented

The owner authorized the bounded watchdog described in [`stage-3-wp5-watchdog-proposal-2026-12-06.md`](../stage-3-wp5-watchdog-proposal-2026-12-06.md), and added the requirement to restore Telegram receiving and Browser Bridge after every Ryze start/watchdog restart according to each service's saved enabled/disabled choice. OpenCode and FreeLLMAPI keep their existing normal Ryze startup behavior.

The implementation adds:

- A standard-library Python watchdog with fixed loopback health checks for Ryze, OpenCode, FreeLLMAPI, and Browser Bridge only when its saved owner preference is enabled. It uses a 3-second probe timeout, 30-second interval, three consecutive failures, at most three restart attempts, a five-minute cooldown, a single-instance OS lock, and at most 50 local incident JSON files.
- Process identity checks against the recorded PID and expected process name/command line before the fixed restart path is invoked. Unverified process identity is recorded as denied; no unidentified process is killed. Recovery uses the fixed Ryze start/stop scripts or fixed Browser Bridge starter. `rollback_required` halts recovery and does not restore or change application files.
- A versioned local `service-start-preferences.json` for Telegram and Browser Bridge. Missing, malformed, or unknown-version state defaults both services to off. The owner must start each desired service once after updating an installation with no preference file. An automatic Browser Bridge restore failure retains enabled intent for a later retry; a failed owner-initiated start clears it.
- Ryze startup restoration after the HTTP listener is ready, Browser Bridge before Telegram receiving. Telegram restores only if configured. Stop-Ryze stops the watchdog before intentional shutdown; watchdog-initiated restarts use explicit switches to avoid recursion and self-termination.
- An append-only SQLite incident table, a local-mode-only loopback and bearer-authenticated intake route, owner-scoped dashboard history, and a bounded Telegram notice routed only to the configured numeric permanent admin identity. No raw logs, keys, sessions, databases, page content, or external recipients are included.
- A Windows source package builder that uses `git archive`, inserts the exact source revision marker, and audits the package's critical restore hashes, PowerShell CRLF, required files, exclusions, and Windows path rules.

## Bounded consistency note

Incident rows are append-only. The endpoint records the incident before asking the existing Telegram worker command queue to enqueue a notice, so duplicate incident submissions cannot create a second notice. If the queue call fails after the row is written, the stored `notificationStatus` may still read `queued`; this value means the worker was eligible at intake and a queue attempt was made, not that Telegram delivered the notice. Delivery is not represented as confirmed. This edge is retained rather than mutating/deleting the audit row; the watchdog itself also keeps its bounded local incident file if the endpoint fails.

## Validation results

Final sandbox validation passed: focused preference/Browser Bridge/watchdog API/migration tests, 24 tests across 4 files; full Vitest, 55 files / 270 tests; `pnpm run check`; `pnpm run build:local`; `pnpm run worker:test`, 9/9; watchdog Python tests, 15/15; Python bytecode compilation; and `git diff --check`. The local build retains the existing non-fatal large JavaScript chunk warning.

The Windows source update ZIP is [`RyzeFramework-Windows-WP5-Watchdog-20261206-a3425f3.zip`](/home/ubuntu/upload/RyzeFramework-Windows-WP5-Watchdog-20261206-a3425f3.zip), built from implementation commit `a3425f3ce03bf4e04a7fe7b3989132b57f82db57`. SHA-256: `6329982b1ce98106596b35ab754e08f2607b6608a05840509f1261596be632be`; 454 source files. ZIP integrity, exact revision marker, required files, forbidden-content exclusions, case-insensitive collision and Windows-invalid-path checks, and PowerShell CRLF audit passed. Both pinned restore files match their manifest hashes: `Apply-RyzeRestore.ps1` `099FD1C22CD3C79EED080091D0E9CD3C59B2AE3EEF0B0993400066A5D94949AF` and `validate-restore-db.mjs` `9970E340C722E8A097C4B991F3578E73DBE15A2BACD4964727266FCDA90D0155`. This is a source ZIP, not a signed MSI or Windows acceptance.

PowerShell parsing is **not verified in this Linux sandbox** because PowerShell is not installed. Static package checks for CRLF and pinned restore-file hashes are not a substitute for parsing or running the scripts on Windows.

## Acceptance boundary and owner instructions

No target-Windows install, crash test, service restart, or Telegram delivery was executed in this environment. Windows acceptance is **PENDING OWNER EXECUTION**. Repository tests do not advance or close a blueprint stage.

On an existing installation with no saved preference file, start Telegram receiving and/or Browser Bridge once from Ryze to save whichever services should be restored automatically. On future Ryze starts, each one is restored only if its own saved choice is enabled. The watchdog is started by the normal Ryze startup when Python 3.12 is available; it does not install a scheduled task by default.

Stage disposition is unchanged: Stage 1 **PARTIAL**; Stage 2 closed only for its approved signoff scope; Stage 3 **INCOMPLETE**; Stage 4 **design-only**.

## Independent audit and merged release record — 6 December 2026

The independent audit found the watchdog, persisted startup preference, incident API/database, dashboard, Windows lifecycle, and package implementation claims broadly supported by repository source and tests. It identified four actionable gaps, now corrected in merged source commit `9d4f23ff341ad3d23396a07716aa324e767c85a8`: JSON diagnostic files now live under `watchdog/incidents` as the proposal requires; non-recovered incident states are no longer colored as successful; the dashboard says queued Telegram notices are unconfirmed; and the package builder requires WP-5 files, validates the exact revision marker, enforces strict CRLF for PowerShell and CMD scripts, and uses a deterministic revision-marker timestamp.

The final source update package is [`RyzeFramework-Windows-WP5-Release-20261206-9d4f23f.zip`](/home/ubuntu/upload/RyzeFramework-Windows-WP5-Release-20261206-9d4f23f.zip), built from merged `main` source revision `9d4f23ff341ad3d23396a07716aa324e767c85a8`. SHA-256: `9d060eda3a9424de51524e9d71301322fc493b77d09f67abb1daedefd30cae23`; 454 files; 8,393,914 bytes. The embedded revision marker matches. ZIP integrity, required WP-5 files, forbidden-name exclusions, Windows path rules, 38 `.ps1`/`.cmd` CRLF scripts, and repeat-build byte identity passed. Pinned hashes also pass: `Apply-RyzeRestore.ps1` `099FD1C22CD3C79EED080091D0E9CD3C59B2AE3EEF0B0993400066A5D94949AF`; `validate-restore-db.mjs` `9970E340C722E8A097C4B991F3578E73DBE15A2BACD4964727266FCDA90D0155`. The earlier checksum discrepancy was caused by the old builder's current-time revision-marker timestamp; the corrected builder produced identical bytes on repeat runs. This remains a source update ZIP, not a signed MSI.

Validation after the audit corrections: focused API/preference/storage tests 20/20; full Vitest 55 files / 270 tests; `pnpm run check`; `pnpm run build:local` (existing non-fatal chunk-size warning); worker tests 9/9; watchdog Python tests 15/15 and `py_compile`; `git diff --check`; and final package audit passed. The local main and remote `main` were fast-forwarded from the feature branch and pushed. The feature branch remains preserved.

Known coverage/acceptance limits remain: focused tests do not exercise every startup wiring/lifecycle failure, endpoint owner/local-mode/loopback-denial case, Windows wrapper execution/quoting failure, or package-builder rejection branch. There is no real Telegram delivery confirmation or retry; `notificationStatus=queued` remains append-only and is not a delivery guarantee. PowerShell parsing and all target-Windows behavior are unverified here. The owner-run Windows checklist is in [`next-ai-continuation-prompt-2026-12-06.md`](../next-ai-continuation-prompt-2026-12-06.md). Windows acceptance remains **PENDING OWNER EXECUTION**. Stage 1 stays **PARTIAL**; Stage 2 remains closed only for its approved scope; Stage 3 stays **INCOMPLETE**; Stage 4 stays **design-only**.
