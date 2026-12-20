# WS4 Windows live-test guide — Browser Use native MCP

This guide tests the WS4 Browser Use native-MCP implementation on `gptWS6`. Browser Bridge and Ryze-owned CDP are not acceptance routes. A successful GitHub build does not count as a live test on the Windows VM.

## Use the matching gptWS6 installer

Use the Windows installer built from the exact `gptWS6` revision being tested. Do not use an older WS2 artifact: it does not contain this Browser Use native-MCP change. If a matching installer has not been produced yet, stop here rather than testing an older build.

The matching Windows artifact should include:

- The per-user installer with **New installation** and **Update existing installation** modes.
- `RyzeFramework-source.zip` — audited source package for manual recovery or update.
- `windows-installer-manifest.json` — revision, sizes, and SHA-256 hashes.

For your existing installation, use the EXE and choose **Update existing installation**. For a fresh-install test, use a clean disposable VM snapshot and choose **New installation**. Do not delete the existing `.env`, database, or data folder to retry an update.

Before running the EXE, compare its PowerShell hash with `installer.sha256` in the manifest:

```powershell
Get-FileHash .\<matching-gptWS6-installer>.exe -Algorithm SHA256
Get-Content .\windows-installer-manifest.json
```

Stop Ryze and the Telegram worker before updating. Make a private backup first. Never upload or share the backup, `.env`, provider keys, Telegram login files, or browser profile data.

After the update, check that the installed revision matches the manifest:

```powershell
Get-Content "$env:LOCALAPPDATA\Programs\RyzeFramework\ryze-source-revision.txt"
```

## Confirm automatic browser setup

The installer and updater install Browser Use (`browser-use==1.0.12`) and its local Chromium browser automatically. Keep the computer online and leave the installer open until setup finishes. Browser Use can also be set up with `Setup-BrowserUse.cmd`; it remains the supported setup helper.

The install does not sign in to a Browser Use Cloud account. If Browser Use asks you to sign in, complete that through its own login flow. Browser Use runs with the Windows user's permissions and its direct Python interface is not an OS sandbox; use only a harmless public-page task for this acceptance. This test does not verify a constrained network boundary, process isolation, or hostile-site protection.

Start Ryze after installation, or restart it after an update. Send this short check in the owner-private chat or dashboard chat:

```text
Inspect your capabilities.
```

The fresh report must list the four native Browser Use tools:

- `browser_use_browser_exec`
- `browser_use_browser_screenshot`
- `browser_use_browser_login`
- `browser_use_browser_feedback`

It must list the native Browser Use MCP tools. If the report says setup is needed or the four tools are missing, stop and fix setup/restart before requesting a browser action. Do not substitute a Browser Bridge or Ryze-owned CDP action for this test.

## Check the planning provider before browser testing

In the capability report, find **Ryze planning and verification provider**. Its health must be `connected` before running a multi-step request. `unavailable` or `unauthorized` means Ryze cannot create a plan, so NerdAgent/OpenCode will not receive the request. Stop the test and save the redacted capability report. Do not share `.env` or a provider key.

A separate line saying **OpenCode connected; gateway connected** does not prove that the planning provider is healthy. The report must specifically show the planning provider health as connected.

## Test Ryze/NerdAgent Browser Use

Only continue when the Browser Use tools appear and planning provider health is `connected`. Send this ordinary task in the owner-private chat:

```text
Open https://example.com, read the page title and one sentence of visible text, and report what you verified. Do not log in, submit forms, upload or download files, or visit another website. Close the browser when finished.
```

A pass requires redacted task evidence showing that Ryze sent the work through NerdAgent/OpenCode, that an actual native `browser_use_*` MCP tool ran, and that the reported title and visible text came from its result. `https://example.com` should show the title **Example Domain**. No login, form, upload, or download is needed. This proves only that the Browser Use native MCP route worked on this Windows installation; it does not prove safe arbitrary Python execution, an OS/network sandbox, prompt-injection resistance, or safe interaction with untrusted sites.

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
- **Browser task:** whether NerdAgent/OpenCode dispatched, which native `browser_use_*` MCP tool ran, redacted observed title/text, screenshot result if used, and whether the session closed.
- **Reminder:** whether Ryze confirmed scheduling and whether the message arrived about five minutes later.

Do not share `.env`, API keys, passwords, browser profiles, Telegram session files, databases, or backups. Ryze logs are under `%LOCALAPPDATA%\RyzeFramework\logs`. Redact personal paths and identifiers before sharing an error.
