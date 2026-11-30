# Proposal — disposable Windows accelerated file-retention verification

**Date:** 30 November 2026
**Historical preparation status:** Option 3 initially authorized test-only preparation, not a Windows run. This proposal is superseded by the current result below; it does not authorize any rerun.
**Scope:** Stage 2 / Gate 1 file-retention verification only. This is separate from the Stage 3 WP-4 watchdog timing prototype.
**Current result (30 November 2026):** The owner-authorized Fix1 run `3beb3d2e19c40aa3` completed with exit code 0 and an owner-reported PASS for the 10-minute accelerated synthetic scope. It is not a literal 30-day observation; production retention remained 30 days. The original evidence JSON labels the package `Prep`, while the console/authorization identify Fix1; see the separate reconciliation note. Owner review/acceptance is pending. Gate 1 remains OPEN and Stage 2 ACTIVE / NOT COMPLETE; the consumed run authorization does not permit a rerun.

## Purpose and decision required

The prepared Stage 2 evidence checklist currently specifies a 24-hour disposable Windows check using `RYZE_FILE_RETENTION_DAYS=1`, with restart-sweep verification and a final read-only SQLite check. The owner reports that an expired file remained after that test. The available report does not yet establish why it remained; possible causes include a setting that was not active in the Ryze process, insufficient elapsed time, a missing restart/sweep, a file still present on disk but no longer accessible through Ryze, or a genuine cleanup defect.

This proposal offers a faster **10-minute test-only synthetic verification**. The owner selected option 3, authorizing preparation of this runner and a separate WP-4 retry package. That selection does not authorize either Windows run, does not close Gate 1, and does not freeze the baseline. The accelerated check must not be described as observing the 30-day production policy for 30 days. A passing run would establish only that the shared retention logic correctly expires and cleans synthetic test data under the accelerated test configuration on the tested Windows build.

## Current behavior and important warning

`RYZE_FILE_RETENTION_DAYS` is parsed as an integer from 1 through 30. The default is 30 days. The value is read when the server process starts. The sweeper runs immediately at startup and then hourly.

**Do not set `RYZE_FILE_RETENTION_DAYS=10m`.** The current parser uses `Number.parseInt`; `10m` would be interpreted as `10` days. A fractional-day value such as `0.00694` is invalid and falls back to the 30-day default. The proposal does not add minute parsing to the production environment variable and does not change the 30-day default.

The owner-reported one-day failure remains a distinct historical result. It should not be silently overwritten by a later accelerated result. Before retesting, record the original package identity, how the one-day value was supplied, whether Ryze was restarted after the value was applied, the marker creation/check timestamps and elapsed time, and whether the file remained visible/downloadable in File Manifest or was only present on disk. Do not provide `.env` contents, file content, the database, or private paths.

## Recommended test-only design

### Isolation boundary

- Use a disposable Windows 10/11 VM or separate disposable profile confirmed to contain no needed Ryze data. Do not use the normal profile.
- Use a dedicated test-only database and storage root under a unique temporary directory, such as `%TEMP%\ryze-retention-10m-<random-id>`. Verify the resolved database and storage paths are inside that test root before starting the test.
- Do not copy the live database, private backups, `.env`, worker configuration, Telegram sessions, credentials, or personal files into the test environment. Use only synthetic owner and file records.
- Keep SQLite authoritative for the synthetic test. MemPalace remains disabled; derived search remains disabled; no automatic capture or provider projection is part of this check.

### Test-only acceleration mechanism

Do not introduce a production setting that accepts minute-based retention. Instead, refactor the retention service behind a dependency-injected core/factory used by both the normal server and a dedicated test harness:

- The normal application supplies the unchanged production duration derived from `RYZE_FILE_RETENTION_DAYS` (default 30 days, accepted integer range 1–30) and the normal one-hour sweep interval.
- The Windows-only synthetic harness supplies a 600,000 ms (10-minute) expiry duration to the same core retention logic and triggers the existing startup sweep after expiry. If scheduled-sweep timing is also under test, the harness may use a short, explicitly test-only sweep cadence; it must report that cadence separately and must not affect normal runtime settings.
- The test harness must fail closed unless its database and storage roots are unique, empty, and within the designated temporary test root. It must never fall back to `%LOCALAPPDATA%\RyzeFramework` or any installed application's paths.
- Add automated checks that the production default remains exactly 30 days and the test-only 10-minute value cannot be activated through a normal Ryze launch or persisted configuration.

This design exercises the same expiry cutoff and deletion/reconciliation logic while keeping the accelerated duration confined to a separate synthetic process. It does not alter the installed production configuration.

## Proposed 10-minute procedure

