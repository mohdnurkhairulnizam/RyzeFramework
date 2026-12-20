# RyzeFramework Windows owner live-test guide — WS2, WS4, and owner-authorized host mode

This guide is for updating an existing RyzeFramework Windows x64 installation and performing beginner-friendly live checks. It is not a first-time installer guide. The AI did not execute the updater on the owner’s Windows device.

Nothing in this guide marks Stage 3 complete. Stage 3 remains complete only when the WS2, WS4, WS5, WS6, and WS7 gates each have the required evidence. The continuation ledger is the authoritative status record:

```text
docs/stage-3-continuation-ledger.md
```

## 1. Install the update — routine update only

1. Stop Ryze, OpenCode, the Telegram worker, timers, and the watchdog. Make a private backup of the complete installation directory and data directory, including `.env`, the SQLite database and any `-wal`/`-shm` files, logs, and generated OpenCode configuration. Record the backup path and time.

2. Verify the ZIP SHA-256 shown in Section 5. Extract the ZIP to a temporary directory. Inspect the extracted listing. Run `Update-Ryze.cmd` from the extracted root as the normal Windows user. Do not run it from inside the installed folder. Do not use an administrator shell unless the existing installation specifically requires it.

3. After the update, confirm that the installed `ryze-source-revision.txt` contains the exact revision shown in Section 5. Restart Ryze and OpenCode.

4. Send this message in the owner’s private Telegram chat:

```text
Are you aware what you can do?
```

The reply must be a fresh capability report showing the current revision. Confirm that the previously accepted TASK 002 file-delivery test still works before continuing.

## 2. WS2 gate — dedicated Hyper-V VM worker

Hyper-V is the preferred verified security boundary for executable skills. It is optional for the owner-authorized direct-host mode described in Section 4, but direct-host mode is not WS2 security evidence.

### 2.1 Owner-device prerequisites

The dedicated worker requires Windows 10/11 Pro or Enterprise, Hyper-V enabled, the `vmms` service running, a Generation 2 VM with Microsoft Secure Boot, **no network adapters attached**, a non-administrator worker account, Node installed in the guest, and the reviewed worker runtime copied into the guest.

Windows Home normally cannot provide the required Hyper-V management environment. Full setup instructions, pinned digests, credentials, and environment variables are in:

```text
docs/ws2-owner-runbook-hyperv-vm-worker.md
```

Do not proceed to the next check after a failed prerequisite. A blocked result is the correct result when a security prerequisite is missing.

### 2.2 Validation methods

Run these methods in order:

| # | Method | Command or action | Required PASS evidence | Correct fail-closed result |
|---|---|---|---|---|
| W1 | Repository contract | `pnpm exec vitest run server/workerProtocol.test.ts server/sandboxLauncherScript.test.ts server/governedExecutableSkills.worker.test.ts` | All tests pass | Any failure stops the run |
| W2 | TypeScript | `pnpm exec tsc --noEmit` | No output and exit code 0 | Fix the validation failure before proceeding |
| W3 | VM identity verification | Run `pnpm exec tsx scripts/sandbox/windows-hyperv-vm-probe.ts` with `RYZE_HYPERV_WORKER_ENABLED=1` and all other runbook variables configured | Report says `status: "enforced"` | `blocked` with a reason such as VM not running, wrong image digest, adapter attached, administrator account, firewall issue, or unreviewed runtime |
| W4 | Independent boundary probe | Included in W3 | All 12 observation checks and cancellation checks pass; `sourceUnchanged: true`; guest transfer cleanup is verified; host transfer is cleaned | Any unexpected `unknown` or `allowed` result on a denied check |
| W5 | Real VM lifecycle | `pnpm exec vitest run server/governedExecutableSkills.hypervVm.windows.test.ts` | Test is not skipped; staging, testing, explicit approval, bounded `{ "sum": 14 }` run, replay rejection, and rollback retention pass | A skipped test is not evidence; any failure leaves WS2 open |
| W6 | Tamper/replay/stale identity | Covered by W1 and W5 | `evidence.json` binds the worker identity digest; changed VM, runtime, or image is rejected | Stale or changed identity is accepted |
| W7 | Cancellation | Infinite-loop fixture in the W5/W1 suite | Run becomes `cancelled`; no worker processes survive | Any surviving `worker.mjs` process |
| W8 | Owner live run | After W5 passes, make one normal owner-private request that uses the browser or a skill and inspect dashboard activity | The verified provider is reported; there is no unrestricted-Node or AppContainer fallback | Any provider fallback or missing evidence |

