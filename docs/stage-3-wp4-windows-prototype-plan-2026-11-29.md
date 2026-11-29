# WP-4 — Disposable Windows synthetic heartbeat prototype plan

## Decision for this prototype

For the bounded prototype only, use a **manually launched independent Python supervisor process** and a **local Windows named pipe**. Run the supervisor and a synthetic heartbeat producer as separate console processes in a disposable Windows profile or VM. Do not register a scheduled task or Windows service. This choice makes the host and transport measurable without adding persistent OS configuration; it is not a production-host selection.

The pipe must be created with an explicit restrictive DACL and `PIPE_REJECT_REMOTE_CLIENTS`, with a unique per-run name and a single first instance. Do not rely on the default pipe security descriptor: Microsoft documents that the default grants read access to Everyone and the anonymous account. Use the current disposable logon SID and `SYSTEM` only where required, verify the actual pipe security descriptor, and reject pipe creation if that security cannot be established. Microsoft also documents the remote-client rejection and first-instance flags.[1] [2]

Python's `multiprocessing.connection` supports Windows `AF_PIPE` and optional HMAC-based authentication, but Python notes that same-user processes are generally treated as trusted and that isolation between them must be supplied by the operating system.[3] Therefore, HMAC or a random run nonce is supplementary; it is not a replacement for the pipe DACL. If the chosen Python binding cannot apply and verify the explicit DACL and remote-client restriction, stop before the one-hour run rather than falling back to a default ACL.

## Candidate review

| Candidate | Prototype assessment | Decision |
|---|---|---|
| Windows Task Scheduler | Its documented restart-on-failure settings provide a restart count and interval when a task fails. They do not themselves implement the WP-4 heartbeat protocol, stale-heartbeat decision, or circuit state. Registering a task also changes persistent Windows configuration.[4] | Not selected for this prototype. No task will be created. Reconsider only if a later design specifically needs Task Scheduler as the outer supervisor. |
| Independent Python supervisor | A separate console process can exercise the WP-4 state/timing logic and the IPC exchange without registering a persistent host. It will not recover if it itself exits or survive reboot; those host-recovery questions remain untested. | **Selected for this disposable prototype only.** No service or task registration. |
| Windows service wrapper, such as WinSW | WinSW can wrap an executable as a Windows service and provides install/start/stop/uninstall operations. That introduces service registration and persistent host behavior into a timing prototype; many operations require Administrator privileges.[5] | Not selected. Service hosting remains a later, separately authorized decision. |
| Loopback TCP | It could measure local IPC but requires port selection, bind-address checks, and network-facing configuration. It adds no value for this local-only prototype. | Not selected. |

## Copy-ready authorization request

> **Authorization requested — WP-4 disposable synthetic timing prototype only**
>
> I authorize one bounded synthetic Windows timing run using a manually launched Python supervisor and synthetic heartbeat producer communicating over a local named pipe, in a disposable Windows profile or VM. The run may create a temporary test directory and temporary named pipe; use only the already-installed Python runtime and standard-library/native Windows APIs; and apply bounded CPU-only load as specified below. It may collect sanitized per-sample timing and CPU-utilization metrics for at least 3,600 seconds at 30-second intervals.
>
> The run must use a unique pipe name, one pipe instance, an explicit restrictive DACL, `PIPE_REJECT_REMOTE_CLIENTS`, and a verified security descriptor. The workload must target a mean total CPU utilization between 65% and 85%, preserve at least one logical processor from continuous busy-loop load where feasible, and stop if mean CPU exceeds 85% or total CPU remains above 90% for five consecutive minutes.
>
> This authorization does **not** permit using or launching Ryze, opening or changing its normal profile, accessing any live or private database, backups, credentials, `.env` files, Telegram sessions, or user documents; installing packages or changing execution policy; creating or registering a Windows scheduled task or service; starting, stopping, or restarting any production process; changing SQLite/MemPalace settings; or enabling automatic recovery. If Python is absent, the restrictive pipe ACL cannot be verified, the required CPU band cannot be achieved safely, or any step would require a task/service registration or broader permission, stop and request new authorization. Keep detailed raw results in the temporary workspace; retain only sanitized aggregates and test metadata.

This block is a **draft request**, not proof that authorization has been granted. The prototype must not run until the owner explicitly approves the exact scope.

## Bounded configuration plan

