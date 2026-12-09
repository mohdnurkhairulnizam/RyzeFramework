# RyzeFramework — Windows installation guide

## What this package does

This is a local-first starter for the target Windows computer. The dashboard and SQLite database run on the computer. Uploaded and generated file bytes are stored in a private local folder. The web server listens only on `127.0.0.1`; it does not open a Windows Firewall port. No Docker or hosted database/object storage is required.

The ZIP contains no owner password, FreeLLMAPI provider key, Telegram session, or other user credentials. It includes a pinned FreeLLMAPI `v0.9.9` source payload and installs it as a separate localhost sidecar; dependencies and both the sidecar server and dashboard client are built on Windows during installation. FreeLLMAPI's encrypted provider-key database remains separate from Ryze SQLite, memory, logs, and ordinary exports. After first run, configure provider keys in the FreeLLMAPI local dashboard at `http://127.0.0.1:31415/`, then enter its unified gateway key in Ryze. Ryze remains at `http://127.0.0.1:3777/`, and its API base URL is `http://127.0.0.1:31415/v1`. OpenCode + FreeLLMAPI text chat can be configured after installation. Telegram is optional and uses the owner-authorized Telethon user account. This branch supports authorized private-chat text/file receipt and addressed text requests in explicitly owner-approved groups. Configure groups in **Settings → Telegram account bridge → Approved Telegram groups** with the exact signed negative chat ID; mention/reply gating and sender authorization remain enabled by default. Group file receipt, private-only commands, broadcasts, and cross-chat delivery remain disabled. The owner first reports that the `99112b4` package did not detect, log, or receive a file (**FAIL**), then reports file receipt works with or without accompanying text and a receipt reply was returned (**owner-reported PASS; tested package version unknown**). The owner also reports the same-chat file-sending test successful (**owner-reported PASS; tested build unknown**). Plain-text-only messages remain undetected (**FAIL, owner-reported**). Code review found the previous stable worker omitted the `isPrivate` field newly required by the server; the updated API accepts that legacy payload only when chat ID equals sender ID, and workspace regression tests pass. The server-side file-send/download/ack integration test also passes. Recheck text ingress, file sending, and one approved/unapproved group case on the corrected package.

## Before installing

Use 64-bit Windows 10 or newer. The installer automatically installs the official user-scoped Node.js LTS package (`OpenJS.NodeJS.LTS`) through the community source of Windows Package Manager (`winget`) when a supported Node.js 22.x–24.x runtime is not already available. Explicit source selection avoids falling through to the Microsoft Store source and its region/agreement requirements. If `winget` is unavailable or cannot find the package, install Node.js 22 or 24 LTS manually from https://nodejs.org/ and rerun the installer. The installer downloads locked application dependencies from the internet. Installation/update now checks and prepares the isolated Python/MemPalace dependency runtime automatically, but normal Ryze operation remains SQLite-only and does not enable MemPalace routers. Keep Windows updated and use a Windows account password; enable BitLocker if you want disk encryption for local data.

## Install

1. Extract the ZIP to a temporary folder such as Downloads. Do not extract it into the final installation directory.
2. Double-click `Install-Ryze.cmd`. If Windows asks for permission, allow the script to run for your user account; it does not require administrator rights or change the machine-wide execution policy.
3. Enter the same owner password twice. Use at least 6 characters. The password is not saved in plain text; the installer stores a salted hash and random session-signing secret in local configuration. A six-digit numeric PIN is much easier to guess; use a longer mixed passphrase if practical.
4. The installer copies the program to `%LOCALAPPDATA%\Programs\RyzeFramework`, installs locked dependencies with a repaired direct-link layout, rebuilds the native SQLite and OpenCode packages, verifies `better-sqlite3`, verifies the Windows `opencode.exe` sidecar, builds `dist\index.js`, and restricts access to the local config/data folders to your Windows account. It may take several minutes and requires internet access. Visual Studio or C++ Build Tools should not be required. If any runtime check fails, the installer stops with a diagnostic instead of reporting a usable installation.