1. **Record preflight identity:** record Windows edition/build, application/source revision, package hash if applicable, test-harness hash, Python/Node versions as applicable, and that the environment is disposable. Do not record usernames or private paths.
2. **Verify isolation:** create a fresh temporary database and file-storage root. Run read-only integrity checks and confirm zero pre-existing files or rows other than the synthetic owner/setup records. Record an initial sanitized count/fingerprint.
3. **Start the synthetic instance:** launch the test harness using the test-only 600,000 ms retention duration. Confirm the regular production process and normal profile are not running in or pointed at this test root.
4. **Create marker A:** through the same owner-scoped application path used for ordinary files, create a tiny synthetic marker file. Record only its test ID and timestamp. Confirm it is initially visible and downloadable.
5. **Check before expiry:** at approximately minute 9, verify marker A is still accessible. Create control marker B at approximately minute 8 and verify it is accessible too.
6. **Trigger post-expiry sweep:** after marker A is at least 10 minutes old, stop and restart only the synthetic test instance. Its startup sweep should run immediately. Record start/restart/check times. If the test is specifically validating the periodic sweep, use the separate test-only cadence and report it; do not imply that a shortened cadence equals the production hourly cadence.
7. **Verify outcomes:** marker A must be absent or inaccessible through the application and its metadata/storage must be removed by the completed sweep. Marker B must remain listed and accessible. Check the dashboard data-layer response and synthetic Memory Vault records/counts/fingerprints; this runner does not open a browser or inspect the UI. Check the sanitized application status/log result for cleanup errors.
8. **Verify production policy remains unchanged:** stop the test harness. Start a separate clean disposable instance through the normal production configuration path and verify that it resolves to 30 days. Do not change the normal installed profile. Confirm the test-only duration was not saved to `.env`, user/system environment variables, a service, a scheduled task, or any persistent configuration.
9. **Close out:** run a final read-only SQLite integrity/count/fingerprint check, stop all test processes, remove only the isolated temporary test root, and confirm cleanup. Retain only sanitized JSON evidence and the package/harness hashes.

The test duration is expected to be about 11–12 minutes if the expiry is checked one minute after the 10-minute boundary, plus setup and restart time. Any use of a different test sweep cadence must be explicitly disclosed.

## Proposed outcome rules

- **PASS — accelerated synthetic check only:** all preflight/isolation checks pass; marker A is initially available, remains available just before expiry, and is inaccessible/removed after the expiry-triggered startup sweep; marker B remains available; the dashboard data-layer response and synthetic Memory Vault data/count checks pass; final SQLite integrity/count/fingerprint checks pass for the synthetic baseline; the normal configuration remains 30 days; cleanup is confirmed; and all safety-boundary flags are false. This is not a browser/UI inspection.
- **FAIL — valid accelerated run:** the isolated test was correctly configured and completed, but marker A remains accessible after the expiry and sweep, marker B was incorrectly removed, or data-integrity/dashboard checks fail.
- **INVALID — non-comparable or unsafe run:** the environment is not disposable, the test roots cannot be proven isolated, the test-only duration or sweep trigger was not actually applied, a required process/check did not complete, safety monitoring stops the run, or cleanup cannot be confirmed.

The result must carry a label equivalent to `ACCELERATED_SYNTHETIC_10_MINUTES_NOT_30_DAY_OBSERVATION`. It must state the effective test-only duration, sweep trigger/cadence, actual elapsed times, and that no 30-day observation occurred. Do not report it as a literal 30-day retention PASS.

## Gate and Stage boundaries

## Preparation artifacts and validation (30 November 2026)

The Stage 2 preparation package is `RyzeFramework-Windows-Stage2-Retention-10m-Synthetic-20261130-Prep.zip` (package ID `RyzeFramework-Windows-Stage2-Retention-10m-Synthetic-20261130-Prep`), SHA-256 `838da0c44f68320077f6a8493130ac8c659f95d84e98acb60e560747e0c4c323`. Its narrow source patch targets baseline commit `52b97ef4c172e288d7127ed8edea5226d3682e5c`; patch SHA-256 is `f45a74ef573b9ad7554d78c7e057f627cc1470d88544c4d17d804ce6ae641769`; runner SHA-256 is `17085f31237c648c4e5a93e3ba5cf9fabfdc57e06da676d4109998d50377d1d3`. Linux-only preparation checks passed: focused Vitest `server/fileRetention.test.ts` (7/7), TypeScript check, `git diff --check`, and clean patch application to the stated baseline. These checks did not run the 10-minute wall-clock procedure or any Windows code path. The exact proposed one-run identifier for a future final confirmation is `RYZE-RET10M-838DA0C44F683200`; it is **not yet run authorization**.

The authorized Fix1 Windows run has since completed with an owner-reported PASS for the accelerated synthetic scope. The package and source record do not change production retention, which remains 30 days; the result is not a literal 30-day observation. Do not rerun the consumed Stage 2 authorization.

## Gate and Stage boundaries

1. The original one-day Windows test result remains a failed/owner-reported historical result until diagnosed; it is not changed to PASS by this proposal.
2. Gate 1 retention remains **OPEN** until the supplied accelerated result and package-label reconciliation are reviewed/accepted and the remaining Stage 2 closure criteria are reviewed. The owner-reported PASS is bounded evidence, not automatic gate closure.
3. The accelerated method is prepared as a candidate Gate 1 evidence route; before execution, record the exact package and one-run authorization. Before closure, explicitly accept the evidence and its limitation: it does not observe 30-day wall-clock behavior or demonstrate a 30-day uninterrupted Windows operation.
4. Only after the revised Gate 1 evidence is accepted may the Stage 2 evidence matrix be considered for closure and the Stage 2 baseline frozen. Preserve Stage 1 as **PARTIAL** and do not waive its residuals.
5. WP-4 is not this gate. The previous WP-4 attempt was `INVALID` with zero samples. The owner’s option-3 selection authorizes preparation of a separate bounded retry package only; executing it requires a separate fresh one-run confirmation and is not necessary to complete Stage 2 Gate 1.

## Authorization boundary

The owner’s option-3 selection authorizes **preparation of the bounded test-only implementation and separate WP-4 retry materials only**. It does not authorize deployment, persistent configuration changes, either Windows test, deletion outside a generated synthetic TEMP root, use of a normal Ryze profile, or Stage 2 closure. Before either Windows run, present the exact package identity/hash, command, scope, environment and one-run authorization identifier, and obtain a separate exact confirmation. No automatic retry is authorized. Production retention remains 30 days; accelerated evidence is not a literal 30-day observation.