1. **Environment:** Use one disposable Windows 10/11 VM or a separate disposable local profile, connected to AC power if it is a laptop. Record Windows edition/build, architecture, Python version, logical processor count, power state, and test-profile identifier. Do not use the normal Ryze profile.
2. **Host:** Launch the Python supervisor manually from a console, then launch the synthetic producer as a separate process. No Windows service, scheduled task, boot trigger, persistence, actual Ryze executable, or deployment action is part of this test. Use Python's monotonic nanosecond clock for elapsed timing.
3. **IPC:** Create a unique per-run `\\.\pipe\ryze-wp4-synth-<random-id>` pipe. Use a reviewed Win32 binding that supplies `SECURITY_ATTRIBUTES`; set a DACL for the disposable logon SID and `SYSTEM` only as required, reject remote clients, request first-pipe-instance semantics, and allow one instance. Verify the descriptor and remote-client flag before starting measurements. Use a bounded message size (maximum 1 KiB), monotonic sequence numbers, a per-run opaque nonce, and a five-second acknowledgement timeout. No secrets or application data are transmitted.
4. **Timing protocol:** Generate one synthetic heartbeat every 30 seconds for 120 intervals. For each sample record scheduled due time, producer send time, supervisor receipt/ack time, sequence number, and success/failure. Compute schedule wake jitter as `send - scheduled`; IPC round-trip as `ack - send`; combined delivery jitter as `ack - scheduled`. Use nearest-rank p99 (`rank = ceil(0.99 × n)`) and report maximums as well.
5. **Load:** After a five-minute warm-up, collect at least one hour of samples while CPU workers create bounded CPU-only load. Target 65–85% mean total CPU utilization while leaving at least one logical processor available where feasible. Stop if mean exceeds 85%, or total utilization exceeds 90% for five consecutive minutes, or the machine becomes unresponsive or shows thermal/power concerns. If the safe load band is not reached, mark the run **INVALID FOR HIGH-LOAD COMPARISON** rather than increasing stress without approval.
6. **Acceptance thresholds:** Require 120 successful samples over at least 3,600 seconds; zero IPC failures; p99 schedule jitter, p99 IPC round-trip, and p99 combined delivery jitter each at or below 5,000 ms; and no unexplained combined delivery delay above 10,000 ms. These thresholds are the WP-4 proposal, not production SLOs.
7. **Artifacts and cleanup:** Keep the temporary pipe, scripts, and raw per-sample data under a unique `%TEMP%\ryze-wp4-synthetic-<run-id>` directory. On completion or abort, close the pipe and child processes, verify that no test process remains, and remove temporary artifacts after exporting the sanitized result template. Do not edit or commit application code as part of this run.

## Comparison with the Linux benchmark

The Linux benchmark is the prior synthetic reference: six logical CPUs, five 90%-duty CPU workers, 75.396% mean CPU utilization, 120/120 samples, and 3,600.506 seconds measured. It recorded p99 schedule wake jitter **0.244 ms**, p99 Unix-domain IPC round-trip **0.338 ms**, and p99 combined delivery jitter **1.160 ms**. The corresponding maxima were 1.031 ms, 4.793 ms, and 4.901 ms. The Linux test passed the proposed 5,000 ms p99 and 10,000 ms maximum thresholds.

Report the Windows measurements beside those values and calculate absolute millisecond deltas. Treat the Linux numbers as a same-harness reference, **not** as a Windows prediction or acceptance substitute: Linux used `time.sleep` and Unix-domain datagram sockets, while Windows will use its scheduler and a named pipe. The primary Windows decision is whether Windows independently meets the proposed thresholds under a verified load profile.

## Structured result template

Fill in [`stage-3-wp4-windows-timing-results-template-2026-11-29.json`](./evidence/stage-3-wp4-windows-timing-results-template-2026-11-29.json) after the authorized run. Keep the prefilled Linux baseline unchanged. A Windows result must distinguish `PASS`, `FAIL`, and `INVALID` and must not claim WP-4 acceptance beyond this exact synthetic scope.

## References

[1]: https://learn.microsoft.com/en-us/windows/win32/ipc/named-pipe-security-and-access-rights "Named Pipe Security and Access Rights"
[2]: https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createnamedpipea "CreateNamedPipeA function"
[3]: https://docs.python.org/3/library/multiprocessing.html#listeners-and-clients "Python multiprocessing: Listeners and Clients"
[4]: https://learn.microsoft.com/en-us/windows/win32/taskschd/taskschedulerschema-restartonfailure-settingstype-element "Task Scheduler RestartOnFailure settings"
[5]: https://github.com/winsw/winsw "WinSW Windows Service Wrapper"
