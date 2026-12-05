# Stage 1 acceptance reconciliation and Windows evidence run sheet

**Date:** 5 December 2026  
**Branch:** `feature/mempalace-production-gate`  
**Source checkpoint:** `c406737` plus the test-fixture correction recorded in this working session  
**Owner-tested package:** `ryze-windows-source-20261205-58abf22.zip`  
**Owner-tested package SHA-256:** `e6abbc491f016af62a30df9097f15dd6300ceabcf5095577cb3d648e2ccdd8b8`

## Status boundary

This document is a dated reconciliation, not a replacement for the origin blueprint and not a declaration that Stage 1 is complete. Historical documents retain their earlier statuses and evidence. The owner-reported VirtualBox responsive-chat result is recorded as deployment/UI evidence only; it does not establish all nine Stage 1 criteria.

SQLite remains the canonical operational database. MemPalace remains compulsory as the selected external-memory implementation target but is currently an optional, rebuildable, projection-oriented boundary and is not live operational authority. No generic unrestricted HTTP, arbitrary shell, unrestricted API access, autonomous executable self-promotion, or live MemPalace authority was enabled by this checkpoint.

## Repository validation completed in the sandbox

The following current-source checks pass:

| Check | Result | Evidence / qualification |
| --- | --- | --- |
| Vitest suite | **PASS** | 44 files, 213 tests; run serially with one Vitest thread because the sandbox's default worker fan-out exhausted its heap. |
| TypeScript | **PASS** | `pnpm check` |
| Telethon worker tests | **PASS** | 9 Python tests via `pnpm run worker:test` |
| Standalone production build | **PASS** | `pnpm build:local`; Vite emitted a non-fatal large-chunk warning. |
| Whitespace validation | **PASS** | `git diff --check` |
| OpenCode adapter | **PASS in unit tests** | 8 focused tests, including timeout, sanitized errors, model refusal, malformed response, and text extraction. |
| File/Telegram boundaries | **PASS in automated tests** | Retention, file transfer, acknowledgement/replay, restore validation, provider-fault simulation, permission and result-validator tests pass. |

The first full run exposed an existing test fixture defect: the malformed OpenCode test returned a permanent intermediate `tool` message while replacing `setTimeout` with an immediate callback, causing an infinite poll and heap exhaustion. The fixture now returns a completed non-text `image` part. Production behavior remains unchanged: intermediate tool messages continue to be polled, while completed non-text responses fail closed.

## Nine-criterion acceptance matrix

Disposition meanings: **repository-closed** means code/tests are complete for the bounded implementation but intended-environment proof remains required; **owner-reported** means supplied by the owner and not independently reproduced here; **pending-VM** means the exact run sheet below must be executed; **deferred-by-blueprint** means intentionally not part of Stage 1's completed authority boundary.