### Optional MemPalace/Python runtime

MemPalace is an optional, reversible projection target; it is not the operational memory store and is not enabled in live Ryze routers. The normal installer and updater now check for Python 3.12 and prepare the isolated runtime automatically. The explicit switch remains accepted for compatibility:

```text
Install-Ryze.cmd /InstallMemPalaceRuntime
```

For an existing installation, stop Ryze, extract the update package to a temporary folder, and run:

```text
Update-Ryze.cmd /InstallMemPalaceRuntime
```

The setup checks for Python 3.12 through `py.exe -3.12`. If it is missing and the user-scoped Windows Package Manager (`winget`) is available, it installs `Python.Python.3.12` for the current user. If `winget` is unavailable, installation/update stops with manual-install instructions; it does not silently download an unverified installer or require administrator access. It then creates `%LOCALAPPDATA%\RyzeFramework\mempalace-runtime\venv` and installs the pinned MemPalace source commit `4df7b830ff1398332d4118884520a24f1aab9cc1` (v3.12.0). The runtime contains only synthetic replay-test state when the replay script is run; it does not read or modify the live SQLite database, `.env`, Telegram session, or private files. Remove `%LOCALAPPDATA%\RyzeFramework\mempalace-runtime` to clean it up. Preparing this runtime alone does not start an MCP process, enable live MemPalace routers, or change SQLite authority.

If automatic Node.js setup fails, read the exact PowerShell diagnostic. The fallback is to install Node.js 22 or 24 LTS from the official Node.js website, close and reopen PowerShell so PATH refreshes, verify `node --version` reports `v22.x` or `v24.x`, and run the installer again. The installer does not download an unverified Node.js binary and does not require administrator rights for the winget installation. Do not send your owner password or any future API keys in chat.

## Fresh test reinstall (destructive)

Use this only when you intentionally want to erase all Ryze test settings and local data. Stop Ryze first. In File Explorer, delete only these two Ryze folders: `%LOCALAPPDATA%\Programs\RyzeFramework` (installed application and `.env` configuration) and `%LOCALAPPDATA%\RyzeFramework` (SQLite database, files, OpenCode workspace, and logs). This permanently removes the local owner-password hash, any configured gateway key, and all Ryze data. Do not delete the extracted installer folder or unrelated files. Then run `Install-Ryze.cmd` from the extracted installer folder and create a new owner password.

## Update an existing installation

Do not run `Install-Ryze.cmd` over an existing installation; it intentionally refuses to replace the existing `.env`. If the Telegram worker is running, use **Stop worker** in the dashboard first. Then run `Stop-Ryze.cmd` from the installed folder and create a fresh backup. Extract the new ZIP to a temporary folder, then double-click `Update-Ryze.cmd` inside that extracted folder. The updater's source root is the directory containing that extracted `Update-Ryze.cmd`; it does not fetch files from GitHub or from the existing installation. Before copying, it validates `scripts\windows\restore-deployment-manifest.json` and the pinned SHA-256 hashes of `Apply-RyzeRestore.ps1` and `validate-restore-db.mjs`. After `robocopy` completes, it repeats the same presence/hash checks in the installed directory and aborts if either check fails. The updater stops any orphaned Telegram worker whose command line points to this Ryze installation, copies application files, installs the locked dependencies, and rebuilds Ryze while preserving the installed `.env`, SQLite database, files, and logs. It refuses to update while a recorded Ryze/OpenCode process is still running. When it finishes, launch `Start-Ryze.cmd` from `%LOCALAPPDATA%\Programs\RyzeFramework`, sign in, then explicitly start the Telegram worker again from the dashboard. A successful updater message alone is not deployment acceptance; retain the redacted source/package identity and installed hashes.

## Start, sign in, and stop

