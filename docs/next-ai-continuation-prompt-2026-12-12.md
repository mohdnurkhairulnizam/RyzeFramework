# Continuation prompt for the next AI — Ryze Stage 3 Windows acceptance

Continue the RyzeFramework repository work and Windows acceptance test from the current `main` branch. The owner has authorized committing and pushing the current repository changes; verify the pushed `main` state before making any further changes. Do not force-push, rewrite history, or make additional commits unless the owner authorizes them.

## Stage status

- **Stage 1:** CLOSED by owner sign-off.
- **Stage 2:** CLOSED WITH OWNER APPROVAL for the documented sign-off scope.
- **Stage 3:** INCOMPLETE. Watchdog acceptance is OPEN / NOT PASSED.
- **Stage 4:** Design-only.

Do not claim Stage 3 passed. Repository tests and package checks are not Windows acceptance evidence.

## Current work and final Windows package

The current test is a disposable Windows profile/VM with synthetic data only. The goal is to continue Stage 3 watchdog acceptance after delivering three repository fixes in a single Windows source-update ZIP:

1. The FreeLLMAPI update skips rebuilding a complete active runtime at the pinned version and checks for 4 GiB free before a real or incomplete runtime upgrade. This addresses the prior `npm ci` `ENOSPC` failure.
2. `Invoke-RyzeTimer.ps1` and `Start-TelegramWorker.ps1` use ASCII `->` rather than a Unicode arrow. The Unicode character was decoded incorrectly by Windows PowerShell 5.1 from UTF-8-without-BOM source and caused a parser error. The package audit now rejects non-ASCII `.ps1` source, and a regression test enforces this rule.
3. `Stop-Ryze.ps1` and `Update-Ryze.ps1` re-query Telegram worker PIDs and verify executable/path identity before stopping. An already-exited process is treated as stopped. A reused PID is left untouched. `Stop-Ryze.ps1` now accepts `-InstallRoot`, allowing the fixed stop script in the extracted ZIP to stop the existing installed Ryze services before the updater runs. This avoids depending on the old, race-prone installed stop script.

Use **only** this final package. Earlier timer-only and stop-race ZIPs are superseded:

- File: `RyzeFramework-Windows-Stage3-Timer-Stop-Combined-Fix-20261212.zip`
- Sandbox path: `/home/ubuntu/upload/RyzeFramework-Windows-Stage3-Timer-Stop-Combined-Fix-20261212.zip`
- SHA-256: `ad5cb5a115d3cee77a03128139b8f620671e6c0d8c9accbc569cece0101147fd`
- Source tree marker: `7bee5cbafb91a87c870c4498dca22f36f47e6a49` (temporary Git tree ID, not a commit)
- Package: 489 files, 8,608,394 bytes.

The package integrity, source-package audit, ASCII-only PowerShell check, CRLF check, required-file check, and pinned restore-manifest hashes passed. It has not yet been installed on Windows. The package is a source-update ZIP, not a signed MSI.

## Windows state and exact pending input

The owner previously verified and extracted a **superseded timer-only package** with SHA-256 `b537447d792393b0343c4453d3edf191e76a92614b5d574ba9203e6ca87292d1`. They have not installed it. Do not ask them to run that package's updater or stop script.

The owner then ran the old installed `Stop-Ryze.cmd`. It reported that Telegram worker PID 9112 could not be stopped. A read-only CIM inspection immediately afterward showed PID 9112 no longer existed. This is the race addressed by the final package. Do not ask the owner to force-kill PID 9112 or retry the old installed stop command.

**The next user input pending is verification of the final package hash `ad5cb5a1...01147fd` on Windows.** The owner has not yet downloaded/verified the final ZIP. After receiving the hash result, give exactly one next action and wait for its result before continuing:

1. Have the owner extract the final ZIP to a new, non-existing folder. Verify `RyzeFramework\ryze-source-revision.txt` equals `7bee5cbafb91a87c870c4498dca22f36f47e6a49`, and verify the timer/Telegram scripts are present and ASCII-only.
2. Then have the owner run the stop script from that extracted package against the existing install path, for example:
   ```powershell
   $Install = Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework'
   $StopScript = Join-Path $env:USERPROFILE 'Downloads\RyzeFramework-<new-extract-folder>\RyzeFramework\scripts\windows\Stop-Ryze.ps1'
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File $StopScript -InstallRoot $Install
   ```
   Use the actual extracted-folder path reported by the owner. Ask them to send the full output. If it fails, stop and diagnose that result; do not force-kill an unverified PID.
3. Only after the fixed stop script reports completion should you direct them to run `Update-Ryze.cmd` from the same extracted package. The updater checks that Ryze/OpenCode are stopped and preserves the installed `.env`, database, local files, and separate FreeLLMAPI provider-key database.
4. After a successful update, have them start the installed `Start-Ryze.cmd` and report the startup output. Confirm the Unicode-arrow parser error is absent and the timer dispatcher starts. A FreeLLMAPI `healthy-auth-required` HTTP 401 means the local endpoint answered but requires the configured gateway key; it is not a prompt test.
5. Continue the disposable watchdog acceptance one controlled action at a time. The earlier crash/restart attempt did not pass: Ryze recovery recorded `restart_failed`, FreeLLMAPI was also restarted, and OpenCode recorded an identity denial. The replacement contains a Ryze-only restart helper; do not repeat the old package's failed test.

At each interactive turn, provide **one Windows step only**, then wait for the owner's output before giving another. Keep instructions copy/pasteable for Windows PowerShell 5.1. Avoid broad diagnostic loops.

## Data and action boundaries

Use only the disposable profile and synthetic data. Preserve the database, `.env` and configuration, FreeLLMAPI provider-key data, files, and Telegram sessions. Do not uninstall or clear data. Do not force-stop a process unless its identity has been verified and the owner has explicitly approved that exact action. The final combined package and current repo changes are uncommitted in the recorded worktree unless the current assistant has completed the owner's authorized commit/push; verify `git status`, `git log -1`, and `origin/main` before proceeding.

## Repository validation from this checkpoint

- Full Vitest: 64 files, 308 tests passed.
- `pnpm check`: passed.
- Python watchdog suite: 17 tests passed with `python3 -m unittest discover -s tests -p 'test_ryze_watchdog.py' -v`.
- Python timer worker suite: 13 tests passed with `python3 -m unittest discover -s worker -p 'test_timer_runner.py' -v`.
- The initial `pytest` invocation failed because `pytest` is not installed; the same Python suites passed with the built-in unittest runner.
- Focused FreeLLMAPI/Windows regression suite: 21/21 passed.
- Package audit, ZIP integrity, and `git diff --check`: passed.
- Native Windows PowerShell 5.1 parsing/runtime tests are not available in the sandbox. The pending owner run is required.

Read `docs/project-memory.md`, `docs/current-stage-handoff.md`, and `docs/stage-3-execution-blueprint-2026-12-12.md` for the detailed history. Continue from the exact pending hash-verification step above; do not repeat completed tests or use superseded ZIPs.
