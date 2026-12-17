# WS6 implementation status — gptWS6

Date: 2026-12-17
Base: `0a99ec98990be728c49f99b1add0e271bfabef12` (main)
Branch: `gptWS6`

## Changes made

1. `server/governedEgressBroker.ts`: research responses are now consumed incrementally from the Fetch response stream and stopped at the lower of the per-response and remaining aggregate byte budgets. The previous implementation materialized the entire remote response with `arrayBuffer()` before truncating it, so a trusted/allowlisted origin could still cause unbounded parent-process memory allocation.
2. Egress policy evidence digest now includes the sorted allowlist and `maxConcurrent`, so concurrency changes and allowlist ordering are represented deterministically in the policy digest.
3. `.github/workflows/windows-specialist-security.yml`: added `gptWS6` to the push branch filter so the Windows AppContainer/Job Object, ACL, network-boundary and TypeScript acceptance job can run for this workstream.

## Validation state

- Source changes were committed through the GitHub contents API.
- The GitHub Actions workflow run lookup for the workflow-filter commit returned no push runs at the time of this report.
- No local checkout or test runner was available in this execution environment; TypeScript, Vitest, Windows-native and integration tests have **not** been run for these changes.
- The current Windows network-boundary implementation deliberately reports `blocked` when no provisioned, independently verified OS network boundary exists. This change does not claim to provision Windows AppContainer/WFP isolation, prove descendant process containment, or enable researcher execution.
- Owner-device Windows acceptance and genuine allowlisted egress-broker acceptance remain outstanding.

## Disposition

**WS6 NOT COMPLETE.** The bounded-response defect is addressed in source, but the security-critical OS containment and live acceptance gates remain open. Researcher execution must remain fail-closed. Do not merge this branch as a completed WS6 release until the Windows CI tests and the remaining OS/owner acceptance evidence pass.
