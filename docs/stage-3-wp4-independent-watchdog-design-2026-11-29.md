# Stage 3 WP-4 — Independent Watchdog design specification

## Status and authority

**Draft design specification for owner review. No WP-4 implementation or runtime action is authorized by this document.** It describes proposed behavior and test criteria only; it does not install a watchdog, register a Windows service or scheduled task, start or restart Ryze, modify deployment state, or authorize automatic recovery.

Gate 1 file retention remains **OPEN** and Stage 2 remains **ACTIVE / NOT COMPLETE**. Stage 3 planning may proceed under the recorded owner direction, but no Stage 2 closure or baseline freeze is implied. WP-3's owner-reported PASS is limited to its disposable synthetic scope and is not watchdog acceptance.

## 1. Purpose and goals

WP-4 proposes an independent Windows-compatible supervisor boundary for detecting Ryze process failure and, only after separate authorization, performing a bounded recovery action. The supervisor must remain operationally separate from the process it observes so that an application crash or hang cannot silently disable detection.

The design must:

- detect process exit and missed application heartbeats;
- distinguish normal startup and machine-resume grace periods from a sustained failure;
- bound restart attempts and prevent rapid or infinite restart loops;
- preserve sanitized evidence sufficient to diagnose detection and recovery outcomes;
- use least privilege and a local-only, authenticated heartbeat channel;
- leave application data, SQLite authority, and deployment revisions untouched during monitoring; and
- permit a fail-closed state requiring owner intervention when the bounded recovery budget is exhausted.

## 2. Non-goals and explicit exclusions

This design does not authorize or implement:

- installing, registering, enabling, or running a watchdog, Windows service, or scheduled task;
- starting, stopping, restarting, deploying, restoring, promoting, or rolling back Ryze;
- testing against the normal Windows profile, production data, private backups, live databases, credentials, `.env` files, or Telegram sessions;
- changing SQLite's authoritative role or using MemPalace as a health signal or recovery authority;
- changing `RYZE_MEMPALACE_MODE=disabled`, derived-search settings, provider access, or any other safety default;
- broad shell execution, remote management, network exposure, arbitrary executable paths, or self-modification; or
- treating WP-3 synthetic deployment tests as watchdog tests.

Any implementation, disposable-Windows execution, installation, or automatic recovery requires its own exact owner authorization and separately reviewed acceptance plan.

## 3. Proposed trust boundary and components

The conceptual boundary has two local components:

1. **Ryze application process:** emits a small heartbeat from its main control/event loop, so a blocked control loop cannot be masked by a separate heartbeat thread. The application does not decide whether it is healthy, restart itself, or reset the supervisor's failure counters.
2. **Independent supervisor:** runs outside the Ryze process and monitors both operating-system process state and application heartbeats. It owns the monitoring state machine, retry budget, circuit-breaker state, and sanitized incident record. It must not load Ryze application code or mutate the application's database.

A single-instance mechanism is required so two supervisors cannot race to restart the same target. The specific hosting technology is deliberately undecided pending the comparison in section 8. The selected host must remain independent of Ryze's process lifetime and must have a documented failure mode of its own; a supervisor crash must not be misrepresented as a healthy Ryze process.

### Heartbeat channel

Use a local-only IPC mechanism. A Windows named pipe with a restrictive ACL is the leading candidate; a loopback transport is acceptable only if its listener is bound to loopback, authenticated, and inaccessible to unapproved local principals. No public or LAN listener is permitted.

Each heartbeat should contain only bounded operational metadata:

- protocol/schema version;
- opaque process-instance identifier and sequence number;
- process ID plus process creation identity, to avoid PID-reuse confusion;
- heartbeat monotonic timestamp or elapsed-time basis; and
- a small health state such as `starting`, `ready`, or `shutting_down`.

Wall-clock timestamps may be added to sanitized incident records for human review, but timeout decisions should use a monotonic clock. The transport should bind a connection to the expected process instance and reject malformed, stale, replayed, or wrong-instance messages. Do not include prompts, message content, file contents, database rows, credentials, tokens, or Telegram data in heartbeats.

The heartbeat path must be lightweight and non-blocking. It must not perform database scans, MemPalace queries, external network requests, or expensive diagnostics. A heartbeat indicates that the application control loop is responsive; it is not proof that every feature or dependency is healthy.

## 4. Heartbeat and health timing proposal

The following values are **initial disposable-test candidates**, not production settings or frozen acceptance values:

| Parameter | Candidate | Rule |
|---|---:|---|
| Heartbeat interval | 30 seconds | Emit from the application control loop while starting or ready. |
| Miss threshold | 3 consecutive intervals | Move from `HEALTHY` to `SUSPECT` after one missed interval; declare a heartbeat failure only after three consecutive misses plus transport/scheduler tolerance. |
| Startup grace | 120 seconds | Do not declare a heartbeat failure while a known, separately authorized start is within its grace window; still detect an immediate process exit. |
| Resume grace | 120 seconds | After a detected host suspend/resume, allow a bounded settling interval before heartbeat timeout evaluation resumes. |

