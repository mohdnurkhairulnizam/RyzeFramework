# RyzeFramework — Windows installation guide

## What this package does

This is a local-first starter for the target Windows computer. The dashboard and SQLite database run on the computer. Uploaded and generated file bytes are stored in a private local folder. The web server listens only on `127.0.0.1`; it does not open a Windows Firewall port. No Docker or hosted database/object storage is required.

The ZIP contains no owner password, FreeLLMAPI provider key, Telegram session, or other user credentials. It includes the pinned FreeLLMAPI sidecar as a separate localhost service. Its provider-key database remains separate from Ryze SQLite, memory, logs, and ordinary exports. New installations configure gateway profiles and Telegram in the Ryze dashboard; the separate FreeLLMAPI dashboard manages upstream provider keys. Telegram group replies work in groups where the account is a member when the configured admin or sub-admin mentions Ryze or replies to one of its messages. There is no per-group approval list or group-ID setup.

The FreeLLMAPI status checks whether its authenticated `/models` endpoint responds. It does not test whether a model can complete a prompt. Use a harmless workspace prompt for that check. Updates preserve existing SQLite data, files, `.env` configuration, and Telegram session; do not delete these to resolve a startup or gateway issue.

## Windows x64 installer artifact

The `WS2` branch builds `RyzeFramework-Windows-x64-WS2-<commit>.exe` on a GitHub Actions `windows-2022` runner with Inno Setup. The installer uses `PrivilegesRequired=lowest`, installs under `%LOCALAPPDATA%\Programs\RyzeFramework`, and keeps persistent data under `%LOCALAPPDATA%\RyzeFramework`. It contains no owner password, provider key, Telegram session, database, or build output.

Download the executable from the `RyzeFramework-Windows-x64-WS2-<commit>` workflow artifact. Verify the SHA-256 value in `windows-installer-manifest.json` before opening it. The installer extracts the audited source package to a temporary directory and offers **New installation** or **Update existing installation**. It preselects update when the standard install folder already contains `.env`, then checks the selected folder before running either path. The new-install path refuses to overwrite an existing configuration; the update path requires one and uses the existing updater to preserve settings and data. Either mode creates or refreshes a desktop shortcut named **RyzeFramework - Installation folder** that opens the selected install folder.

The GitHub runner build verifies packaging and architecture. It is not a Windows 10 client installation test. The owner must perform the first installation on the HP laptop and record the startup, migration, worker, restart, backup, and uninstall results.

## Before installing

Use 64-bit Windows 10 or newer. When Node.js 22.x–24.x is missing, the installer first tries the official user-scoped Node.js LTS package (`OpenJS.NodeJS.LTS`) through the community source of Windows Package Manager (`winget`). Explicit source selection avoids falling through to the Microsoft Store source and its region/agreement requirements. If winget is unavailable or has no applicable installer, the setup downloads the official Node.js 24 LTS Windows x64 ZIP, checks it against Node.js's published `SHASUMS256.txt`, installs it under `%LOCALAPPDATA%\RyzeFramework\tool-runtimes`, and adds that runtime to the current user's PATH. It also reads the exact pnpm version from the project's `package.json` and installs that version with npm if needed. The installer downloads locked application dependencies from the internet. It checks and prepares the isolated Python/MemPalace runtime before asking for an owner password or creating `.env`; normal Ryze operation remains SQLite-only and does not enable MemPalace routers. Keep Windows updated and use a Windows account password; enable BitLocker if you want disk encryption for local data.

New installs and updates also prepare the Browser Bridge package/dependencies and its Playwright Chromium, plus pinned Browser Use MCP (`browser-use==1.0.12`) and its own local Chromium browser. The bundled FreeLLMAPI sidecar is installed or updated automatically as well. These downloads require internet access; do not run `Setup-BrowserBridge.cmd`, `Setup-BrowserUse.cmd`, or `Install-FreeLLMAPI.cmd` during ordinary setup. Provider keys and the Ryze gateway profile still need owner configuration. Browser Use Cloud sign-in is not performed automatically, and Browser Bridge is installed but is not automatically started or activated.

