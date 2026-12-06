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

The following values are the **precise proposed disposable-test policy**. They are not production settings, frozen acceptance values, or authorization to run a watchdog. The disposable Windows test must measure actual jitter before any implementation is proposed.

| Parameter | Candidate | Rule |
|---|---:|---|
| Heartbeat interval | 30 seconds | Emit from the application control loop while starting or ready. |
| Jitter allowance | 10 seconds | Fixed tolerance for scheduler/IPC delay; do not silently increase it at runtime. |
| `SUSPECT` deadline | 40 seconds | If no valid heartbeat has been received for 30 seconds plus 10 seconds, enter `SUSPECT`; do not restart. |
| Heartbeat failure deadline | 100 seconds | If no valid heartbeat has been received for 90 seconds (three 30-second intervals) plus 10 seconds, declare `heartbeat_timeout`. |
| Startup grace | 120 seconds | Start at a known, separately authorized launch request. Process exit remains an immediate failure; absent a `ready` heartbeat at 120 seconds is `startup_timeout`. A 100-second heartbeat timeout may occur first. |
| Resume grace | 120 seconds | After a detected host resume, suspend miss accumulation and automatic recovery decisions for 120 seconds. At grace end, use the later of grace-end or the most recent valid heartbeat as the new timeout baseline. |
| Orderly-shutdown grace | 30 seconds | Apply only after an owner- or supervisor-originated stop request; process exit is orderly, but a still-running process after the deadline is re-evaluated. An application-initiated `shutting_down` message alone does not suppress failure detection. |

Timeouts are measured from the supervisor's **local monotonic receipt time of the last accepted heartbeat**, never from a client-supplied wall-clock timestamp. A heartbeat must have the expected process identity and a strictly increasing sequence number; duplicates, out-of-order sequence numbers, rejected messages, and malformed messages do not refresh the timer. A valid heartbeat received before the 100-second deadline returns `SUSPECT` to `HEALTHY` and resets the miss interval.

The disposable Windows acceptance test must collect at least one hour of heartbeat observations and demonstrate p99 scheduler/IPC delivery jitter of **5 seconds or less**. The fixed 10-second allowance is twice that acceptance ceiling. If p99 exceeds 5 seconds, or if any unexplained gap exceeds 10 seconds, do not widen the threshold silently: revise the proposal and rerun the timing test. Use a monotonic clock for elapsed-time decisions and Windows power notifications for suspend/resume. If resume cannot be distinguished reliably, classify monitoring as uncertain and take no automatic recovery action. A wall-clock change, sleep period, or single delayed heartbeat must not independently cause a restart.

The process-existence check and application heartbeat are separate signals:

- **Process exited:** immediate failure signal, subject to confirming the observed PID and process creation identity.
- **Process alive, heartbeat stale:** suspected hang or blocked application control loop; require the configured miss threshold before declaring failure.
- **Heartbeat says `starting`:** observe the 120-second startup deadline; a process that remains in startup past that deadline is a startup failure. The normal heartbeat timeout still applies if the control loop stops emitting.
- **Heartbeat says `shutting_down`:** this message alone does not authorize an orderly stop. Apply the 30-second exit window only when it matches a recorded owner- or supervisor-originated stop request; otherwise continue ordinary monitoring.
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

The following is the **proposed deterministic policy for synthetic testing**, not authorization to restart Ryze. Automatic relaunch remains disabled until exact owner authorization.

- A **failure episode** begins when a monitored target enters confirmed `FAILED`. It ends only after the target has remained `HEALTHY` continuously for **10 minutes**. A crash, startup timeout, or heartbeat timeout before that interval completes remains in the same episode.
- Permit at most **3 supervisor-issued relaunch requests per failure episode**. The attempt is durably recorded immediately before the OS launch call; it counts even if process creation fails. A policy/identity/state-integrity rejection opens the circuit immediately and does not get retried as an ordinary launch failure.
- After the initial confirmed failure, wait **5 minutes** before relaunch request 1. If that attempt fails before achieving 10 continuous healthy minutes, wait **15 minutes** before request 2. If request 2 fails, wait **30 minutes** before request 3. If request 3 fails before achieving 10 continuous healthy minutes, enter `CIRCUIT_OPEN` immediately; there is no fourth automatic attempt.
- Independently enforce a rolling cap of **3 supervisor-issued launch requests in any trailing 30-minute interval** for the stable installation/target key in section 6.1. If a new request would exceed this cap, enter `CIRCUIT_OPEN` without launching. The per-episode limit and rolling cap both apply; whichever is reached first blocks further launch requests.
- Do not add random backoff jitter in the initial policy. Deterministic timing makes the bounded synthetic acceptance reproducible. Reconsider jitter only through a revised design and tests.
- After 10 continuous healthy minutes, reset only the per-episode attempt count. Do not erase or rewrite the rolling attempt ledger. A heartbeat, supervisor restart, host resume, process relaunch, or package update never resets either counter.
- After `CIRCUIT_OPEN`, do not retry on a timer. Only the owner clearance protocol in section 6.2 can request a clear. Clearing the latch does not automatically erase rolling-window history or change the approved target binding.
- Never restart an unknown executable, a changed package/hash, an unexpected process instance, or a target whose path/identity is outside the approved allowlist.
- Never reboot Windows, kill unrelated processes, roll back a deployment, restore a backup, alter configuration, or delete data as part of watchdog recovery.

