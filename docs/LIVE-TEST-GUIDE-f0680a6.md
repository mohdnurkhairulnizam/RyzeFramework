# RyzeFramework Windows owner live-test guide — `f0680a63bbcedd38f396698457275d076f5fcb07`

This package is a source update for an existing RyzeFramework Windows x64 installation. It is not a first-time installer. Do not run it on the HP laptop until a private backup is complete. The AI did not execute the updater on the owner device and has not performed the live Windows/Telegram acceptance below.

## Package identity

- Application revision: `f0680a63bbcedd38f396698457275d076f5fcb07` (`ryzegpt`)
- Package: `RyzeFramework-Windows-x64-UpdatePackage-f0680a6.zip`
- SHA-256: `71fb2ebd9956155b4e253a9eeade1d8bf7e35b6c27d73c37aec95e40bb09c7eb`
- Size: 9,156,404 bytes; contents: 673 files; root updater: `Update-Ryze.cmd`
- Package audit: passed (integrity, required files, forbidden content, Windows names, ASCII/CRLF PowerShell, critical restore manifest hashes, revision marker). No `.env`, SQLite database, WAL/SHM, logs, `data/`, dependency tree, or nested ZIP is included.
- Hosted Windows CI for this exact revision: installer workflow `49935337256` (success); specialist-security workflow `49935337323` (success, including the TASK 002 bounded temp-text-file and Telegram delivery regressions and the Python worker tests on windows-2022). These are repository-runner results, not owner-laptop acceptance.

## What changed for TASK 002

- The exact smoke-test prompt (directory and filename on separate lines, an unfenced “exactly the following text” block, CRLF) is now recognised deterministically as `create_temp_text_file`. It no longer falls through to `generate_note`, `safe_analysis`, latest-file resend, or OpenCode chat.
- Only `%TEMP%` on the host, one safe child directory, and one safe `.txt` filename are accepted. Traversal, absolute/UNC paths, extra path levels, separators, shell metacharacters, and non-`.txt` names are rejected. The prompt text is written as data and is never executed.
- The file is created with exclusive create (an existing different file is never overwritten), read back, and verified by exact bytes and SHA-256. The verified file, its hash, size, MIME type, exact name, task, owner, and Telegram origin are stored in the owner file store (new `contentHash` column, migration `0029`).
- The exact stored file is queued through the same-chat `send_file` command with an accurate caption. The task stays `CONTINUING` until the worker’s completion acknowledgement matches chat, sender, file ID, filename, byte size, MIME type, and content hash. Only then is it `COMPLETED` with separate `fileCreation` and `telegramDelivery` evidence.
- If file creation succeeds but delivery cannot be queued or fails, the task is `BLOCKED` with an accurate summary, the retained verified file, and a next action. Dashboard-originated requests create the local artifact only and report that Telegram was not attempted.
- The worker now sends `senderId` and `originalName` in the file-send acknowledgement. Server and worker are updated together in this package; do not run the new server against an old worker or vice versa for file sending.

## Pre-flight: is the new build actually running?

The 2026-12-17 07:43 live test returned the **old** behavior (`safe analysis`, COMPLETED, "File delivered to the originating private chat.", caption "Here is the file you requested.", attachment `safe-note.txt`). That is exactly what the pre-`37ae30c`/`37ae30c` code does: its parser needs `file named:` and the filename on the same line and only accepts a ```` ```text ```` body, so the prompt fell through to `safe_analysis` and the latest-file path. The `8fbe4ed`+ code never produces that caption for this contract, so the installed server was not running a current build.

Before testing again, confirm the running installation:

1. `Get-Content .\ryze-source-revision.txt` in the installed folder must print exactly `f0680a63bbcedd38f396698457275d076f5fcb07` after the update. The updater writes this file and fails loudly if the build step fails; if it shows an older revision, the updater did not run or did not complete.
2. Check the running server process start time is after the update (`Get-Process node | Select-Object Id,StartTime`). Stop any leftover `node`, `opencode`, and Telegram worker processes before restarting, because an old server process keeps serving inbound messages.
3. Send a harmless message first and confirm the dashboard shows the new build's task actions. The TASK 002 task must show action `create_temp_text_file` and stay `IN PROGRESS` / `CONTINUING` until the worker acknowledges the attachment.

## Owner steps

1. Stop Ryze, OpenCode, the Telegram worker, timers, and watchdog. Privately back up the full installation and data directory (`.env`, SQLite database plus `-wal`/`-shm`, generated OpenCode config, logs, revision marker). Never delete the only backup.
2. Verify the ZIP SHA-256 above, extract it to a temporary directory, and run `Update-Ryze.cmd` from the extracted root as the current Windows user. Do not run it from inside the installed folder.
3. Confirm `ryze-source-revision.txt` contains exactly `f0680a63bbcedd38f396698457275d076f5fcb07`.
4. Restart Ryze, OpenCode, and the Telegram worker. If an earlier failed attempt already left `%TEMP%\Ryze-Test-002\ryze-live-test-002.txt` with different content, Ryze will refuse to overwrite it (correct, fail-closed). Delete that folder manually before the test.
5. In the owner private Telegram chat, send the exact TASK 002 prompt (the one used in the live tests). Expected:
   - The task is a new standalone task with action `create_temp_text_file`.
   - `%TEMP%\Ryze-Test-002\ryze-live-test-002.txt` exists and contains exactly the five required lines plus the final newline: 125 bytes, SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa`. Run `Get-FileHash -Algorithm SHA256` on the file to confirm.
   - The Telegram attachment is named `ryze-live-test-002.txt`, is `text/plain`, and is the generated file, not a fixture or a Markdown copy.
   - The task becomes `COMPLETED` only after the delivery acknowledgement; the reply reports file creation/verification and Telegram delivery separately.
6. Dashboard check: send the same prompt from the dashboard. The file is created and verified locally, the reply states Telegram was not attempted, and the task is not marked fully complete.
7. Restart Ryze, then ask “What changed since your last session?” to confirm capability change tracking still works.

## Expected fail-closed outcomes (unchanged)

- Researcher execution stays blocked unless a genuine OS network boundary and an allowlisted egress broker are verified; the hosted Windows AppContainer/Job Object tests are repository-runner evidence.
- Executable skill staging stays blocked without independently verified descendant-enforced sandboxing.
- External consultation, account providers (GitHub/Google/SMTP), and browser origins require owner-side configuration; no credentials are in the package.
- Desktop OS automation remains unavailable.

## Evidence collection

Save the updater output, revision marker, OpenCode logs, the Telegram activity export (task ID, `fileCreation`, `telegramDelivery` evidence), the Telegram attachment itself, and timestamps. Do not include gateway keys, OAuth secrets, passwords, or the private database in reports.

## Recovery

If the update fails, stop Ryze, retain updater/log output, and restore the verified private backup using the package restore flow. If the bot does not deliver the file, keep the task’s `BLOCKED` summary and next action; the verified file remains in the owner file store and can be re-sent after the worker is online.
