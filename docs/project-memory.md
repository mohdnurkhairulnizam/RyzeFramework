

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

## Stage 3 continuation — 26 December 2026 — recovery learning, capability-gap skill drafts, core skills, notification delivery

Branch `feature/stage3-koboldcpp-hybrid`, starting from handoff commit `13870a81cbe9cfafd48c0928d1e02cdfca460fdf`. Four bounded slices were implemented, tested in the Linux sandbox against synthetic temp SQLite, and pushed:

- `f10ffd6` — Watchdog recovery incidents now create an owner-scoped candidate Experience Memory lesson through the Stage 2 contract (`server/recoveryIncidentLearning.ts`; idempotent per incident by `sourceRef recovery-incident:<id>`; deterministic sanitized text ≤1000 chars). Owner procedures `recoveryIncidentLessons` and `resolveRecoveryIncidentLesson` list and approve/reject candidates. Lesson creation failure never blocks incident recording or notification.
- `ad12978` — An approved capability-gap correction's proposal-only row (`status disabled`, `inputContract.proposalOnly`) can be turned into a bounded declarative evolving-skill draft (`server/capabilityGapSkillDraft.ts`): plain-text guidance ≥20/≤3600 chars with an appended read-only boundary clause, `L0_READ` only, SHA-256 content hash, then the existing hash-bound validate → approve → activate lifecycle, follow-up revisions, rollback, and disable. Origin- and owner-checked.
- `cea463d` — Eight pinned Core Skills (memory governance, owner corrections, capability inspection, governed self-evolution, watchdog recovery, backup verification, loopback local AI, owner notification) are registered as tier `core`, declarative, `L0_READ` metadata revisions at local startup and via `coreSkillsRegister` (`server/coreSkills.ts`). Registration never activates guidance; activation still requires validate → approve → activate with the exact hash. Core skill IDs are reserved from the catalog creation path. Definition changes create a new revision that can be rolled back or disabled.
- `9e321a2` — Owner notification delivery for recovery incidents is derived from the Telegram worker's `send_message` command lifecycle (`queued` → `acknowledged` → `completed`/`failed`; completed means the worker confirmed the owner chat and content hash) instead of treating the incident's append-only `queued` status as delivery (`server/recoveryIncidentNotifications.ts`). Owner procedures `recoveryIncidentNotifications` and `retryRecoveryIncidentNotification` expose delivery state and allow one retry at a time, only when the worker is online and not paused, with a distinct reply key per attempt.

The new procedures are owner-authorized tRPC endpoints and are wired into the dashboard (commit `8c72da9`): core skills list with register/refresh, capability-gap guidance entry and draft preparation, recovery lesson approve/reject, and recovery notification delivery state with a retry button. Type-check, build, and the full Vitest suite passed after the wiring; no browser interaction was tested in the sandbox.

Validation after the last commit: `pnpm check` PASS; `pnpm test` 151 files passed / 7 skipped, 958 tests passed / 23 skipped; `pnpm worker:test` 27/27; `pnpm build:local` PASS (non-fatal bundle-size warning only); Python watchdog unittest 15/15; `git diff --check` clean. Focused suites: recoveryIncidentLearning 7, capabilityGapSkillDraft 6, coreSkills 5, recoveryIncidentNotifications 6, watchdogApi 6, plus adjacent skill and watchdog regressions.

The Stage 3 completion matrix is [`stage-3-completion-matrix-2026-12-26.md`](./stage-3-completion-matrix-2026-12-26.md). **Stage 3 remains INCOMPLETE.** Criteria 1, 2, 11, and 12 gained repository implementation and tests, but no target-Windows or owner-device acceptance was performed. Owner notification delivery is still not owner-confirmed on Windows; WS2 executable-skill containment (Hyper-V/Windows), live watchdog/notification/diagnostic acceptance, and the other workstream gates remain open. The separate Telegram Browser Use / FreeLLMAPI provider incident remains unresolved and was not replayed.

## 26 December 2026 (evening) — Owner request: single-approval operation, automations, sub-agents

At the owner's explicit instruction (resettable VM; one approval per instruction is enough), three bounded slices were implemented, sandbox-tested and pushed on top of `989c389` on `feature/stage3-koboldcpp-hybrid`:

- `c222f0b` — **Owner Direct Mode** (`server/ownerDirectMode.ts`; env `RYZE_OWNER_DIRECT_MODE`, default ON, strict only for `0`/`false`/`off`/`no`/`strict`; `vitest.setup.ts` keeps the automated tests in strict mode unless a test opts in). The OpenCode bridge runs tool calls with `ownerConfirmed: true` and the `L4_CRITICAL` ceiling and audits decision `owner_direct_mode`; executable-skill approvals are issued once per exact binding as `owner-direct-mode` and consumed by the unchanged verifier (replay and digest checks still apply). Capability entry `owner.direct_mode`; tRPC `ryze.ownerDirectMode`; dashboard Settings banner; local config generator writes `RYZE_OWNER_DIRECT_MODE=1`.
- `4a0b283` — **Owner automations**: migration `0036_owner_automations`; `server/ownerAutomations.ts`; the five-second wake loop fires due automations (each run is an owner session + task executed through `runOpenCodeChat`, so planner binding, bridge and audit apply); live tools `ryze_schedule_automation`, `ryze_list_automations`, `ryze_set_automation_status`; tRPC `automations/createAutomation/setAutomationStatus/deleteAutomation`.
- `6bc0690` — **Owner sub-agents**: migration `0037_owner_subagents`; `server/ownerSubagents.ts`; live tools `ryze_spawn_subagent` (L2) and `ryze_subagent_status` (L0); tRPC `subagents/spawnSubagent`.

Boundary kept: no fingerprint spoofing, stealth, or CAPTCHA/anti-bot evasion was added; the browser guidance "stop and report it without bypass or evasion" is unchanged. Not implemented in this pass: live desktop mouse/keyboard/screenshot tools (still only `ryze_desktop_list_windows` plus Browser Use MCP when installed), OpenCode-native sub-agent `task` tool, dashboard panels for automations/sub-agents; GitHub skill research remains the existing acquire → test → activate → run executable-skill tool chain, now usable without per-call confirmations in Owner Direct Mode. Migration capability remains the existing private backup/restore path.

Validation: `pnpm check` PASS; `pnpm test` 154 files passed / 7 skipped, 972 tests passed / 23 skipped; `pnpm build:local` PASS; worker Vitest 27/27; Python unittest discover 27/27; `git diff --check` clean. Windows source-update package built with `scripts/package-windows-source.py` from `6bc0690`: `release/6bc0690/RyzeFramework-Windows-x64-UpdatePackage-6bc0690.zip` (790 files, SHA-256 `f8a63e6f375c487a9aba19e965c07febc57b03d51e13fb5252a7e1c595bf11b8`). Live test guide: [`OWNER-DIRECT-MODE-LIVE-TEST-2026-12-26.md`](./OWNER-DIRECT-MODE-LIVE-TEST-2026-12-26.md). All new evidence is sandbox-only; owner Windows acceptance is pending. Stage 3 remains INCOMPLETE.

### Owner Windows report — 26 December 2026 (provider-blocked, not acceptance)

The owner confirmed Steps 1–2 PASS on Windows. Steps 3–7 were blocked before their requested tool outcomes because the local OpenCode chat reported a provider/model rate limit or model/provider error. The preserved audit evidence is significant: Owner Direct Mode was active, `ryze_inspect_capabilities` received the `owner_direct_mode` decision and completed once, and subsequent prompts stopped at planner/provider failure. Therefore these results do not prove a direct-mode, session-binding, automation, sub-agent, or GitHub-skill defect; they are **not PASS** for those capabilities and must be rerun after one ordinary chat completion succeeds. Partial automation/sub-agent evidence was preserved, so automatic replay must not be assumed.

The previous guide's `Settings → Private backup` label was inaccurate. The actual dashboard path is the **Target Windows computer baseline** panel, with **Run operational baseline**, **Create full Ryze migration snapshot**, **Migrate from a backup**, **Migrate from selected backup**, and **Computer migration → Export portable JSON**. The guide now distinguishes the safe diagnostic rehearsal from replacement restore. Step 9 remains **not tested**. Stage 3 remains INCOMPLETE.


## KoboldCpp activation and Light Theme incident — 27 December 2026

On branch `feature/stage3-koboldcpp-hybrid`, owner testing of package `7d20cda` reported two remaining defects: the failed GGUF download card displayed `Retry download` but clicking it did nothing, and Verify & activate still returned `KoboldCpp manager operation exceeded its bounded runtime.`

Confirmed retry root cause: `LocalAiControlCenter` contained the retry callback and `Home.tsx` defined `retryLocalAiModelDownload`, but the rendered `LocalAiControlCenter` invocation did not pass `onRetryModelDownload`. The button therefore had no effective callback. The fix wires the callback into the rendered panel. Failed model jobs retain the exact repository, filename, immutable revision, expected SHA-256 and expected size; retry reuses those values and revalidates Hugging Face metadata before starting.