The test plan must measure actual scheduling jitter on the selected disposable Windows host and adjust these values before any implementation is proposed. The supervisor should use elapsed monotonic time and account for operating-system sleep/resume. It must not restart a process merely because a wall clock changed, the laptop slept, or a single heartbeat was delayed.

The process-existence check and application heartbeat are separate signals:

- **Process exited:** immediate failure signal, subject to confirming the observed PID and process creation identity.
- **Process alive, heartbeat stale:** suspected hang or blocked application control loop; require the configured miss threshold before declaring failure.
- **Heartbeat says `starting`:** observe the startup deadline; a process that remains in startup past the deadline is a startup failure.
- **Heartbeat says `shutting_down`:** allow a short bounded orderly-exit window; if it remains alive without progress beyond that window, classify according to the selected policy.
- **Malformed, replayed, wrong-instance, or unauthorized heartbeat:** reject it, record a sanitized protocol event, and do not reset the failure timer.
- **Supervisor unavailable:** report monitoring as unavailable if an independently managed host can observe it; never label the application healthy merely because the supervisor is absent.

A future health extension may add a bounded local readiness probe, but any probe must be separately reviewed. It must not query private content, become a second source of memory truth, or turn MemPalace availability into an application-health requirement.

## 5. State machine and crash detection

The proposed state machine is:

`DISABLED → STARTING → HEALTHY → SUSPECT → FAILED → BACKOFF → RESTARTING → STARTING`

On retry-budget exhaustion, transition to `CIRCUIT_OPEN`. A normal owner-directed shutdown transitions to `STOPPED`; it must not be mistaken for a crash. State changes and recovery decisions must be serialized by the one active supervisor.

| State | Meaning and allowed behavior |
|---|---|
| `DISABLED` | Monitoring is not enabled. No process action is permitted. This is the current state until implementation is separately approved. |
| `STARTING` | A known process instance is within its startup grace period. Monitor process existence and expected heartbeat progress. |
| `HEALTHY` | Process identity is stable and current heartbeats arrive within the accepted timing envelope. |
| `SUSPECT` | One or more expected heartbeats are late, or a bounded health signal is uncertain. Observe; do not immediately restart. |
| `FAILED` | Process exit, expired startup deadline, or threshold-qualified stale heartbeat has been confirmed. Record the failure class and evidence. |
| `BACKOFF` | A retry is eligible only after the configured delay and budget checks. No unbounded loop is allowed. |
| `RESTARTING` | A single, separately authorized attempt to launch the exact approved target is in progress. Do not change binaries or configuration. |
| `CIRCUIT_OPEN` | Retry budget is exhausted or an unsafe/ambiguous condition occurred. Stop automatic attempts, preserve evidence, and wait for owner action. |
| `STOPPED` | The owner intentionally stopped the monitored application or monitoring session. No restart is inferred. |

Crash detection must not depend exclusively on heartbeat absence. The supervisor also observes process exit and startup timeout. Conversely, a live PID alone is not considered healthy. If process identity cannot be verified, the supervisor fails closed and takes no recovery action.

## 6. Restart-loop protection and recovery limits

The restart policy is a **proposal for synthetic testing**, not authorization to restart Ryze. Candidate values:

- At most **3 automatic attempts in a rolling 30-minute window** for one application instance/configuration identity.
- Backoff delays of **5, 15, and 30 minutes** for successive failed attempts; add bounded jitter only if the test plan shows it is needed and make jitter reproducible in synthetic tests.
- After the budget is exhausted, enter `CIRCUIT_OPEN`; do not retry on a timer. An owner must inspect the incident and explicitly clear the circuit before another attempt.
- Persist the attempt budget and circuit state outside the Ryze process so restarting the supervisor does not reset the budget. A corrupt, missing, or unverifiable counter is treated conservatively as exhausted, not as permission to restart.
- Do not reset the retry budget on a mere heartbeat, supervisor restart, host resume, or process relaunch. Reset requires a defined stable-health interval and must be part of separately approved policy; owner clearance remains required after `CIRCUIT_OPEN`.
- Never restart an unknown executable, a changed package/hash, an unexpected process instance, or a target whose path/identity is outside the approved allowlist.
- Never reboot Windows, kill unrelated processes, roll back a deployment, restore a backup, alter configuration, or delete data as part of watchdog recovery.

Before any future automatic restart is approved, WP-3's known-good revision and deployment state must remain the authority for software integrity. WP-4 may request a bounded process restart of the exact approved revision only; it must not choose a revision or perform rollback itself. Any interaction with WP-3 needs a separate interface and failure-mode review.

## 7. Evidence, privacy, and operator response

The supervisor may produce a bounded, sanitized incident record with:

- incident ID and schema version;
- application package/build identifier and approved executable identity/hash;
- process-instance identifier, PID, and process creation identity;
- state transitions and UTC timestamps, plus monotonic elapsed times for timeout decisions;
- failure class (`process_exit`, `heartbeat_timeout`, `startup_timeout`, `invalid_heartbeat`, `supervisor_unavailable`, or `retry_budget_exhausted`);
- attempt number, backoff selected, action result, and final circuit state; and
- a coarse OS/runtime version if needed for reproduction.

Do not capture memory dumps, environment variables, command-line secrets, database contents, Telegram sessions, message text, file contents, private backups, or unrestricted event-log excerpts. Logs must be size-bounded and access-controlled. Notification content and delivery channel belong to WP-5 and require separate acceptance; WP-4 should expose only a sanitized incident reference and status.

When `CIRCUIT_OPEN` is reached, the intended operator action is to inspect the sanitized incident, confirm the application and package identity, diagnose the underlying failure, and explicitly authorize any retry. Until WP-5 is approved, this document does not specify or enable Telegram or other external notifications.

## 8. Hosting technology decision gate

No hosting option is selected in this draft. Compare at least:

| Option | Potential strengths | Risks/questions to test |
|---|---|---|
| Windows Task Scheduler | Built into Windows; familiar task identity and restart triggers; no new runtime dependency. | Continuous heartbeat monitoring and durable circuit state may be awkward; ensure retries cannot become unbounded; test user logon, sleep/resume, and failure semantics. |
| Independent Python supervisor | Flexible IPC, monotonic timers, state machine, and deterministic synthetic tests. | Adds a runtime/dependency and requires a separate host to recover if the supervisor itself crashes; package integrity, updates, permissions, and singleton behavior need review. |
| Windows-compatible service host (for example, a reviewed service wrapper) | Can provide an OS-managed service boundary and start-on-boot behavior. | Adds installation, service-account, upgrade, and uninstall risks; must demonstrate least privilege and not couple Ryze's restart loop to a second unbounded wrapper loop. |

Selection criteria: process-boundary independence; Windows 10/11 compatibility; least-privilege identity; local-only IPC; startup and shutdown behavior; sleep/resume behavior; durable retry/circuit state; testability; dependency and package provenance; transparent uninstall/disable path; and a failure mode that is safe if the supervisor itself stops. A decision record must identify the selected technology, rejected alternatives, dependencies, exact permission set, and owner-approved operating policy.

## 9. Synthetic acceptance plan — not yet run

After separate exact implementation authorization, the first acceptance work should use generated synthetic fixtures only in a disposable profile/VM. Required cases:

1. Normal heartbeat sequence remains `HEALTHY` without unnecessary restarts.
2. One delayed heartbeat enters `SUSPECT`; recovery is not triggered before the threshold.
3. A process exit is detected within the defined observation bound and is distinguished from an orderly stop.
4. A live process with a blocked control-loop heartbeat is detected after the miss threshold.
5. Startup grace and startup timeout behave as specified.
6. Malformed, stale, replayed, wrong-instance, and unauthorized heartbeats are rejected and do not refresh health state.
7. PID reuse and process-instance changes do not attach a stale heartbeat to a new process.
8. Suspend/resume and clock adjustment do not cause a false restart storm.
9. Repeated synthetic crashes consume the retry budget, respect backoff, and enter `CIRCUIT_OPEN` after the limit.
10. Supervisor restart, state corruption, or missing retry state does not reset the budget or permit an unsafe attempt.
11. Single-instance protection prevents duplicate supervisors and concurrent recovery attempts.
12. The exact executable/path/hash allowlist is enforced; no unrelated process is started or stopped.
13. Sanitized evidence is size-bounded and contains no secrets, private content, or database bytes.
14. SQLite integrity/count/fingerprint and the application's data files are unchanged by the synthetic monitoring tests.
15. `RYZE_MEMPALACE_MODE=disabled` remains in force, and the watchdog does not read from or write to MemPalace.
16. Disabling/uninstalling the synthetic supervisor leaves Ryze and user data untouched.

Acceptance evidence must distinguish repository tests, synthetic tests, disposable-Windows observations, and owner-reported operational results. A synthetic PASS cannot be described as production recovery or runtime activation. No test may use a live database, normal profile, private backup, credentials, `.env`, or Telegram session.

## 10. Decisions required before implementation

Owner review is required to decide:

- whether this specification is accepted as the WP-4 design baseline;
- which hosting technology, if any, should be prototyped;
- final heartbeat interval, timeout, startup/resume grace, retry window, attempt limit, and backoff values;
- the permitted Windows account/service identity and IPC ACL;
- whether automatic restart should ever be enabled, and the exact target identity it may start;
- how circuit-breaker state is persisted, inspected, and explicitly cleared; and
- which sanitized incident fields WP-5 may receive.

Until those decisions and a separate exact implementation authorization exist, status remains **DESIGN DRAFT / IMPLEMENTATION NOT AUTHORIZED / RUNTIME NOT STARTED**.