For the owner acceptance record, save the probe JSON, Vitest output, the `worker` block from each revision `evidence.json`, the revision ID, the package SHA-256, and the installed `ryze-source-revision.txt`. Never upload `.env`, databases, credentials, or private logs.

### 2.3 Results that are not Hyper-V evidence

Hosted GitHub `windows-2022` runners cannot create the required Hyper-V VMs. Hosted Windows CI can prove static rules, worker protocol behavior, and correct fail-closed `blocked` behavior, but a green hosted workflow does not close WS2. WS2 requires owner-device or suitable self-hosted nested-virtualization evidence.

## 3. WS4 gate — governed browser and desktop

The browser checks have two different levels:

1. Browser Bridge public HTTPS retrieval.
2. Interactive browser control through a verified local Chromium or Edge process.

Bridge health does not prove interactive browser acceptance.

For the interactive browser configuration, use an exact HTTPS origin with no path and no wildcard:

```text
RYZE_BROWSER_ALLOWED_ORIGINS=https://<exact-test-origin>
```

Then perform these checks:

1. Run `/browser doctor` in the owner-private Telegram chat. The exact origin must be accepted, and the doctor should identify a usable local Edge or Chrome executable.
2. Open a session from the dashboard or an approved agent task for the exact test origin. Run `/browser status` and `/browser sessions`. A missing or different allowlist must fail closed.
3. Navigate to a harmless public page and read its title or text. Do not use login pages or sensitive data.
4. Prepare any action and execute it only through the exact owner-approval path and exact prepared digest. Clicks, keypresses, form submissions, uploads, and downloads remain owner-confirmed. Wrong or replayed digests must be rejected.
5. Run `/browser close <sessionId>`. The owned browser process tree must stop without affecting unrelated processes.
6. Desktop inspection is optional. Set `RYZE_DESKTOP_INSPECTION_ENABLED=1` only if needed, then request bounded visible-window metadata through `ryze_desktop_list_windows`. Mouse/keyboard injection and screen capture are not implemented and must remain reported as unavailable.

## 4. Owner-authorized direct host execution — default on Windows, unsafe, not WS2 evidence

The current source enables owner-authorized direct host execution by default on Windows when the Hyper-V provider is not being used. No environment command is required after a fresh installation or update.

The default behavior is equivalent to:

```powershell
$env:RYZE_UNSAFE_HOST_EXECUTION_ENABLED = '1'
```

The setting is default-on when the variable is absent. The variable is only needed when making the choice explicit for a particular process. The runtime must report `unsafe-host`, `authorized-unsafe`, or owner-authorized direct host execution. It must not claim filesystem, network, descendant-process, or Hyper-V isolation.

In this mode, governed executable skills can run directly using the Ryze Windows account’s permissions. They may access files, processes, and network resources available to that account. Use only a benign owner-created test. Do not use credentials, browser profiles, `.env` files, production data, personal documents, or downloaded code.

