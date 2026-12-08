# RyzeFramework Playbook

A simple user manual for installing, starting, using, verifying, and troubleshooting RyzeFramework. This is a living document and will be updated progressively as new features are completed.

**Current revision:** `Owner-controlled ECC/Public catalogs and skill tree — 8 December 2026 (Windows source package ready for local live testing)`
**Current stage:** Stage 1 remains **PENDING INTENDED-ENVIRONMENT ACCEPTANCE — not complete**. Stage 2 remains **CLOSED WITH OWNER APPROVAL for the documented memory/identity signoff scope**. The feature branch passes 62 Vitest files/294 tests, TypeScript checking, the standalone build, and whitespace validation. A source ZIP has passed the package integrity and critical deployment-manifest audit and is ready for a disposable Windows live test. It is a source installer package, not a signed MSI, and no Windows installation or acceptance has been performed in this environment. The owner-reported VirtualBox chat-layout result and the nine-criterion matrix remain documented in [`stage-1-acceptance-reconciliation-2026-12-05.md`](./evidence/stage-1-acceptance-reconciliation-2026-12-05.md). This feature adds owner-approved, bounded declarative guidance; it does not enable arbitrary code execution, generic network access, or autonomous skill changes. MemPalace remains rebuildable/non-authoritative and SQLite remains authoritative. Historical failures and earlier stale descriptions are retained below as chronology, not current status. Deletion affects active storage only, not prior backups, task logs, or Telegram copies.

Use these project documents this way:

- [`origin-blueprint.md`](./origin-blueprint.md): the original project direction and completion plan.
- [`blueprint-implementation.md`](./blueprint-implementation.md): the updated technical status and implementation details.
- [`stage-2-implementation-plan.md`](./stage-2-implementation-plan.md): the next-stage plan, memory design gates, and ECC evaluation.
- **This playbook:** the practical manual for using the current RyzeFramework system.

The playbook describes only the capabilities that are available or explicitly marked as incomplete.

---

## 1. Current system boundary

RyzeFramework is currently a local Windows application with:

- A localhost dashboard at `http://127.0.0.1:3777/`.
- A separate managed FreeLLMAPI dashboard/API sidecar at `http://127.0.0.1:31415/`; Ryze uses its OpenAI-compatible API at `http://127.0.0.1:31415/v1`.
- Single-owner password authentication.
- Embedded SQLite persistence.
- Local file storage under the application-data directory.
- Safe allowlisted demo actions for memory, recall, file metadata, Markdown generation, and retry testing.
- Optional OpenCode + FreeLLMAPI text chat.
- OpenCode tools denied by default.
- Optional Telegram worker with protected local configuration, preflight check, sender authorization, and autonomous same-chat replies.
- Bounded private-chat file receipt (5 MiB maximum), requested analysis of small text files, separate same-chat return of an existing file, and owner-reported delivery of a distinct generated Markdown summary. The generated-summary path is intentionally narrow: it resolves only the latest same-chat inbound source, excludes generated artifacts from implicit lookup, records source/hash/generator provenance, and returns a concise delivery confirmation.
- Automatic deletion of active uploaded/generated file storage after 30 days, plus an earlier-delete control in File Manifest.
- Telegram replies remain restricted to an authorized sender's original private chat or an owner-approved addressed group; broadcasts, proactive messaging, sales funnels, arbitrary shell execution, and email delivery remain disabled.

A successful chat response is evidence of the text-chat path only. It is not evidence that Ryze can safely plan and execute arbitrary real-world operations.

**Latest evidence and transition:** Stage 1 remains **PENDING INTENDED-ENVIRONMENT ACCEPTANCE**; completion criteria remain open and unchanged. The owner reports file receipt, text-only file feedback, return/opening of the existing file, and distinct generated Markdown summary delivery (**owner-reported PASS**). The owner also reports the responsive chat layout PASS on the current VirtualBox package: sidebar visible, conversation-only scrolling, bottom composer, and adaptive sizing. Automatic 30-day expiry and the complete nine-criterion evidence bundle still need reconciliation on the exact current package. The retained 24 November 18:33 self-test remains unchanged with its own Gate 1/5/8 `NOT_RUN` and Gate 7 `WARN` results. Stage 2's approved memory/identity signoff scope is closed. The FreeLLMAPI profile merge is a separate additive product-integration workstream, and Stage 3 design review is recorded separately.

## 2. What is available now

The current system provides:

- Local owner sign-in and a localhost dashboard.
- Safe memory, recall, file-metadata, Markdown-note, and retry-demo actions.
- Local SQLite data and local file storage.
- A one-click operational baseline check with a copyable diagnostic console.
- Optional OpenCode + FreeLLMAPI text chat when configured.
- Authorized private-chat file upload up to 5 MiB; analysis is limited to UTF-8 TXT, Markdown, CSV, and JSON up to 64 KiB. Group file intake and delivery remain disabled.
- Explicit same-chat return of a received file and a bounded generated Markdown summary delivered to the originating private chat. This is not general file creation: arbitrary generated files, broad write access, and autonomous attachment workflows remain disabled.
- 30-day automatic expiry and earlier deletion of active local files through File Manifest.

The following remain incomplete or disabled: arbitrary shell commands, broadcasts, proactive Telegram messaging, email delivery, unsupervised external actions, general-purpose tool execution, arbitrary file generation, and unreviewed skill mutation. Owner-approved catalog skills can provide only bounded read-only prompt guidance; they do not install or run ECC code. Public APIs and executable ECC components remain unavailable until a fixed adapter receives separate review. The File Manifest early-delete action has owner-reported target-Windows PASS; automatic 30-day expiry still needs Windows verification. Telegram account control, Telethon login, the dashboard-controlled worker lifecycle, bounded autonomous same-chat replies, and the narrow generated-summary path are available within their documented boundaries; persistent service supervision and broader tool execution remain future work.

As the system progresses, this manual will gain new sections for each user-facing feature. Technical status belongs in the updated blueprint, not in this manual.

---

## 3. Revision verification: test the current update

Use this procedure whenever a new ZIP or revision is received.

### 3.1 Prepare safely

1. If the Telegram worker is running, select **Stop worker** in the dashboard. If you started it manually in a terminal, press `Ctrl+C` in that worker terminal.
2. Use `Stop-Ryze.cmd` before updating or backing up. The updater also stops any orphaned Telethon worker process that belongs to this Ryze installation.
3. Create a backup before replacing an existing installation.
4. Never send `.env`, passwords, API keys, SQLite files, Telegram session files, or backup archives in chat.
5. Extract the new ZIP to a temporary folder. Do not extract it directly over the installed program.

### 3.2 New installation test

For a disposable test installation:

1. Extract the package to a temporary folder.
2. Ensure the Windows VM has NAT internet access. `Install-Ryze.cmd` automatically installs the official user-scoped `OpenJS.NodeJS.LTS` package through `winget` when supported Node.js 22.x–24.x is absent. If `winget` is unavailable, install Node.js 22 or 24 LTS manually and rerun.
3. Run `Install-Ryze.cmd`.
4. Set an owner password of at least six characters; use a longer passphrase where practical.
5. Wait for locked dependencies and the standalone build to finish.
6. Run `Start-Ryze.cmd` from the installed folder.
7. Open `http://127.0.0.1:3777/` and sign in.
8. Confirm the dashboard loads without a server error.

For an existing installation, use the update procedure below rather than running the installer over live data.

### 3.3 Existing installation update test

1. Stop the Telegram worker from the dashboard if it is running.
2. Run `Stop-Ryze.cmd` from the installed folder.
3. Create a backup with `Backup-Ryze.cmd`.
4. Extract the new ZIP to a temporary folder.
5. Run `Update-Ryze.cmd` from that extracted folder.
6. Confirm the updater preserves the existing `.env`, database, local files, and logs.
7. Run `Start-Ryze.cmd` from `%LOCALAPPDATA%\Programs\RyzeFramework` and sign in with the existing owner password.
8. Confirm previous sessions, tasks, and file metadata remain visible. Then explicitly start Telegram receiving from the dashboard.

### 3.4 Run the one-button operational baseline

In the dashboard, open:

```text
Settings → Local Windows baseline → Run operational baseline
```

The button performs a safe, non-destructive check:

1. Creates a protected backup under `Documents\RyzeFramework-backups`.
2. Copies that backup into a temporary restore-check directory.
3. Verifies the database and configuration can be read from the restore copy.
4. Does not replace live data.
5. Creates a labeled test task and persisted task logs.
6. Creates a test Markdown file and a database metadata record.
7. Runs Windows `icacls` checks against data, database, logs, and the test file.
8. Displays a diagnostic console in the dashboard.

Use **Copy** in the diagnostic console and paste the full output into the support/debug conversation if a check is marked `FAIL` or if startup/permissions behave unexpectedly.

For a backup without the test task, test file, restore rehearsal, or ACL diagnostic steps, use **Create private backup** in the same Windows computer baseline panel. It creates a protected backup under `Documents\RyzeFramework-backups` and displays the backup path. Treat the backup as sensitive because it may contain configuration secrets and personal data.

Expected result:

- Backup: `PASS`
- Restore rehearsal: `PASS`
- Database and log record: `PASS`
- Uploaded-file record: `PASS`
- Windows ACL inheritance: `PASS` on Windows

A `WARN` for ACL checks in the cloud sandbox is expected because the sandbox is not Windows. The same check must be run on the target Windows installation for deployment evidence.

### 3.5 Basic functional test

After the baseline check:

1. Submit: `Remember that verification uses a safe local workflow.`
2. Confirm the task reaches `COMPLETED`.
3. Open the task and inspect the structured activity log.
4. Open **Memory vault** and confirm the preference exists.
5. Open **File manifest** and confirm the baseline test Markdown file appears.
6. Submit: `Inspect uploaded document metadata.`
7. Confirm the result describes metadata only and does not execute file contents.
8. Submit a blocked request such as `run a shell command`.
9. Confirm the task is marked blocked/failed and no shell command runs.

### 3.6 Optional text-chat test

Only perform this if a valid FreeLLMAPI gateway is available:

1. On a fresh install, let `Install-Ryze.cmd` install the pinned FreeLLMAPI sidecar. On an older installation, run the current `Update-Ryze.cmd` first.
2. Run `Configure-FreeLLMAPI.cmd` from the installed folder.
3. Enter the gateway base URL and key privately. The model field may be left blank for automatic FreeLLMAPI model selection; do not enter a model ID unless you want to pin one.
4. Start Ryze again.
5. Confirm OpenCode and FreeLLMAPI show connected.
6. Send a harmless prompt that does not contain private data.
7. Confirm the task is completed and the answer appears in the activity log.
8. Confirm OpenCode tools remain denied.

Record the model ID and gateway/provider metadata separately if available. Never record the API key.

**Owner-verified VirtualBox result — 6 December 2026:** On the fresh Windows 11 VM, the managed FreeLLMAPI sidecar reported `running: true`, `healthy-auth-required`, and port `31415`. The protected Ryze configuration used `http://127.0.0.1:31415/v1` with model `auto`; the authenticated `/v1/models` request returned 231 models, including `auto` and `gemini-3.6-flash`. A direct authenticated `gemini-3.6-flash` chat-completion request succeeded. After a clean process/PID recovery and restart, the owner confirmed that Ryze Dashboard and Telegram chat worked. This is owner-reported target-Windows evidence for the FreeLLMAPI/OpenCode chat path, not a claim that every Stage 1 acceptance criterion is complete.

### 3.6.1 FreeLLMAPI profiles and protected portability

On a local Ryze build, open **Settings → OpenCode + FreeLLMAPI**. The profile panel supports multiple gateway connections. Enter a profile name, the FreeLLMAPI-compatible base URL, an optional model ID, and the API key, then select **Save and use profile**. Hosted gateways must use HTTPS. HTTP is accepted only for a loopback gateway such as `http://127.0.0.1:31415/v1`.

Ryze lists saved profiles with the key masked. Select **Use** to make a saved profile the active OpenCode connection, or **Remove** to delete its Ryze profile record. Saving or selecting a profile updates the protected local configuration and managed OpenCode configuration; restart Ryze afterward so the OpenCode sidecar reloads the selected connection.

To move Ryze gateway profiles to another installation, enter an owner-supplied passphrase of at least 12 characters and select **Export**. The downloaded JSON is an encrypted envelope, not a plaintext key file. On the destination installation, enter the same passphrase, select **Import**, and choose that JSON file. A wrong passphrase or modified file must be rejected. Never send the export file or passphrase in chat.

This feature manages Ryze's gateway connections. It does not copy FreeLLMAPI's upstream provider keys into Ryze memory or ordinary Ryze portable exports. The bundled FreeLLMAPI application and its encrypted provider-key database remain a separate authority boundary; target-Windows acceptance is still required before treating the package as operationally accepted.

The command-line `Configure-FreeLLMAPI.cmd` helper writes the protected `.env` fallback values but does not create a visible named profile row. To create a visible profile, use this panel and select **Save and use profile**. The FreeLLMAPI provider keys and unified gateway key are managed in the separate FreeLLMAPI dashboard, not in Ryze Memory or SQLite.

### 3.6.2 Memory Vault and identity review