Before any future automatic restart is approved, WP-3's known-good revision and deployment state must remain the authority for software integrity. WP-4 may request a bounded process restart of the exact approved revision only; it must not choose a revision or perform rollback itself. Any interaction with WP-3 needs a separate interface and failure-mode review.

### 6.1 Durable counter key and storage

The counter is control metadata for the watchdog only; it is not application memory, a Ryze SQLite table, a backup, or a MemPalace record.

**Stable counter key:**

```text
ryze-watchdog/v1/{watchdogInstallationId}/{targetId}
```

- `watchdogInstallationId` is a lowercase canonical UUID created once during separately authorized initial provisioning. It remains stable across application upgrades and supervisor restarts. Reinstallation must not silently mint a replacement ID or reset the circuit.
- `targetId` is a stable, owner-approved ASCII identifier matching `^[a-z0-9][a-z0-9-]{0,31}$` for one monitored installation/profile (for example `ryze-primary`); synthetic fixtures use a distinct ID and isolated storage.
- The key intentionally does **not** include the executable hash or configuration fingerprint. Those values are binding fields. A package, path, or monitored-policy mismatch under the same key opens the circuit; it cannot obtain a fresh counter merely by changing the hash or path.

**Storage location:**

```text
%ProgramData%\RyzeFramework\Watchdog\state\circuit-journal-v1.jsonl
```

The disposable test must override this path into a newly created temporary workspace. Production-path creation or use is not authorized by this design. The directory ACL must grant write access only to the dedicated supervisor service identity and `SYSTEM`; the configured owner may request state changes through the authenticated local control pipe, not by directly editing the journal. Standard users are denied. Local administrators can ultimately override Windows ACLs, so the design is tamper-resistant for ordinary operation, not a claim of protection against a malicious administrator.

The separately provisioned, non-secret owner/policy binding is stored at:

```text
%ProgramData%\RyzeFramework\Watchdog\config\watchdog-policy-v1.json
```

It contains the stable installation ID, target ID, configured owner SID, approved control-utility signer thumbprint, target-binding digest, and policy version. The service identity and `SYSTEM` may write this file; the configured owner may read it. Changes to owner SID, target ID, target binding, or policy version are not self-service edits: they require a separately authorized re-provisioning procedure and a journaled `Provisioned`/rebind event that preserves prior evidence.

The journal is append-only and event-based. Each bounded JSON record has this schema (nullable values are explicit JSON `null`):

```json
{
  "schemaVersion": 1,
  "sequence": 1,
  "eventId": "<lowercase-canonical-uuid>",
  "counterKey": "ryze-watchdog/v1/<installation-uuid>/<target-id>",
  "eventType": "LaunchAttemptRecorded",
  "eventUtc": "<RFC3339-UTC-timestamp>",
  "bootSessionId": "<lowercase-canonical-uuid>",
  "monotonicTicks": 0,
  "targetBindingSha256": "<64-lowercase-hex-characters>",
  "episodeId": "<lowercase-canonical-uuid-or-null>",
  "attemptNumber": 1,
  "payload": {},
  "priorRecordSha256": "<64-lowercase-hex-characters-or-null>",
  "recordSha256": "<64-lowercase-hex-characters>"
}
```