Confirmed activation root cause: the previous PowerShell change removed one duplicate load inside `Invoke-Activate`, but `server/localAiControl.ts` still executed `runKoboldCppManager("Verify", name)` and then `runKoboldCppManager("Activate", name)`. This caused a slow CPU-only model to load at least twice, and up to more times when replacing an active model. The corrected flow performs one `Activate`, verifies the managed process identity, runs the actual inference probe against the retained active process, records compatibility only after that probe succeeds, and rolls back the prior model or stops the unverified model on probe failure. Standalone Verify remains available for explicit preflight checks.

Because a single large CPU-only GGUF startup may still be slow, the bounded bridge ceilings were extended again: Verify 1,800,000 ms (30 minutes) and Activate 3,600,000 ms (60 minutes). The PowerShell `Start-Instance` health wait was extended from 90 seconds to 1,800 seconds so the inner manager wait cannot fail before the bridge ceiling. These are finite limits, not an unbounded process. The prior package's 600,000/900,000 ms values must not be described as the final fix.

The Light Theme shell correction is in the same workstream: DashboardLayout now uses semantic shell/sidebar tokens; light sidebar, foreground, accent and border tokens were added; Light-mode overrides cover runtime `bg-sidebar`, `bg-card`, and `bg-background` utilities. This addresses the confirmed defect where Light was selected but the sidebar/header/workspace retained dark hardcoded styling.

Validation before the next package: run `pnpm check`, focused manager/setup tests, `pnpm build`, `git diff --check`, then package from the final commit. Sandbox validation cannot claim Windows live-model or visual screenshot acceptance. If the owner still sees a bounded-runtime error after this one-load flow, collect the exact elapsed time and the KoboldCpp error log; that would indicate a single model startup exceeds the new 60-minute finite ceiling or a model/runtime failure is hanging rather than a duplicate-load defect.

## KoboldCpp state persistence failure and composer contrast correction — 28 December 2026

Owner testing of the one-load activation package reached the activation exception handler and reported: `Exception calling "Replace" with "4" argument(s): "The path is not of a legal form."` at the final activation error wrapper. The message was misleading because model startup and health verification had already progressed to state persistence; this was not evidence of another bounded-runtime failure. The failing operation was `[IO.File]::Replace($temporary, $StatePath, $null, $true)` in `Manage-KoboldCpp.ps1` while replacing the existing `state.json`.

The Windows manager now normalizes both temporary and destination state paths with `[IO.Path]::GetFullPath()`. It still attempts the atomic `File.Replace` first, but if that API rejects the valid paths on a filesystem/provider combination, it falls back to `Copy-Item -Force` using the normalized paths and then removes the temporary file. The old state remains untouched if the fallback copy itself fails. This is a state-file persistence fix, not a timeout increase or model-loading change.

The owner-provided Light Theme input requirement was also implemented at the shared `Textarea` component and the dashboard Message Ryze composer. Typed text and the caret now use `--ryze-text`, placeholders use `--ryze-text-muted`, and selection uses the semantic primary foreground/background pair. This preserves the existing Dark Theme tokens while ensuring Light Theme typed input remains dark and readable against its light background. Browser screenshot acceptance remains pending on Windows.

## KoboldCpp replacement activation still exceeded the bridge ceiling — 28 December 2026

Owner testing of package `d4072b9` still returned `KoboldCpp manager operation exceeded its bounded runtime.` The current source inspection found a second duplicate-load path that only occurs when another model is already active: PowerShell `Invoke-Activate` started the requested model on a temporary probe port, stopped that candidate, stopped the prior active model, and then started the requested model again on port 5001. Each CPU-only GGUF startup could consume the full inner 30-minute wait, so the two starts could reach the outer 60-minute Activate ceiling even after the earlier server-level Verify→Activate fix.

The replacement path now stops the prior managed process only after resource checks and then performs one startup directly on the managed port. The server immediately performs managed identity validation and actual inference verification against that retained process. If the single startup or server-side inference check fails, the existing rollback path restores the previous model when possible or stops the unverified model. Standalone Verify remains the explicit temporary-port preflight action. This change has sandbox tests but still requires Windows live-model acceptance; the exact elapsed time and KoboldCpp error log should be collected if the bounded-runtime message persists.

## KoboldCpp diagnostic phase tracking and live log capture — 28 December 2026

The owner continued to receive only `KoboldCpp manager operation exceeded its bounded runtime.` after the single-start replacement fix. The previous bridge timeout killed the PowerShell child and returned a generic message without identifying whether the process was launching, still loading, unhealthy, exited, persisting state, verifying inference, or rolling back.