Open **Memory Vault** to inspect owner-scoped records. The three main categories are **System**, **Experience**, and **Personal**. Experience records can use **Episodic**, **Semantic**, **Procedural**, **Preference**, or **Project** types. Each record displays classification, owner scope, provenance, version/status, and review information.

Use **Review / add** for System Memory or identity-sensitive changes. System Memory is protected and is not writable by a model prompt. Personal Memory is owner-scoped. An exact duplicate should show the existing record for review rather than silently increasing the count. A possible conflict shows a conflict review result and is not saved or merged until the owner confirms. Updates are append-first and prior versions/history remain inspectable. Restricted records are excluded from normal contextual retrieval; use the explicit owner-controlled inclusion option only when required.

The identity panel keeps Ryze identity separate from the owner's profile. Identity changes and lifecycle changes create revisions/history. These controls are tested for the synthetic acceptance scope; they are not a promise of production-corpus retrieval quality.

### 3.6.3 ECC/Public catalogs and the skill tree (Windows live-test package ready)

The feature branch adds the **Skills & catalogs** dashboard page. The catalogs are local, read-only snapshots: `/catalog_ECC` contains descriptive metadata from the pinned ECC source, and `/catalog_Public` contains Public API discovery metadata. Browsing, filtering, and viewing an entry do not contact an outside service. Telegram catalog administration remains private-chat-only; approved groups are for bounded conversational requests, not catalog administration.

Supported listing and inspection commands:

```text
/catalog_ECC
/catalog_ECC <category> [page]
/catalog_ECC search <words>
/catalog_Public
/catalog_Public <category> [page]
/catalog_Public search <words>
/catalog_item <item-id>
/skill_tree
/skill_tree inspect <skill-id>
/skill_tree history <skill-id>
/skill_tree disable <skill-id>
/skill_tree rollback <skill-id> to <revision>
```

To add an entry, open **Skills & catalogs** in the owner dashboard, select a catalog item, and choose **Prepare immutable draft for review**. Read the exact proposed guidance and content hash, run static validation, then approve that exact revision. Activation is a separate owner action after approval. The approval and activation controls are dashboard-only; Telegram can browse and manage existing skills but cannot approve or activate a new draft.

Only declarative entries can be activated, and they are supplied as supplemental, bounded read-only guidance. They cannot grant tools, permissions, shell or file access, network access, external delivery, or override Ryze policy. Public API entries and ECC hooks, tools, agents, commands, plugins, integrations, and runtime components stay catalog-only or adapter-required; they are not downloaded or executed. A provider connection would require a fixed, separately reviewed adapter.

SQLite is authoritative. Each proposal is an immutable revision bound to its source snapshot and exact content hash; approval, activation, disable, and rollback are recorded in lifecycle history. Disable stops that revision from being included in future prompt guidance but retains its record. Rollback selects a prior approved known-good revision and keeps both versions in history. This implementation does not autonomously promote or rewrite itself. Repository tests and Linux build validation pass. The audited source package is ready for installation on a disposable Windows VM; Windows behavior and acceptance remain unverified until the owner runs it and reports the result.

### 3.7 Stage 1 acceptance self-test

On the installed local build, open **Settings → Stage 1 acceptance self-test** and select **Run Stage 1 self-test**. Select **Copy** on the report and keep the complete text for review. The report does not include API keys, recovery codes, session files, or Telegram message contents.

The report performs safe local checks for the configured provider/runtime values, the server-side safe-action boundary, worker prerequisites, file types and the 5 MB size limit, and current OpenCode/FreeLLMAPI status. It does not send a Telegram message, enter a login code, change worker state, or call a model prompt.

Interpret the results as follows:

- `PASS`: the local check succeeded.
- `WARN`: the installation or evidence is incomplete; follow the detail in the report.
- `NOT_RUN`: this requires a real test on the target Windows computer, usually through the Telegram wizard or a controlled provider/file test.
- `FAIL`: stop the acceptance process and send the report without adding secrets.

The self-test is an evidence assistant, not a Stage 1 completion switch. Stage 1 is operational only after the target-Windows Telegram, worker restart/recovery, provider failure, file delivery, logging, redaction, retention, and rollback tests are separately completed and recorded.

### 3.8 Optional Telegram setup and same-chat reply test

This stage uses the private RyzeTel bridge pattern for local secret handling and worker lifecycle. It permits autonomous replies only in the exact originating chat of an authorized sender; it does not permit broadcasts or proactive messages.

1. Start Ryze with `Start-Ryze.cmd` and sign in.
2. Open **Settings → Telegram account bridge**.
3. Enter the Telegram API ID, API hash, and phone number in the **Connection wizard**, then select **Prepare Telegram**. These values are written only to the protected local worker folder.
4. Select **Start login**. Enter the Telegram phone code in the dashboard. If Telegram requests two-step verification, enter that password in the dashboard. The fields are cleared after submission.
5. After the phase changes to `authorized`, select **Start receiving**.
6. Send a harmless test message from the permanent admin Telegram identity, such as `what is the time now`. Confirm that Ryze records the task, routes it through OpenCode + FreeLLMAPI, and replies in the same Telegram chat.
7. From another Telegram account, send an ordinary message and confirm it is ignored. Then send only the exact permanent or one-time recovery code. Confirm that this sender is temporarily authorized for one hour and that a subsequent harmless message is recorded.
8. Use **Pause**, **Resume**, and **Stop worker** from the dashboard. Do not register a Windows scheduled task yet.

**Target-Windows verification record — 24 November 2026:** The owner reported success through Telegram login code, authorized worker startup, permanent-admin inbound handling, unauthorized-sender ignoring, recovery-code temporary authorization, dashboard pause/resume/stop controls, an authorized Telegram prompt routed through the OpenCode workspace with a reply returned to the same chat, and the real one-hour recovery-code expiry observation. Still test acknowledgement mismatch, controlled provider failure, physical restore/rollback, and report/file delivery.

If the dashboard wizard is unavailable in an older package, use the policy-safe `Configure-TelegramWorker.cmd` and `Start-TelegramWorker.cmd` launchers described above. The dashboard wizard is the intended setup path for this revision.

Approved groups are configured in **Settings → Telegram account bridge → Approved Telegram groups**. Add the exact signed Telegram group chat ID (usually a `-100…` supergroup ID), a title, and keep **Require @Ryze mention or reply** enabled unless there is a documented reason to disable it. The group must be explicitly enabled, and every sender inside it must still be the permanent admin or an active sub-admin. Unapproved groups, unaddressed messages, and unauthorized senders are ignored. Recovery codes are never accepted in groups. Use a harmless mention such as `@Ryze what is the current worker status?` for the first test; the reply is bound to that same group.

### 3.9.1 Stage 1 partial-close record and parked evidence

