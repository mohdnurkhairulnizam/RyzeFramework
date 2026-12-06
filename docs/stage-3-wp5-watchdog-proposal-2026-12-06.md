# Stage 3 WP-5 — Independent bounded watchdog: proposed authorization boundary

**Date:** 6 December 2026
**Status:** owner-authorized bounded repository implementation; target-Windows acceptance is still pending. The owner also explicitly requested that each Ryze start/watchdog restart restore Telegram receiving and Browser Bridge according to their last saved enabled/disabled choice. This is an implementation authorization, not Windows acceptance or stage completion.
**Context:** the bounded Browser Bridge slice now passes its owner-run Windows live check (`docs/evidence/browser-bridge-live-windows-2026-12-06.md`). Stage 1 remains PARTIAL, Stage 2 is closed only for its approved signoff scope, Stage 3 remains INCOMPLETE, and Stage 4 remains design-only.

## What exists today

`server/stage3Watchdog.ts` is a pure, in-memory decision state machine with bounded parameters (`maxRestarts` 1–10, `cooldownMs` ≥ 1 000, `rollbackAfterFailures` within the restart limit) and states `healthy → restart_pending → degraded → rollback_pending → halted`. It is covered by focused tests. It monitors nothing, starts nothing, persists nothing, and notifies nobody.

## Origin requirements still open (blueprint 3.7 and 3.8)

| Origin requirement | Current state | Proposed in this slice |
| --- | --- | --- |
| Separate recovery process, independent of OpenCode and the AI engine | Not present | A standalone Python 3.12 process with no AI dependency |
| Monitoring approved processes and designated services | Not present | Fixed loopback probes for Ryze, OpenCode, FreeLLMAPI, and the owner-started Browser Bridge |
| Crash detection (terminated process or failed health check) | Not present | Verified PID check plus consecutive failed probes |
| Diagnostic preservation | Not present | Bounded JSON incident records, no log or secret copying |
| Controlled restart of approved services | Not present | Restart only a verified recorded process, through the existing start scripts |
| Bounded restart attempts, cooldown, loop protection | Decision logic only | Enforced in the running process with a single-instance lock |
| Recovery verification | Not present | Re-probe after each restart and record the outcome |
| Rollback decision | Decision logic only | Raise `rollback_required`; **no unattended application rollback** |
| Owner notification | Not present | Dashboard incident panel plus one rate-limited Telegram message to the authorized private chat |
| Recovery incident recording | Not present | Append-only SQLite table written through a loopback-authenticated Ryze endpoint |
| Restricted administrative permissions | Not present | No elevation, no arbitrary process control, no shell |

## Proposed first slice (exact scope requested)

1. **`watchdog/ryze_watchdog.py`** — standard library only, Python 3.12, started by `Start-Watchdog.cmd` and stopped by `Stop-Watchdog.cmd`. An optional `Install-WatchdogTask.cmd` may register a logon task; it is not enabled by default and does not change machine-wide policy.
2. **Fixed monitor set and endpoints.** Ryze `GET http://127.0.0.1:3777/health`; OpenCode `GET http://127.0.0.1:4096/api/info` with the existing Basic credential read from the protected `.env` and never logged; FreeLLMAPI using the health path already declared in `vendor/freellmapi/runtime-manifest.json`; Browser Bridge `GET http://127.0.0.1:8000/health` **only when** the owner has started it in the current session. No other host, port, path, or service is reachable.
3. **Fixed timing.** 30 s interval, 3 s probe timeout, 3 consecutive failures to declare a crash, 3 restarts maximum, 5-minute cooldown, and a hard cap of one restart per service per cooldown window.
4. **Verified restart only.** A restart happens only when the recorded PID file matches a process whose name and command line match the documented Ryze pattern (the same check `Stop-Ryze.ps1` already performs) or, for the Browser Bridge, the health contract is absent. Restart uses the existing `Start-Ryze.ps1` or `Start-BrowserBridge.ps1` script; the watchdog never kills an unidentified process.
5. **Bounded diagnostics.** One JSON file per incident under `%LOCALAPPDATA%\RyzeFramework\watchdog\incidents`, capped at 50 files, containing service key, timestamps, probe status categories, HTTP status codes, PID, and installed revision. No logs, `.env` values, keys, sessions, databases, or page content.
6. **Rollback decision only.** At the restart limit the watchdog records `rollback_required`, stops restarting, and surfaces the state on the dashboard. It does not replace application files, restore backups, or change configuration; those remain owner actions through the existing documented procedures.
7. **Incident persistence.** Additive SQLite migration `ryze_recovery_incidents` (owner scope, append-only, service key, state, attempt number, timestamps, diagnostic reference, notification status). The watchdog writes through a new loopback-only, token-authenticated endpoint; it never opens the database directly.
8. **Owner notification.** A dashboard panel listing recent incidents, and at most one Telegram message per incident to the already-authorized private chat, through the existing worker API. No broadcast, no other recipients.
9. **Bounded agent wording.** One line added to the managed agent instructions so Ryze describes the Browser Bridge as one public page per approved call rather than general browsing or research.

## Explicit exclusions

No unrestricted HTTP, browsing, shell, credential handling, arbitrary process supervision, service installation without owner action, admin elevation, automatic application rollback, automatic deployment, autonomous skill mutation, self-promotion, MemPalace authority, or silent external side effect. The watchdog cannot restart, stop, or inspect anything outside the four fixed services.

## Acceptance evidence this slice would require

- Focused unit tests for the decision policy, incident schema, single-instance lock, notification rate limit, and restart-authorization checks.
- A disposable Windows VM crash test: kill the Ryze process, observe exactly one verified restart, a healthy re-probe, one incident row, one dashboard entry, and one Telegram notice.
- A repeated-failure test: exceed the restart limit and confirm the watchdog stops restarting, records `rollback_required`, and does not modify any application file.
- A cooldown test: confirm no restart is attempted inside the cooldown window.
- A negative test: a process that does not match the documented pattern is never stopped or restarted.

Repository tests alone would not close the origin criteria; owner-run Windows evidence would still be required, and the stage would remain INCOMPLETE until every 3.8 criterion has its own evidence.

## Owner authorization and implementation note

The owner authorized exactly the nine numbered items above and added this requirement: whenever Ryze starts, including after a watchdog restart, restore Telegram receiving and the Ryze Browser Bridge according to their last saved enabled/disabled state. OpenCode and FreeLLMAPI already start through Ryze's normal startup and require no additional startup path.

The implementation stores only the two desired-state booleans in a versioned local preference file. Missing, malformed, or unknown-version state fails closed to both off. This means an existing installation with no preference file must explicitly start the desired services once after updating; that owner action saves the choice. Automatic Browser Bridge restoration retains enabled intent after a failed startup attempt so a later Ryze start can retry. See `docs/evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md` for code and validation evidence.

This authorization does not approve a Windows run as already completed, unattended rollback, broader monitoring, scheduled-task installation, or any stage-status change. Target-Windows crash/recovery acceptance remains pending owner execution.