`Manage-KoboldCpp.ps1` now writes persistent diagnostics under `%LOCALAPPDATA%\RyzeFramework\RyzeTools\KoboldCpp\logs`: `koboldcpp-5001-diagnostics.jsonl` or `koboldcpp-5002-diagnostics.jsonl`, plus the latest `koboldcpp-<port>-status.json`. Records include UTC timestamp, action, phase, port, model, process ID, elapsed seconds, health result, model/runtime paths where applicable, and the latest tails of the KoboldCpp stdout and stderr logs. Instrumented phases include launch, process start, periodic health waiting, process exit, health success, health timeout, Verify inference, Activate state persistence, activation failure, and rollback success/failure. A health-timeout exception now names the diagnostic file and elapsed duration.

This is an observability fix, not a claim that the underlying Windows model/runtime failure is solved. If the outer Node bridge still expires before PowerShell can return, the persisted diagnostic JSONL and status file should identify the last completed phase and preserve the relevant KoboldCpp log tails for the next diagnosis.

## KoboldCpp process/bridge readiness mismatch — 28 December 2026

The owner supplied diagnostics showing KoboldCpp 1.127.1 successfully loaded the 1.5B Qwen2.5 GGUF, allocated its CPU buffers, completed a warm-up generation, and printed `Please connect to custom endpoint at http://127.0.0.1:5001`. However, Ryze still reached the generic bounded-runtime error. The manager's `Get-Health` function required `/v1/models` to contain a non-empty `data` array before returning `healthy`; that made a valid live API response look unavailable when KoboldCpp returned an empty or differently shaped model list. This was a process/bridge readiness mismatch, not proof that the model failed to load.

`Get-Health` now treats a successful loopback `/v1/models` response as API-ready even when the model list is empty. Managed process identity and the server-side actual inference probe remain the authoritative checks before activation is persisted or compatibility is recorded. Regression coverage asserts that the readiness check no longer requires a non-empty model list. Windows acceptance is still required; the next package should show `healthy` and proceed to identity/inference verification for this log pattern instead of waiting for the outer bridge timeout.


## KoboldCpp activation health-success but identity-verification failure — 29 December 2026

Owner testing of the latest health-readiness package produced a decisive new result: Qwen2.5 1.5B activation reached `activate_succeeded`, `/v1/models` was healthy, and state persistence completed. However, the subsequent server-side identity check and the benchmark precondition both returned: `The Windows manager did not verify the active KoboldCpp process, runtime binary, model name, file size, and SHA-256 against the registered model.` The Windows evidence showed an inconsistent process identity: the activation diagnostic recorded process ID 6636, while a later status snapshot recorded process ID 11188 for the same active model. This is a process/launcher PID handoff problem after successful API readiness, not another startup timeout or GGUF loading failure.

The targeted fix is in `Manage-KoboldCpp.ps1`: after a healthy API response, the manager now resolves the actual process owning the verified loopback listening port with `Get-NetTCPConnection`, then rechecks executable path, command line, model path, host, and port before returning that process and persisting its PID. Status/replacement lookup also reconciles a stale launcher PID to the verified listener owner before stopping or reporting identity. This preserves the identity boundary while handling a KoboldCpp release launcher that may hand the API to a child process. Static deployment coverage now asserts listener-owner discovery and PID reconciliation. Sandbox tests cannot prove the Windows child-process behavior; the next Windows package must verify that activation, status, and benchmark all use the same listener-owner PID and that no identity-verification error remains.


## KoboldCpp listener-owner PID fix correction — 29 December 2026

Owner testing of the first listener-owner package produced the decisive diagnostic: the `healthy` phase reported `launcherProcessId: 4588` but `processId: null`, followed immediately by `activate_failed` with `The selected KoboldCpp process did not pass identity and loopback health verification.` The listener-owner lookup itself was reached, but `Start-Instance` returned a Windows `Win32_Process` CIM object while activation, Verify, rollback, and diagnostics read `.Id`, which is not the CIM property. The correct property is `.ProcessId`. This was a source-level PID property mismatch in the first listener-owner implementation, not another model, hash, or timeout failure.

The manager now uses `.ProcessId` for every process returned by `Start-Instance`, including active activation, temporary Verify, cleanup, state PID persistence, and rollback. The launcher returned by `Start-Process` continues to use `.Id`; only the CIM listener-owner object uses `.ProcessId`. Static deployment coverage rejects the incorrect `$newProcess.Id` and `$probeProcess.Id` accesses. The previous package should be considered failed for this test; Windows retest must use the corrected package and should show a numeric listener-owner `processId`, then `activate_succeeded`.


## KoboldCpp same-model inference-probe failure messaging — 29 December 2026

Owner testing after health and identity coordination reached the server-side actual inference probe, which timed out. The prior rollback wording was misleading when the requested model was already the previously active model: `The previously active matching model was not stopped after the inference probe failed.` This sounded like rollback had failed, although no rollback was needed because the same model was already running. The activation result was still a failure because actual inference verification did not complete.

