# WP-4 disposable Windows synthetic timing test — bounded retry package guide

**Authorization:** The owner authorized **exactly one run** on 30 November 2026 for `RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix2.zip`, SHA-256 `f032b10996302fafc3c49c10d4f7264c775e5f7b95ecd59dd39e430996f595e3`, on a disposable Windows profile or VM. Use authorization ID `RYZE-WP4-F032B10996302FAF` for this run only. No second attempt is authorized.

**Current result:** Previous Windows attempt `6439dad6148ad185` is `INVALID`, 0/120 samples, with cleanup confirmed. The single authorized Fix2 invocation stopped before test setup because the ZIP bundled the results template without the dated filename the runner requires. No measurement began and no Fix2 result JSON was produced. The one-run authorization is **USED**; do not execute this package again. A retry requires fresh exact authorization for a corrected package. No Windows timing PASS or WP-4 runtime acceptance is claimed.

## What this test is—and is not

The test runs a synthetic Python supervisor and producer as temporary processes on a disposable Windows 10/11 profile or VM. They exchange synthetic heartbeat messages through a uniquely named local Windows pipe. The test does **not** run or install RyzeFramework, access a Ryze profile/database, change SQLite or MemPalace, create a Windows service or scheduled task, install Python packages, change PowerShell execution policy, or make production changes.

The latest verified Ryze ZIP available in the sandbox is a **source/deployment package**, not a Windows application installer. It is not required for this test. GitHub currently has no published RyzeFramework releases. Do not install or launch Ryze for the WP-4 timing run.

## Before you start

Use a disposable Windows 10/11 VM or a separate disposable local profile—not your normal Ryze profile. Keep a laptop connected to AC power. Have at least four logical processors; the runner stops without starting CPU load if fewer are present. Python 3.8+ must already be installed and the `py` launcher must work. The runner uses only Python’s standard library and native Windows APIs; it does not install dependencies. PowerShell execution-policy changes are not needed.

Keep the machine physically attended for the run. Do not change Windows power settings for this test. Press **Ctrl+C in the supervisor window** if the machine becomes unusually hot or unresponsive. The supervisor stops its workers and closes the pipe; the producer should exit after the pipe closes. If it remains open, stop it in its own PowerShell window and treat the result as `INVALID`, not `PASS`.

## 1. Download and verify the runner ZIP

Download the exact Fix2 ZIP linked in the authorization message. In Windows PowerShell 5.1, verify it against the authorized filename and SHA-256 below (do not use the prior Fix1 digest):

```powershell
$zipPath = Join-Path $env:USERPROFILE 'Downloads\RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix2.zip'
$expected = 'f032b10996302fafc3c49c10d4f7264c775e5f7b95ecd59dd39e430996f595e3'
$actual = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $expected.ToLowerInvariant()) { throw "Runner ZIP SHA-256 mismatch: $actual" }
```

Stop if the hash does not match. Extract to a new temporary directory (do not extract over an existing Ryze checkout):

```powershell
$extractRoot = Join-Path $env:TEMP ("ryze-wp4-runner-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $extractRoot | Out-Null
Expand-Archive -LiteralPath $zipPath -DestinationPath $extractRoot -ErrorAction Stop
Set-Location -LiteralPath $extractRoot
Get-ChildItem
```

The folder should contain `wp4-synthetic-timing.py`, this guide/README, and the results template. Do not move the script into the RyzeFramework application directory.

## 2. Check prerequisites without changing the machine

```powershell
py -3 --version
(Get-CimInstance Win32_OperatingSystem).Caption
(Get-CimInstance Win32_OperatingSystem).BuildNumber
(Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
```

Python must report 3.8 or newer and the logical processor total must be at least 4. If `py` is missing, Python is too old, the operating-system information cannot be read, or the device is not on AC power, stop. Do not install packages or alter execution policy as a workaround.

## 3. Start the supervisor in PowerShell window 1

Make sure the current directory is the extracted runner folder. Use the authorization ID below exactly once. Start exactly one supervisor:

```powershell
py -3 .\wp4-synthetic-timing.py supervisor --owner-authorization-id RYZE-WP4-F032B10996302FAF --confirm-disposable --confirm-scope
```

