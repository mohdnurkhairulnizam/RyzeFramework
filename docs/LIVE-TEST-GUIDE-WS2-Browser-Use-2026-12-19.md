# WS2 Windows live-test guide — Browser Use, provider health, and reminders

This guide tests the WS2 Windows installer, Ryze's planning provider, the full Browser Use MCP tool set, and the five-minute reminder wording. A successful GitHub build does not count as a live test on the Windows VM.

## Use the correct installer

The WS2 GitHub Actions artifact contains:

- `RyzeFramework-Windows-x64-WS2-<commit>.exe` — per-user installer with **New installation** and **Update existing installation** modes.
- `RyzeFramework-source.zip` — audited source package for manual recovery or update.
- `windows-installer-manifest.json` — revision, sizes, and SHA-256 hashes.

For your existing installation, use the EXE and choose **Update existing installation**. For a fresh-install test, use a clean disposable VM snapshot and choose **New installation**. Do not delete the existing `.env`, database, or data folder to retry an update.

Before running the EXE, compare its PowerShell hash with `installer.sha256` in the manifest:

```powershell
Get-FileHash .\RyzeFramework-Windows-x64-WS2-<commit>.exe -Algorithm SHA256
Get-Content .\windows-installer-manifest.json
```

Stop Ryze and the Telegram worker before updating. Make a private backup first. Never upload or share the backup, `.env`, provider keys, Telegram login files, or browser profile data.

After the update, check that the installed revision matches the manifest:

```powershell
Get-Content "$env:LOCALAPPDATA\Programs\RyzeFramework\ryze-source-revision.txt"
```

## Confirm automatic browser setup

The installer and updater now install Browser Use (`browser-use==1.0.12`) and its local Chromium browser, plus the Browser Bridge package/dependencies and its Playwright Chromium, automatically. Keep the computer online and leave the installer open until these setup steps finish. Do not run `Setup-BrowserUse.cmd` or `Setup-BrowserBridge.cmd` as part of the normal install test; those wrappers remain available for repair.

The install does not sign in to a Browser Use Cloud account or activate the optional Browser Bridge adapter. If Browser Use asks you to sign in, complete that through its own login flow. Browser Bridge can be started later from **Settings → Governed adapter registry**; setup alone does not start it or change its activation state.

Start Ryze after installation, or restart it after an update. Send this short check in the owner-private chat or dashboard chat:

```text
Inspect your capabilities.
```

The fresh report must list the four native Browser Use tools:

- `browser_use_browser_exec`
- `browser_use_browser_screenshot`
- `browser_use_browser_login`
- `browser_use_browser_feedback`

It must identify Browser Use separately from the limited, public-page Browser Bridge. If the report says setup is needed or the four tools are missing, stop and fix setup/restart before requesting a browser action. Do not count an attempted Ryze Browser Bridge action as a Browser Use test.

## Check the planning provider before browser testing

In the capability report, find **Ryze planning and verification provider**. Its health must be `connected` before running a multi-step request. `unavailable` or `unauthorized` means Ryze cannot create a plan, so NerdAgent/OpenCode will not receive the request. Stop the test and save the redacted capability report. Do not share `.env` or a provider key.

A separate line saying **OpenCode connected; gateway connected** does not prove that the planning provider is healthy. The report must specifically show the planning provider health as connected.

## Test Ryze/NerdAgent Browser Use

Only continue when the Browser Use tools appear and planning provider health is `connected`. Send this ordinary task in the owner-private chat:

```text
Open https://example.com, read the page title and one sentence of visible text, and report what you verified. Do not log in, submit forms, upload or download files, or visit another website. Close the browser when finished.
```

A pass requires task evidence showing that Ryze sent the work through NerdAgent/OpenCode, that an actual `browser_use_*` tool ran, and that the reported title and visible text came from its result. The task should close the browser session. `https://example.com` should show the title **Example Domain**. No login, form, upload, or download is needed.

If the task says the planning provider is unavailable, no plan was dispatched. If Browser Use is missing from the capability report, the browser test has not run. If a tool returns an approval or policy rejection, save the exact redacted task log and mark the browser check **BLOCKED**; do not report it as a Browser Use success.

## Test the five-minute reminder

In your owner-private Telegram chat, send this exact wording:

```text
set reminder for me for 5min
```

Ryze should confirm that a timer is scheduled. About five minutes later, it should send the generic reminder message: **This is your reminder.** The timer service runs inside Ryze; the chat model does not decide whether the reminder was created. A schedule confirmation does not by itself prove Telegram delivered the later message, so record both the confirmation and the later message.

The update preserves the scheduling sender's Telegram username so username-based owner authorization can be checked when the reminder fires. After installing this fix, schedule a **new** test reminder; timers that already ended in `failed` are not automatically retried.

You can also test a reminder with a message, such as:

```text
remind me in 1 minute to check the report
```

Use `/timer list` to inspect timers and `/timer cancel TIMER_ID` to cancel one. Timer commands are not available to the **Chat only** sub-admin role.

## Record the results

For each check, record **PASS**, **BLOCKED**, or **FAIL**, along with the test time and installed revision. Include only short redacted log excerpts.

- **Installer:** update/new-install mode, success or error, and revision marker.
- **Planning provider:** exact reported health value and profile name. Do not include URLs or credentials.
- **Browser Use setup:** whether setup completed, and whether all four native tools appear after restart.
- **Browser task:** whether NerdAgent/OpenCode dispatched, which `browser_use_*` tool ran, observed title/text, screenshot result, and whether the session closed.
- **Reminder:** whether Ryze confirmed scheduling and whether the message arrived about five minutes later.

Do not share `.env`, API keys, passwords, browser profiles, Telegram session files, databases, or backups. Ryze logs are under `%LOCALAPPDATA%\RyzeFramework\logs`. Redact personal paths and identifiers before sharing an error.