Double-click `Start-Ryze.cmd` in the **installed folder**. It starts OpenCode and the Ryze server in the background, waits for their local health checks, and opens `http://127.0.0.1:3777/`. The command window intentionally remains open with startup status or errors; press a key to close the diagnostic window. Closing that window does not stop the background services. Use `Stop-Ryze.cmd` to stop them.

Enter the owner password you set during installation. Keep the address as `127.0.0.1`; do not replace it with the computer's network IP or expose the port to other devices. Logs are under `%LOCALAPPDATA%\RyzeFramework\logs`.

For the synthetic Stage 2 preflight and its separate target-Windows acceptance work, follow the [Stage 2 One-Click Preflight guide](./stage2-one-click-test.md). Restore validation, corruption rejection, and rollback drills must use the [Disposable Windows Restore-Safety Test](./stage2-restore-safety-test.md) in a separate disposable profile; never use your only working Ryze installation for those exercises.

## Configure OpenCode + FreeLLMAPI text chat

This step uses the bundled FreeLLMAPI localhost sidecar by default at `http://127.0.0.1:31415/v1`. Configure upstream provider keys in FreeLLMAPI's own local dashboard, then enter the generated unified API key in Ryze. The model ID is optional; leave it blank when you want FreeLLMAPI to choose an available/best model automatically. Ryze maps a blank model to FreeLLMAPI's virtual `auto` model. Hosted OpenAI-compatible gateways remain supported through the owner-scoped profile bridge; use HTTPS for hosted endpoints. HTTP is accepted only for a gateway running on this computer's loopback address.

1. Get the API base URL and unified key from your FreeLLMAPI gateway. The model ID is optional; leave it blank for automatic model selection. Do not paste the key into this chat or a public document.
2. Start Ryze with `Start-Ryze.cmd`, sign in, open **Settings**, and use the **OpenCode + FreeLLMAPI** card. Enter the API base URL and key in the write-only form, and optionally enter a model ID. The server validates the values, saves the key only to the protected local configuration, and regenerates the managed chat-only OpenCode configuration. The key is never returned to the browser.
3. Restart Ryze with `Stop-Ryze.cmd` followed by `Start-Ryze.cmd` so the OpenCode sidecar reloads the new provider settings. Saving or selecting a profile also clears the old Ryze-to-OpenCode session mapping, so the next prompt starts a fresh OpenCode conversation with the selected provider. Both OpenCode and FreeLLMAPI must show connected before AI chat is ready. If the gateway reports connected but a model request fails, verify the exact model ID, provider key, quota, and gateway's OpenAI-compatible API support.
4. The command-line fallback remains available: stop Ryze and run `Configure-FreeLLMAPI.cmd` in `%LOCALAPPDATA%\Programs\RyzeFramework`. Both dashboard and helper reject insecure non-loopback HTTP URLs, URL-embedded credentials, query strings, and fragments.

The bundled FreeLLMAPI dashboard is built during sidecar installation/update. If `http://127.0.0.1:31415/` returns `404 Not Found` while `Manage-FreeLLMAPI.cmd Status` reports the sidecar as running, the installed package predates the dashboard-client packaging fix; update from a package that builds `client\dist\index.html`. Do not delete `%LOCALAPPDATA%\RyzeFramework\freellmapi-sidecar\data`, because it contains the separate encrypted provider-key database.

## Governed Browser Bridge adapter

Ryze supports an owner-run local Browser Bridge proposal for the tested Crawl4AI/Playwright bridge. This is an adapter-management and browser-verification boundary, not unrestricted browser automation. The bridge must listen only on `127.0.0.1:8000` and expose exactly:

```text
origin:   http://127.0.0.1:8000
path:     /browse
method:   POST
auth:     none
response: { success, url, markdown, error }
health:   GET /health -> { status: "ok", contract: "ryze-browser-bridge-v1" }
```

A successful crawl returns `error: ""`; the governed adapter also accepts the older sidecar's `error: null` and normalizes it to an empty string.

