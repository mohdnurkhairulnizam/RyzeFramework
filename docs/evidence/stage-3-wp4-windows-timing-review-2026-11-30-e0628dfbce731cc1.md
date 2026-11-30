# WP-4 Fix5 Windows timing result review — 30 November 2026

## Purpose and classification

This review interprets the owner-supplied sanitized result for run `e0628dfbce731cc1` against the project goal clarified by the owner: the model is cloud-hosted, and this test is not intended to represent local model inference. The test's useful functional question was whether a disposable Windows producer could deliver the scheduled synthetic heartbeats through the restricted local pipe to the independent supervisor with acceptable timing and cleanup.

The original JSON is preserved byte-for-byte at [`stage-3-wp4-windows-timing-results-2026-11-30-e0628dfbce731cc1.json`](./stage-3-wp4-windows-timing-results-2026-11-30-e0628dfbce731cc1.json), SHA-256 `f04efa1e3f9c62478ae7c1963ae598471c93ff17d114a9ca485da35619bab3a5`. Its original top-level `status: INVALID` and `syntheticScopeResult: INVALID` are not edited or overwritten.

| Result dimension | Review status | Evidence |
|---|---|---|
| Synthetic heartbeat/IPC timing function | **PASS — this bounded functional check** | 120/120 heartbeats; 3,609.998 seconds; 0 missed samples; 0 IPC failures; explicit pipe DACL and remote-client rejection verified; cleanup passed. |
| Timing thresholds | **PASS** | Schedule p99 1.7271 ms; IPC round-trip p99 21.9655 ms; combined p99 22.3307 ms; all are below 5,000 ms. Maximum combined delay 22.4276 ms, below 10,000 ms. |
| High-load comparison | **INVALID / NOT ESTABLISHED** | Mean CPU was 64.284%, below the prototype plan's 65% lower bound. This invalidates the planned high-load comparison only; it is not a heartbeat, IPC, or timing-threshold failure. |
| WP-4 watchdog acceptance | **NOT ESTABLISHED** | This test did not implement or exercise Ryze crash detection, restart requests, retry-loop protection, the durable circuit-breaker journal, owner clearance, service hosting, or production recovery. |

The recorded 97.036% maximum CPU observation did not trigger the specified sustained-over-90% stop: the JSON records zero consecutive minutes above 90%, no safety stop, and no thermal/responsiveness stop. The test did not run Ryze, a local model, or any production process and did not access Ryze data.

## Owner-directed interpretation

The owner clarified that the model is not running locally and directed that the synthetic run should pass if the intended function works. Accordingly, this review accepts the heartbeat/IPC timing function as **PASS for this disposable Windows run** because all relevant functional timing, IPC, security-boundary, sample-count, duration, and cleanup checks passed. The artificial 65–85% CPU band remains a failed prerequisite for comparing behavior under the specifically defined high-load profile; it is not treated as a product requirement for Ryze or for cloud inference.

This is a transparent scope interpretation, not a silent edit to the original result. The raw JSON remains `INVALID` because its original composite result included the high-load prerequisite. The complementary review records the narrower functional PASS and the high-load comparison limitation separately. No additional high-load run is needed or recommended to satisfy the project's cloud-model goal.

## Project status and next step

The current independent statuses are: Stage 1 (**PARTIAL — closed for sequencing, not complete**); Gate 1 (**CLOSED WITH OWNER CONDITION**); Stage 2 (**CLOSED WITH OWNER APPROVAL** for the signoff-matrix scope); and the Stage 2 baseline reference (**FROZEN** separately, subject to the package/fingerprint provenance limits in `stage-2-baseline-freeze-2026-11-29.json`). The 10-minute retention check is accelerated synthetic verification, not a literal 30-day observation; production retention remains 30 days. WP-4 remains distinct from these statuses.

The owner has explicitly authorized work to enable arbitrary OpenCode tools, but current permissions remain chat-only/deny-all until capability work is implemented and tested. The next implementation priority is that authorized OpenCode capability track, preserving permission enforcement outside model reasoning, risk-appropriate owner approval, fail-closed behavior, auditability, and result validation. Then continue the origin-blueprint self-recovery track with a repository-only synthetic WP-4 core: a deterministic heartbeat/state machine and bounded retry/circuit-breaker policy model exercised with fake clocks and synthetic events. It should not launch Ryze, start or stop real processes, install a service/task, alter deployment state, or touch SQLite/MemPalace. The existing Fix5 timing authorization does not authorize this implementation.

A WP-4 core PASS would be only repository/synthetic logic evidence. It would not establish Windows process supervision, Ryze integration, crash recovery, or Stage 3 completion. The watchdog is self-recovery infrastructure, not the user-facing Telegram/cloud-agent capability described in the project's broader goal.