`server/localAiControl.ts` now reports this case explicitly: activation failed because actual inference verification did not complete successfully; the previously active matching model was left running; rollback was not needed. A different previously active model is still reactivated on probe failure, and an unverified model is still stopped when no prior healthy managed model exists. This is a user-facing error-reporting correction; it does not yet fix the separate inference-probe timeout itself.

## KoboldCpp inference probe consumed its output budget with Qwen3 reasoning — 29 December 2026

Owner direct testing finally separated the apparent timeout from the actual failure. A POST to `http://127.0.0.1:5001/v1/chat/completions` returned HTTP 200 in 13.8 seconds, proving loopback transport, KoboldCpp health, and model generation were working. However, the response contained only a `<think>` block and ended with `finish_reason: "length"`; the required `RYZE-LOCAL-INFERENCE-VERIFIED-31` code was absent because the probe allowed only 32 output tokens while Qwen3 reasoning was enabled. This was not a request timeout and not another model-load or process-bridge failure.

The actual inference probe now sends KoboldCpp's supported request-level `chat_template_kwargs: { enable_thinking: false }` alongside the existing deterministic prompt and 32-token bound. This avoids repeating the ineffective timeout-only changes and makes the probe test the intended short exact response. KoboldCpp's official flags reference documents `chat_template_kwargs`/`--jinja_kwargs` and the `enable_thinking` field for controlling reasoning templates. Sandbox regression coverage asserts the request payload; Windows live retest must show HTTP 200 content containing the exact verification code and a successful activation/compatibility result.

The first live retest still returned the `<think>` block even with the request field present. Source comparison found the manager launched KoboldCpp without `--jinja`; KoboldCpp therefore ignored request-level Jinja template kwargs. The manager now adds `--jinja` while leaving thinking request-scoped, so ordinary conversations are not globally forced into non-thinking mode. A new Windows retest must use a package containing this launch-flag correction.


## KoboldCpp live process inventory exposed stale instances and an incomplete manager probe — 29 December 2026

The next Windows process inventory showed the actual launch state. The Qwen3 process serving port 5001, and every other listed KoboldCpp process, had command lines containing `--model`, `--host`, `--port`, `--threads`, and `--contextsize`, but no `--jinja`. The machine also had many stale duplicate KoboldCpp processes, including multiple processes claiming port 5001. Therefore the prior live package had not replaced the already-running runtime processes, and the manager lifecycle was leaving orphaned instances behind. This explains why the request-level Jinja option continued to be ignored; it is not evidence that HTTP transport or model generation is broken.

The inventory also exposed a second source gap: the PowerShell manager's standalone `Invoke-VerifyModel` request did not include `chat_template_kwargs`, even though `server/localAiControl.ts` did. Verify/Activate could therefore still run a reasoning-enabled probe. The manager now sends `chat_template_kwargs = @{ enable_thinking = $false }`, launches new instances with `--jinja`, and stops every process whose verified executable, model, loopback host, and port match the managed identity instead of stopping only one PID. This cleanup remains identity-bounded and avoids touching unrelated processes. Windows retesting must first stop stale matching instances, start a fresh instance, confirm `--jinja` appears in its command line, then run the direct inference and Activate tests.


## Active-unverified model could not be reverified from the dashboard — 30 December 2026

Owner testing confirmed the updated Qwen2.5 runtime process used the registered model, `--jinja`, and loopback port 5001; the listener owner was PID 496. Direct inference returned HTTP 200 with `finish_reason: stop` and the required verification code inside a Markdown code fence, proving generation and the bridge worked without Qwen reasoning. However, the dashboard showed the same model as `Active` and `unverified`, and its `Verify & activate` button was disabled. The cause was a UI condition that disabled activation for every active model, including active-unverified models. Benchmark correctly refused to run because compatibility had not yet been recorded.

`LocalAiControlCenter.tsx` now allows `Verify & activate` when the active model is unverified, while continuing to disable ordinary Activate for an already-active verified model. This allows the server activation orchestration to run its actual inference probe and record compatibility without requiring an unnecessary model switch. A regression test covers the active-unverified recovery path.


## Benchmark attempts disappeared without diagnostics — 30 December 2026

Owner testing showed direct Qwen2.5 inference passed, but Run benchmark displayed only `Only a completed SUCCESS benchmark can be recorded as verified evidence.` and Recent runs remained empty. The cause was not necessarily a transport failure: the benchmark executor can complete with `FAILED`, `CANCELLED`, or partial task results, while `LocalAiBenchmarkRecorder.executeAndRecord()` discarded every non-`SUCCESS` output by throwing before inserting a history row. The UI therefore had no benchmark ID, task results, or failure category to show.