Run the beginner validator from the installed Ryze directory:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\windows\Test-Ryze-Stage3-Gates.ps1'
```

The expected provider message is similar to:

```text
UNSAFE: owner-authorized direct host execution is enabled; Hyper-V isolation is bypassed.
```

This mode preserves owner approval, staged-source verification, bounded input/output, and timeout handling. It does not provide Hyper-V process, filesystem, network, or descendant-process containment. Never interpret `authorized-unsafe` as WS2 `status: "enforced"`.

To opt out and restore fail-closed provider discovery, set the user-level value to `0` and restart Ryze:

```powershell
[Environment]::SetEnvironmentVariable('RYZE_UNSAFE_HOST_EXECUTION_ENABLED', '0', 'User')
Remove-Item Env:RYZE_UNSAFE_HOST_EXECUTION_ENABLED -ErrorAction SilentlyContinue
```

## 5. Corrected update package identity

Use this final package, built from the final pushed WS2 head:

```text
File: RyzeFramework-Windows-x64-UpdatePackage-51ffad7.zip
Full revision: 51ffad73846a8f0c0c138dd52222050052297972
SHA-256: 72d8529333cd888cc2af809cb7ad2018d07056dc9c4812c814b0af685477aa30
Files: 710
```

The package audit passed. After installation, the revision marker must equal:

```text
51ffad73846a8f0c0c138dd52222050052297972
```

Do not use the earlier `1aa4d5c` package for executable-skill validation. That package still reported the active `authorized-unsafe` provider as unavailable because it lacked the follow-up capability correction.

## 6. Beginner test — one safe local executable skill

This test is optional. It is an owner-device experiment, not a WS2 security pass.

Do not use a skill downloaded from the internet. Do not use a skill that reads arbitrary folders, starts other programs, uses a network, or can see passwords, browser profiles, tokens, `.env` files, SQLite databases, or personal documents. Make a backup before testing.

The owner does not need to invent a complicated program. First look for a documented benign fixture in the installed package. Open PowerShell in the Ryze installation directory and run:

```powershell
Get-ChildItem -Path . -Recurse -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match 'skill|fixture|worker' } |
  Select-Object -First 30 FullName
```

If the output does not clearly identify a documented benign bounded-math fixture, stop Part 6 and record:

```text
No benign fixture found — executable-skill test not run.
```

Do not copy arbitrary code into a skill directory. A real executable-skill run requires a staged owner-local skill with an exact manifest and explicit owner approval. It is safer to record `not run` than to run unknown code.

If the repository’s documented live-test fixture is present, use only that fixture through Ryze’s owner-private skill workflow. The expected bounded result is a simple value such as:

```json
{ "sum": 14 }
```

In the dashboard activity, verify that:

- The source was staged and inspected.
- Static evaluation did not reject it.
- Testing completed.
- The provider is shown as `unsafe-host` or `authorized-unsafe`.
- The result is bounded and contains only the expected value.
- No network, credential, unrelated-file, or process access was reported.

If the report says `no verified OS sandbox provider is available`, first confirm that the corrected package is installed and that the user-level opt-out is not set to `0`. If it still reports that message, stop and record the test as blocked; do not bypass the failure by running unknown code.

A successful unsafe-host test proves only that the owner-approved governed workflow ran on the Windows host. It does not prove that files, processes, descendants, or network access were isolated. Close Ryze normally after the test. To restore fail-closed behavior, use the setting in Section 4 and restart Ryze.

## 7. Beginner browser validation

Part 7 has two separate checks. Browser Bridge health is a public-page retrieval check. It is not proof that interactive Chromium control works. Interactive control also requires an exact HTTPS origin allowlist and an installed Edge or Chrome executable that Ryze can launch.

Choose one harmless public HTTPS page that does not require login, for example:

```text
https://example.com/
```

Configure only the origin, without a path, wildcard, or trailing route:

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

The doctor should show that the exact origin is accepted and should identify a usable local Edge or Chrome executable. If it reports a missing browser, install or repair Edge or Chrome and restart Ryze. Do not treat Browser Bridge health as a substitute for a verified local browser. Do not add a path such as `/`, a wildcard such as `*`, or an `http://` origin.

Next send:

```text
/browser status
/browser sessions
```

If interactive browser control is available, open a session for exactly `https://example.com/`, read the page title or text, and then close it with:

```text
/browser close <sessionId>
```

Use no login, upload, download, form submission, or sensitive page. Confirm that a missing or different origin is rejected and that closing the session removes it. Any click or side-effecting action requires the normal owner approval step; do not approve an action merely to make the test pass.

Record the browser result as exactly one of:

```text
Bridge retrieval PASS
Interactive browser PASS
BLOCKED — browser setup required
```

`Bridge retrieval PASS` alone is not interactive-browser acceptance. Desktop mouse/keyboard control and screen capture are not implemented and should remain reported as unavailable.

## 8. Group listening timer validation

