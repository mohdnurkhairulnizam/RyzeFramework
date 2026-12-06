# Stage 2 accelerated Windows retention evidence reconciliation

**Recorded:** 30 November 2026
**Run:** `3beb3d2e19c40aa3`
**Authorization:** `RYZE-RET10M-3531AF89C6679949`

## Disposition

The owner-supplied Windows console transcript reports the authorized Fix1 run completed with exit code `0`, `Accelerated synthetic result: PASS`, and temporary-workspace cleanup confirmed. The supplied JSON records `status: PASS` and the result label `ACCELERATED_SYNTHETIC_10_MINUTES_NOT_30_DAY_OBSERVATION`. This is owner-reported disposable-Windows evidence for the bounded synthetic test only; it is not a literal 30-day observation and is not a browser/UI inspection.

The original sanitized evidence JSON is preserved unchanged at [`stage-2-retention-windows-3beb3d2e19c40aa3.json`](./stage-2-retention-windows-3beb3d2e19c40aa3.json). Its SHA-256 in this repository is `b2b965a6202f35b48d599ccb81f4f1c74cc80b2be584cc76a9e833dad721620b`.

## Package-label discrepancy

The JSON's `packageIdentity` field says `RyzeFramework-Windows-Stage2-Retention-10m-Synthetic-20261130-Prep`. However, the owner's console transcript identifies the run as the authorized **Fix1** test, and its `ownerAuthorizationId` contains the Fix1 package digest prefix. The Fix1 archive supplied with the task was hashed in the sandbox as:

- Package: `RyzeFramework-Windows-Stage2-Retention-10m-Synthetic-20261130-Fix1.zip`
- SHA-256: `3531af89c66799494305d2864b54b6b7789b5be4dc6e0dc98c522ba221518dd2`
- Source baseline reported in JSON: `52b97ef4c172e288d7127ed8edea5226d3682e5c`

The archive's package label and hash are verified against the supplied ZIP in the sandbox; the Windows transcript itself does not print the ZIP digest. The `packageIdentity` value in the owner-supplied JSON is **not edited or silently corrected**. The association of this run with the Fix1 ZIP is recorded as a documentary reconciliation from the supplied console transcript, owner authorization ID, and uploaded package—not as an independent Windows-side package attestation.

## Bounded checks reported

The evidence records the test-only 600,000 ms retention policy, production default of 30 days with no production environment setting change, marker A expiry and byte/metadata cleanup through the same startup sweep, marker B preservation, SQLite integrity `ok`, unchanged synthetic memory/identity/user fingerprints, stopped synthetic child processes, and removal of the temporary workspace. The dashboard and Memory Vault checks were data-layer responses; `browserUiOpened` is false. No normal profile, live database, backup, credentials, Telegram session, external provider, MemPalace, persistent service, or production process was accessed or changed.

## Status boundary

At the time this reconciliation was first prepared, owner review was pending. The owner disposition below supersedes that interim status: Gate 1 retention is **CLOSED WITH OWNER CONDITION**; Stage 1 remains **PARTIAL**, Stage 2 **ACTIVE / NOT COMPLETE**, and the baseline **UNFROZEN** pending the remaining Stage 2 closure review. The result does not prove a literal 30-day wait or uninterrupted 30-day Windows behavior. Do not rerun the consumed Fix1 test authorization. WP-4 remains a separate work package and is not authorized by this retention result.

## Owner disposition — 30 November 2026

The owner directs **conditional closure of the Gate 1 retention decision**. No further retention test is requested unless a retention issue is observed after production; if such an issue occurs, reopen this item and investigate. Production retention remains 30 days. This is an owner disposition based on the reported 10-minute accelerated synthetic PASS, not a literal 30-day observation or independent Windows package attestation.

The original sanitized JSON remains unchanged. Its `Prep` label and the console/authorization's Fix1 identity remain a documented discrepancy; this decision does not silently reconcile the JSON or establish which archive was executed. Stage 1 remains **PARTIAL**; Stage 2 remains **ACTIVE / NOT COMPLETE** because other closure review remains; the baseline remains **UNFROZEN**. WP-4 is separate and unaffected.