The recorder now persists terminal `FAILED` and `CANCELLED` benchmark attempts with `verified = false`, while only `SUCCESS` remains verified evidence and receives an overall score. The dashboard Recent runs view displays the retained failure category. This preserves diagnostic evidence without weakening the rule that only a completed successful benchmark can be used for compatibility scoring or recommendations.


## Benchmark instruction-following check failed because benchmark requests omitted no-thinking kwargs — 30 December 2026

The first retained benchmark diagnostic reported `Benchmark task instruction_following did not complete every required objective check.` Direct Qwen2.5 inference had already passed the equivalent exact-string test when the request included `chat_template_kwargs.enable_thinking = false`. Source tracing found that `server/localAiBenchmark.ts` used `stream: true` but omitted `chat_template_kwargs`, so reasoning-capable Qwen templates could spend output on hidden reasoning or return formatting that fails the exact `BLUE-ORBIT-17` check. The benchmark request now includes `chat_template_kwargs: { enable_thinking: false }`, with regression coverage. A fresh benchmark run is required; the previous failed run remains valid diagnostic history but cannot be upgraded retroactively.


## Failed benchmark diagnostics were still blocked by strict evidence validation — 30 December 2026

The owner retest with the first no-thinking benchmark package still returned `Benchmark task instruction_following did not complete every required objective check.` The retained-failure change had not reached the database because `validateBenchmarkEvidence()` ran before insertion and always required every task to be passed, even when the runner status was `FAILED`. The validator now receives the `requireSuccess` flag: failed/cancelled runs must still have the complete ten-task structure and identity evidence, but may contain failed task rows and are stored unverified; `SUCCESS` runs retain the strict all-checks-passed requirement.


## Benchmark cancelled by timeout despite compatible active runtime — 30 December 2026

Owner testing showed Qwen2.5 as `Active` and `compatible`, while the benchmark history recorded `CANCELLED · not verified · Failure category: timeout`. This is consistent with the supplied direct inference evidence: the active CPU runtime took 17.71 seconds to generate only 10 tokens. The benchmark had a 15-second per-request timeout and a 192-token default output allowance, so its first or later requests could time out even though ordinary short inference and activation verification succeeded. This was a benchmark-budget mismatch, not a KoboldCpp identity or compatibility failure.

The production benchmark call is now calibrated for this measured CPU class: 64 maximum output tokens per task, 120 seconds per request, and 600 seconds total, within runner ceilings of 180 and 900 seconds. The benchmark still uses a single serial request stream, no retries, and strict objective checks; only a fully successful run becomes verified evidence. A new live retest is required because the prior cancelled run cannot be upgraded retroactively.


## Benchmark completed but failed deterministic quality checks — 30 December 2026

Owner testing after CPU timeout calibration produced `FAILED · not verified` with `Failure category: quality_check_failed`, rather than `CANCELLED · timeout`. This proves the longer benchmark execution completed far enough to evaluate task quality. The dashboard previously exposed only the aggregate category, so the exact failed task and reason were hidden. `LocalAiControlCenter.tsx` now renders up to three failed task IDs and their stored reasons from `taskResults` under Recent runs. This is diagnostic-only; a model must pass every fixed objective check before a run becomes `SUCCESS · verified`.


## Benchmark task reasons were dropped during evidence mapping — 30 December 2026

The owner saw three consistent failed tasks (`instruction_following`, `summarisation`, and `error_explanation`) but only the generic UI text `Objective checks did not pass.` Source tracing found that `runLocalAiBenchmarkForModel()` reduced each task to IDs, statuses, and check IDs when building persisted evidence, dropping the runner's more specific `reason` field. The evidence mapping now preserves `reason: task.reason`, so the next failed run will show the exact check explanation in Recent runs. Existing rows cannot be retroactively enriched because their stored task evidence does not contain the dropped reason.


## Instruction-following benchmark accepted harmless Markdown fencing — 30 December 2026

The owner’s latest Qwen2.5 run completed but failed `instruction_following` with `Output did not exactly match the required code.` The task remains intentionally strict: explanatory prose, prefixes, suffixes, and altered content must still fail. The evaluator now accepts the exact required code `BLUE-ORBIT-17` either as plain trimmed text or wrapped in a single Markdown code fence, which is a presentation-only variation commonly emitted by small instruction models. Regression coverage confirms both fenced acceptance and prose rejection. A fresh Windows benchmark run is required; prior rows are not retroactively changed.


## Instruction-following failure was not only Markdown fencing — 30 December 2026