## Install

1. Download the workflow artifact and verify its SHA-256 against `windows-installer-manifest.json`.
2. Double-click `RyzeFramework-Windows-x64-WS2-<commit>.exe`. It installs for the current Windows user and does not require administrator credentials. If Windows SmartScreen displays a warning for an owner-built artifact, verify the hash before choosing the Windows option to continue.
3. Choose **New installation** on a fresh VM. Choose **Update existing installation** only when the selected folder contains an existing Ryze `.env`. For updates, stop Ryze first and make a fresh backup. The installer checks that the selected mode matches the folder before it runs either setup path.
4. For a new installation, enter the same owner password twice. Use at least 6 characters. The password is not saved in plain text; the installer stores a salted hash and random session-signing secret in local configuration. A six-digit numeric PIN is much easier to guess; use a longer mixed passphrase if practical.
5. Setup installs locked dependencies, checks the native SQLite and OpenCode packages, builds `dist\index.js`, and restricts access to the local config/data folders to your Windows account. It resets child-file permissions to inherit from the protected data folder, so bundled Node.js and other files remain runnable. It may take several minutes and requires internet access. Visual Studio or C++ Build Tools should not be required. If any runtime check fails, setup stops with a diagnostic. The existing ZIP procedure remains available for recovery and source-based updates.

### Python runtime and optional MemPalace support

MemPalace is an optional, reversible projection target; it is not the operational memory store and is not enabled in live Ryze routers. The normal installer and updater now check for Python 3.12 and prepare the isolated runtime automatically. The explicit switch remains accepted for compatibility:

```text
Install-Ryze.cmd /InstallMemPalaceRuntime
```

For an existing installation, stop Ryze, extract the update package to a temporary folder, and run:

```text
Update-Ryze.cmd /InstallMemPalaceRuntime
```

The setup checks for Python 3.12 through `py.exe -3.12`. If it is missing and the user-scoped Windows Package Manager (`winget`) is available, it installs `Python.Python.3.12` for the current user and refreshes PATH before checking again. If Python setup fails, it stops before creating `.env`, with instructions to resolve Python 3.12 and rerun. It then creates `%LOCALAPPDATA%\RyzeFramework\mempalace-runtime\venv` and installs the pinned MemPalace source commit `4df7b830ff1398332d4118884520a24f1aab9cc1` (v3.12.0). The runtime contains only synthetic replay-test state when the replay script is run; it does not read or modify the live SQLite database, `.env`, Telegram session, or private files. Remove `%LOCALAPPDATA%\RyzeFramework\mempalace-runtime` to clean it up. Preparing this runtime alone does not start an MCP process, enable live MemPalace routers, or change SQLite authority.

If automatic Node.js or pnpm setup fails, read the exact PowerShell diagnostic; check internet access and rerun the installer. The downloaded Node.js ZIP is checked against the official checksum list before use. Node.js and npm-installed pnpm are placed in the current user's PATH, and the installer does not require administrator rights for these setups. Do not send your owner password or any future API keys in chat.

## Fresh test reinstall (destructive)

Use this only when you intentionally want to erase all Ryze test settings and local data. Stop Ryze first. In File Explorer, delete only these two Ryze folders: `%LOCALAPPDATA%\Programs\RyzeFramework` (installed application and `.env` configuration) and `%LOCALAPPDATA%\RyzeFramework` (SQLite database, files, OpenCode workspace, and logs). This permanently removes the local owner-password hash, any configured gateway key, and all Ryze data. Do not delete the extracted installer folder or unrelated files. Then run `Install-Ryze.cmd` from the extracted installer folder and create a new owner password.

## Update an existing installation