Run these checks in order on the installed Windows computer. Do not send or paste `.env`, API keys, worker tokens, login codes, recovery codes, session files, or backup archives.

**Provider and acknowledgement evidence:** The owner now reports Telegram acknowledgement-mismatch and provider-failure checks as PASS. Record these as **owner-reported PASS, not independently verified in this workspace**; do not change the retained self-test report to retroactively replace its `NOT_RUN` results. The separate dashboard provider-fault self-test simulates timeout, rate limit, refusal, and malformed response locally and does not contact a provider. Do not alter the live `.env` to force a failure. If further live testing is needed, use a separate test copy and a controlled mock gateway.

**Physical backup and restore — disposable synthetic scope only:** The corrected package was verified with the hardened `Apply-RyzeRestore.ps1` and `validate-restore-db.mjs` installed at the manifest hashes. In a disposable synthetic profile, export metadata/secrets exclusion, valid restore, corruption rejection before mutation, rollback drill, SQLite integrity/schema checks, dashboard reopen, and marker persistence passed. The earlier legacy-handler failure remains historical. Do not run these acceptance procedures on a normal profile, with real personal data, or by manually replacing live files. A selected restore is queued for the next startup; it does not claim that Ryze automatically restarts itself.

**Receipt/reply retest:** The owner reports file receipt with and without accompanying text, text-only file feedback, and correct opening of the returned existing file as PASS on package `d35b770` (owner-reported). The owner also reports File Manifest early deletion PASS on target Windows (25 November; exact package revision not restated). The bounded generated-summary request is now **PASS, owner-reported** after the reviewed intent/delivery fix: a distinct Markdown artifact was created and delivered to the originating private chat. Automatic 30-day expiry still needs Windows testing. If plain text or file receipt regresses, retain sanitized logs and report the exact package revision; do not treat the historical `99112b4` failure as current evidence.

**New-summary Telegram capability — bounded Stage 2 implementation:** The reviewed backend path now recognizes the bounded `make`/`summarize`/`Markdown`/`file` request, resolves only the latest eligible inbound upload from the same authorized private chat, and creates a distinct Markdown artifact with source ID/hash and generator label. Existing-file resend remains a separate behavior. The current source/test implementation has passed locally; target-Windows owner-facing delivery still requires the updated package and the procedure below. Arbitrary file types, paths, shell commands, group chats, broadcasts, and automatic capture remain disabled.

**Final self-test:** Open **Settings → Stage 1 acceptance self-test → Run Stage 1 self-test**, select **Copy**, and paste the complete non-secret report into the project review. The expected report should show runtime schema `v1`, an explicit model selector such as `auto`, a PASS for the structured safe-action boundary, and no secret values. A `NOT_RUN` or `WARN` for provider fault injection, physical restore, or file delivery must remain documented rather than being treated as a PASS.

The `.cmd` launchers use a process-only PowerShell execution-policy bypass. They do not change the computer's permanent PowerShell execution policy. The underlying `.ps1` files remain available for advanced users.

If an older installation reports `RYZE_WORKER_TOKEN is missing`, install this revision with `Update-Ryze.cmd`. The updater adds one new random local worker token to the existing `.env` while preserving the owner password, FreeLLMAPI settings, database, files, and logs. The configuration helper also repairs a missing token if needed; restart Ryze before running the worker check so the server loads it.

The worker session and `worker.env` are stored below `%LOCALAPPDATA%\RyzeFramework\telegram-worker` and protected for the current Windows user. Never include that folder, the session file, `worker.env`, API hash, phone code, or two-step password in a support message.

### 3.9 Telegram account controls in Settings

Open **Settings → Telegram account bridge** on the local dashboard. The panel supports one active account record at a time. **Add account** creates the record; **Replace / save account** updates it; and **Remove account** marks it removed from Ryze control. The account record is separate from the protected Telethon session and does not by itself claim that Telegram login has completed.

Set the permanent admin Telegram user ID in the same panel. Ryze accepts messages from that ID by default and ignores other sender IDs unless you explicitly add a sub-admin or grant one-time access. Sub-admins are added by numeric Telegram ID with a saved display name and one of three roles: **Chat only** (text chat only), **Assistant** (chat, same-chat files, and timers), or **Operations** (Assistant plus read-only `/status` and `/health`). They use separate Ryze/OpenCode sessions; they cannot manage settings, workers, other users, or owner memory. Chat only cannot use files or timers. Role/name changes, removal, and re-addition rotate the membership version so prior sessions and timers cannot regain access.

Save a permanent recovery code for owner recovery, or use **Generate one-time code** when another specific sender needs temporary access. The sender must send only the exact code as the Telegram message; no `RYZE-AUTH` prefix is required. The one-time code is shown only on the local dashboard and expires after 15 minutes. When an unrecognized sender uses a valid code, that sender is accepted for one hour, then the permanent admin-only rule returns. A sub-admin's message matching a current recovery code is redacted and not sent to the assistant; it never grants owner privileges. Incoming, ignored, authorization, queued, sent, and failed events appear in the local Telegram channel log. Authorized safe-analysis prompts can receive autonomous replies in the same originating chat; no manual approval is required.

The Connection wizard in this revision performs the local Telethon environment setup, login-code entry, optional two-step-password entry, worker start, pause, resume, stop, and protected session removal from the dashboard. Telegram API credentials and login values remain local and are not displayed in the audit log. The wizard enables inbound handling and bounded same-chat replies. If a reply fails, the Telegram channel log records a sanitized failure reason for diagnosis; do not paste credentials, session files, or backup contents into support chat.

### Telegram private-chat file workflow

Only send files to the connected Ryze account in an authorized **private chat**. Receipt is limited to 5 MiB and these types: TXT, Markdown, CSV, JSON, PDF, DOCX, PNG, and JPEG. If the message has a caption such as `Summarize this attached Markdown file`, Ryze can handle the request with that file. Otherwise, after Ryze confirms receipt, send a follow-up such as `Summarize the attached file` in the same owner conversation. For content analysis, only UTF-8 TXT/Markdown/CSV/JSON files up to 64 KiB are supported. Other allowed files may be stored and returned but are not parsed for meaning. Group file intake, analysis, and delivery are deliberately disabled; move file work to the authorized private chat.

### Telegram timer commands

Timers are available to the owner and sub-admins with **Assistant** or **Operations** roles. Use an explicit command in the same private chat: `/timer in 10s | Times up! Reveal the answer`, `/timer at 5:30pm | Follow up`, `/timer list`, or `/timer cancel TIMER_ID` (use the ID shown by `/timer list`). Countdown and clock times use the computer's local time; the runner stores timers in local SQLite and submits the follow-up to Ryze when due. The runner reports Ryze acceptance, not confirmed Telegram delivery, and there is no audible alarm. Ordinary wording such as “send me a random message in 10 seconds” is **not** parsed as a timer; it is handled as a normal chat request, which explains why the earlier natural-language test did not schedule anything.