The request URL is still validated by the governed adapter; Ryze does not accept arbitrary origins, generic HTTP destinations, credentials, cookies, CAPTCHA answers, or browser session data. The bridge source remains owner-reviewed and is not generated or executed by Ryze.

On Windows, the packaged owner-reviewed `browser_bridge.py` is provisioned automatically. Open the local dashboard, go to **Settings → Governed adapter registry**, and click **Prepare local Browser Bridge**. Ryze prepares the Python 3.12 dependencies and Chromium through its bounded local setup service. Then click **Start Browser Bridge** and wait for the dashboard status to show `running (health confirmed)` before testing; preparation alone does not start the service. The dashboard confirms that state from the bridge's own fixed `/health` contract rather than from a process handle, so a bridge left running by an earlier Ryze session is reported correctly, **Start** reuses it instead of opening a second listener, and **Stop** ends the recorded bridge process only while that contract still answers. If the status says `prepared, not running (unreachable)`, the sidecar is not listening and the bridge must be started before any browse test. Use **Stop Browser Bridge** when finished. No PowerShell command or manual file copy is required. Keep the bridge process on the disposable VM or owner workstation; do not expose port 8000 to the LAN. The `Setup-BrowserBridge.cmd` and `Start-BrowserBridge.cmd` wrappers remain available for maintenance/recovery only.

In the Ryze dashboard, open **Settings → Governed adapter registry** and choose **Add Browser Bridge proposal**. The proposal is metadata-only and starts in `proposed`. **Block** disables it but leaves it visible. **Remove** archives it from the default view without deleting its SQLite audit row; the archived view can restore it, but restoration leaves it blocked. Activation remains gated by static isolation validation, explicit owner approval, a registered recipe, and a rollback checkpoint. A proposal or successful setup does not claim that a live browser action completed. If an OpenCode call fails, the generated plugin may display only a bounded failure category (`rejected`, `result_rejected`, `execution_failed`, or `execution_timed_out`) or HTTP status code; raw execution errors remain withheld. A successful browse is reported with `success: true`, the normalized URL, the bounded markdown, and an empty error. If the managed OpenCode plugin or configuration changes — for example after an update — `Start-Ryze.cmd` stops the recorded `opencode serve` process and starts it again so the refreshed bounded tool schema is loaded; an OpenCode process keeps the plugin it loaded at startup.

The helper stores the endpoint, optional model ID, and key in the protected local `.env`; when the model ID is blank, FreeLLMAPI selects the available/best model. The key is never returned to the dashboard or included in the installer ZIP. Windows account permissions restrict the file, but Ryze does not encrypt it. A gateway health check requests its `/models` endpoint. A chat prompt is sent to the configured gateway and may be handled by that gateway's upstream model provider; review their privacy and retention terms before using sensitive text.

## Configure the staged Telegram worker