Do not run `Install-Ryze.cmd` over an existing installation; it intentionally refuses to replace the existing `.env`. If the Telegram worker is running, use **Stop worker** in the dashboard first. Then run `Stop-Ryze.cmd` from the installed folder and create a fresh backup. Extract the new ZIP to a temporary folder, then double-click `Update-Ryze.cmd` inside that extracted folder. The updater's source root is the directory containing that extracted `Update-Ryze.cmd`; it does not fetch files from GitHub or from the existing installation. Before copying, it validates `scripts\windows\restore-deployment-manifest.json` and the pinned SHA-256 hashes of `Apply-RyzeRestore.ps1` and `validate-restore-db.mjs`. After `robocopy` completes, it repeats the same presence/hash checks in the installed directory and aborts if either check fails. The updater stops any orphaned Telegram worker whose command line points to this Ryze installation, copies application files, installs the locked dependencies, and rebuilds Ryze while preserving the installed `.env`, SQLite database, files, and logs. It refuses to update while a recorded Ryze/OpenCode process is still running. When it finishes, launch `Start-Ryze.cmd` from `%LOCALAPPDATA%\Programs\RyzeFramework` and sign in. Receiving resumes automatically when the saved **Start receiving** preference is enabled; otherwise, enable it once in Telegram settings. Retain the redacted source/package identity and installed hashes.

## Start, sign in, and stop

Double-click `Start-Ryze.cmd` in the **installed folder**. It starts OpenCode and the Ryze server in the background, waits for their local health checks, and opens `http://127.0.0.1:3777/`. The command window intentionally remains open with startup status or errors; press a key to close the diagnostic window. Closing that window does not stop the background services. Use `Stop-Ryze.cmd` to stop them.

Enter the owner password you set during installation. Keep the address as `127.0.0.1`; do not replace it with the computer's network IP or expose the port to other devices. Logs are under `%LOCALAPPDATA%\RyzeFramework\logs`.

For the synthetic Stage 2 preflight and its separate target-Windows acceptance work, follow the [Stage 2 One-Click Preflight guide](./stage2-one-click-test.md). Restore validation, corruption rejection, and rollback drills must use the [Disposable Windows Restore-Safety Test](./stage2-restore-safety-test.md) in a separate disposable profile; never use your only working Ryze installation for those exercises.

## Configure OpenCode + FreeLLMAPI text chat

This step uses the bundled FreeLLMAPI localhost sidecar by default at `http://127.0.0.1:31415/v1`. Configure upstream provider keys in FreeLLMAPI's own local dashboard, then enter the generated unified API key in Ryze. The model ID is optional; leave it blank when you want FreeLLMAPI to choose an available/best model automatically. Ryze maps a blank model to FreeLLMAPI's virtual `auto` model. Hosted OpenAI-compatible gateways remain supported through the owner-scoped profile bridge; use HTTPS for hosted endpoints. HTTP is accepted only for a gateway running on this computer's loopback address.

1. Start Ryze with `Start-Ryze.cmd`, sign in, and open **Settings**. For the bundled gateway, configure upstream provider keys using the **FreeLLMAPI Dashboard** button. Do not paste keys into this chat or a public document.
2. In **OpenCode + FreeLLMAPI**, enter the gateway base URL and unified key, and optionally enter a model ID. Leave the model blank for automatic selection. Choose **Save and use profile**. Ryze validates the values and saves the selected profile locally; the key is not returned to the browser.
3. Restart Ryze with `Stop-Ryze.cmd` followed by `Start-Ryze.cmd` so OpenCode reloads the selected profile. Saving or selecting a profile clears the old Ryze-to-OpenCode session mapping, so the next prompt starts a fresh conversation. The status confirms OpenCode and the gateway's `/models` endpoint respond; send a harmless prompt to verify actual model inference. If a prompt fails, check the model ID, provider key, quota, and chat API support.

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

