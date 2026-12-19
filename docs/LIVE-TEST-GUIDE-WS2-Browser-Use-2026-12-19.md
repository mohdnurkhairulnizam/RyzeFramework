# Windows live-test guide — Browser Use with Ryze and NerdAgent

This guide covers the Browser Use integration on the `WS2` branch. It includes the earlier Ryze capability-awareness check and a new end-to-end test of Ryze delegating a simple browser task to NerdAgent/OpenCode.

## Choose the right package

The GitHub Actions artifact named `RyzeFramework-Windows-x64-Phase0-<commit>` contains three files:

- `RyzeFramework-Windows-x64-Phase0.exe` — a per-user installer for a fresh installation.
- `RyzeFramework-source.zip` — an update package for an existing installation.
- `windows-installer-manifest.json` — the exact source revision and SHA-256 hashes for both files.

For an existing Ryze installation, use the **source ZIP**, not the fresh-install EXE. The installer workflow builds these files on a hosted Windows runner; that verifies packaging, not installation or Browser Use operation on your computer. The artifact is kept for a limited time, so download it while it is available.

## Update an existing Ryze installation

1. Download the artifact and keep the manifest beside the files. In PowerShell, verify the file you plan to use:

   ```powershell
   Get-FileHash .\RyzeFramework-source.zip -Algorithm SHA256
   Get-Content .\windows-installer-manifest.json
   ```

   Confirm the ZIP hash matches `sourcePackage.sha256` in the manifest. Do not continue if it differs.

2. Stop Ryze and the Telegram worker. Make a private backup of your installation and `%LOCALAPPDATA%\RyzeFramework` data before updating. That data may include your database, settings, Browser Use/OpenCode configuration, logs, provider keys, and Telegram login files; never upload or share the backup.

3. Extract `RyzeFramework-source.zip` to a temporary folder. From that extracted folder, run `Update-Ryze.cmd`. Do not run it from inside the installed folder, and do not run `Install-Ryze.cmd` over an existing installation.

4. After the updater finishes, check the installed revision marker:

   ```powershell
   Get-Content "$env:LOCALAPPDATA\Programs\RyzeFramework\ryze-source-revision.txt"
   ```

   It must match the revision in `windows-installer-manifest.json`. If the updater reports an error or the revision does not match, stop here and keep the updater output; do not delete your database or configuration.

5. In the installed folder, run `Setup-BrowserUse.cmd`. It installs the pinned `browser-use==1.0.12` into a separate per-user Python 3.12 environment. Python 3.12 and internet access to download the package are required. The setup does not put Browser Use inside Ryze's application files.

6. Start Ryze with `Start-Ryze.cmd` and sign in. Restart Ryze after Browser Use setup so it regenerates OpenCode configuration and loads the MCP server. If Telegram receiving is enabled, confirm it has resumed in Settings.

For a genuinely fresh test profile only, use the EXE instead. Verify `installer.sha256` in the manifest before opening it. It installs for the current Windows user and may show a Windows SmartScreen warning for an owner-built package. Do not use the fresh installer over an existing installation as an update.

## Test 1 — repeat the earlier Ryze capability-awareness check

In your owner-private Telegram chat (or the Ryze dashboard chat if Telegram is not configured), send this earlier test prompt exactly:

```text
Are you aware what you can do? Is there any upgrade? Since last you online?
```

A successful answer should be based on Ryze's current capability report, not on a guessed list. Check that it:

- identifies the installed revision and the Browser Use setup state;
- lists Browser Use as available only if the MCP server and its native tools are actually registered;
- distinguishes interactive Browser Use from the separate public-page Browser Bridge; and
- does not claim that a browser test has already happened just because the tools are configured.

After recording that answer, restart Ryze once and send the earlier follow-up prompt:

```text
What changed since your last session?
```

If this installation has no prior comparison baseline, Ryze may say so. Record that as “no baseline yet”; the current capability report and the live browser task below are the checks that establish availability. Do not treat an absent history baseline by itself as a Browser Use failure.

## Test 2 — verify Ryze delegates to NerdAgent and uses Browser Use

Send this ordinary task to Ryze:

```text
Open https://example.com, read the page title and one sentence of visible text, and report what you verified. Use no login, form submission, upload, download, or other website, then close the browser.
```

Expected result:

1. Ryze understands the request and dispatches bounded work to NerdAgent through OpenCode; you should not need to name internal tool calls.
2. The OpenCode task log shows Browser Use MCP activity. The main interaction tool is `browser_use_browser_exec`; the configured native tool set should also include `browser_use_browser_screenshot`, `browser_use_browser_login`, and `browser_use_browser_feedback`.
3. The task reads the requested public page, returns the observed title and text, and Ryze reports only what the result supports. It closes the browser session afterward.
4. The final task record shows the delegated work and its result, rather than just a Browser Bridge fetch or an unverified claim.

The capability report proves that the tools are registered; this task proves that a simple request can reach Browser Use and return a result through NerdAgent. Do not test login or the feedback tool for this first acceptance run.

## Important control boundary

Browser Use connects directly to OpenCode to preserve its complete native MCP tools and results. Individual Browser Use calls do not pass through Ryze's per-call tool-approval bridge. Browser Use runs with the permissions of the Windows user account; it is not a Windows security sandbox. Keep this first test to the stated public page. Do not use personal accounts, passwords, private pages, or files for this acceptance check.

## Pass, blocked, and evidence

Record each result as `PASS`, `BLOCKED`, or `FAIL` and include the package revision, the manifest hash, test time, and a short redacted log excerpt.

- **PASS — update/setup:** installed revision matches the manifest and `Setup-BrowserUse.cmd` reports `browser-use==1.0.12` installed.
- **PASS — capability check:** Ryze reports Browser Use from the live profile and separates it from Browser Bridge.
- **PASS — delegation/browser:** task evidence shows NerdAgent/OpenCode plus a `browser_use_*` call and a verified title/text result.
- **BLOCKED — setup needed:** Python 3.12, package download, browser startup, or MCP startup is unavailable; record the exact non-secret error and stop.
- **FAIL — incorrect report/result:** the installed revision is wrong, Ryze claims tools are available but they are not registered, the task uses only Browser Bridge, or the reported page content was not verified.

Useful evidence includes the manifest, the revision marker, the four tool names from the capability report, task status and redacted NerdAgent/OpenCode log lines, and the observed page title/text. Do not include `.env`, provider keys, passwords, browser profiles, Telegram session files, private databases, or private backups.

If setup succeeds but Browser Use is missing from the report, stop Ryze, confirm `browser-use-runtime\Scripts\browser-use.exe` exists under `%LOCALAPPDATA%\RyzeFramework`, then start Ryze again. If the public-page task cannot start, keep the error/logs and report `BLOCKED`; do not switch to a private site or add credentials just to force a pass.

This is a test guide, not evidence that owner-side Windows or Telegram acceptance has already been performed. The hosted build and repository tests do not replace the live checks above.