The optional staged Telegram worker is started from the installed Ryze folder. Use `Configure-TelegramWorker.cmd` to enter Telegram API details privately, then use `Start-TelegramWorker.cmd check`, `Start-TelegramWorker.cmd login`, and `Start-TelegramWorker.cmd run`. These command files invoke the PowerShell helpers with a process-only execution-policy bypass; they do not change the computer's permanent PowerShell policy. The worker processes authorized private chats and owner-approved addressed groups. Configure a group only in **Settings → Telegram account bridge → Approved Telegram groups**, using its exact signed negative chat ID; mention/reply gating and sender authorization remain enabled by default. Group file handling, private-only commands, broadcasts, and cross-chat delivery remain disabled. For the file-transfer test, send a small allowed file from the authorized account in private chat, then separately request `Send me the latest file back`; confirm receipt, contents, and return to the same chat. Keep the worker window open during the test. Telegram session files and `worker.env` remain under `%LOCALAPPDATA%\RyzeFramework\telegram-worker` and must never be sent in chat or included in an export. See the [playbook's Stage 1 evidence steps](./ryze-playbook.md#391-remaining-stage-1-evidence) for safe test boundaries.

OpenCode's `ryze-chat` agent has global and agent-level deny-all tool permissions. It cannot use shell, edit/read arbitrary local files, or send Telegram messages. A received Markdown/text file is analyzed only when the authorized user asks, within the 64 KiB UTF-8 TXT/Markdown/CSV/JSON limit; its content is sent to the configured model provider for that requested analysis. There is no separate analysis-age window. Uploaded and generated file bytes and metadata use a 30-day retention policy: expired files become inaccessible, and startup/hourly cleanup removes active local bytes and metadata. The owner supplied a disposable synthetic Windows PASS for an accelerated 10-minute expiry/sweep check; the evidence says the production default remained 30 days. This is not a literal 30-day observation or a 30-day uninterrupted Windows run; see the Stage 2 evidence and reconciliation note. File Manifest supports earlier deletion. Retention cleanup does not delete prior backups, task logs, or copies already delivered to Telegram. Same-chat file return is restricted to the originating authorized private chat. If a key is configured but either service is offline, chat calls fail clearly; they do not silently fall back to a demo answer. Safe local demo actions remain separate.

## Where data lives

- App database: `%LOCALAPPDATA%\RyzeFramework\data\ryze.sqlite`
- Uploaded/generated file bytes: `%LOCALAPPDATA%\RyzeFramework\files`
- OpenCode chat workspace/config: `%LOCALAPPDATA%\RyzeFramework\opencode-workspace`
- Local configuration and FreeLLMAPI key: `<install folder>\.env`
- Logs: `%LOCALAPPDATA%\RyzeFramework\logs`

These are ordinary local files protected by Windows account permissions; the database/files/config are not encrypted by Ryze itself. Do not commit or email them. Git is for code only, not a backup.

## Back up and restore

Stop Ryze first, then run `Backup-Ryze.cmd` from the installed folder, or use **Settings → Local Windows baseline → Create private backup** in the dashboard. The dashboard button writes a protected backup folder under `Documents\RyzeFramework-backups` containing the SQLite database, files, and protected configuration needed for recovery. The archive may include your FreeLLMAPI key, session-signing secret, and personal task/file data. Keep it private and store an additional copy somewhere safe.

To restore, stop Ryze and preserve the current `%LOCALAPPDATA%\RyzeFramework` folder first. Extract the backup and restore its `data` folder to that location; restore `config\app.env` to the installed program's `.env` only if you intend to restore that account/configuration and gateway key too. Never overwrite newer data without first making a separate backup.

## Read-only live SQLite check

The installed application includes `scripts\windows\Check-Live-Sqlite.ps1`. It opens the live database read-only, runs SQLite `integrity_check`, verifies the required Stage 2 tables/columns, reports row counts, and prints a stable SHA-256 fingerprint of the memory rows. It does not write to the database or involve MemPalace. From the installed folder, run:

```powershell
$install = Join-Path $env:LOCALAPPDATA 'Programs\RyzeFramework'
& powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File (Join-Path $install 'scripts\windows\Check-Live-Sqlite.ps1') `
  -OutputPath (Join-Path $env:TEMP 'ryze-live-sqlite-before.txt')
```

Record the `counts=` and `memory_sha256=` lines. Stop and restart Ryze normally, then rerun the command with a second output file. The counts and fingerprint should match unless an owner-approved memory change happened during the interval. This is a persistence check, not a MemPalace projection test.

## Sanitized disposable-copy projection test

The repository includes `scripts\sanitized-mempalace-copy.ts`. It accepts only an explicitly supplied JSON array of redacted records, rejects secret-like fields/content, creates a disposable SQLite database, and optionally projects those records into a separately supplied disposable MemPalace palace. It never opens the live Ryze database. Example input should contain synthetic values only:

```json
[
  {
    "id": "sanitized-preference-1",
    "ownerId": 991122,
    "category": "personal",
    "memoryType": "preference",
    "content": "Synthetic owner prefers concise status reports.",
    "tags": ["synthetic"],
    "sourceRef": "sanitized://fixture-1"
  }
]
```

From the extracted source package, run it with a disposable database and an already-created disposable MemPalace palace:

```powershell
$root = Get-Location
$db = Join-Path $env:TEMP 'ryze-sanitized-mempalace-copy.sqlite'
$json = Join-Path $env:TEMP 'ryze-sanitized-records.json'
$palace = Join-Path $env:TEMP 'ryze-mempalace-windows-replay-20261128\palace'
& npx.cmd --yes tsx@4.19.1 (Join-Path $root 'scripts\sanitized-mempalace-copy.ts') `
  --input $json --database $db --palace $palace `
  --command (Join-Path $env:TEMP 'ryze-mempalace-windows-replay-20261128\venv\Scripts\mempalace-mcp.exe')
```

The harness reports `sanitized_input=PASS`, `disposable_sqlite_integrity=PASS`, and, when `--palace` is provided, `mempalace_projection=PASS`. Remove only the disposable files after review. Do not substitute `%LOCALAPPDATA%\RyzeFramework\data\ryze.sqlite` for the disposable database.

## Troubleshooting

- If Ryze does not start, the double-click window remains open and shows the PowerShell error. Also check `%LOCALAPPDATA%\RyzeFramework\logs\server-error.log` and `opencode-error.log`.
- If startup reports `unable to open database file`, first stop Ryze. If the database folder is writable but `icacls` shows no permissions on the existing SQLite files, reset only their ACLs (this does not change file contents):

  ```powershell
  $dbPath = Join-Path $env:LOCALAPPDATA 'RyzeFramework\data\ryze.sqlite'
  foreach ($file in @($dbPath, "$dbPath-wal", "$dbPath-shm")) {
    if (Test-Path -LiteralPath $file) { icacls $file /reset }
  }
  ```

  Then start Ryze again. Do not delete the database, WAL, or SHM files to address an access-control error.
- If the dashboard opens but FreeLLMAPI is “Not reachable,” check the URL, internet connection, and whether the gateway is running. If it is “Key rejected,” stop Ryze and run `Configure-FreeLLMAPI.cmd` again.
- If `Stop-Ryze.cmd` reports that a recorded Telegram-worker PID is already gone and `Start-Ryze.cmd` then reports that Ryze is already running, treat the PID files as stale or partially stopped state. Inspect the recorded PIDs and command lines before removing `%LOCALAPPDATA%\RyzeFramework\ryze.pid` or `opencode.pid`; only stop processes whose command lines match Ryze/OpenCode, then run `Manage-FreeLLMAPI.cmd Restart` and `Start-Ryze.cmd`. Do not blindly terminate an unrelated process.
- If the direct `http://127.0.0.1:31415/v1/chat/completions` test succeeds but Ryze chat fails, create/select a fresh visible **OpenCode + FreeLLMAPI** profile with the VM-local key, use a known working model ID such as `gemini-3.6-flash` for diagnosis, select **Save and use profile**, then restart Ryze. A successful `/models` request alone does not prove chat-completion routing.
- If a fresh installer reports that `pnpm` is not recognized after successfully detecting Node.js, use the newest package. The installer resolves the pinned `pnpm.cmd` executable directly with `Get-Command`; this avoids the stale Windows npm/npx shim problem. Do not install an unrelated global pnpm version for the test.
- If both services show connected but a chat fails, verify the exact model ID, key permissions/quota, and that the endpoint implements the compatible chat API. Check `opencode-error.log` and `server-error.log`; do not share the `.env` or key.
- If port 3777 is occupied, stop the other program or ask for help before changing configuration. Do not delete the database to fix an integration issue.
- If startup reports a migration error, stop and keep the data folder intact rather than deleting it.
- If PowerShell says that `Configure-TelegramWorker.ps1` or `Start-TelegramWorker.ps1` cannot be loaded because script execution is disabled, do not change the permanent execution policy. Use `Configure-TelegramWorker.cmd` and `Start-TelegramWorker.cmd` from the installed Ryze folder instead. They apply the bypass only to that individual Ryze process.
- FreeLLMAPI updates now build into a unique revision directory and remove upstream development-only `.claude` content before dependency installation. The updater does not delete an existing same-version source tree in place. Old runtime trees can remain under `%LOCALAPPDATA%\RyzeFramework\freellmapi-sidecar\versions` until deliberately cleaned.
- If a previous update left stale runtime trees, stop Ryze and run `Cleanup-FreeLLMAPI-StaleVersions.cmd`. It preserves `freellmapi-sidecar\data\freeapi.db`, `sidecar.env`, `state.json`, and logs. Use `Cleanup-FreeLLMAPI-StaleVersions.cmd -WhatIf` first to preview targets; use `-RepairAcl` only when an administrator-assisted ACL reset is needed. Do not manually delete the `data` directory.
- If an update reports `ENOSPC` or `no space left on device` during FreeLLMAPI `npm ci`, the Ryze application build may already have completed and the updater preserves the existing configuration, SQLite database, files, and logs; only the new sidecar revision failed. Stop Ryze, free space on the Windows system drive, preview and then run `Cleanup-FreeLLMAPI-StaleVersions.cmd -WhatIf`/cleanup, optionally clear the disposable `%LOCALAPPDATA%\npm-cache`, and rerun the same update package. Never delete `freellmapi-sidecar\data`, `sidecar.env`, the Ryze database, or the active `versions\current` tree to recover from this error.
- The sidecar manager repairs the exact ACL of `sidecar.env` before reading it, rather than trying to repair permissions after `Get-Content` has already failed. It also recreates the FreeLLMAPI workspace junctions after promoting or rolling back a runtime because Windows junction targets are absolute and become stale when their parent directory moves.

### Confirmed ACL incident and fresh installation recovery

On 22 November 2026, repeated `EPERM` errors first affected `opencode-workspace\opencode.json` and then `logs\server-error.log`. Inspection showed the affected existing files had an owner but an empty protected DACL (`AccessToString` was blank and `AreAccessRulesProtected` was `True`). The parent directory ACL looked correct, and a newly created probe file received inherited access. This confirmed stale file-level Windows security descriptors in the existing `%LOCALAPPDATA%\RyzeFramework` tree, not a problem with the JSON contents, the operational baseline feature, or the stable startup scripts.

For a deliberate fresh installation after preserving any needed backup, stop Ryze and remove only these folders:

```text
%LOCALAPPDATA%\Programs\RyzeFramework
%LOCALAPPDATA%\RyzeFramework
```

Extract a fresh installer and run `Install-Ryze.cmd`. Do not restore the old `logs` or `opencode-workspace` directories into the new installation. Future update packages must retain the stable startup path and must not apply a file-level ACL that is protected with no allow entry.

The owner has now confirmed successful startup, sign-in, and one model-backed OpenCode/FreeLLMAPI text-chat request on the physical target Windows computer. Repeat start/stop, backup/restore, and ACL behavior for newly created files remain to be verified from the computer. After installation, share any error text here (remove personal paths if you prefer); do not share `.env`, the database, backups, Telegram session files, or passwords.

## Dashboard restore

The installed dashboard Settings page lists protected backups found under `%USERPROFILE%\Documents\RyzeFramework-backups`. Select a backup and press **Restore selected backup**, then confirm. Ryze queues the request and applies it on the next normal start, after preserving the current database, files, `.env`, and Telegram worker configuration/session in a protected `Ryze-pre-restore-*` backup. The worker `.venv` is not replaced. Do not delete the preserved copy until the restored dashboard and Telegram inbound checks are verified.

The private backup format includes `telegram\worker.env` and the Telethon `telegram\data\ryze-user.session` files when present. These are sensitive login material and must not be uploaded or pasted into support chat. Backups made before this capability was added may not include them.