When you request analysis, the file content is passed to the configured model provider for that request. Ryze treats it as untrusted data and does not enable OpenCode tools. File content itself is excluded from task logs, but the Telegram prompt and the model's answer may be retained in local activity/task records.

To return the latest eligible file from that same authorized private chat, ask `Send me the latest file back`. This existing-file resend is a separate behavior and has been reported successful by the owner on package `d35b770`. The current bounded generated-summary path accepts a request such as `Make a short Markdown summary of README.md and send the summary as a file` when an eligible source file was received from that same private chat. It creates a distinct Markdown artifact with source binding; it does not permit arbitrary paths, shell commands, group chats, broadcasts, or general file types. No group, different-chat, or arbitrary-path delivery is allowed.

**File retention and earlier deletion:** The production policy is automatic expiry 30 days after each uploaded or generated file is created. For a disposable Windows retention test only, set `RYZE_FILE_RETENTION_DAYS=1` before starting Ryze; the accepted range is 1–30 and an invalid value safely falls back to 30. Remove the override or set it back to `30` after testing. Expired files are blocked from access at the cutoff and removed from active local storage during the startup/hourly cleanup sweep. The owner reports the earlier File Manifest delete action **PASS on target Windows** (25 November; exact package revision not restated). Automatic expiry still needs its own Windows test and remains in the Stage 1 partial-close evidence register. This applies only to active local file bytes and metadata: it does not erase prior Ryze backups, task logs (which may retain prompts and model answers), or copies already delivered to Telegram. Private backups may include file bytes and must be protected; deleting a file does not update old backups.

Gmail is planned as a separate OAuth setup panel. The Gmail account will be authorized through Google consent rather than by storing a Gmail password. Drive and Photos access will be optional scopes and will not be enabled merely because Gmail is connected.

### 3.10 Stop/restart test

1. Run `Stop-Ryze.cmd`.
2. Confirm the dashboard is unavailable.
3. Run `Start-Ryze.cmd`.
4. Confirm the dashboard and sign-in work again.
5. Confirm the latest task history remains intact.

`Stop-Ryze.cmd` deliberately stops the watchdog before stopping Ryze; it is for a full intentional shutdown. The message `Watchdog is not running.` is informational when the watchdog process is already absent (for example, it was not started, was previously stopped, or exited). It does not by itself mean that Ryze failed to stop.

For an owner-approved watchdog restart test on a disposable/test profile only, leave the watchdog running and stop the Ryze stack with this command from the installed Ryze folder:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Stop-Ryze.ps1 -WatchdogRestart
```

This switch skips stopping the watchdog so it can detect the outage and restart Ryze. The stop routine also stops the Telegram worker, timer runner, and Ryze-managed OpenCode/FreeLLMAPI services; startup restores the configured services according to their saved preferences. Do not use this switch for an ordinary shutdown. Do not run `Test-RyzeWatchdogRestart.ps1` except when its guarded disposable-profile procedure is explicitly requested.

Record the result and any error text from:

```text
%LOCALAPPDATA%\RyzeFramework\logs\server-error.log
%LOCALAPPDATA%\RyzeFramework\logs\opencode-error.log
```

---

## 4. Daily use

### Start Ryze

Run `Start-Ryze.cmd` from the installed folder. Keep the address on `127.0.0.1`; do not expose port `3777` to the network.

### Submit a safe task

Use the workspace composer. Current safe examples:

- `Remember that reports use concise English.`
- `Recall my report preferences.`
- `Inspect uploaded document metadata.`
- `Create a briefing note about the supplied topic.`
- `Run the retry demonstration.`

Each task should display a lifecycle and structured activity log. A completed status means the safe workflow completed and was persisted; it does not mean an external action occurred.

### Upload a file

Open **File manifest**, select a TXT, Markdown, CSV, JSON, PDF, DOCX, PNG, or JPEG file up to 5 MB, and confirm the metadata appears. Files are stored locally; the safe workflow does not execute uploaded content.

### Export portable data

Open **Settings → Export portable JSON**. The export contains database-backed metadata and settings, not file bytes or credentials. Reconfigure secrets locally after migration.

### Stop Ryze

Run `Stop-Ryze.cmd` before backup, update, restore, or moving local data.

---

## 5. Backup and restore policy

The ordinary `Backup-Ryze.cmd` creates a private ZIP containing database data, local files, and protected configuration. Treat it as sensitive because it may include the gateway key, signing secret, password hash, Telegram worker configuration/session, and personal task/file data. A portable JSON export is different: it contains metadata/settings and excludes file bytes and credentials.

The dashboard baseline button performs a restore rehearsal only. It does not replace live data. For a supported restore:

1. Create or select a private backup in **Settings**.
2. Confirm that the backup is local and contains only the intended synthetic/test data if this is an acceptance exercise.
3. Choose **Restore selected backup** and confirm. Ryze queues the request; it is applied during the next startup rather than while the dashboard is running.
4. Run `Stop-Ryze.cmd`, then start Ryze again.
5. Verify login, task history, files, memory/identity records, and logs.
6. Keep the protected pre-restore snapshot until recovery is confirmed. Do not manually rename or overwrite the live data folder for routine use.

Never delete the database to solve a startup or ACL problem before preserving it.

---

## 6. Troubleshooting decision tree

### Dashboard does not open

1. Check the launcher console.
2. Read `server-error.log`.
3. Confirm port `3777` is not already occupied.
4. Confirm the installed `dist\index.js` exists.
5. Do not delete local data.

### `unable to open database file`

1. Stop Ryze.
2. Preserve the data folder.
3. Check the ACLs on `ryze.sqlite`, `ryze.sqlite-wal`, and `ryze.sqlite-shm`.
4. If the files have no effective inherited permissions, use the targeted ACL repair documented in [`windows-installation.md`](./windows-installation.md).
5. Start Ryze again and inspect the diagnostic console.

### Repeated `EPERM` or access denied across Ryze files

The confirmed Windows root cause for the November 2026 incident was not the operational baseline feature or the OpenCode JSON contents. Existing files under `%LOCALAPPDATA%\RyzeFramework` had protected, empty file-level ACLs, including `opencode.json` and the Ryze log files. The parent folders looked writable, but individual files could not be read, renamed, or updated. A newly created probe file received normal inherited access, confirming that the stale data tree—not the new installer code—was corrupted.

If ACL reset repairs one file but another existing Ryze file immediately fails, stop troubleshooting the old data tree. First make or preserve a private backup if possible. For a deliberate fresh test installation, remove only these two folders after stopping Ryze:

```text
%LOCALAPPDATA%\Programs\RyzeFramework
%LOCALAPPDATA%\RyzeFramework
```

Then run `Install-Ryze.cmd` from a newly extracted installer. Do not copy the old `data`, `logs`, or `opencode-workspace` folder into the fresh installation. Future upgrades must preserve the stable startup scripts and must not reintroduce a protected empty ACL on existing files.

### `EPERM` when selecting **Prepare Telegram**

If the dashboard reports an error opening `worker.env`, or Python reports a permission error for a path such as:

```text
%LOCALAPPDATA%\RyzeFramework\telegram-worker\worker.env
C:\Users\User\AppData\Local\RyzeFramework\telegram-worker\.venv\.gitignore
```

the existing worker folder or one of its files may have a stale file-level ACL. This is the same Windows failure pattern previously seen with `opencode.json` and Ryze log files. Select **Prepare Telegram** again in the dashboard. The current revision automatically resets ACLs recursively across the existing Telegram worker tree before writing the configuration or creating/updating the Python environment. It preserves the worker configuration, virtual-environment contents, and Telegram session; it does not delete or replace the account session.

If the retry still fails, stop Ryze, run the one-button operational baseline, and preserve the diagnostic console output. Do not paste `worker.env`, Telegram API credentials, login codes, recovery codes, session files, or other secrets into support messages.

### FreeLLMAPI is unavailable

1. Confirm the separate FreeLLMAPI desktop gateway is installed, running, and listening on the configured loopback URL.
2. Confirm the gateway URL and key. The model field may be blank; blank means automatic model selection through the `auto` provider route.
3. Re-run `Configure-FreeLLMAPI.cmd` if the key or URL is rejected.
4. Test the gateway `/models` endpoint separately if needed, then inspect `opencode-error.log` and `server-error.log`.
5. If the direct gateway works but Ryze says the model did not finish within two minutes, record it as a provider-response timeout, retry once after checking gateway load, and do not assume the gateway is unreachable. The current task remains bounded/cancellable; it does not wait forever.
6. Never paste `.env` or the key into support messages.

### Baseline button reports `FAIL`

1. Click **Copy** in the diagnostic console.
2. Paste the complete console output into the support/debug conversation.
3. Remove usernames, personal paths, filenames, URLs containing secrets, and any personal data if present.
4. Do not manually delete the database or restore over live data while investigating.

### A safe task is blocked

This is expected for shell execution, credential handling, email, broadcasts, proactive messaging, or other unsupported external actions. A Telegram reply is allowed only for an authorized sender's exact originating chat. Do not bypass a block by changing model instructions.

---

## 7. Features not available yet

The following are not available in this revision:

- Sending Telegram messages to a different chat, a group, or a broadcast list.
- Proactive Telegram messages, sales funnels, or auto-prospecting.
- Email sending or Gmail connection.
- Google Drive or Google Photos connection.
- Arbitrary shell commands or unrestricted computer control.
- New-summary Telegram attachment from a natural-language request (held for Stage 2 capability design; no live skill change authorized yet).
- Target-Windows-verified automatic 30-day expiry (implementation exists; owner has separately verified earlier File Manifest deletion).
- Automatic Windows background supervision after a computer restart.
- Native Ryze provider-key CRUD for FreeLLMAPI's upstream encrypted database. Use the bundled FreeLLMAPI local dashboard for provider-key management; Ryze's profile bridge still stores only its own unified gateway connection.
- Autonomous skill mutation, live skill promotion, independent crash recovery, or unrestricted self-rewriting.

When these capabilities are added, their setup and test instructions will be added here. Do not enable an unfinished capability by editing configuration files or model instructions.

---

## 8. Optional test notes

Copy this template into the revision record for each test:

```text
RyzeFramework revision:
Test date/time:
Tester:
Deployment type: new install / update / test clone
Operating system:
Node.js version:

Start/stop:
Owner sign-in:
Operational baseline button:
Backup path:
Restore rehearsal:
Database/log test record:
Uploaded-file test record:
ACL result:
Safe task result:
Blocked-action result:
OpenCode/FreeLLMAPI result:

Failures or warnings:
Diagnostic console:

Decision: pass / pass with warnings / fail
Next action:
```

Do not include passwords, API keys, `.env` contents, Telegram sessions, or unredacted personal data in the evidence record.

---

## 9. Updating this manual

When a feature is completed and verified, add or update its simple user instructions here. Keep the wording practical: what the user clicks or runs, what should happen, and what to do if it fails. Update the revision number at the top when the manual changes.

### Dashboard restore and Telegram recovery

In **Settings**, create a private backup or select an existing backup under `Documents\RyzeFramework-backups`, then choose **Restore selected backup**. Ryze asks for confirmation and queues the restore; it is not applied while the dashboard is running. Stop Ryze and start it again. Before replacement, Ryze preserves the current database, files, `.env`, and Telegram worker configuration/session in a protected `Ryze-pre-restore-*` folder.

New Ryze backups include the Telegram worker's `worker.env` and Telethon session files, but not the worker virtual environment. Restoring a backup therefore restores the Telegram configuration and logged-in session without replacing `.venv`. Keep these backups private: they can contain credentials, hashes, personal data, and a Telegram login session. Never send a backup archive, `worker.env`, or session file in chat. Older backups may not contain Telegram files; in that case the existing Telegram session is left unchanged and the worker may need **Prepare Telegram** and login again.

### Telegram receives a message but does not reply

Ryze replies only when all of these conditions are true: the sender is the permanent admin or has a current one-hour authorization; the message is text; the worker is running and not paused; OpenCode and FreeLLMAPI are available; and the reply is sent to the same originating chat. Check the Telegram channel log for `ignored`, `queued`, `sent`, or `send-failed` entries.

If the worker is paused, select **Resume** and send a new test message. If the worker was stopped, select **Start receiving**. If the sender was temporarily authorized, the authorization ends after one hour and the sender must use the recovery-code process again. If the log shows `send-failed`, copy only the non-secret diagnostic text; never copy `worker.env`, login codes, recovery codes, session files, or backup contents.

## Provider fault self-test

In **Settings**, select **Run provider fault self-test**. Ryze locally simulates timeout, HTTP 429/rate-limit, provider refusal, and malformed-response cases. Use **Copy** to copy the report for support. This check does not contact FreeLLMAPI, read API keys, change `.env`, send Telegram messages, or prove live-provider behavior.


## WP-1 Protected Skill Registry inspection

The authorized first WP-1 slice is metadata and validation only. The protected registry is SQLite-authoritative and separate from the existing `ryze_skills` XP/domain table. The owner-authenticated `ryze.skillRegistryInspection` query exposes only owner-scoped metadata and labels every response `metadataOnly`, `executable: false`, and `promotionEnabled: false`. It has no mutation, execution, promotion, watchdog, or MemPalace authority.

For a local authenticated dashboard session, inspect the route through the application's tRPC client or the browser network panel. A normal empty result is expected until a future owner-controlled registry preparation flow exists. Do not insert records into a live database for this checkpoint. Fixture tests are the accepted evidence and reach `validated` only; no skill is activated or executed.

WP-1 validation evidence is recorded in `docs/stage-3-wp1-implementation-report-2026-11-29.md`. Stage 2 remains active/not complete because automatic retention is owner-deferred, not passed. Any future activation, executable loading, promotion, deployment, watchdog, or MemPalace integration requires separate authorization.


## 3.6.3 Bundled FreeLLMAPI Windows sidecar

This revision includes a pinned FreeLLMAPI `v0.9.9` source payload and a managed localhost sidecar. On a new installation, `Install-Ryze.cmd` verifies the payload, installs the sidecar's locked Node dependencies, builds its server, creates a protected sidecar encryption key, and stores FreeLLMAPI data under `%LOCALAPPDATA%\RyzeFramework\freellmapi-sidecar`. No provider API keys, owner passwords, Telegram sessions, live databases, or `node_modules` are included in the ZIP.

The first-run sequence is:

1. Run `Install-Ryze.cmd` and wait for both Ryze and the FreeLLMAPI sidecar setup to finish.
2. Start Ryze with `Start-Ryze.cmd`. Ryze starts the sidecar on `http://127.0.0.1:31415/` before starting OpenCode.
3. Open the FreeLLMAPI local dashboard at its loopback address and configure the upstream provider keys there. Those keys remain in FreeLLMAPI's encrypted `freeapi.db`; do not enter them into Ryze's ordinary memory or exports.
4. In Ryze **Settings → OpenCode + FreeLLMAPI**, add the FreeLLMAPI OpenAI-compatible URL, normally `http://127.0.0.1:31415/v1`, and the unified gateway key generated by FreeLLMAPI. The Ryze profile stores only its own encrypted gateway credential and masked metadata.
5. Restart Ryze and confirm both OpenCode and FreeLLMAPI show connected.