On Windows, the installer and updater provision the packaged owner-reviewed `browser_bridge.py`, Python 3.12 dependencies, and Chromium automatically. Open the local dashboard, go to **Settings → Governed adapter registry**, and click **Prepare local Browser Bridge** to verify/reuse its installed runtime. Then click **Start Browser Bridge** and wait for the dashboard status to show `running (health confirmed)` before testing; installation and preparation do not start or activate the service. The dashboard confirms that state from the bridge's own fixed `/health` contract rather than from a process handle, so a bridge left running by an earlier Ryze session is reported correctly, **Start** reuses it instead of opening a second listener, and **Stop** ends the recorded bridge process only while that contract still answers. If the status says `prepared, not running (unreachable)`, the sidecar is not listening and the bridge must be started before any browse test. Use **Stop Browser Bridge** when finished. No PowerShell command or manual file copy is required. Keep the bridge process on the disposable VM or owner workstation; do not expose port 8000 to the LAN. The `Setup-BrowserBridge.cmd` and `Start-BrowserBridge.cmd` wrappers remain available for maintenance/recovery only.

## Browser Use interactive MCP

The installer and updater install the pinned `browser-use==1.0.12` MCP runtime into its own Python 3.12 environment. If `uvx` is available, they use the Browser Use CLI to prepare local Chromium; otherwise they automatically install the project-pinned Playwright version into that isolated environment and download Chromium directly. Users do not need to install `uv`/`uvx` separately. These browser downloads still require internet access. No separate package setup command is needed. After the next Ryze start, OpenCode registers the full native Browser Use MCP tool set. Browser Use Cloud sign-in, if requested by the chosen browser mode, is an owner action and cannot be preconfigured by the installer. The selected Ryze planning provider must be connected before sending a multi-step browser task.

In the Ryze dashboard, open **Settings → Governed adapter registry** and choose **Add Browser Bridge proposal**. The proposal is metadata-only and starts in `proposed`. **Block** disables it but leaves it visible. **Remove** archives it from the default view without deleting its SQLite audit row; the archived view can restore it, but restoration leaves it blocked. Activation remains gated by static isolation validation, explicit owner approval, a registered recipe, and a rollback checkpoint. A proposal or successful setup does not claim that a live browser action completed. If an OpenCode call fails, the generated plugin may display only a bounded failure category (`rejected`, `result_rejected`, `execution_failed`, or `execution_timed_out`) or HTTP status code; raw execution errors remain withheld. A successful browse is reported with `success: true`, the normalized URL, the bounded markdown, and an empty error. If the managed OpenCode plugin or configuration changes — for example after an update — `Start-Ryze.cmd` stops the recorded `opencode serve` process and starts it again so the refreshed bounded tool schema is loaded; an OpenCode process keeps the plugin it loaded at startup.

Ryze stores the endpoint, optional model ID, and key in the protected local `.env`; when the model ID is blank, FreeLLMAPI selects the available model. The key is never returned to the dashboard or included in the installer ZIP. Windows account permissions restrict the file, but Ryze does not encrypt it. A chat prompt is sent to the configured gateway and may be handled by that gateway's upstream model provider; review its privacy and retention terms before using sensitive text.

## Configure Telegram in the dashboard

In **Settings → Telegram account bridge**, enter the Telegram API ID, API hash, and phone, then choose **Prepare Telegram**. Choose **Start login** and submit the code and optional two-step password in the dashboard. After authorization, choose **Start receiving**. This creates the protected local worker environment and saves the receiving startup preference. Ryze restores receiving after later restarts when that preference is enabled. No separate Telegram configuration script is needed for new installations.

The connected account must be a member of each group where it should respond. The configured admin or sub-admin can address Ryze by mentioning it or replying to one of its messages; no per-group approval or group ID setup is required. Telegram session files and `worker.env` remain under `%LOCALAPPDATA%\RyzeFramework\telegram-worker` and must never be sent in chat or included in an export. See the [playbook](./ryze-playbook.md) for current usage and verification steps.