The authorization ID and two confirmation flags bind this invocation to the separate one-run approval and the approved disposable profile/VM. The supervisor verifies a protected DACL allowing only the current logon SID, the `PIPE_REJECT_REMOTE_CLIENTS` setting, and first-pipe-instance behavior before measurements. If any verification fails, it stops before the one-hour measurement.

The runner starts bounded CPU-only workers and performs a five-minute warm-up. Safety monitoring is active during warm-up and the measurement. If CPU safety limits trip, it stops and records an invalid run.

## 4. Start the producer in PowerShell window 2

During the five-minute warm-up, open a **second** PowerShell 5.1 window, navigate it to the same extracted runner folder with `Set-Location -LiteralPath`, and leave it ready. As soon as window 1 prints the run-specific producer command, paste and execute that exact command in window 2. The supervisor allows at most **120 seconds** for this connection; start immediately. The printed command will resemble:

```powershell
py -3 .\wp4-synthetic-timing.py producer --run-id 'COPY-RUN-ID-FROM-SUPERVISOR' --workspace "$env:TEMP\ryze-wp4-synthetic-COPY-RUN-ID-FROM-SUPERVISOR" --owner-authorization-id 'COPY-AUTHORIZATION-ID-FROM-SUPERVISOR' --confirm-disposable --confirm-scope
```

Do not edit the run ID, workspace, or authorization ID. The producer sends 120 heartbeats 30 seconds apart; the supervisor-observed measurement lasts slightly longer than one hour to ensure it observes at least 3,600 seconds. The five-second per-ack timeout and up-to-90-second final completion grace remain unchanged; failure to finish within those bounds makes the run `INVALID`. The console reports progress every ten samples. Keep both windows open and the computer attended.

## 5. Stop and collect the result

The supervisor closes the named pipe, stops its synthetic CPU workers, waits for the producer to exit, and removes the unique temporary workspace. It writes one sanitized JSON result file to your Downloads folder by default. Raw sample data is kept only in the temporary workspace and removed during cleanup.

If the test is interrupted or any process/workspace cleanup cannot be confirmed, the result is not a PASS. Do not rerun under this one-run authorization; send the sanitized JSON and ask for review/new authorization if a retry is needed.

## What counts as a PASS

A valid bounded synthetic result requires all of the following in the exported JSON:

- Top-level `status` is `PASS`.
- `windowsRun.outcome.thresholdResult` and `windowsRun.outcome.syntheticScopeResult` are `PASS`.
- All entries in `windowsRun.criteria` are `true`, including at least 120 successful samples over at least 3,600 supervisor-measured seconds, a verified explicit DACL with remote clients rejected, zero IPC failures, successful cleanup, and stopped synthetic processes.
- Mean total CPU utilization is 65–85% during the measured window; neither safety stop was triggered.
- p99 schedule wake jitter, p99 IPC round-trip, and p99 combined delivery jitter are each at most 5,000 ms. Maximum combined delivery jitter is at most 10,000 ms.
- The safety-boundary flags show no Ryze/runtime/data access, no scheduled task/service, no execution-policy change, and no production-process operation.

`FAIL` means a completed, valid-load measurement exceeded one or more timing thresholds. `INVALID` means the test did not complete correctly or the required load, security verification, or cleanup conditions were not met. A Linux PASS is only a reference and cannot substitute for this Windows result.

Even a Windows `PASS` is limited to this one disposable synthetic timing run. It is **not** WP-4 runtime acceptance, does not select a production watchdog host, and does not close Gate 1 or Stage 2. `wp4AcceptanceClaimed` must remain `false`.

## What to send back

Send the exported sanitized JSON file and, if available, the short final console summary. Do not send raw CSV, private profile contents, credentials, `.env` files, Telegram sessions, databases, backups, or screenshots containing your Windows username. The template is included with the package and the project copy is [`stage-3-wp4-windows-timing-results-template-2026-11-29.json`](./evidence/stage-3-wp4-windows-timing-results-template-2026-11-29.json).

## Project references

- [WP-4 prototype plan and authorization record](./stage-3-wp4-windows-prototype-plan-2026-11-29.md)
- [Windows synthetic runner source](../scripts/windows/wp4-synthetic-timing.py)
- [WP-4 result template](./evidence/stage-3-wp4-windows-timing-results-template-2026-11-29.json)