`sequence` is a strictly increasing unsigned 64-bit integer per journal; `monotonicTicks` is an unsigned integer in the host adapter's documented monotonic unit. `payload` is a bounded, event-specific allowlisted object, not an arbitrary log blob. Event types include `Provisioned`, `FailureEpisodeStarted`, `LaunchAttemptRecorded`, `LaunchResult`, `EpisodeHealthyClosed`, `CircuitOpened`, `CircuitClearRequested`, `CircuitCleared`, `BudgetResetAuthorized`, and `ClearDenied`. No heartbeat payloads, secrets, private content, or database contents are persisted.

Canonicalize each record as UTF-8 JSON with lexicographically sorted property names, no insignificant whitespace, and the standard JSON string escaping rules. Compute `recordSha256` as SHA-256 over the canonical record with the `recordSha256` property omitted; `priorRecordSha256` is included in that hash. The first record has `priorRecordSha256: null`; each subsequent record must reference the previous valid record's hash. This detects accidental edits or truncation but is not a signature against an administrator who can rewrite both the journal and hashes.

`targetBindingSha256` is SHA-256 of the same canonical JSON rules applied to exactly these non-secret fields: `schemaVersion`, `targetId`, normalized absolute local `executablePath`, `executableSha256`, `packageManifestSha256`, non-secret `profileId`, and `watchdogPolicyVersion`. The path must not be a UNC/network path; executable and manifest hashes are lowercase SHA-256 hex. Secret-bearing command-line arguments and environment values are not included or accepted as binding fields. A mismatch opens the circuit.

Before any OS launch call, append and flush (`FlushFileBuffers` or equivalent durable flush) `LaunchAttemptRecorded`; only then may the supervisor issue the launch. If the supervisor crashes between the journal write and process creation, the attempt remains charged. After restart, reconstruct state by replaying the journal and validating sequence and hash chain. A missing journal after provisioning, partial/torn final record, parse error, sequence gap, hash mismatch, binding mismatch, or unavailable storage opens the circuit; do not repair, truncate, or reset automatically. Preserve the journal for review.

Each launch record includes both UTC time and monotonic ticks bound to `bootSessionId`. Prune an event from the 30-minute rolling count only when elapsed time can be proved using monotonic ticks from the same boot session. After a reboot, clock discontinuity, or uncertain elapsed interval, treat the age of prior attempts as unknown and continue charging them until the owner explicitly reviews and authorizes a budget reset. Wall-clock movement alone never expires attempt records.

### 6.2 Owner circuit-breaker clearance and audit

Clearance is a local, explicit owner action—not a Ryze message, Telegram command, model output, remote API call, scheduled task, or action by the supervisor itself.

1. During separately authorized provisioning, the owner explicitly selects the Windows account whose **SID** is the permitted owner principal. Store that SID in the ACL-protected `watchdog-policy-v1.json` file. Do not infer the owner from “first user” or grant the right to all members of the local Administrators group.
2. The owner uses the local watchdog control utility from an interactive local Windows session to request clearance over the supervisor's local named pipe. Before use, the utility's executable hash must match the owner-approved package manifest and its signing certificate thumbprint must match the configured value. The supervisor obtains and validates the caller's Windows access token; the caller SID must exactly match the configured owner SID. Reject remote/non-interactive requests. No password, reusable token, or credential is entered into Ryze or stored in evidence.
3. The owner invokes `ryze-watchdog circuit clear --counter-key <counterKey> --incident-id <incidentId> --binding-sha256 <targetBindingSha256> --reason <non-empty-owner-reason>`. The local utility then requires this exact typed confirmation string for a latch clear:

   ```text
   CLEAR <watchdogInstallationId> <targetId> <incidentId> <first-12-hex-of-targetBindingSha256>
   ```

   A budget reset uses the distinct command `ryze-watchdog circuit reset-budget --counter-key <counterKey> --incident-id <incidentId> --binding-sha256 <targetBindingSha256> --reason <non-empty-owner-reason>` and exact string `RESET-BUDGET <watchdogInstallationId> <targetId> <incidentId> <first-12-hex-of-targetBindingSha256>`. The supervisor re-checks the current binding and circuit state immediately before accepting either request. The `reset-budget` command is rejected unless that operation is separately enabled by exact implementation authorization.