| # | Origin Stage 1 criterion | Current implementation | Automated evidence | Owner-reported / package evidence | Remaining intended-environment action | Disposition on 5 Dec 2026 |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | Telegram user-account communication through the authorized Telethon worker | Local Telethon user-account worker, sender authorization, private same-chat text/file ingress, authenticated bridge, lifecycle controls, acknowledgement/replay binding | `telegramFileTransfer.test.ts`, `telegramExpiry.test.ts`, worker tests, ownership/worker bridge tests | Owner reports login, authorized sender, unauthorized-sender ignore, recovery-code authorization/expiry, pause/resume/stop, and same-chat reply PASS | Re-run on the fresh package: start/stop/restart, unauthorized sender, missing/invalid worker token, paused worker, duplicate/replay, provider failure, acknowledgement mismatch, and sanitized logs | **Owner-reported / pending fresh-package evidence** |
| 2 | OpenCode execution | Authenticated local OpenCode adapter, bounded session/prompt/message polling, sanitized failures; live tools remain deny-all | `openCode.test.ts`, `openCodeLiveTools.test.ts`, `openCodeToolPolicy.test.ts`, integration tests | Owner reports a completed OpenCode/FreeLLMAPI text response on Windows; responsive chat layout PASS | On Windows, confirm session creation, prompt completion, timeout/failure visibility, and activity-log record using a harmless prompt | **Owner-reported / pending fresh-package evidence** |
| 3 | FreeLLMAPI connectivity | Managed loopback sidecar/configuration path; protected profile/key boundary; explicit model selection/auto route; startup diagnostics | FreeLLMAPI config/profile/bundle tests and OpenCode integration tests | Owner reports configured loopback gateway and connected status; prior sidecar startup/update failures have documented fixes; package is not live-accepted from Linux | Fresh install and update: configure the local sidecar, verify connected status, complete a harmless prompt, then simulate/observe gateway unavailable and restore/restart without exposing keys | **Owner-reported / pending fresh-package evidence** |
| 4 | File upload and processing | 5 MiB allowlisted intake, actual-byte/MIME/hash checks, safe names, owner/chat/message binding; bounded UTF-8 text analysis only | `telegramFileTransfer.test.ts`, retention, storage, result-validator and restore tests | Owner reports file receipt, text-only feedback, existing-file return/opening, and File Manifest early-delete PASS; responsive layout PASS | Verify TXT/Markdown/CSV/JSON, over-size, disallowed type, malformed content, same-chat binding, cleanup/expiry, and no execution of file contents | **Owner-reported / pending expiry and boundary evidence** |
| 5 | Report and file delivery | Dashboard results and command-bound same-chat existing-file delivery; narrow generated-summary route; no arbitrary file creation | File transfer, result validation, generated-artifact and integration tests | Owner reports existing-file return/opening PASS and later distinct-summary delivery PASS for the reviewed path; the current tested package's responsive chat layout is PASS | Fresh package: verify report visibility, source/hash/provenance, distinct generated Markdown artifact, same-chat delivery, wrong-chat rejection, and no arbitrary path/file delivery | **Owner-reported / pending exact-package delivery evidence** |
| 6 | Permission enforcement | Owner-scoped auth/ownership; safe-action classifier; deny-all OpenCode tools; no shell/credential/email/broadcast/general HTTP boundary | `stage1Hardening.test.ts`, ownership, policy/executor, worker authorization and safe-action tests | Owner reports unauthorized sender and blocked-risk behavior PASS | On Windows, submit harmless allowed request plus shell/credential/external-action probes; capture sanitized blocked task records; verify no process/network side effect | **Repository-closed for bounded boundary / pending VM proof** |
| 7 | Execution logging | User-scoped task/activity logs, worker events, lifecycle status, sanitized provider/task errors | `ryzeExecution.test.ts`, provider-fault simulation, operational baseline, OpenCode error tests | Owner reports activity-log routing was visible in earlier Windows chat test | Confirm task accepted/in-progress/completed or failed records, redacted logs, provider failure record, and no keys/session/message secrets in copied evidence | **Repository-closed for bounded flows / pending VM redaction proof** |
| 8 | Error reporting | Sanitized OpenCode/provider errors, bounded retry/failure states, diagnostics, provider fault simulator, restore validation | OpenCode tests, `providerFaultSelfTest.test.ts`, restore and operational-baseline tests | Owner reports provider failure and acknowledgement mismatch checks PASS; these were not independently reproduced in this sandbox | Run the dashboard self-test, unavailable-sidecar case, malformed/provider-failure case, failed update/rollback or restore rehearsal; retain complete non-secret reports | **Owner-reported / pending fresh-package evidence** |
| 9 | Result validation | File MIME/size/hash/ack validation; structured safe-action/result validators; restore integrity/schema checks; model text extraction | Result validator, file transfer, restore, backup boundary, stage hardening and integration tests | Owner-reported file delivery/reopen evidence supports narrow validation only | Verify delivered hash/size/MIME, wrong-file/wrong-chat rejection, malformed model result, restore corruption rejection, and final self-test report | **Repository-closed for bounded flows / pending VM evidence** |

### Overall Stage 1 disposition

Stage 1 is **not yet complete**. The repository-side bounded implementation and automated evidence are strong enough to proceed to intended-environment acceptance, and several Windows results are owner-reported PASS. However, the origin requires all nine criteria to be demonstrated in the intended deployment environment with retained evidence. Criteria 1–5 and 8 still require fresh-package or detailed evidence reconciliation; criteria 6, 7, and 9 require target-Windows confirmation of the bounded flows. No criterion is waived.

## Disposable Windows 11 / VirtualBox run sheet

Use the clean snapshot and the owner-tested package above. Do not run this against the only copy of personal production data. Use a test Telegram account/chat where possible. The VM should use NAT for internet access through the laptop, Windows 11 64-bit with the documented EFI/TPM/Secure Boot settings, and enough free disk space for Node, dependencies, the managed sidecar, build output, and one rollback tree.

### Evidence rules

Capture complete console output and dashboard **Copy** output, but redact API IDs/hashes, phone numbers, login codes, two-step passwords, worker tokens, gateway keys, owner passwords, Telegram session paths/bytes, SQLite contents, message bodies, and backup paths containing personal identifiers. Record package filename, SHA-256, VM snapshot name, timestamp, and pass/fail only. Never paste `.env`, `worker.env`, `sidecar.env`, `freeapi.db`, session files, or backup ZIPs into chat.