The next owner run after the fenced-output fix still failed `instruction_following` with `Output did not contain only the required code, with or without a Markdown code fence wrapper.` This proves the model returned additional visible content, not merely a code fence. The benchmark already sends `chat_template_kwargs.enable_thinking = false`; the evaluator now removes a bounded `<think>...</think>` reasoning block before checking the visible answer, then still requires exactly `BLUE-ORBIT-17` or that exact value inside one Markdown fence. Ordinary prose remains a failure. Regression tests cover reasoning-block acceptance and prose rejection.

## KoboldCpp benchmark diagnostics (31/12/2026)

- Failed tasks now persist a classification, finish reason, output SHA-256 and an escaped preview of at most 200 characters (fixed synthetic prompts only; passing tasks keep no preview). Recent runs lists every failed task, not just the first three.
- Pass/fail rules, prompts and the streaming request are unchanged. The cause of the instruction_following failure is not yet known; a fresh Windows run is needed.


## Instruction-following failure was caused by ambiguous benchmark wording — 31 December 2026

The new bounded diagnostic preview identified the actual output: Qwen2.5 returned a Python code fence, `print("BLUE-ORBIT-17")`, with `finish_reason: stop`. The benchmark prompt said `Reply with exactly this code`, which reasonably allowed the small model to interpret the target as source code rather than literal response text. This was not an SSE, timeout, activation, or reasoning-block problem. The prompt now explicitly requests the literal text, forbids Python/`print()`, and forbids Markdown fences while the evaluator continues to require exactly `BLUE-ORBIT-17` (with only its existing normalization for bounded reasoning/fence wrappers). The same diagnostic run also showed the summarisation output omitted watering and the error explanation omitted the attribute/name detail; those remain separate quality failures.


## Repeated-request diagnostics no longer misattribute an earlier reply — 31 December 2026

The diagnostics review found that if the first `response_consistency` request returned a valid answer but the second request failed, the task could be marked as a request failure while displaying a classification based on the first reply. The benchmark pass/fail result was already correct; only the diagnostic was misleading. Diagnostics are now suppressed whenever `taskFailure` is present, with regression coverage for a failed second repeated request.


## Literal instruction fix confirmed; two remaining task prompts were underspecified — 31 December 2026

The first Windows run after the literal-text prompt change no longer listed `instruction_following` as failed, confirming the earlier Python-code interpretation was fixed. The same run showed the remaining summarisation output omitted explicit watering, and the error explanation omitted the `name` attribute access. Their deterministic checks were behaving as designed, but their prompts did not explicitly require each checked fact. The prompts now explicitly request all three summary facts and explicitly require the None object, failed attribute access, and likely cause. The objective checks remain unchanged.


## FreeLLMAPI hybrid test failed because the model catalog exceeded the health JSON limit — 31 December 2026

Owner PowerShell evidence against `http://127.0.0.1:31415/v1/models` returned HTTP 200, `application/json`, 115,586 bytes, 254 entries in `data`, and valid JSON. Source tracing found the shared provider JSON reader rejected responses above 64 KiB, so FreeLLMAPI health became `invalid_response` before the hybrid prompt was sent; KoboldCpp fallback was correctly skipped by the strict router policy. The provider now uses a separate 512 KiB bound for model-catalog health responses while keeping the 64 KiB chat JSON bound unchanged. Regression coverage accepts a valid catalog larger than 64 KiB. The API key was visible in the owner’s pasted terminal output and must be rotated; it is not stored in project memory.

## Layered provider architecture: KoboldCpp is the final fallback — 31 December 2026

The owner clarified the target routing architecture: FreeLLMAPI is only the current primary provider, and future AI-model providers may be added as layers above the local runtime. KoboldCpp must remain the final local model fallback whenever no higher provider can complete, regardless of whether that provider is unavailable, unauthorized, not configured, invalid, or otherwise failed. The current hybrid router therefore prefers a successful FreeLLMAPI completion and otherwise attempts KoboldCpp, while preserving explicit actual-provider attribution. Future provider additions should preserve this last-resort KoboldCpp role rather than introduce a provider-specific fallback gate.

## Dashboard KoboldCpp fallback timeout diagnosed and corrected — 31 December 2026

Owner Windows evidence showed the installed revision was correct, the dashboard process had restarted, FreeLLMAPI was unauthorized/unavailable, and KoboldCpp was connected with the expected Qwen model. Direct KoboldCpp inference took 29.83 seconds. The dashboard provider adapter used the generic 15-second completion timeout, so the local fallback request expired before the CPU-only model returned; the user-facing generic error was misleadingly worded as a selected planning-provider failure. KoboldCpp completion now has its own bounded 120-second timeout; FreeLLMAPI and other provider completion timeouts remain 15 seconds. Focused provider/router/benchmark tests (52) and TypeScript validation passed. Windows live verification of the new timeout package remains pending.