This feature is scoped separately for each Telegram group. An inactive group still requires an `@Ryze` mention. The first owner-authorized mention starts a pending activation and Ryze asks:

```text
Choose how long I should listen in this group: 5min, 15min, 30min, or custom (for example 45min or 60min). Reply with one duration.
```

Reply in that same group with an exact duration such as `5min`, `15min`, `30min`, `45min`, or `60min`. The supported maximum is 24 hours (`1440min`). Once accepted, ordinary group messages are processed without another mention until the selected time expires. Private-only commands, file handling, recovery codes, and other private capabilities remain blocked in the group.

To validate the lifecycle, send one addressed message such as `@Ryze please listen to this group`, reply `5min`, then send a normal unmentioned message and confirm that Ryze responds. After expiry, Ryze must send exactly:

```text
Ryze listening timer has ended. Mention @Ryze again if you want to continue.
```

After the notice, send another unmentioned message and confirm it is ignored. Mention `@Ryze` again to create a new pending activation. Invalid choices such as `custom`, `5`, `0min`, `-5min`, or `99999min` must receive the duration prompt again and must not activate listening. A restart during an active window must preserve the persisted window; the five-second wake loop reconciles expiry and queues the notice once.

## 9. Evidence collection and reporting

For a WS2 owner acceptance record, attach the package SHA-256, installed revision marker, Hyper-V probe report, W5 Vitest output, dashboard activity excerpt, and Telegram acknowledgements. Do not attach `.env`, databases, credentials, browser profiles, or private personal files.

For unsafe-host experimentation, record the provider as `authorized-unsafe` and explicitly record that no isolation was claimed. For browser testing, record whether the result was Bridge retrieval or Interactive browser control. Keep these results separate from Hyper-V WS2 evidence.

The final status must remain:

```text
WS2: NOT PASSED unless the dedicated Hyper-V worker evidence is captured.
WS4: INCOMPLETE unless interactive browser evidence is captured.
Stage 3: INCOMPLETE.
```

### PowerShell shortcut for Part 7

From the Ryze installation directory, the owner can run the helper instead of entering the origin-setting commands manually:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\windows\Test-Ryze-Browser-Validation.ps1'
```

To test a different harmless public origin, pass it explicitly:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\windows\Test-Ryze-Browser-Validation.ps1' -Origin 'https://example.com'
```

The helper saves the exact user-level origin, checks common Edge and Chrome locations, and prints the `/browser doctor`, `/browser status`, and `/browser sessions` commands. It does not claim interactive browser acceptance. To clear the setting later:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\windows\Test-Ryze-Browser-Validation.ps1' -ClearOrigin
```

### PowerShell shortcut for Part 6

The package includes a guarded helper for the documented `bounded-math` fixture. From the Ryze installation directory, run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\windows\Prepare-Ryze-BenignSkillTest.ps1'
```

The helper verifies that `docs\ws2-live-fixture` is the expected local fixture, creates a temporary copy with input value `7`, and prints the exact private Telegram commands for staging, requesting approval, approving, activating, and running it. It does not send Telegram messages or perform approval automatically. If the fixture is missing or differs from the expected manifest, it stops rather than running another skill.

After the test, remove the temporary copy using the cleanup command printed by the helper, or run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\windows\Prepare-Ryze-BenignSkillTest.ps1' -Clean
```


## 10. Owner-confirmed group-listening result — 18 December 2026

The owner confirmed this exact live sequence on Windows:

```text
@Ryze_Victus hello
5min
hello
```

The addressed message produced the duration prompt, the plain unmentioned `5min` reply activated the timer, and the ordinary unmentioned group message was handled during the active window. The final fix was in the Telegram worker: it previously discarded all unmentioned group messages before delivery to the server. Package `RyzeFramework-Windows-x64-UpdatePackage-ba2a9c9.zip` contains the fix; SHA-256 is `2ab93f2019d90f7a8a9f4bf51492307ead673ae0b4197fc5ddbb86cfecc37243`; revision is `ba2a9c9e8352c318c964356fcaf55822971eded8`. This owner-confirmed result closes the requested Telegram group-listening behavior only; it does not close the Hyper-V/executable-skill gates or Stage 3.