### A. Fresh install and responsive UI

1. Restore the clean Windows snapshot and verify NAT internet: `ipconfig`, then `Test-NetConnection nodejs.org -Port 443`.
2. Extract `ryze-windows-source-20261205-58abf22.zip` to a temporary directory and verify its SHA-256 against the value above.
3. Run `Install-Ryze.cmd`; record Node.js/pnpm detection, dependency installation, native `better-sqlite3` check, standalone build, and any non-secret warnings.
4. Run `Start-Ryze.cmd`, sign in, and verify the dashboard.
5. Verify the owner-reported responsive layout: sidebar remains visible; chat card fills the workspace; only the conversation pane scrolls; composer remains fixed at the bottom; Enter sends; Shift+Enter inserts a newline; resize the VM/browser through desktop and narrow widths.
6. Record the installed package/source revision and keep the dashboard self-test output.

### B. Update, lifecycle, sidecar, and backup/restore

1. On the installed test profile, run `Stop-Ryze.cmd`, create a private backup, then run `Update-Ryze.cmd` from the extracted package.
2. Confirm existing configuration/data remain present and the update reports no secret values.
3. Start, stop, and restart Ryze twice. Confirm the dashboard, SQLite integrity, logs, and previous test records remain available.
4. Configure FreeLLMAPI only through the documented local dashboard/sidecar boundary. Verify connected state and one harmless prompt; then stop the sidecar or use the documented safe failure condition and capture the sanitized error. Restore it and confirm recovery.
5. Run the operational baseline and retain the complete non-secret report. Separately perform the disposable restore rehearsal; verify corruption is rejected before mutation and the selected rollback/restore marker is visible after restart.

### C. Telegram lifecycle and negative cases

1. Prepare the worker through the dashboard and complete Telethon authorization using test credentials privately.
2. Verify permanent-admin message receipt, same-chat harmless reply, task/activity record, and returned response.
3. Verify ordinary unauthorized sender is ignored; verify temporary recovery authorization and expiry where applicable.
4. Verify pause, resume, stop, and restart. Send duplicate/replayed input and confirm no duplicate delivery.
5. Run acknowledgement mismatch and provider-failure cases using the documented controlled test path. Confirm sanitized failures and no secrets in logs.
6. Stop/remove the worker session only after evidence capture, or restore the snapshot.

### D. File, retention, delivery, and result validation

1. Receive a small UTF-8 Markdown/TXT/CSV/JSON test file in the authorized private chat; verify metadata/content handling without execution.
2. Test an over-5-MiB file, a disallowed type, malformed/non-UTF-8 content, wrong sender/chat, and a mismatched acknowledgement. All must fail closed.
3. Verify existing-file return and the reviewed distinct Markdown-summary delivery, including source/hash/provenance and same-chat binding. Do not treat a copied source as a generated report.
4. Exercise File Manifest early deletion. For automatic retention, use the disposable accelerated procedure already documented; record it as accelerated evidence, not a literal 30-day observation.
5. Inspect task/activity logs and the copied self-test report for redaction. Do not copy secrets or message contents.

### E. Final evidence bundle

Return only a sanitized Markdown summary containing: package SHA-256, VM/snapshot identifier, each A–D check with PASS/FAIL/BLOCKED, the self-test report, baseline/restore reports, and exact failure text with secrets removed. Stage 1 can be promoted from pending to accepted only after this evidence is reviewed against the nine-row matrix. A package build, Linux test, or responsive layout result alone cannot close Stage 1.

## Stage 2 hardening checkpoint

Stage 2 remains **closed with owner approval for its documented signoff scope**, with the following hardening boundaries preserved and revalidated by the current repository suite: SQLite authority, owner-scoped memory, protected System Memory, append-first/versioned records, provenance and conflict review, export/restore boundaries, MemPalace projection approval/outbox behavior, schema compatibility, and no silent provider or authority substitution. The current checkpoint does not activate live MemPalace authority or expand Stage 2 into unrestricted execution.

## Related records

- [`origin-blueprint.md`](../origin-blueprint.md)
- [`stage-1-readiness.md`](../stage-1-readiness.md)
- [`blueprint-implementation.md`](../blueprint-implementation.md)
- [`ryze-playbook.md`](../ryze-playbook.md)
- [`project-memory.md`](../project-memory.md)