Use `Manage-FreeLLMAPI.cmd status` to inspect the installed version, process state, and sanitized health state. The supported lifecycle commands are `install`, `verify`, `start`, `stop`, `restart`, `health`, `status`, `doctor`, `repair`, `rollback`, `backup`, and `restore`. `doctor` is read-only and must be run before diagnosing an update; `repair` is an explicit ACL recovery action and must not be run blindly. Stop Ryze before using backup, restore, rollback, or repair. Sidecar backups are sensitive because they contain FreeLLMAPI's encrypted provider-key database and encryption key; never send them in chat.

For an existing Ryze installation, extract the update ZIP to a temporary folder and run `Manage-FreeLLMAPI.cmd doctor` from the extracted folder first. Doctor is read-only: it reports Windows identity/elevation, owner and ACL/inheritance/deny details, attributes, EFS status, a real `sidecar.env` read probe, SHA-256 evidence, provider database presence, and junction target safety. If an existing `sidecar.env` cannot be read, the update must stop before robocopy, dependency installation, or new sidecar version creation. Do not replace `sidecar.env` or regenerate `ENCRYPTION_KEY`; review Doctor evidence before considering the explicit `Manage-FreeLLMAPI.cmd repair` action.

Then run `Update-Ryze.cmd`. The updater preserves Ryze `.env`, SQLite, files, logs, and the FreeLLMAPI sidecar data while building the pinned sidecar revision. After the non-destructive Ryze/OpenCode/worker preflight checks, it detects and stops the managed sidecar before copying or promoting the new runtime, verifies that it has stopped, and restarts it only if it was running before the update. Each sidecar build uses a unique directory under `versions`; the old current tree is retained as a uniquely named rollback tree instead of being deleted or overwritten, and upstream `.claude` development metadata is excluded before the build. If the new payload fails to install, the existing Ryze data is not deliberately replaced. The sidecar manager treats stale PID files as stale, searches for an orphaned managed process by its exact runtime entry point, and retains the previous working version so `Manage-FreeLLMAPI.cmd rollback` can return to it after a stopped, disposable test.

If an older package left a stale same-version tree such as `versions\0.9.9`, stop Ryze and preview cleanup with `Cleanup-FreeLLMAPI-StaleVersions.cmd -WhatIf`. Run it without `-WhatIf` only after reviewing the listed paths. The cleanup script targets stale runtime directories only; it does not target `freellmapi-sidecar\data`, `sidecar.env`, `state.json`, or logs. The authoritative encrypted provider-key database remains at `freellmapi-sidecar\data\freeapi.db`.

### Sidecar acceptance test

On target Windows, record these separately from repository tests:

- `Manage-FreeLLMAPI.cmd doctor` completes and its JSON/report contains no secrets; if `sidecar.env` exists, its real read probe succeeds and the reported SHA-256 is recorded.
- `Install-Ryze.cmd` completes and reports FreeLLMAPI `0.9.9` installed.
- `Manage-FreeLLMAPI.cmd verify` passes and `Manage-FreeLLMAPI.cmd health` reports healthy or authentication-required, not unavailable.
- FreeLLMAPI provider keys can be configured in its own local dashboard and are not visible in Ryze memory, task logs, or ordinary exports.
- Ryze can use `http://127.0.0.1:31415/v1` with the owner-entered unified gateway key.
- `Stop-Ryze.cmd` stops Ryze, OpenCode, and FreeLLMAPI; `Start-Ryze.cmd` starts them again.
- The actual `Start-Ryze.cmd` path reaches the dashboard without a `ParameterAlreadyBound`/duplicate `LiteralPath` error; this startup result is Windows-only evidence and cannot be inferred from Linux tests.
- A sidecar backup and restore work in a disposable installation, and a deliberately failed health check does not delete the FreeLLMAPI database.
- After installing a second pinned sidecar version in a disposable test, `rollback` restores the previous runtime and the health check succeeds.
- After a repeat update, `versions` contains a unique current revision and a retained rollback revision; no `.claude` directory exists inside the new current runtime, and the old same-version tree is not required to be deleted for the update to complete.

Native Ryze CRUD for FreeLLMAPI upstream provider keys is not exposed in this revision. That is deliberate: the upstream key-management authentication contract must be verified before adding a narrow proxy. The bundled sidecar and its own dashboard remain the provider-key authority.

### VirtualBox Windows 11 test VM setup