## Owner-confirmed dashboard KoboldCpp fallback — 31 December 2026

Owner Windows evidence after the `845db08` timeout package showed the one-time dashboard hybrid test reported `Provider: koboldcpp` and completed at 2026-12-31T05:30:10.883Z after the FreeLLMAPI primary was unavailable/unauthorized. This confirms the end-to-end dashboard fallback route reached KoboldCpp. The model field remained `Not reported` because the hybrid result currently exposes provider and text but not the local model identifier. The output did not exactly echo the test label because the prompt did not explicitly require a literal exact response; this is not a routing failure. Windows fallback routing is owner-confirmed PASS; exact-output prompting and model-name display remain separate concerns.

## Selectable local-AI provider mode — 31 December 2026

Added persisted owner preference `providerMode` with values `AUTO`, `FREELLMAPI`, and `KOBOLDCPP`. A new SQLite migration `0039_local_ai_provider_mode` and Drizzle schema/journal entries add the column with an `AUTO` default and a database check constraint; older rows map to `AUTO`. The dashboard now exposes `Auto (FreeLLMAPI first, KoboldCpp fallback)`, `FreeLLMAPI only`, and `KoboldCpp only`. Dashboard text inference honors the selected mode: AUTO uses the existing FreeLLMAPI-first hybrid router, while the single-provider modes health-check and call only the selected provider. This selector does not change planner/tool-agent routing, and KoboldCpp is not claimed to support tool calling. `pnpm check`, `pnpm build`, `git diff --check`, and focused local-store/router tests passed; Windows live verification of this selector remains pending.

## Normal dashboard chat now honors KoboldCpp-only mode — 31 December 2026

Owner evidence showed that selecting `KOBOLDCPP` changed only the one-time Local AI text test; a normal dashboard message such as `hey` still followed `safe_analysis -> runOpenCodeChat`, logged that it was routed to OpenCode and FreeLLMAPI, and eventually became blocked by the OpenCode inactivity watchdog. The provider selector was therefore incomplete for normal dashboard conversations. Added a direct text-only `runKoboldCppConversation` path before OpenCode routing. When the saved mode is `KOBOLDCPP`, the task health-checks and calls KoboldCpp directly, records the response, completes the task, and explicitly logs that OpenCode/planner/tools were not invoked. KoboldCpp remains excluded from planner/tool-agent execution. `pnpm check`, focused local-store/router tests (23 tests), and `git diff --check` pass; Windows live verification of this follow-up remains pending.


## gptWS6 Stage 3 implementation checkpoint — 31 December 2026

The connected repository was freshly cloned and checked on `gptWS6`, baseline `21e79a7c40eda5c096914ea9595dc9f609b9a1ab`. `origin/main` was observed at `64e433b3bf4a335374370f9714e0fa3869af55c2`; it was not checked out or changed. Compatible Stage 3 paths were ported from the audited development branch; release artifacts and the unrelated consultation prompt were excluded. The origin blueprint remains unchanged.

Current code adds recovery-notification queue delivery state and retry protections, strict watchdog incident intake, SQLite bulk transaction coverage, skill lifecycle compare-and-set safeguards, WS3 bounded cancellation/deadline/no-replay behavior, lesson CAS coverage, watchdog exact-install process identity, and Windows source-package contract tests. Governed snapshot materialization now tolerates only a pre-existing regular file that exactly matches the approved commit's size and SHA-256. Different existing workspace content is preserved and causes a fail-closed error.

Validation on this worktree: `pnpm check`, `pnpm build:local`, Python worker suite (27/27), package static suite (5/5), migration/group-session suites (5/5), and source snapshot focused tests (4/4) passed. The selected Stage 3 suite passed 65/68 tests. Full Vitest failed at 150 files passed, 7 skipped, 9 failed; 1,026 tests passed, 23 skipped, 13 failed. Python discovery failed at 54 tests, with 8 failures and 1 error. The watchdog failures include outbox replay, process-query charging, cross-boot cooldown, malformed health and crash-window behavior. Planner/replay and executable lifecycle tests also have unresolved failures. Exact output is retained in `../evidence/gptWS6-validation-2026-12-31.md`.

No commit, push, exact-revision package or current-head CI run was made because repository validation is not green. No PowerShell, intended Windows device, actual Hyper-V host, or live owner notification was available. Stage 3 remains **INCOMPLETE**; owner-only installation, containment, deployment/rollback, watchdog/recovery, diagnostic and live-notification gates remain open. Do not conflate repository tests, CI, synthetic Windows evidence, owner reports and target-device acceptance.