OpenCode's `ryze-chat` agent has global and agent-level deny-all tool permissions. It cannot use shell, edit/read arbitrary local files, or send Telegram messages. A received Markdown/text file is analyzed only when the authorized user asks, within the 64 KiB UTF-8 TXT/Markdown/CSV/JSON limit; its content is sent to the configured model provider for that requested analysis. There is no separate analysis-age window. Uploaded and generated file bytes and metadata use a 30-day retention policy: expired files become inaccessible, and startup/hourly cleanup removes active local bytes and metadata. The owner supplied a disposable synthetic Windows PASS for an accelerated 10-minute expiry/sweep check; the evidence says the production default remained 30 days. This is not a literal 30-day observation or a 30-day uninterrupted Windows run; see the Stage 2 evidence and reconciliation note. File Manifest supports earlier deletion. Retention cleanup does not delete prior backups, task logs, or copies already delivered to Telegram. Same-chat file return is restricted to the originating authorized private chat. If a key is configured but either service is offline, chat calls fail clearly; they do not silently fall back to a demo answer. Safe local demo actions remain separate.

## Where data lives

- App database: `%LOCALAPPDATA%\RyzeFramework\data\ryze.sqlite`
- Uploaded/generated file bytes: `%LOCALAPPDATA%\RyzeFramework\files`
- OpenCode chat workspace/config: `%LOCALAPPDATA%\RyzeFramework\opencode-workspace`
- Local configuration and FreeLLMAPI key: `<install folder>\.env`
- Logs: `%LOCALAPPDATA%\RyzeFramework\logs`

These are ordinary local files protected by Windows account permissions; the database/files/config are not encrypted by Ryze itself. Do not commit or email them. Git is for code only, not a backup.

## Back up and restore

Ryze supports one **full portable Ryze-state migration** using a private snapshot; this is separate from **Export portable JSON**. It is not a 100% clone of Windows or every external account session. Portable JSON is export-only, does not import a SQLite database, and deliberately excludes file bytes, credentials, and Telegram sessions. The local migration replaces the destination SQLite database from the selected trusted snapshot; it is not a row-by-row JSON merge.

To move an installation to another Windows computer, choose one source backup method:

1. While Ryze is running, open **Settings → Local Windows baseline → Create full Ryze migration snapshot**. This creates the latest v3 folder snapshot using SQLite's online backup API and pauses/restarts FreeLLMAPI while copying its provider data. For a stopped-app ZIP package, run `Stop-Ryze.cmd`, then `Backup-Ryze.cmd`; it produces the same v3 migration manifest and includes SQLite sidecars when present. Both include the Ryze SQLite database (memory, tasks, settings, history and identity records), stored file bytes, `.env`, versioned account-vault encryption keys (needed to decrypt credentials stored in SQLite), saved service-start preferences, optional Telegram `worker.env` and session files, and the FreeLLMAPI provider-key database, key-encryption configuration and sidecar state when present.
2. Transfer the entire backup folder or ZIP to the destination computer using encrypted storage. Copy it into that Windows account's `Documents\RyzeFramework-backups` folder. The backup is not encrypted and contains credentials; the source ACL does not protect a copy after transfer. Do not email it, chat-upload it, or place it in ordinary shared/cloud storage.
3. Install Ryze on the destination first, stop it, and sign in to the local dashboard. Open **Settings → Local Windows baseline → Migrate from a backup**. The newest actual migration backup is selected by default; operational-baseline rehearsal folders are excluded. Confirm to queue the restore until the next start. The restore validates the Ryze database before replacement and keeps a protected pre-restore rollback copy. A v3 migration replaces destination data; it does not merge records. Make a separate destination backup first if its data matters.
4. Start Ryze and verify sign-in, memory, files, account-backed credentials, gateway/provider status, and Telegram receiving. Portable Ryze records, credentials and their vault keys move together. Windows/runtime dependencies are prepared locally rather than cloned; browser profiles, external cloud/browser sign-ins, Windows DPAPI/credential-store material, machine identity, and machine/account-bound permissions are not guaranteed to transfer and may require reauthorization. Optional rebuildable memory projections may need to be regenerated.

