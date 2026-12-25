

## Telegram replacement package validation — 14 December 2026

After the Telegram account replacement fix, the complete Vitest suite passed **76 files / 368 tests**, and the Python worker suite passed **23 tests**. `pnpm check`, `pnpm build:local`, and `git diff --check` also passed. The build retained the existing non-fatal large-bundle warning.

The refreshed Windows source-update package was assembled from the complete current working tree through a temporary Git index. The audit passed with **521 files** and verified ZIP integrity, required files, forbidden-data exclusions, Windows paths, PowerShell ASCII-only and CRLF rules, and both pinned restore-manifest hashes. Package: [`RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip`](/home/ubuntu/work/RyzeFramework-Windows-Stage3-Telegram-Account-Replacement-20261214.zip). SHA-256: `e0c69236aa9a4824c8aadf15c7e7cbf295bc7b38b6a3455365a9be8115261aba`. The embedded temporary source tree is `85fc935fed6c57e25f08c939cc353aa6c2b075f6`.

The package is an unsigned Windows source-update ZIP for `Update-Ryze.cmd`, not an MSI installer. It had not been applied to Windows at the time of this package record. The implementation was subsequently committed and pushed; this package remains historical and is superseded by the later live-testing package recorded below.

## FreeLLMAPI/OpenCode response polling fix — 14 December 2026

The new Telegram-originated two-minute failure was a recurrence of the same user-visible timeout wording documented in the Stage 2 plan, but not evidence that FreeLLMAPI itself exceeded two minutes. The prior Stage 2 incident was historical and later owner-tested successfully almost immediately. Repository tracing confirmed the ordinary Telegram path is `runOpenCodeChat` → `sendOpenCodePrompt`; it does not invoke `governedOpenCodeRunner`, `governedOpenCodeWorkspace`, or self-modification activation.

The confirmed repository defect was an OpenCode API response-shape mismatch. Current `/api/session/{id}/message` entries can be shaped as `{ info: AssistantMessage, parts: Part[] }`, while the adapter only inspected flat top-level assistant metadata. It therefore discarded valid completed assistant replies and eventually emitted the generic two-minute timeout. `server/openCode.ts` now normalizes nested `info`/`parts` entries while retaining the older flat shape and the existing bounded deadline, text-size limit, and tool-call continuation behavior. A focused regression test covers the current nested shape; `server/openCode.test.ts` passes 9/9. Target-Windows live verification remains pending because the connected sandbox has no access to the user's Windows sidecar logs or runtime.

The live-testing package is [`RyzeFramework-Windows-FreeLLMAPI-OpenCode-Polling-Fix-LiveTest-20261214.zip`](/home/ubuntu/upload/RyzeFramework-Windows-FreeLLMAPI-OpenCode-Polling-Fix-LiveTest-20261214.zip), an unsigned source-update ZIP for `Update-Ryze.cmd`, not an MSI. It contains 521 files and passed the package audit, patched-source check, runtime-data exclusion check, and critical restore-file hash checks. SHA-256: `df4c88d2b09c104d826fd494b47c32067ac231637459b8116b1d68d62b672fc0`.


## Phase 0 governed Telegram delivery and Windows live-testing build — 15 December 2026

The governed Telegram execution path is complete through the authenticated worker API. The production route is `/api/worker/v1/inbound` with worker bearer authentication, owner/private-chat authorization, exact `/governed-opencode request <proposal-id>` handling, explicit clean-source verification, immutable source snapshot, workspace materialization, Telegram-bound approval, exact approval validation, execution-grant issuance and atomic consumption, durable governed dispatch, bounded OpenCode process execution, artifact evidence validation, candidate-only revision creation, and the existing `send_message` delivery boundary. Candidate creation leaves the active revision pointer unchanged. The dashboard OpenCode active-session requirement remains separate from this Telegram worker path.

`server/governedTelegramWorkerIntegration.test.ts` proves the production composition through a temporary synthetic Git repository, temporary database state, fake Telegram identities, a controlled fake `opencode` executable, the authenticated HTTP worker server, real workspace and artifact handling, candidate creation, result-command queuing, foreign-chat rejection, invalid/replayed approval rejection, and unauthenticated worker rejection.

