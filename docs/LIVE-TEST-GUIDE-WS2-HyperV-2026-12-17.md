

## 5. Corrected update package identity

Use the corrected package built from commit `5e5131c019d3bec9dc95ab46e50a010e4adba7f6`:

```text
File: RyzeFramework-Windows-x64-UpdatePackage-5e5131c.zip
SHA-256: 3a56badb4266bfb175e6ddca5785a52493cf525fdda366eac2fb59269ac765fc
Files: 710
```

The previous `1aa4d5c` package must not be used for executable-skill validation because its capability report still displayed the active `authorized-unsafe` provider as unavailable. After updating, confirm that `ryze-source-revision.txt` begins with `5e5131c019d3` and restart Ryze before testing.

## 6. Beginner test: one safe local executable skill

This test is optional and is only for the owner’s Windows machine. It is not a WS2 security pass. Do not use a skill downloaded from the internet, a skill that reads folders, a skill that starts other programs, a skill that uses network access, or a skill that can see passwords, browser profiles, tokens, `.env` files, SQLite databases, or personal documents. Make a backup first.

The owner does not need to invent a complicated program. Use the repository’s existing benign bounded-math fixture if it is present in the installed package. From a PowerShell window opened in the installation directory, run:

```powershell
Get-ChildItem -Path . -Recurse -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match 'skill|fixture|worker' } |
  Select-Object -First 30 FullName
```

If the listing does not clearly show a documented benign test fixture, stop Part 6 and report `No benign fixture found`. Do not copy arbitrary code into the skill directory. A real executable-skill run requires a staged owner-local skill with its exact manifest and explicit owner approval; it is better to record `not run` than to run unknown code.

If the repository’s live-test instructions identify a benign math fixture, run only that documented test through Ryze’s owner-private skill workflow. The expected bounded result is a simple value such as `{ "sum": 14 }`. In the dashboard activity, verify all of the following: the source was staged and inspected; static evaluation did not reject it; testing completed; the provider is `unsafe-host` or the report says `authorized-unsafe`; the result is bounded; and no network, credential, or unrelated-file access was reported. If the report says `no verified OS sandbox provider is available`, the installed package is stale or the user-level opt-out is set to `0`.

For this mode, a successful test means only that the owner-approved governed workflow ran on the host. It does not mean that files, processes, descendants, or network access were isolated. To stop after the test, close Ryze normally. To return to fail-closed behavior, set `RYZE_UNSAFE_HOST_EXECUTION_ENABLED` to `0` as shown in Section 4 and restart Ryze.

## 7. Beginner browser validation

Part 7 has two separate checks. Browser Bridge health is only a public-page retrieval check; it is not proof that interactive Chromium control works. Interactive control additionally requires an exact HTTPS origin allowlist and a locally installed Edge or Chrome that Ryze can launch.

First choose one harmless public HTTPS page that does not require login, for example `https://example.com/`. Configure only its origin, with no path, wildcard, or trailing route:

```powershell
[Environment]::SetEnvironmentVariable(
  'RYZE_BROWSER_ALLOWED_ORIGINS',
  'https://example.com',
  'User'
)
Remove-Item Env:RYZE_BROWSER_ALLOWED_ORIGINS -ErrorAction SilentlyContinue
```

Restart Ryze after changing the setting. In the owner-private Telegram chat send:

```text
/browser doctor
```

A useful result should show the exact origin is syntactically accepted and should identify a usable local Edge or Chrome executable. If it reports a missing browser, install or repair Edge/Chrome and restart Ryze; do not treat Browser Bridge health as a substitute. If the origin is invalid, do not add a path such as `/`, a wildcard such as `*`, or an `http://` value.

Next send `/browser status` and `/browser sessions`. If the runtime supports interactive browser control, open a session for exactly `https://example.com/`, read the page title or text, and then close the session. Use no login, upload, download, form submission, or sensitive page. Confirm that a missing or different origin is rejected and that `/browser close <sessionId>` removes the session. Any click or other side-effecting action requires the normal owner approval step; do not approve an action merely to make the test pass.

Record the result as one of `Bridge retrieval PASS`, `Interactive browser PASS`, or `BLOCKED — browser setup required`. `Bridge retrieval PASS` alone is not interactive-browser acceptance. Desktop mouse/keyboard control and screen capture are not implemented and should remain reported as unavailable.
