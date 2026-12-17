# RyzeFramework Stage 3 consolidated final report — `f0680a6`

Revision: `f0680a63bbcedd38f396698457275d076f5fcb07` (application code; the branch head is the documentation commit that follows it)
Branch: `ryzegpt`
Repository: https://github.com/mohdnurkhairulnizam/RyzeFramework
Owner: Mohd Khairul Nizam
Report date: 2026-12-17

This report supersedes `stage-3-final-report-e76fcb9.md` and `stage-3-final-report-5ade3f1.md`. It carries forward the WS1–WS7 status from that report, which the TASK 002 work did not change, and adds the TASK 002 repair, its Windows-CI findings, and the final package identity.

## A. Source identity and delivery

Work continued on the existing `ryzegpt` branch with normal pushes only (no force-push, no history rewrite). The TASK 002 history is: `8fbe4ed` (bounded temp-text-file repair), `d4854a9` (owner guide, package, ledger, and Windows CI steps for the TASK 002 regressions and Python worker tests), `821533e` (parser hardening found by Windows CI), `5ade3f1` (worker timer-DB release found by Windows CI), `5ade3f1` (worker timer-DB release), `f0680a6` (fenced-body dedent and classification precedence), followed by documentation commits. The final application revision is `f0680a63bbcedd38f396698457275d076f5fcb07`.

The Windows x64 update package is [`RyzeFramework-Windows-x64-UpdatePackage-f0680a6.zip`](../release/f0680a6/RyzeFramework-Windows-x64-UpdatePackage-f0680a6.zip). SHA-256: `71fb2ebd9956155b4e253a9eeade1d8bf7e35b6c27d73c37aec95e40bb09c7eb`. It contains 673 files, 9,156,404 bytes, `Update-Ryze.cmd` at the extracted root, and a revision marker exactly equal to `f0680a63bbcedd38f396698457275d076f5fcb07`. The companion [`SHA-256 file`](../release/f0680a6/RyzeFramework-Windows-x64-UpdatePackage-f0680a6-SHA256.txt) and [`file listing`](../release/f0680a6/RyzeFramework-Windows-x64-UpdatePackage-f0680a6-file-listing.txt) are beside the ZIP. The packaging auditor reported no failures (integrity, required files, forbidden content, Windows names, ASCII/CRLF PowerShell, critical restore manifests, revision marker); the critical restore-file hashes matched. No `.env`, SQLite database, WAL/SHM, logs, `data/`, dependency tree, or nested ZIP is included. The earlier `8fbe4ed` and `5ade3f1` packages were removed so only one current artifact exists.

## B. TASK 002 live defect and repair

The live Telegram smoke test sent the wrong file (an earlier fixture `safe-note.txt`), the dashboard classified the prompt as `generate_note`, and Ryze created a `ryze-note-*.md` file. Root cause: the earlier correction (`37ae30c`) parsed only fenced ```` ```text ```` bodies and a few filename forms. The actual prompt has an unfenced indented block after "The file must contain exactly the following text:", CRLF line endings, and the directory and filename on separate lines, so it parsed to `null` and fell through to normal note generation.

The repair adds `server/tempTextFileContract.ts`, a deterministic bounded parser and creator. It accepts only a `%TEMP%\<one safe child directory>` target and one safe `<name>.txt` file, with a fenced or indented exact body, and rejects traversal, absolute drive/UNC paths, extra path levels, separators, shell metacharacters, non-`.txt` names, control bytes, and bodies over 64 KiB. The prompt is untrusted data: the exact body is extracted first and every path/target check runs only on the text outside it, so file content is never interpreted as a command or target. Creation happens only inside the host `os.tmpdir()`, uses exclusive create, never overwrites a different existing file (an identical file is reused), and verifies exact bytes and SHA-256 by read-back and again after storage. The verified artifact is persisted with `contentHash` (migration `0029_file_content_hash`), exact filename, MIME type `text/plain`, byte size, task, owner, and Telegram origin.

Creation/verification and Telegram delivery are separate evidence fields (`fileCreation`, `telegramDelivery`) and milestones. The exact generated file is queued through same-chat `send_file` with an accurate caption, never the fixture, a renamed copy, Markdown, or a text substitute. A completion acknowledgement must match chat, sender, file ID, filename, byte size, MIME type, and content hash (stored bytes re-hashed) before the task becomes `COMPLETED`. Queue suppression, delivery failure, or acknowledgement mismatch leaves a `BLOCKED`/resumable task with an accurate summary and next action. Dashboard-originated requests create the local artifact only and report Telegram as not attempted. Redelivered messages do not duplicate tasks, files, or commands. The Python worker now sends `senderId` and `originalName`; server and worker ship together.

The expected file is 125 bytes: `RYZE LIVE SMOKE TEST 002\nRevision: 20d3279\nTask: Standalone task execution\nFile creation: SUCCESS\nTelegram delivery: PENDING\n`, SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa`. The 124-byte value in the `37ae30c` ledger entry came from the earlier parser that dropped the trailing newline and is superseded.