Older v1/v2 backups still restore their declared Ryze database, files, `.env`, Telegram material, and (for v2) FreeLLMAPI state. They predate v3's explicit account-vault-key and service-preference manifest entries; credentials encrypted with source-only key files may therefore not decrypt after restoring an old package. Create a new v3 snapshot on the source before migration when credential-vault keys matter. A v1 package leaves destination FreeLLMAPI state alone; v2/v3 manifests distinguish an intentionally absent sidecar and can replace/remove destination sidecar state to match the source.

The restore is restricted to items under `Documents\RyzeFramework-backups`. A moved backup can therefore be imported by placing it in that folder; arbitrary paths and network locations are not accepted. Restore is for compatible Ryze local Windows installations, not a guaranteed byte-for-byte image of Windows, installed applications, caches, runtime executables, external accounts, or every machine-specific/browser session. Keep a separate backup before any migration and verify the destination before retiring the source.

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
- If an earlier fresh install reports `node.exe` failed to run because access was denied, run the newest WS2 installer and choose **Update existing installation**. The updater repairs the permissions under `%LOCALAPPDATA%\RyzeFramework` without changing the database, files, logs, or configuration contents. Do not delete the data folder or install over it as a new installation.
- If startup reports `unable to open database file`, first stop Ryze. If the database folder is writable but `icacls` shows no permissions on the existing SQLite files, reset only their ACLs (this does not change file contents):

  ```powershell
  $dbPath = Join-Path $env:LOCALAPPDATA 'RyzeFramework\data\ryze.sqlite'
  foreach ($file in @($dbPath, "$dbPath-wal", "$dbPath-shm")) {
    if (Test-Path -LiteralPath $file) { icacls $file /reset }
  }
  ```

  Then start Ryze again. Do not delete the database, WAL, or SHM files to address an access-control error.
- If the dashboard opens but the FreeLLMAPI models endpoint is “Not reachable,” check the selected profile URL and whether the sidecar/gateway is running. If it is “Key rejected,” enter the correct unified key in a Ryze Settings profile, save it, and restart Ryze.
- If `Stop-Ryze.cmd` reports that a recorded Telegram-worker PID is already gone and `Start-Ryze.cmd` then reports that Ryze is already running, treat the PID files as stale or partially stopped state. Inspect the recorded PIDs and command lines before removing `%LOCALAPPDATA%\RyzeFramework\ryze.pid` or `opencode.pid`; only stop processes whose command lines match Ryze/OpenCode, then run `Manage-FreeLLMAPI.cmd Restart` and `Start-Ryze.cmd`. Do not blindly terminate an unrelated process.
- If the direct `http://127.0.0.1:31415/v1/chat/completions` test succeeds but Ryze chat fails, create/select a fresh visible **OpenCode + FreeLLMAPI** profile with the VM-local key, use a known working model ID such as `gemini-3.6-flash` for diagnosis, select **Save and use profile**, then restart Ryze. A successful `/models` request alone does not prove chat-completion routing.
- The fresh installer reads the pinned pnpm version from `package.json`, installs it with npm when missing or mismatched, and calls the verified executable directly. If pnpm setup fails, read the PowerShell diagnostic and check internet access; do not install an unrelated global pnpm version for the test.
- If both services show connected but a chat fails, verify the exact model ID, key permissions/quota, and that the endpoint implements the compatible chat API. Check `opencode-error.log` and `server-error.log`; do not share the `.env` or key.
- If port 3777 is occupied, stop the other program or ask for help before changing configuration. Do not delete the database to fix an integration issue.
- If startup reports a migration error, stop and keep the data folder intact rather than deleting it.
- For a new installation, configure Telegram in the dashboard. The legacy `.cmd` wrappers remain for recovery; they use a process-only execution-policy bypass and do not change the computer's permanent PowerShell policy.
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