Timer delivery now has a durable `delivery_pending` state between local Ryze intake and confirmed Telegram delivery. `TimerStore.acknowledge_delivery()` requires the exact timer ID, task ID, idempotency key, numeric Telegram message ID, and SHA-256 content hash. Only completed Telegram send evidence transitions the timer to `accepted`. Invalid and replayed acknowledgements are rejected. Interrupted `sending` rows recover with the same message identity, and an unavailable callback leaves delivery pending for later reconciliation. Python timer persistence remains separate from the Drizzle/SQLite dashboard reminder store; no shared cross-language SQLite database or additional scheduler was introduced.

The Windows delivery contains `installer/RyzeFramework.iss`, `.github/workflows/windows-installer.yml`, and the corrected `scripts/package-windows-source.py`. The successful GitHub Actions run is [49521533867](https://github.com/mohdnurkhairulnizam/RyzeFramework/actions/runs/49521533867). It audited the source package, compiled the per-user x64 Inno Setup installer on `windows-2022`, generated the manifest, and uploaded the artifacts. The installer uses `PrivilegesRequired=lowest`, installs under `%LOCALAPPDATA%\Programs\RyzeFramework`, keeps persistent data under `%LOCALAPPDATA%\RyzeFramework`, and does not embed credentials.

The final artifact was built from commit `63a99f95b7df0e720274e952ba647e15837fda8e` on branch `ryzegpt`:

- `RyzeFramework-Windows-x64-Phase0.exe`: 10,162,181 bytes; SHA-256 `102B38ED5970A7E985CE16E1844FB08993B427267EAB44C0749E546FE6EF537C`.
- `RyzeFramework-source.zip`: 8,698,919 bytes; SHA-256 `3D278D14804EA5875E9645FB622AD09884EB20950487C123BA7FB2F289BAC095`.

Verification passed with `pnpm check`, `pnpm test` at 86 files and 411 tests, the integrated governed Telegram test at 1 file and 2 tests, Python worker tests at 23 tests, the audited source-package generator, and staged diff checks. The branch was pushed normally to `https://github.com/mohdnurkhairulnizam/RyzeFramework.git`. No Windows 10 client installation or owner HP laptop test was performed. Owner-side testing remains required for installation, first start, migrations, worker startup, restart, update/data preservation, backup/rollback, and uninstall. Automated acceptance used synthetic repositories, fake identities, temporary databases, and a controlled fake OpenCode process; it did not use live Telegram credentials, live providers, or the owner's laptop. Candidate revisions are not activated or promoted automatically.


## TASK 002 owner-confirmed bounded Telegram smoke test — 17 December 2026, 19:54

Using the working `WS2` package `RyzeFramework-Windows-x64-UpdatePackage-f87710c.zip`, the owner confirmed through the Windows file-manifest timestamp that `ryze-live-test-002.txt` was a brand-new file created at 19:54, not merely an earlier matching file reused. The manifest recorded `text/plain · 125 bytes · 17 Dec 2026, 19:54`.

The exact file was verified at 125 bytes with SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa` and delivered as a Telegram document to the originating private chat. The activity log shows correct bounded parsing, exact-file queueing, same-chat acknowledgement, and a separate post-acknowledgement confirmation. No unrelated `safe-note.txt` attachment was sent and no persistent memory, skill or configuration change occurred.

Disposition: **PASS — owner-confirmed bounded Windows/Telegram smoke test.** This closes the live TASK 002 blocker for the tested package lineage. It does not close WS2 executable-skill activation, VM containment, descendant-process, network-isolation or full lifecycle gates; the overall project remains **STAGE 3 INCOMPLETE**.

## WS2 provider-neutral bundle hardening — 17 December 2026

The next safe WS2 slice is implemented in `server/sandboxRunBundle.ts`. A governed executable-skill run bundle now materializes a distinct writable `output/` directory, records the bundle protocol version and output root in `run-request.json`, validates revision evidence digests as lowercase SHA-256 values, and records a recomputable `bundleContentDigest`. `verifyExecutableSkillRunBundle()` provides a pre-launch tamper check over the exact bundle contents. Focused bundle/boundary tests pass 16/16 and TypeScript validation passes.

This does not enable a Windows executable-skill provider. Hyper-V/VM identity, runtime and launcher digests, network configuration, independent network denial, filesystem/descendant/cancellation proofs, Windows lifecycle, and owner approval remain required before activation. The diagnostic Hyper-V package remains installed-disabled and must not be counted as Windows acceptance.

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


## Owner-confirmed Telegram group listening — 18 December 2026

The owner confirmed the complete group-listening lifecycle on Windows using the WS2 update package lineage ending in commit `ba2a9c9e8352c318c964356fcaf55822971eded8`. The verified sequence was: an addressed `@Ryze_Victus hello` started the group-specific activation prompt; a plain, unmentioned `5min` reply selected the duration; subsequent ordinary unmentioned group messages were handled during the active window; and the worker/server routing no longer required a second mention.

The final defect was in `worker/ryze_telegram_worker.py`: it discarded every unmentioned group message before sending it to the authenticated server API. The worker now forwards group text events, while `server/workerApi.ts` remains the authority that ignores inactive groups, accepts pending duration choices, and processes active listening windows. This preserves the security boundary while enabling the requested behavior.

Owner-tested package: `RyzeFramework-Windows-x64-UpdatePackage-ba2a9c9.zip`; SHA-256 `2ab93f2019d90f7a8a9f4bf51492307ead673ae0b4197fc5ddbb86cfecc37243`; 714 files; package audit PASS. Repository evidence: Python worker tests 11/11, focused server group/timer tests 23/23, TypeScript check PASS. This is owner-confirmed Telegram functionality evidence; it does not close WS2 executable-skill containment, Hyper-V/VM, or the overall Stage 3 gates.


## Project stage alignment and expanded OpenCode capability plan — 18 December 2026

The canonical terminology and status alignment report is [`project-stage-alignment-report-2026-12-18.md`](./project-stage-alignment-report-2026-12-18.md). It preserves the origin blueprint as the baseline, records Stage 1 as closed for sequencing/foundation scope, Stage 2 as closed with owner approval for its documented identity and memory scope, Stage 3 as incomplete, and Stage 4 as future design work.

The report defines stage, phase, milestone, workstream, work package, slice, gate, checkpoint, evidence class, and live acceptance so future handoffs do not use these terms interchangeably. It also records the expanded OpenCode capability plan: capability inventory, owner-controlled modes, L0_READ through L6_SELF_EVOLUTION permission levels, checkpoints, rollback, cancellation, redaction, network controls, stale-identity checks, emergency stop, and explicit acceptance gates.

Direct-host execution remains an owner-authorized uncontained mode. It is not verified isolation and is not WS2 security evidence. Hyper-V remains an optional verified security boundary. The owner-confirmed Telegram group-listening behavior remains closed only for that tested capability and package lineage; overall Stage 3 remains incomplete.

## Two-layer Ryze AI architecture and replaceable model providers — 18 December 2026

The owner clarified the target architecture in [`ryze-two-layer-ai-architecture.md`](./ryze-two-layer-ai-architecture.md). Ryze is the high-layer AI brain, planner, supervisor, verifier, and final-answer layer. NerdAgent is the first governed sub-agent implemented through OpenCode. FreeLLMAPI is a selectable model-provider service beside Ryze and NerdAgent, not the authority over Ryze. Future providers include Ollama and other owner-approved local or OpenAI-compatible providers.

The planned flow is owner request → Ryze planner → validated goal/task contract → NerdAgent/OpenCode → selected model provider and approved tools → structured execution result → Ryze verification and final furnishing. The planner must generate a detailed task contract instead of merely copying the owner's raw prompt to OpenCode. Future sub-agents may be coordinated by NerdAgent but require explicit Ryze-governed owner/task/delegation bindings.

The next Manus continuation instructions are in [`NEXT-MANUS-CONTINUATION-PROMPT.md`](./NEXT-MANUS-CONTINUATION-PROMPT.md). They authorize autonomous continuation on `WS2` without routine confirmation, while preserving all existing gates and honest Stage 3 status.

## Owner-reported Telegram wrong-file resend — 24 December 2026

In the owner's live Telegram test, Ryze generated a Malaysia news PDF (`malaysia-news-20261224.pdf`) and reported that it was saved at `C:\Users\mohdn\AppData\Local\Temp\malaysia-news-20261224.pdf`. The owner then asked, “send the file here. i want to read it now”; Telegram delivered `safe-note.txt`. The owner clarified, “no not this safe-note.txt file again. i want the PDF file u just created”; Ryze delivered `safe-note.txt` again. The attached activity evidence marks both sends as completed and bound to the originating private chat.

Disposition: **OWNER-REPORTED FAIL; SOURCE-LEVEL CAUSE CONFIRMED AND FIXED, WINDOWS LIVE TEST PENDING.** In the inspected `gptWS6` code, generic wording such as “send the file here” fell through to a latest-inbound-file selector, which could return `safe-note.txt`. The correction then contained “file again”, which also matched the broad resend detector; the requested PDF was reported at a Windows Temp path but was not represented as a Ryze-managed, same-chat file record. Ryze therefore had no verified PDF identity to deliver and resent the unrelated retained file. The fix now asks which file for ambiguous resend requests, resolves explicit PDF/filename targets only against retained files bound to the same owner/chat/sender, limits “just created” PDF matches to generated artifacts, and returns a clear no-send response when no matching retained PDF exists. Regression coverage proves the safe-note is not resent and a matching retained generated PDF is selected. Validation on `gptWS6`: `pnpm check` passed; focused Telegram file tests passed 25/25; full suite passed 810 tests with 23 skipped. The fixed source has not yet been applied to the owner's Windows installation or verified in a live Telegram session; no commit or push was made.

## Fresh Windows installation dependency automation — 24 December 2026

The owner requires fresh Windows installations to set up required runtimes automatically, with no separate manual dependency download, installation, or `Setup-BrowserUse.cmd` run. The fresh-install path already called `Install-MemPalaceRuntime.ps1` before `.env` creation and `Install-BrowserUse.ps1` during install; the missing branch was a machine with no usable Python 3.12 and no working `winget`.

`Install-MemPalaceRuntime.ps1` now tries user-scoped winget and, if unavailable or unsuccessful, downloads the official Python 3.12.10 x64 installer from Python.org, requires a valid Authenticode signature from the Python Software Foundation, silently installs per-user, refreshes PATH, and verifies `py -3.12` before creating the isolated runtime. `Install-BrowserUse.ps1` uses the already prepared MemPalace venv's Python executable to create Browser Use's separate environment, avoiding a dependency on `py.exe` PATH propagation between installer processes; it installs pinned `browser-use==1.0.12` and local Chromium. Locked Ryze dependencies and the FreeLLMAPI sidecar are also part of the main install sequence. Internet is required. Provider credentials, owner password, Telegram authorization, and any requested Browser Use cloud sign-in remain owner setup rather than package dependencies.

The first full regression pass exposed an interaction in the Telegram tests: a newer generated PDF was selected as the “latest generated artifact” for a later Markdown-to-PDF conversion. `getLatestGeneratedTelegramFile` now restricts its result to `text/markdown`, matching the conversion contract. Final sandbox checks: `pnpm check` passed; full Vitest passed 811 tests with 23 skipped; Python worker tests passed 26/26; `pnpm build:local` passed with the existing non-fatal large-bundle warning; Windows setup-script tests passed 4/4 and Telegram file-transfer tests passed 25/25. The environment is Linux and has no PowerShell runtime, so Authenticode verification and a real clean Windows installation were not executed; Windows live installation remains owner verification.

## Owner-provided fresh-install log: Browser Use launcher failure — 24 December 2026

The owner attached the fresh-install transcript from package `28c78faa`. It confirms the Node ZIP fallback succeeded, winget installed Python 3.12.10, and the MemPalace venv and dependencies completed; the main installer then failed at Browser Use setup with `Python Launcher was not found`. The Browser Use child PowerShell process could not rely on the parent installer's refreshed PATH/launcher discovery, so the earlier claim that all fresh-install dependencies were automated was premature.

Correction on `gptWS6`: Browser Use now takes its bootstrap interpreter from `%LOCALAPPDATA%\RyzeFramework\mempalace-runtime\venv\Scripts\python.exe`, which the immediately preceding installer step already creates and verifies. It validates that interpreter is Python 3.12 and creates Browser Use's separate venv directly from it; it no longer depends on the parent process exposing `py.exe`. Focused Windows installer-script tests pass 4/4 and `pnpm check` passes after this change. The corrected package must be built from a new release snapshot; actual Windows re-test remains required. The older `28c78faa` package is known to fail at Browser Use setup and should not be used for fresh-install acceptance.

## Telegram Chat-only sub-admin group mentions — 24 December 2026

The owner reported that a Chat-only sub-admin could not get Ryze to respond to a group mention. The server-side inbound authorization already permits an authorized Chat-only sub-admin to use ordinary conversation when the message is addressed; it rejects unaddressed group messages. The worker previously relied on Telethon's `mentioned` flag for username mentions, so an explicit `@<connected-account-username>` could be treated as unaddressed if that flag was absent. `worker/ryze_telegram_worker.py` now also matches the connected Telegram account's exact username case-insensitively, while retaining the mention flag and reply-to-Ryze checks. `server/telegramFileTransfer.test.ts` covers addressed Chat-only acceptance and unaddressed rejection; the full file passed 26/26, Python worker tests passed 12/12, `pnpm check` passed, and `git diff --check` passed. These are sandbox regression results, not a live Telegram or target-Windows acceptance test; the owner should verify with the actual connected account username in a group. Group listening remains time-limited.


## Ryze architecture continuation — provider parity and authorized host fallback — 25 December 2026

On `gptWS6`, the planner now refuses to create a complex-task plan when the selected planning provider is not FreeLLMAPI or its model alias is not `auto`, matching the current OpenCode/NerdAgent dispatch profile. This prevents the earlier silent mismatch where Ryze could plan on Ollama while NerdAgent executed through FreeLLMAPI; Ollama specialist dispatch remains a later-stage feature. The tests prove provider/model mismatches fail before sending a planning request.

The owner-authorized unsafe-host provider is now reachable through sandbox-boundary discovery when the configured OS boundary is unavailable or fails its probe, and through governed executable-skill staging/testing. Its evidence explicitly says `UNCONTAINED HOST MODE`; network egress, filesystem isolation, and descendant-process control remain marked unverified, so it is never reported as a passing sandbox. Existing exact approval and evidence requirements for executable-capability testing and activation remain in place. `pnpm check` passed; focused planner, sandbox-boundary, unsafe-provider and executable-skill tests passed 74/74; `git diff --check` passed. No Windows live acceptance was performed, and no commit, push, or installer build was made.

This is an incremental implementation, not completion of all newly approved architecture decisions. Parallel independent-specialist planning/dispatch, the distinct post-specialist Ryze verification pass, comprehensive durable logging for every action attempt/outcome, and the approved GitHub repository clone/review/install/run lifecycle still require implementation and tests. The existing sequential researcher-then-implementer flow and previous Telegram mention fix remain unchanged.


## Owner report: installer missing install/update choice — 25 December 2026

The owner reported that the `RyzeFramework-Windows-x64-Phase0.exe` from artifact run `51639307091` did not present the desired new-install/update options. The file-role distinction is: the `.exe` is the interactive Inno Setup installer; `RyzeFramework-source.zip` is an audited source package for manual `Install-Ryze.cmd` or `Update-Ryze.cmd`; `RyzeFramework-Windows-x64-UpdatePackage.zip` is the direct update payload for an existing installation only. The Phase0 executable is not the update ZIP.

Inspection of the exact run artifact's embedded source ZIP confirmed that its `.iss` contained the custom choice page, but the page was attached after Inno's directory-selection page. The owner-reported runtime behavior could not be reproduced in the Linux sandbox. The fix moves the choice page immediately after Welcome, forces the directory page to remain visible, validates the selected mode against the chosen folder's `.env`, names the executable `RyzeFramework-Windows-x64-Installer.exe`, documents the three artifact roles in the build output, and records both modes in the manifest. The Windows installation guide and a 3-test wizard regression were added. The focused test passed 3/3; `pnpm check` and `git diff --check` passed. A full Vitest run was interrupted (`prompt_closed`) and has no valid final result.

No new `.exe` had been compiled when this record was first prepared; the sandbox has no Inno Setup compiler or Windows runtime. On 25 December 2026 at 10:17 +08:00, the owner explicitly authorized an installer-only commit/push to `gptWS6` and a Windows CI build. The CI result must be checked before treating the corrected executable as available. The older Phase0 artifact is not the corrected installer, and no owner Windows installation/update test is claimed.