4. The default `clear-latch` operation records owner clearance and resets the per-episode latch only; it preserves all rolling-window launch records and the target binding. If the rolling cap remains exhausted or attempt ages are unknown, no relaunch is permitted until the budget is validly available.
5. Resetting rolling-window history is a separate `reset-budget` operation, never implied by `clear-latch`. It requires the same authenticated owner, an explicit reason, a second exact typed confirmation, and a new `BudgetResetAuthorized` audit event bound to the current incident, installation/target key, and package/configuration digest. This action must not change the target binding. It is a separate high-impact owner decision and must be independently enabled by exact implementation authorization; it is not available by default.
6. Before applying either accepted action, append and durably flush the corresponding authorization/audit event. If audit persistence fails, reject the request and leave the circuit unchanged. Then append the state-transition event and apply it. A failed SID check or rejected request creates a rate-limited `ClearDenied` record without changing counters.

The audit event records UTC time, boot session and monotonic time, actor SID, interactive-session result, request/event IDs, operation (`clear-latch` or `reset-budget`), incident ID, stable key, package/configuration digest, reason, prior circuit state and budget counts, explicit-confirmation result, and outcome. The hash chain detects accidental edits but is not a digital signature; the ACL and Windows access-token check provide the operational authorization boundary. WP-5 notification is separate and not enabled here.

If journal integrity or availability has failed, the ordinary owner-clear utility must refuse both operations; it must not bypass journal validation. A separate offline recovery/re-provisioning procedure would need its own exact owner authorization, preserve the original journal read-only, record its digest and disposition, and create a new journal only with an explicit audited reset decision.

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

The **production hosting option remains undecided**. For one bounded disposable timing prototype only, select a manually launched independent Python supervisor process paired with a local Windows named pipe. The prototype uses no Windows service or scheduled-task registration and does not launch Ryze. The pipe must have a verified explicit DACL, reject remote clients, and use one first instance; if the chosen Python binding cannot enforce those controls, stop rather than fall back to default pipe security. See the [Windows synthetic prototype plan](./stage-3-wp4-windows-prototype-plan-2026-11-29.md). This prototype choice does not select the eventual production host.

Compare at least:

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
9. Heartbeat timing measures p99 scheduler/IPC jitter at or below 5 seconds over at least one hour; 40-second suspect and 100-second failure deadlines are exact and deterministic.
10. Startup, orderly shutdown, suspend/resume, and wall-clock adjustment observe their exact grace rules and do not create false restarts.
11. Repeated synthetic crashes observe the 5/15/30-minute pre-attempt delays, 3-attempt episode ceiling, 10-minute stable-health reset, and independent 3-launch/30-minute rolling cap; the third failed attempt opens the circuit with no fourth launch.
12. Supervisor restart preserves journal-derived counters; missing/corrupt/torn journal, hash/sequence failure, boot-session change, or target-binding mismatch fails closed.
13. Journal records are flushed before launch; injected crash between record and launch still charges the attempt.
14. Only the configured owner SID from an interactive local session can clear the circuit; non-owner, remote, stale-incident, wrong-binding, and malformed confirmation requests are rejected and audited without changing state.
15. `clear-latch` preserves the rolling ledger; `reset-budget` requires a distinct audited authorization and exact confirmation. Audit-write failure leaves the circuit unchanged.
16. Single-instance protection prevents duplicate supervisors and concurrent recovery attempts; the exact executable/path/hash allowlist is enforced.
17. Sanitized evidence is size-bounded and contains no secrets, private content, or database bytes.
18. SQLite integrity/count/fingerprint and the application's data files are unchanged by synthetic monitoring tests.
19. `RYZE_MEMPALACE_MODE=disabled` remains in force, and the watchdog does not read from or write to MemPalace.
20. Disabling/uninstalling the synthetic supervisor leaves Ryze and user data untouched.

Acceptance evidence must distinguish repository tests, synthetic tests, disposable-Windows observations, and owner-reported operational results. A synthetic PASS cannot be described as production recovery or runtime activation. No test may use a live database, normal profile, private backup, credentials, `.env`, or Telegram session.

## 10. Decisions required before implementation

Owner review is required to decide:

- whether this specification is accepted as the WP-4 design baseline;
- which hosting technology, if any, should be prototyped;
- the proposed heartbeat interval/deadlines/jitter acceptance ceiling and retry policy values;
- the permitted Windows account/service identity and IPC ACL;
- whether automatic restart should ever be enabled, and the exact target identity it may start;
- the owner SID provisioning path, durable journal location, retention/inspection policy, and whether the separately gated `reset-budget` operation should ever be implemented;
- which sanitized incident fields WP-5 may receive.

Until those decisions and a separate exact implementation authorization exist, status remains **DESIGN DRAFT / IMPLEMENTATION NOT AUTHORIZED / RUNTIME NOT STARTED**.