## B2. Live owner test on 2026-12-17 07:43 — not accepted; follow-up `f0680a6`

The first owner run at 07:43 returned the old fixture `safe-note.txt` and `safe analysis`, proving that an old server build was active. After installing the `f0680a6` package and restarting, the owner reran the exact prompt at 07:58 and received `ryze-live-test-002.txt`. Telegram reported the exact 125-byte file and creation/verification hash prefix `2429dea12612fa88…`; the dashboard activity contains the full expected SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa` and explicitly records that Telegram acknowledged the exact file in the originating private chat. The owner confirmed the file content was correct. TASK 002 is **accepted on the owner device for `f0680a6`**. The dashboard’s summary card is generic (`COMPLETED`, `Reply delivered to the originating private chat`), but its detailed activity log provides the exact-file evidence.

Reproducing the live prompt exposed two real defects, fixed in `f0680a6`: the indented fenced body kept its 3-space indent (140 bytes instead of the exact 125), and inbound classification could route a parsed contract to `safe_analysis` via generic file/summary context. Both are covered by new regressions using the owner's actual prompt. Windows CI `49935337256` (installer) and `49935337323` (specialist security) passed; the package `f0680a6` (673 files, SHA-256 `71fb2ebd9956155b4e253a9eeade1d8bf7e35b6c27d73c37aec95e40bb09c7eb`) is built from the exact pushed revision with audit passing.

## C. Findings that only Windows CI exposed (fixed)

1. Run `49859748596` (`d4854a9`) failed one TASK 002 regression: the hostile-content test's marker path is `C:\…` on Windows hosts, and the whole-prompt drive/UNC rejection treated body text as a target. The parser now excludes the body span from all target checks. Fixing this also exposed that the indented-body span previously ran to the end of the prompt, so lines appended after the block were not target-checked; the span now ends at the first non-body line. New tests cover both directions.
2. Run `49860830414` (`821533e`) passed the TASK 002 Vitest step but failed the Python worker tests with `WinError 32`: the local timer API opened `TimerStore` before validating `isGroup`/target and returned 400 without closing it. The store is now opened only after validation, and a new test asserts invalid requests never construct it.

Neither was reachable from the Linux sandbox, which is why the workflow steps were added there.

## D. Workstream status (unchanged by TASK 002)

**WS1 — OpenCode capability and permission architecture: implemented; owner Windows acceptance pending.** **WS2 — Skills: governed declarative and executable-skill boundary implemented; executable activation stays fail-closed without independently verified descendant-enforced containment.** **WS3 — Adaptive recovery: implemented and tested for bounded allowlisted methods.** **WS4 — Browser: governed Chromium path implemented; desktop OS automation unavailable; owner origin configuration and Windows runtime acceptance pending.** **WS5 — Accounts/OAuth/vault: implemented and hermetic-tested; live providers are owner-configured.** **WS6 — Specialists: AppContainer + Job Object provider, ACL checks, and network-boundary fail-closed behavior pass on hosted Windows CI; a genuine allowlisted egress broker and owner-side Windows run remain open, so researcher execution stays fail-closed.** **WS7 — Consultation: bounded runtime implemented and tested; live provider configuration and acceptance pending.** Section C of the `e76fcb9` report (architecture and governance) still applies.

## E. Verification evidence

Local at `f0680a6`: `npx vitest run` 124 files passed / 5 skipped, 693 tests passed / 14 skipped (skips: `liveOpenCodeAcceptance` 8 tests need a real provider; Windows-only files sandboxBoundary 3, governedExecutableSkills 1, governedOpenCodeWorkspace 1, governedResearchNetworkBoundary 1, which run on hosted Windows CI instead); `npx tsc --noEmit` passed; `build:local` passed; Python `unittest discover -s worker` 25/25; `git diff --check` passed; package audit with no failures.

Hosted Windows CI for `f0680a6` on windows-2022: installer workflow `49935337256` succeeded; specialist-security workflow `49935337323` succeeded with steps for owner-correction regressions, the TASK 002 bounded temp-text-file/Telegram delivery regressions, Python worker tests, AppContainer + Job Object sandbox boundary acceptance, Windows ACL acceptance, network-boundary acceptance, and TypeScript validation. Runs `49858748578`/`49858748620` (`8fbe4ed`) and `49861491980`/`49861492045` (`5ade3f1`) also succeeded before the TASK 002 steps were added. These are repository-runner results, not owner-laptop acceptance.

## F. Limitations and dependencies

Implemented means source, governed boundaries, tests, and integration are present. Automated acceptance is hermetic/synthetic or hosted-runner only. The sandbox cannot run the Windows updater, restart the owner installation, or send a real Telegram message, so **no live Windows or Telegram success is claimed**. Owner configuration pending: FreeLLMAPI/OpenCode provider, Telegram, browser origin allowlist, account OAuth registrations, vault key, consultation provider, and any Windows Chromium/runtime setup. Blocked by design: researcher network execution without a genuine OS boundary and egress broker, executable-skill activation without independent containment, desktop OS automation, and unconfigured external consultation.

## G. Windows release and owner procedure

Before updating: stop Ryze, OpenCode, the Telegram worker, timers, and watchdog; privately back up the full installation and data directory (`.env`, SQLite database plus `-wal`/`-shm`, generated OpenCode config, logs, revision marker). Verify the ZIP SHA-256, extract to a temporary directory, and run `Update-Ryze.cmd` as the current Windows user. Confirm `ryze-source-revision.txt` equals `f0680a63bbcedd38f396698457275d076f5fcb07`, restart, and run the TASK 002 prompt from the owner private chat. If an earlier attempt left `%TEMP%\Ryze-Test-002\ryze-live-test-002.txt` with different content, Ryze will refuse to overwrite it (correct, fail-closed); delete that folder manually first. The full procedure, expected outcomes, evidence rules, and recovery steps are in [`LIVE-TEST-GUIDE-f0680a6.md`](LIVE-TEST-GUIDE-f0680a6.md).

## H. Verdict

**STAGE 3 INCOMPLETE.**

The seven workstreams have substantial governed implementations, integration, tests, and a Windows update package, and TASK 002 is now verified in the repository, hosted Windows CI, and the owner’s live Windows/Telegram run. The completion gate cannot honestly close yet because WS6 still lacks genuine Windows network containment with an allowlisted egress broker and owner acceptance, WS2 executable activation remains blocked pending independent containment, WS7 live provider setup/acceptance is pending, and WS4/WS5 owner configuration remains pending. The accurate description is **TASK 002 live acceptance complete; remaining platform/provider/security gates keep Stage 3 incomplete**.
