# RyzeFramework Windows owner live-test guide — WS2 dedicated Hyper-V VM worker

This package is a source update for an existing RyzeFramework Windows x64 installation. It is not a first-time installer. The AI did not execute the updater on the owner device. Nothing in this guide marks Stage 3 complete: Stage 3 closes only when WS2/WS4/WS5/WS6/WS7 gates each have evidence (see `docs/stage-3-continuation-ledger.md`).

## 1. Install the update (routine, no acceptance yet)

1. Stop Ryze, OpenCode, the Telegram worker, timers and the watchdog. Copy the complete installation directory and data directory (`.env`, SQLite database plus `-wal`/`-shm`, logs, generated OpenCode configuration) to a private backup. Record the backup path and time.
2. Verify the ZIP SHA-256 printed with the package, extract it to a temporary directory, inspect the listing, and run `Update-Ryze.cmd` from the extracted root as the current Windows user (not from inside the installed folder, not in an administrator shell unless the installation requires it).
3. Confirm `ryze-source-revision.txt` equals the revision printed with the package. Restart Ryze and OpenCode.
4. Smoke test: send `Are you aware what you can do?` in the owner private Telegram chat; the reply must be a fresh capability report. Confirm TASK 002 style file delivery still works.

## 2. WS2 gate: dedicated Hyper-V VM worker

### 2.1 Preconditions (owner device)

Windows 10/11 Pro/Enterprise, Hyper-V enabled, `vmms` running, a generation-2 VM with Microsoft secure boot, **no network adapters attached**, a non-admin worker account, Node installed in the guest, the worker runtime copied to the guest. Full steps, digests and environment variables: `docs/ws2-owner-runbook-hyperv-vm-worker.md`.

### 2.2 Validation methods, in order (stop at the first failure)

| # | Method | Command | PASS evidence | Fail-closed result |
|---|---|---|---|---|
| W1 | Repository contract | `pnpm exec vitest run server/workerProtocol.test.ts server/sandboxLauncherScript.test.ts server/governedExecutableSkills.worker.test.ts` | all pass | any failure: do not proceed |
| W2 | Types | `pnpm exec tsc --noEmit` | no output | — |
| W3 | VM identity verification (no boundary claim yet) | `pnpm exec tsx scripts/sandbox/windows-hyperv-vm-probe.ts` with `RYZE_HYPERV_WORKER_ENABLED=1` and the other variables set | report `status: "enforced"` | report `blocked` with reason (VM not Running, wrong image digest, adapter attached, admin account, firewall off, runtime unreviewed) — this is the correct fail-closed behavior |
| W4 | Independent boundary probe checks (inside W3) | same command | all 12 observation checks plus cancellation checks observed as expected; `sourceUnchanged: true`; guest transfer cleanup `verified`; host transfer cleaned | any `unknown`/`allowed` on a `denied` check |
| W5 | Real VM lifecycle | `pnpm exec vitest run server/governedExecutableSkills.hypervVm.windows.test.ts` | not skipped; staging, testing, approval, run `{sum:14}`, replay rejection, rollback retention pass | skipped = not evidence; a failure means WS2 stays open |
| W6 | Tamper/replay/stale identity (covered in W5 plus W1) | — | worker identity digest bound into `evidence.json`; changed VM/runtime/image rejected | accepted stale identity |
| W7 | Cancellation | infinite-loop fixture cancelled in W5/W1 suite | run status `cancelled`, no worker processes survive | surviving `worker.mjs` |
| W8 | Owner live run | after W5 passes, send a normal request in the owner private chat that asks Ryze to use the browser or a skill; inspect dashboard activity | the tool reports the verified provider; no AppContainer fallback | any fallback to AppContainer/unrestricted Node |

Record for the owner acceptance file: the probe report JSON, vitest output, the `worker` block of each revision `evidence.json`, the revision id, the ZIP SHA-256 and the `ryze-source-revision.txt` content.

### 2.3 Known facts that are NOT evidence

Hosted GitHub `windows-2022` runners cannot create Hyper-V VMs (diagnostic run 50063533366). Hosted Windows CI (run 50068419074) proves the static rules, the worker runtime contract and the fail-closed `blocked` probe only. A green hosted run does not close WS2.

## 3. WS4 gate: governed browser and desktop

1. `RYZE_BROWSER_ALLOWED_ORIGINS=https://<exact-test-origin>` (no paths, no wildcards, HTTPS only). Run `/browser doctor` in the owner private chat: expect `ready` with no origin issues.
2. Open a session from the dashboard or an agent task with the test origin; run `/browser status` and `/browser sessions`. Missing allowlist must fail closed.
3. Navigate, read a page, prepare an action and run it only with the exact prepared digest via the dashboard approval bridge; click, keypress, form submit, upload and download must remain owner-confirmed. Replayed or wrong digests must be rejected.
4. `/browser close <sessionId>` must stop the owned process tree and never touch an unrelated process.
5. Desktop (optional): set `RYZE_DESKTOP_INSPECTION_ENABLED=1`, ask Ryze to list visible windows (`ryze_desktop_list_windows`). Expect bounded window titles only. Mouse/keyboard injection and screen capture are not provided by design.

## 4. Evidence collection

Attach: ZIP SHA-256, revision marker, W3 probe report, W5 vitest output, dashboard activity excerpt, and Telegram acknowledgements. Do not upload `.env`, the database or credentials.

## Owner-authorized direct host execution mode — unsafe and not WS2 evidence

The current source also supports an explicit owner opt-in for Windows systems that cannot provide Hyper-V. This mode is intended only for the owner’s local experimentation and is **not** a security boundary and does **not** close WS2.

In a normal PowerShell window, only when the owner accepts direct host risk, set the user-level flag before restarting Ryze:

```powershell
[Environment]::SetEnvironmentVariable('RYZE_UNSAFE_HOST_EXECUTION_ENABLED', '1', 'User')
$env:RYZE_UNSAFE_HOST_EXECUTION_ENABLED = '1'
```

Restart Ryze/OpenCode after setting the variable so newly started processes inherit it. The runtime capability/boundary report must identify `unsafe-host` or `owner-authorized direct host execution`, with no claim of filesystem or network isolation. In this mode governed executable skills may run directly with the Ryze Windows account’s permissions. They can access files and network resources available to that account, so only use benign owner-created test skills and do not use credentials or production data.

Run the beginner validator from the installation directory:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\windows\Test-Ryze-Stage3-Gates.ps1'
```

Expected provider result:

```text
UNSAFE: owner-authorized direct host execution is enabled; Hyper-V isolation is bypassed.
```

This mode retains exact owner approval, staged-source verification, bounded input/output and timeout handling, but it does not provide Hyper-V process, filesystem or network containment. The owner must never interpret an unsafe-host execution as WS2 `status: "enforced"`; WS2 remains `authorized-unsafe`/not passed. Remove the process flag and restart Ryze to return to the default fail-closed behavior:

```powershell
[Environment]::SetEnvironmentVariable('RYZE_UNSAFE_HOST_EXECUTION_ENABLED', $null, 'User')
Remove-Item Env:RYZE_UNSAFE_HOST_EXECUTION_ENABLED -ErrorAction SilentlyContinue
```