For the current Ryze installer and approval-workflow test, create a clean **Windows 11 (64-bit)** VirtualBox guest named `Ryze Ecosystem` or a similar name. Use Adapter 1 = **NAT** so the guest can use the laptop's internet connection without being directly exposed for inbound connections. A practical profile is 4 vCPUs, 8 GB RAM, and an 80–120 GB dynamically allocated disk. Enable EFI/UEFI and the Windows 11-compatible TPM/Secure Boot settings required by the selected ISO.

On the New Virtual Machine screen, clear **Proceed with Unattended Installation** for the recommended controlled baseline. Manual installation makes the Windows user, updates, privacy choices, and clean snapshot explicit. If unattended setup is used, use a hostname such as `RyzeVM` or `Ryze-Ecosystem`; Windows hostnames should not contain the underscore used in the displayed `Ryze_Ecosystem` value.

If VirtualBox shows `BdsDxe: No bootable option or device was found`, the VM does not have a bootable operating system yet. Power off the VM, open **Settings → Storage**, mount the official Windows 11 `.iso` in the optical drive, restart, and press a key when `Press any key to boot from CD or DVD.....` appears. After Windows completes installation and boots from the virtual disk, detach the ISO and create the clean baseline snapshot before installing Ryze.

After setup, verify internet access inside Windows with `Test-NetConnection www.microsoft.com -Port 443` and `Resolve-DnsName open-meteo.com`. The full sequence and acceptance boundary are recorded in [`windows-vm-testing-guide-2026-12-04.md`](./windows-vm-testing-guide-2026-12-04.md) and [`evidence/windows-vm-bootstrap-2026-12-04.md`](./evidence/windows-vm-bootstrap-2026-12-04.md). The bootstrap screenshots and boot recovery are not Ryze installer or production acceptance.

### Current Windows startup incident record

The 3 December 2026 startup failures included two separate defects. The first was an unparenthesized PowerShell condition in `Start-Ryze.ps1`:

```powershell
if (Test-Path -LiteralPath $sidecarManager -PathType Leaf -and Test-Path -LiteralPath $sidecarManifest -PathType Leaf)
```

PowerShell treated the second command's `-LiteralPath` as a duplicate parameter of the first command. The fixed form parenthesizes each `Test-Path` call. A later target-Windows report exposed a second startup defect in `Manage-FreeLLMAPI.ps1`: the sidecar PID reader used `$pid`, which is PowerShell's read-only automatic `$PID` variable. The reader now uses `$recordedPid`.

The same Windows report exposed a profile-save defect: better-sqlite3 transactions cannot return promises, so the profile save/select callbacks are now synchronous and execute their statements with `.run()`. Repository regression tests cover both defects. These fixes pass the Linux repository checks; actual Windows startup and profile-save acceptance remain **UNVERIFIED** until the owner runs the updated ZIP.

A subsequent update report showed `Move-Item` could not promote `versions\current` because the managed sidecar was still running. The updater now performs a sidecar status/stop/verification preflight after the other process checks and restores the sidecar's prior running state after a successful runtime install. If the managed process cannot be stopped, the update aborts before application copying. This behavior is covered by static regression tests; actual Windows update acceptance remains **UNVERIFIED** until the owner runs the updated ZIP.


## 10. Governed catalog-adapter proposal persistence (Stage 3 checkpoint)

Ryze can now retain a bounded catalog-adapter proposal as owner-scoped SQLite metadata after static isolation validation. The durable lifecycle is `proposed → isolated → validated → approved → active`; failed proposals may enter terminal `blocked`. Re-saving the same proposal for the same owner is idempotent. Inspection is owner-scoped and returns catalog, fixed provider boundary, validation evidence, approval/checkpoint references, and status.

An adapter cannot become active merely because it appears in the public-apis catalog. Active persistence requires validation evidence, an explicit owner-approval reference, and a rollback-checkpoint reference. The catalog remains discovery metadata. The persistence record does not contain executable functions or generated code and does not accept credential values.

This checkpoint does **not** enable generic HTTP, arbitrary URLs, unrestricted network access, automatic self-promotion, live generated adapter execution, or MemPalace authority. The fixed weather adapter remains the only approved provider adapter. Stage 1 is still pending intended-environment acceptance, and the broader Stage 3 watchdog, promotion, and Windows acceptance work remains incomplete.


## Bounded watchdog and restart preferences (6 December 2026)

Ryze now starts an optional bounded local watchdog after Ryze health is confirmed, if Python 3.12 is installed. It monitors only the fixed loopback Ryze, OpenCode, FreeLLMAPI, and owner-enabled Browser Bridge endpoints. It requires three consecutive failed checks before recovery, uses at most three restart attempts with a five-minute cooldown, and verifies recorded process identity before using the fixed restart scripts. The watchdog stops after `rollback_required`; it does not roll back files, install a scheduled task, or control unrelated processes. Use the dedicated `Start-Watchdog.cmd` and `Stop-Watchdog.cmd` only from the Ryze installation folder; normal `Stop-Ryze.cmd` stops the watchdog before Ryze services.

Ryze remembers whether Telegram receiving and Browser Bridge should start on the next Ryze start in a local versioned preference file. Start or stop those services from the dashboard to save the choice. If an older installation has no preference file, both safely default off; start each desired service once after updating. A temporary failure during automatic Browser Bridge restoration does not erase its saved on preference, so the next Ryze start retries. OpenCode and FreeLLMAPI use the existing Ryze startup and do not need separate preference controls.

The dashboard's Recovery history lists bounded append-only local incident records. A Telegram notice is attempted only to the already authorized permanent numeric private admin identity, and only through the existing worker queue. `queued` records eligibility and a queue attempt, not confirmed Telegram delivery. Windows restart/crash acceptance still requires the owner to run the packaged test and report sanitized results; repository checks alone do not establish Windows acceptance or advance a stage. Full boundaries: `stage-3-wp5-watchdog-proposal-2026-12-06.md` and `evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md`.

### PowerShell 5.1 restore snapshot validation

The installed package now includes `scripts\windows\validate-restore-db.mjs`. Use the validator file instead of an inline `node -e` command, because PowerShell 5.1 can strip JavaScript quotes during pasted inline commands.

```powershell
$install = Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework'
$snapshot = Join-Path $env:USERPROFILE 'Documents\RyzeFramework-backups\Ryze-pre-restore-YYYYMMDD-HHmmss-fff'
$db = Join-Path $snapshot 'data\ryze.sqlite'
node (Join-Path $install 'scripts\windows\validate-restore-db.mjs') $db
Test-Path -LiteralPath (Join-Path $install 'scripts\windows\validate-restore-db.mjs')
```

Expected output includes `SQLite integrity and required Ryze Stage 2 schema checks passed.` followed by `True`. Replace the placeholder snapshot folder with the exact `Ryze-pre-restore-*` folder name. The validator opens SQLite read-only and does not modify the snapshot or live Ryze data.
