# RyzeFramework Project Memory

**Record date:** 6 December 2026
**Repository:** `mohdnurkhairulnizam/RyzeFramework`
**Working branch:** `feature/durable-owner-continuation`
**Current code checkpoint:** `4e85306e8c0532c7695d18708518930883a0d675` — separate adapter block/archive controls and additive audit-preserving SQLite migration.
**Push state:** The continuation branch is the sole target; confirm its current remote state with Git before relying on this record. The latest checkpoint below preserves all stage and Windows evidence limits.

This file is the durable project-memory index for the work completed in this repository. It records decisions and evidence boundaries; it does not contain passwords, API keys, Telegram sessions, databases, backups, logs, or personal data.

## Project understanding

RyzeFramework is a single-owner, localhost-only Windows application built around a Node/TypeScript server, React dashboard, SQLite persistence, optional OpenCode plus FreeLLMAPI text chat, and an optional owner-authorized Telethon user-account worker. The current product is a controlled local foundation and memory-governance system, not yet the complete general-purpose autonomous agent described by the origin blueprint.

The project maintains four staged goals:

1. **Stage 1 — Foundation and execution engine:** safe local task lifecycle, OpenCode/FreeLLMAPI path, Telegram worker, bounded file handling, permission boundary, logging, validation, and Windows operations.
2. **Stage 2 — Identity and advanced memory:** separate Ryze identity, System/Experience/Personal memory, five secondary types, owner approval, provenance, bounded retrieval, conflict handling, migration preservation, export, and restore.
3. **Stage 3 — Autonomous skills and self-recovery:** future controlled skill lifecycle and independent recovery/watchdog work.
4. **Stage 4 — Master/slave duplication and memory branching:** future independent copies, branches, and approved synchronization.

## Durable decisions

- Stage 1 is **PARTIAL — closed for sequencing, not complete**. Its origin criteria remain open and are not waived.
- Stage 2 is **CLOSED WITH OWNER APPROVAL** for the signoff-matrix scope as of 30 November 2026. Gate 1 retention is separately **CLOSED WITH OWNER CONDITION** based only on the owner-reported accelerated 10-minute synthetic check; production retention remains 30 days and the `Prep`/Fix1 package-label discrepancy remains documented. The separate Stage 2 reference freeze is recorded in `docs/evidence/stage-2-baseline-freeze-2026-11-29.json`, with package-availability and fingerprint-provenance limitations.
- SQLite remains the authoritative Stage 2 store. No external memory provider, Hindsight, MemPalace, ECC, vector database, automatic capture, cross-agent memory sharing, or live skill/intent mutation was enabled.
- On 28 November 2026, the owner selected MemPalace as the only next external-memory implementation target and directed that comparative evaluation of the other candidates be skipped. Gate 0 passed by architecture review and Gate 1 passed through the disposable provider-neutral synthetic contract harness; MemPalace is not installed or enabled yet and SQLite remains authoritative.
- OpenCode now has an implemented, narrowly allowlisted live path: the generated Windows plugin exposes `ryze_read_memory`, `ryze_list_files`, and `ryze_generate_note`; the loopback-only Basic-authenticated Ryze bridge resolves the local owner and invokes the bounded enabled executor; the OpenCode session adapter selects `ryze-agent`. The policy, executor, and integration facade still enforce owner-bound origin checks, risk ceilings, confirmation gates, fail-closed unknown-tool handling, hard timeouts, output-size limits, result validation, and secret-safe audit records. Repository checks and an isolated generated-config harness pass, but the target Windows OpenCode/plugin/bridge runtime has not yet been run in this session, so live Windows acceptance remains open.
- Personal Memory is owner-scoped. Restricted memory is excluded from contextual retrieval by default and requires explicit owner-controlled inclusion.
- Exact duplicates must not be silently duplicated; conflicts require owner confirmation; updates are append-first/versioned and preserve prior records.
- Secrets, Telegram sessions, databases, backups, logs, runtime data, `node_modules`, and build output remain outside Git and distributable packages.
- The natural-language Telegram request to create and send a new Markdown summary remains deferred because the current live skill/intent behavior resends the source or refuses file creation. No broad file-writing permission is authorized.
- An unbounded “wait forever” provider loop was not implemented. Provider-response acceptance is now PASS for the tested Telegram → OpenCode → FreeLLMAPI path: the owner sent `Reply with exactly: Ryze gateway path test passed` and received the exact reply almost immediately. The earlier two-minute timeout remains historical diagnostic evidence.
- The first reversible MemPalace adapter checkpoint is implemented in `server/memPalaceMemoryProvider.ts`. It is an injected bridge/projection boundary only: SQLite remains canonical, the live router remains SQLite-backed, derived search is disabled by default, and no MemPalace package or private data was installed or used.
- Migration `0006_mempalace_projection_outbox` and `server/mempalaceProjectionOutbox.ts` now provide durable enqueue, deduplication, retry, restart recovery, deletion reconciliation, and fail-closed replay. The pinned upstream assessment target is MemPalace `v3.12.0` at commit `4df7b830ff1398332d4118884520a24f1aab9cc1`; it was not cloned or installed. The exact evidence and resource boundary are in `docs/evidence/mempalace-adapter-assessment-2026-11-28.md`.

## Implementation completed

### Local foundation and safety

- Local owner authentication uses a salted scrypt password hash, localhost-only binding, Host/Origin checks, signed sessions, and lockout handling.
- SQLite migrations preserve legacy rows and add nullable classification, provenance, version, status, sensitivity, and synchronization fields without guessing legacy category/type.
- Safe task execution has bounded retries, persisted task/activity records, result checks, and a deny-all boundary for arbitrary shell, credentials, email, broadcasts, proactive messaging, and unrelated external actions.
- Local file storage is separate from SQLite metadata. Uploads use an allowlist and a 5 MiB limit; active file retention is 30 days with an earlier File Manifest delete action.
- Portable JSON export contains memory/identity metadata while excluding credentials, Telegram sessions, and file bytes. Private backups are sensitive and may include configuration, database, files, and Telegram worker/session material.

### OpenCode and FreeLLMAPI

- The local gateway is expected to be loopback, such as `http://127.0.0.1:31415/v1`; the API key and provider details remain local.
- A blank `RYZE_FREELLMAPI_MODEL` is valid and means automatic model selection. The generated OpenCode workspace uses provider model ID `auto` and name `FreeLLMAPI (automatic model selection)` when URL and key are configured.
- Ryze now sends the managed `freellmapi/selected` model reference whenever the gateway is configured, including the blank-model case. This restores the prior OpenCode routing behavior.
- The direct Windows gateway was independently observed to return `/models` HTTP 200 with 320 models and direct `/chat/completions` HTTP 200 in about 20 seconds. A later owner Telegram test returned the exact requested response almost immediately through the full Ryze route, closing provider-response acceptance for that tested path. The earlier two-minute timeout remains retained as historical evidence.

### Telegram and file transfer

- The worker is a Telethon user-account client, not a bot. Credentials and session files remain in the protected local worker directory.
- Sender authorization, private-chat binding, worker token authentication, pause/resume/stop, bounded same-chat replies, file receipt, source binding, command-bound file download, MIME/size/hash validation, acknowledgement checks, and replay protections are implemented and covered by automated tests or owner-reported Windows evidence as explicitly marked in the handoff.
- Existing-file same-chat return is owner-reported PASS on `d35b770`.
- New-summary attachment creation from a natural-language Telegram request is an owner-reported FAIL/deferred capability, not an acceptance pass.

## Gate 3 owner-facing evidence

The isolated synthetic Cloud dashboard was exercised through the owner-facing Memory Vault and restarted with re-authentication:

- Personal/Preference, Experience/Project, Experience/Episodic, Experience/Semantic, and Experience/Procedural records were created and visible.
- Exact duplicate review returned the existing record without silently increasing the count.
- Protected System Memory was created through `Review / add` and remained separately displayed.
- Identity was changed through owner confirmation; revision history retained prior versions.
- Lifecycle memory was updated to version 2 while the prior revision remained archived/inspectable.
- Restricted retrieval default returned zero entries with `excludedRestricted: 1`; explicit inclusion returned exactly the owner-scoped restricted record with provenance.
- A same-scope/category/type candidate produced `Review result: conflict` and `Possible conflict`; without owner confirmation it was not saved or merged.
- After the dashboard service was stopped and restarted, the original synthetic owner re-authenticated and saw the six classified records, lifecycle version/history, identity revision 2/history, and protected System Memory.

These are synthetic Cloud checks only. They do not establish production-corpus retrieval quality or target-Windows dashboard behavior.

## Target-Windows Stage 2 memory verification

The owner reports PASS on the disposable synthetic Windows profile for Memory Vault reopening after restart; Personal, Experience, and protected System Memory display; identity revisions; duplicate review without silent duplication; restricted default exclusion; conflict confirmation; and export/restore preservation of category, type, version, provenance, and owner scope. This closes the focused target-Windows memory-behavior check for the tested synthetic scope only. It does not establish production-data acceptance or complete the remaining parked hardening work.

## Contract evidence disposition

The nine `memory-identity-contract.md` acceptance items are mapped in `docs/current-stage-handoff.md`:

1. Identity — synthetic dashboard and automated evidence PASS for the tested path.
2. Three categories — synthetic dashboard/schema evidence PASS.
3. Five secondary types — synthetic dashboard evidence PASS.
4. Owner-approved create/update/archive/retrieval across restart — PASS for the tested synthetic path.
5. Relevant owner-scoped/restricted retrieval — PASS for approved synthetic evidence; no production quality claim.
6. Duplicate/conflict preservation — PASS for tested duplicate and blocked-conflict paths.
7. Protected identity/System Memory — PASS for reviewed dashboard and automated governance paths; no live model mutation test claimed.
8. Legacy migration/search preservation — PASS for automated migration fixtures; no production database migration claimed.
9. Windows export/restore/secrets exclusion — PASS for the disposable synthetic Windows scope only.

## Windows package and restore evidence

The corrected package was tested by the owner on a disposable synthetic profile. Package checksum, updater, installed hardened handler/validator hashes, dashboard reopen, data persistence, valid restore, corrupted-copy rejection, rollback drill, SQLite integrity, Stage 2 schema validation, export metadata, and secrets/session exclusion were reported PASS. The tested restore selection queues work for the next startup; automatic application restart was not claimed.

The current hardened validator hash in `scripts/windows/restore-deployment-manifest.json` is `9970E340C722E8A097C4B991F3578E73DBE15A2BACD4964727266FCDA90D0155`. The corrected earlier package checksum was `78E73C5F21987010F541A4B510B2FAEDB2DD0870FC49DB79D7C839B2E2AB6120`. These values describe evidence, not a distributable package in this record.

The owner later installed the corrected MemPalace checkpoint package and reported **PASS** for the complete Windows package/update acceptance matrix: Operational Baseline, Stage 2 schema validator, export and restore, restart/provider-unavailable SQLite operation, and installed hardened-file hashes. The provider-unavailable result is bounded to continued SQLite-backed operation: MemPalace is not wired into the live Windows routers, so it is not evidence of a live Windows MemPalace bridge or projection replay. The earlier `SQLite format 3` error came from Node being given the database path after `$validator` was empty, not from the validator or evidence of database corruption. Real Windows MemPalace projection restart/replay remains the only pending item in this checkpoint.

## Real MemPalace MCP replay checkpoint — 28 November 2026

- Linux synthetic replay against pinned MemPalace `v3.12.0` / commit `4df7b830ff1398332d4118884520a24f1aab9cc1` passed provider-unavailable handling, projection replay after MCP restart, search rehydration, and deletion reconciliation.
- The current source-only Windows package includes `server/mempalaceMcpBridge.ts`, `scripts/mempalace-replay-smoke.ts`, and `scripts/windows/Run-MemPalace-Replay-Test.ps1`. Package SHA-256: `147263CBD1D449FD2C215B7FBA5F9A41B282FAB5D89CBDC40C7A7EBEB57B62DC`.
- Windows execution is **BLOCKED / NOT ACCEPTED** because the selected disposable profile has no installed Python 3.12 runtime. `py.exe -3.12` reported `No installed Python found!`; no MemPalace MCP process was started. This is not evidence of provider failure. Install Python 3.12.x, verify `py -3.12 --version`, and rerun the packaged runner before recording Windows replay results.
- SQLite remains authoritative and live Ryze routers remain SQLite-backed. No private data, secrets, live database, or automatic capture was used.

## Validation record for commit `6f612e0`

- `pnpm run check` — PASS.
- `pnpm test` — 74 tests across 23 files PASS.
- `pnpm run worker:test` — 9 tests PASS.
- `pnpm run build:local` — PASS with the existing non-fatal large-chunk warning.
- `git diff --check` — PASS.
- Pre-existing untracked `RyzeFramework-PR1-source-33ced158.zip` was preserved and not staged.

## MemPalace adapter checkpoint validation — 28 November 2026

- `server/memPalaceMemoryProvider.ts` and `server/memPalaceMemoryProvider.test.ts` add the reversible SQLite-first adapter boundary and synthetic bridge tests.
- `pnpm run check` — PASS.
- `pnpm test` — 83 tests across 25 files PASS.
- `git diff --check` — PASS.
- MemPalace was not installed, enabled, or connected to private/production data. The live routers remain SQLite-backed.
- Final checkpoint validation: `pnpm run check` PASS; `pnpm test` PASS, 87 tests across 26 files; `pnpm run build:local` PASS with the existing non-fatal large-chunk warning; SQLite migration journal audit PASS with 7 entries including migration `0006`; `git diff --check` PASS. Linux pinned MemPalace CLI/MCP and replay evidence passed; Windows MemPalace replay remains blocked before provider startup by the missing Python 3.12 prerequisite.

## Current next actions

1. Keep PR #1 open for review; do not describe merging as Stage 2 or system completion.
2. Keep the passed provider-response record bounded to the tested Telegram → OpenCode → FreeLLMAPI path; retain the earlier timeout as historical evidence.
3. Hold additional Stage 2 contract-hardening variants and automatic 30-day file expiry for a later implementation cycle.
4. Resolve and review the bounded new-summary file-creation capability before changing live skill/intent behavior.
5. Preserve Stage 1's residual evidence and retained self-test unchanged.
6. Treat Stage 3 and Stage 4 as future design/implementation work.
7. The durable projection/outbox, pinned bridge, and Linux synthetic replay assessment are complete. Finish the Windows replay prerequisite by installing Python 3.12.x on the disposable profile, then rerun restart/rebuild, search rehydration, deletion, provider-failure, resource, export/restore, and target-Windows checks. Keep automatic capture/hooks, broad MCP/skill writes, production data, and replacement of SQLite disabled until all required evidence is accepted.
8. Use `docs/next-ai-continuation-prompt.md` as the handoff for the next AI; it contains the clone command, branch rules, first-read documents, exact Windows command, and evidence boundaries.

## Automatic Windows dependency setup checkpoint — 28 November 2026

The Windows installer and updater now automatically invoke `scripts/windows/Install-MemPalaceRuntime.ps1`. It checks `py.exe -3.12`, uses user-scoped `winget` to install `Python.Python.3.12` when available, fails clearly with manual-install instructions when no supported package manager is present, creates `%LOCALAPPDATA%\\RyzeFramework\\mempalace-runtime\\venv`, and installs the exact MemPalace source commit `4df7b830ff1398332d4118884520a24f1aab9cc1`. The replay runner uses this same helper. `/InstallMemPalaceRuntime` remains accepted for compatibility but is no longer required.

This dependency preparation is automatic, but it does not start MemPalace, alter the SQLite-only production behavior, or enable live MemPalace routers. The isolated runtime is disposable/rebuildable and does not read or modify the live database, configuration, secrets, Telegram sessions, or private files. The helper implementation does not itself establish Windows MemPalace replay acceptance; the real runner must still pass on the disposable Windows profile.

The refreshed source-only dependency-checkpoint package is `RyzeFramework-Windows-MemPalace-Dependency-20261128.zip`, SHA-256 `9db83d36b5e48ecd0bbef1c140264257b22c092066c389979d00d96b79dfb114`. Package verification found 293 entries, required installer/runtime/replay files present, and no `.env*`, databases, logs, private runtime data, `node_modules`, `dist`, `.git`, or prior ZIP artifacts. The package identity is delivery evidence only; Windows MemPalace replay remains unaccepted until actually run.

The corrected automatic-dependency source-only package is `RyzeFramework-Windows-MemPalace-AutoDependency-20261128.zip`, SHA-256 `ee28d29b4a1bf3695cb77acef768fb6f9f5e02915080ee37cabe6760565c6420`. It contains 293 entries and passed required-file and forbidden-content checks. This package identity does not establish Windows MemPalace replay acceptance.

## Live SQLite check and production integration gate — 28 November 2026

The safe operational tools are now defined. `scripts/windows/check-live-sqlite.mjs` and `scripts/windows/Check-Live-Sqlite.ps1` open the selected SQLite database read-only, validate integrity and Stage 2 schema, report counts, and emit a stable memory-row fingerprint for before/after restart comparison. The sandbox smoke test passed against a synthetic database; no claim is made about the target Windows live database because it was not opened from this sandbox.

`scripts/sanitized-mempalace-copy.ts` accepts only explicitly redacted JSON records, rejects secret-like input, creates a separate disposable SQLite database, and optionally projects through the pinned MCP bridge into a disposable palace. Its synthetic smoke test passed. The production integration requirements are recorded in `docs/mempalace-production-integration-gate.md`; owner approval, dry-run, namespace isolation, rollback, durable outbox reconciliation, and fail-closed behavior are required before any live projection. SQLite remains authoritative and live MemPalace projection remains disabled.

Owner-reported target-Windows live SQLite check passed: the `counts=` and `memory_sha256=` values remained unchanged across a normal stop/start cycle. This is read-only persistence evidence only and does not authorize live MemPalace projection.

The sanitized-copy harness now accepts the UTF-8 BOM emitted by Windows PowerShell 5.1 while retaining strict secret/content validation. A BOM-prefixed synthetic input passed the disposable SQLite integrity check.

Owner-reported target-Windows sanitized disposable-copy test passed after the UTF-8 BOM compatibility fix. The result is limited to explicitly sanitized synthetic records in a disposable SQLite database; live MemPalace projection remains unauthorized.

The first production-gate dry run completed against two synthetic sanitized records. It performed no writes, did not open the live database, and did not contact MemPalace. The exact manifest is `docs/evidence/mempalace-production-dry-run-manifest-2026-11-28.json`; generated manifest SHA-256 is `7bbf637a41614f943ea8d1d9b1284b1429ccce3d335eaa5930e94d068f710893`. It covers fixture-1 and fixture-2, owner 991122, version 1, namespace `ryze-dry-run-sanitized`, branch `sanitized-test`, and two upsert operations. Explicit owner approval is required before any disposable canary write.

The owner approved the exact synthetic dry-run manifest and the disposable canary projection completed successfully. It used only fixture-1 and fixture-2 in a fresh disposable palace and disposable SQLite copy, reporting sanitized input, SQLite integrity, and MemPalace projection PASS. The canary directory was deleted after the run. This does not authorize live or production projection; restart/replay, deletion reconciliation, rollback, export/restore, and resource acceptance remain required gate evidence.

The approved disposable MemPalace canary also passed restart/rehydration: after two synthetic upserts, the MCP process was closed and restarted against the same disposable palace; both records were recovered through owner-scoped searches with matching drawer identity, content, owner/category/type, version, branch, and sanitized provenance. The temporary palace was deleted afterward. This remains synthetic disposable evidence and does not authorize live projection or deletion reconciliation.

Disposable provider-unavailable recovery passed for the exact two synthetic records. SQLite queued both projections, retained one failed and one pending item while the MCP provider was unavailable, and replayed both successfully after the pinned provider restarted. Owner-scoped searches recovered both records with the expected metadata. The disposable database and palace were deleted afterward. This confirms durable fallback/replay behavior only in synthetic disposable scope; live projection remains gated.

Deletion reconciliation is now evidenced in disposable scope after explicit approval: fixture-1 was queued as a durable SQLite deletion, replayed after provider restart, and absent from owner-scoped search; unrelated fixture-2 remained present with its expected metadata. The disposable database and palace were deleted afterward. This does not authorize live deletion or production projection.

## Final disposable MemPalace gate checkpoint — 28 November 2026

The approved synthetic gate sequence is complete in disposable scope: dry-run, two-record projection, MCP restart/metadata rehydration, provider-unavailable SQLite outbox retention and replay, and explicitly approved deletion reconciliation all passed. The exact manifest hash is `7bbf637a41614f943ea8d1d9b1284b1429ccce3d335eaa5930e94d068f710893`; provider commit `4df7b830ff1398332d4118884520a24f1aab9cc1`; records `fixture-1` and `fixture-2`; owner metadata `991122`; branch `sanitized-test`; namespace `ryze-dry-run-sanitized`.

Target-Windows MemPalace replay is PASS only for the disposable synthetic scope previously executed by the owner. It is not live or production acceptance. The final repository validation passed: `pnpm run check`, 26 test files/87 tests, `pnpm run build:local`, and `git diff --check`. The continuation prompt at `docs/next-ai-continuation-prompt.md` has been refreshed with the clone command, branch rules, current gate status, exact evidence boundaries, and copy-paste instructions for the next AI.

Stage 1 remains PARTIAL and Stage 2 remains active/not complete. Live or production MemPalace projection is not approved and was not performed. A future production projection requires a fresh exact dry-run manifest and new explicit owner approval; the disposable canary approval cannot be reused.

The active branch was renamed from `feature/telegram-file-transfer` to `feature/mempalace-production-gate` because the current work is MemPalace production-gate hardening rather than Telegram file transfer. The new remote branch is authoritative; the obsolete remote branch was deleted and `main` was unchanged.


## Current checkpoint — WP-1 Protected Skill Registry, 29 November 2026

The owner requested examination and progression of the origin blueprint's WP-1 Protected Skill Registry design. The detailed specification is `docs/stage-3-wp1-protected-skill-registry-spec-2026-11-29.md`. It maps the origin fields and revision lifecycle into a bounded SQLite-authoritative registry design with owner scope, explicit tier/status/permissions, dependencies and contracts, content hash, validation evidence, approval metadata, and rollback pointer. The existing `ryze_skills` XP/domain table remains separate.

WP-1 is **complete for the exact authorized bounded metadata/validation scope**. The implementation added read-only registry plumbing, fail-closed validation, fixture-only lifecycle coverage, and recursive export redaction; it did not enable autonomous skill mutation, dynamic code loading, promotion, watchdogs, unrestricted file creation, or MemPalace authority. The owner has explicitly deferred the target-Windows automatic-retention gate; this is not a PASS.

The generated Markdown summary capability is now **PASS — owner-reported** for the exact bounded request. Fixes included bounded intent recognition, same-chat source resolution, generated-artifact exclusion from implicit lookup, generated origin keys, source/hash/generator provenance, summary-only prompting, and concise Telegram delivery confirmation. The historical failures remain preserved in `docs/bug-fix-record-2026-11-29.md`.

Stage 1 remains **PARTIAL**. Stage 2 remains **ACTIVE / NOT COMPLETE** because target-Windows automatic retention evidence is **OWNER-DEFERRED / OPEN**, not passed. SQLite remains authoritative; `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false` remain the safe defaults. This documentation checkpoint does not claim Stage 3 runtime start or Stage 2 closure. The next gate is the exact authorization recorded in `docs/stage-3-wp1-implementation-authorization-2026-11-29.md`.


## Current checkpoint — WP-1 bounded implementation, 29 November 2026

The owner authorized the exact scope in `docs/stage-3-wp1-implementation-authorization-2026-11-29.md`. The bounded implementation added a separate SQLite-authoritative protected skill registry migration/table, fail-closed lifecycle and approval validators, owner-scoped read-only inspection, metadata-only API labels, redacted export support, and fixture-only tests. The existing `ryze_skills` XP/domain table remains separate and unchanged. No executable skill loading, promotion, watchdog, MemPalace authority, production data, or normal Windows profile was used.

The implementation report is `docs/stage-3-wp1-implementation-report-2026-11-29.md`, and the updated handoff contains the completion/evidence matrix. Focused WP-1 tests passed 7 tests, including nested forbidden-key rejection and recursive redaction; full Vitest passed 30 files/111 tests; TypeScript checking, local build, temporary SQLite migration compatibility, and `git diff --check` passed. The hardening was pushed as commit `d1762bf`. Stage 1 remains PARTIAL. Stage 2 remains ACTIVE / NOT COMPLETE because automatic retention is OWNER-DEFERRED / OPEN, not passed. Stage 3 runtime activation remains not started and unauthorized.

## Current checkpoint — WP-2 Configuration and Backup Separation, 29 November 2026

The owner authorized the exact WP-2 scope in `docs/stage-3-wp2-implementation-authorization-2026-11-29.md`. The repository/synthetic implementation is complete: a pure read-only `ryze-source-package-v1` boundary validator, fail-closed synthetic tests, a sanitized Node CLI, and a disposable-Windows PowerShell wrapper were added. The existing private `ryze-private-backup-v1` flow and restore application path were not modified. Restore mutation is deferred to WP-3.

Validation passed: focused WP-2 tests 14/14, full Vitest 31 files/125 tests, TypeScript, local build, `git diff --check`, and a temporary CLI smoke package. The owner-reported disposable-Windows source-package inspection now also passes for the exact `WinPathFix1` package recorded below. This does not pass automatic retention or close Stage 2. Stage 1 remains PARTIAL; Stage 2 remains ACTIVE / NOT COMPLETE with retention ONGOING / OPEN; origin Stage 3 runtime activation remains not started and unauthorized. WP-3 implementation remains unauthorized pending separate exact owner authorization.

## Gate closure planning checkpoint — 29 November 2026 (historical snapshot before WP-2 Windows acceptance)

The owner directed: Gate 1 retention testing remains ongoing; Gate 2 WP-2 disposable-Windows acceptance should proceed; Gate 3 evidence records should be synchronized; and Gate 4 WP-3 design/authorization review should proceed.

At the time of this planning checkpoint, Gate 1 was **ONGOING / OPEN** and Gate 2 was **PENDING EXTERNAL EXECUTION**. The one-day disposable-Windows retention test still requires final expiry, startup/hourly sweep, current-file retention, and post-test SQLite evidence. Gate 3 was prepared but the Stage 2 baseline was not frozen. Gate 4 WP-3 design and authorization documents were prepared; WP-3 implementation was not authorized. The latest WP-2 Windows result is recorded below.

The WP-3 boundary excludes restore/deployment mutation until exact approval, skill execution or promotion, watchdog installation, normal-profile changes, MemPalace activation, derived search, provider authority changes, private data, credentials, Telegram sessions, live databases, backups, and `.env` files. SQLite remains authoritative and MemPalace remains optional/rebuildable with `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false`.


## Current checkpoint — corrected WP-2 Windows package — 29 November 2026

The initial owner-run WP-2 package returned `validation=FAIL`, `reasonCode=missing_entry`, `entryCount=316`, with zero forbidden entries, zero unlisted entries, and zero hash mismatches. Windows had omitted an empty directory metadata entry. An intermediate wrapper attempt used an incorrect local repository-root path and produced no validator result. A later retry of the prior replacement package encountered a Windows case-insensitive collision between `TODO.md` and `todo.md`; its incomplete-extraction failure is historical and not accepted as validation evidence.

Commit `42abb8418b21bb144abaa74c730e2756e1a7771c` corrects the validator to tolerate an omitted empty directory entry while retaining mandatory file presence, exact file size, SHA-256 verification, forbidden-content checks, and unlisted-entry checks. The regression suite now passes 14 focused WP-2 tests; the full suite passes 31 files/125 tests; TypeScript, local build, and `git diff --check` pass.

The prior replacement package `RyzeFramework-Windows-WP2-20261129-42abb84.zip` (SHA-256 `e6d7f22037546d89719e4e58f61d262d0e3bff268ae55a24083f9fb481cceb72`) passed Linux re-extraction but had the Windows filename collision. The accepted case-collision-free package is `RyzeFramework-Windows-WP2-20261129-42abb84-WinPathFix1.zip`, SHA-256 `df26a5912d377f0b1263ee2e27e7eef7553ccd046a7fc486c1861efcf614a50d`, package ID `ryze-stage3-wp2-source-20261129-42abb84-winpathfix1`, source revision `42abb8418b21bb144abaa74c730e2756e1a7771c`. Within the archive only, `TODO.md` was renamed to `TODO-stage1-installer-progress.md`; the source tree and prior archive were unchanged.

The owner supplied Windows PowerShell 5.1 validator output for the extracted disposable package: `validation=PASS`, `reasonCode=validated`, `entryCount=317`, and zero forbidden, unlisted, or hash mismatches. The reported safety fields are all bounded: mutation and normal-profile/live-database/private-backup/Telegram-session access are false; MemPalace mode is disabled; temporary workspace cleanup is true. Gate 2 WP-2 package validation is **PASS — owner-reported for this exact package and scope**. Gate 1 retention remains **ONGOING / OPEN**; Stage 2 remains **ACTIVE / NOT COMPLETE**; Gate 3 evidence is synchronized/prepared but the baseline is not frozen pending Gate 1; WP-3 implementation remains **NOT AUTHORIZED**. SQLite remains authoritative; MemPalace remains optional/rebuildable with `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false`.

## Current checkpoint — owner-directed Stage 3 planning, 29 November 2026

The owner directed “proceed stage 3.” Stage 3 planning and readiness work may proceed under the recorded Gate 1 owner-deferred/open exception. Gate 1 retention is still **ONGOING / OPEN**; Stage 2 remains **ACTIVE / NOT COMPLETE**; the Stage 2 baseline is not frozen. WP-2 disposable source-package validation remains **PASS — owner-reported for the exact WinPathFix1 package**. WP-3 design and the proposed authorization boundary are prepared and updated for that result, but WP-3 implementation remains **NOT AUTHORIZED** until separate exact owner authorization. Stage 3 runtime activation remains **NOT STARTED**. SQLite remains authoritative; `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false` remain the safe defaults.


## Current checkpoint — accelerated synthetic retention result — 30 November 2026

The owner supplied the console summary and sanitized JSON for the exactly authorized Fix1 run `3beb3d2e19c40aa3`. The result reports `PASS` with exit code 0 for a 10-minute accelerated synthetic test using disposable temporary data. It verifies the configured accelerated behavior; it is **not** a literal observation of 30 days. The production retention default remained 30 days, temporary workspace cleanup was reported true, and the sanitized JSON reports no normal-profile, live-database, private-backup, Telegram-session, or credential access.

The supplied original JSON is preserved unchanged at `docs/evidence/stage-2-retention-windows-3beb3d2e19c40aa3.json`. Its package identity says `Prep`, whereas the Windows console and authorization identify Fix1. This discrepancy is recorded separately in `docs/evidence/stage-2-retention-windows-3beb3d2e19c40aa3-reconciliation.md`; do not silently edit or relabel the evidence. The owner has since directed conditional closure of the retention decision; the discrepancy remains visible and this does not independently attest which archive ran.

Stage disposition: Stage 1 **PARTIAL**, Gate 1 retention **CLOSED WITH OWNER CONDITION**, Stage 2 **ACTIVE / NOT COMPLETE**, and the Stage 2 baseline **UNFROZEN** pending remaining closure review. The earlier one-day failure remains separate historical evidence. WP-4 is an independent work package: Windows attempt `6439dad6148ad185` remains INVALID; the exact Fix2 one-run authorization is now recorded in the later WP-4 authorization entry below. Do not conflate WP-4 with the retention PASS or reuse earlier authorization.

## Owner decision — conditional Gate 1 retention closure — 30 November 2026

The owner directed that the retention gate be closed with this condition: revisit the retention item only if a retention issue is observed after production; absent such an issue, retain this decision as a remark and do not repeat the test. Gate 1 is therefore **CLOSED WITH OWNER CONDITION** for the owner-reported accelerated synthetic result `3beb3d2e19c40aa3` only. The result remains a 10-minute accelerated check, not a literal 30-day observation; production retention remains 30 days.

The owner decision does not alter the supplied evidence JSON or erase its `Prep` versus Fix1 package-label discrepancy; the discrepancy remains documented and this decision does not independently attest which archive ran. Stage 1 remains **PARTIAL** because its other origin criteria remain outstanding. Stage 2 remains **ACTIVE / NOT COMPLETE**, and the baseline remains **UNFROZEN** pending the remaining Stage 2 closure review and separate baseline decision. WP-4 remains separate: attempt `6439dad6148ad185` is **INVALID**; the later Fix2 invocation was **BLOCKED BEFORE MEASUREMENT** due to a results-template filename mismatch. Its one-run authorization is consumed; no retry is authorized without fresh exact owner approval.


## WP-4 Fix2 one-run authorization — 30 November 2026

The owner explicitly selected **“Authorize exactly one run”** on 30 November 2026 for `RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix2.zip`, SHA-256 `f032b10996302fafc3c49c10d4f7264c775e5f7b95ecd59dd39e430996f595e3`, on a disposable Windows 10/11 profile or VM. The approved run ID is `RYZE-WP4-F032B10996302FAF`. The authorization was used by the single invocation reported at `2026-11-30T13:51:25+08:00`, which stopped before timing setup because the required template filename did not match the package. No timing measurement or result JSON was produced. The authorization does not permit a retry, Ryze launch, production change, service/task registration, or access to private/live data. The prior run `6439dad6148ad185` remains **INVALID**. This WP-4 authorization does not affect the conditional Gate 1 retention decision or Stage 2 status.

## WP-4 Fix2 invocation outcome — 30 November 2026

The owner-reported invocation stopped before measurement because the Fix2 ZIP contained the result template under a filename the runner did not recognize. No test workspace, named pipe, CPU workers, sample measurements, or result JSON were produced. This is a blocked startup, not a Windows timing result or acceptance. The previously INVALID run remains unchanged. The one-run authorization is consumed; any future run requires fresh exact authorization for a corrected package.

## WP-4 continued authorization and Fix3 — 30 November 2026

After the Fix2 filename-mismatch stop, the owner authorized continuation of the bounded synthetic WP-4 test until completion at `2026-11-30T14:01:05+08:00`. The Fix2 attempt remains blocked before measurement; it produced no samples/result and is not a PASS. Fix3 is prepared at `/home/ubuntu/upload/RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix3.zip`, SHA-256 `b9b0ddf9323923ec8a02421f8cf65d63f3876ef7731e8ae3bbff70629398f6c8`, with invocation ID `RYZE-WP4-20261130-FIX3-01`. Its runner is unchanged and the corrected package places the unchanged results template under the exact dated filename the runner looks up. Sandbox ZIP integrity and static template-path checks passed; Windows timing is **NOT RUN**. The authorization is only for the bounded disposable synthetic test and retains all prior exclusions; no Ryze runtime, private/live data, production changes, package installation, policy changes, service/task registration, or production recovery are authorized.


## WP-4 Fix3 outcome and Fix4 preparation (pre-Fix4 run status) — 30 November 2026

The owner supplied the sanitized result for Fix3 run `0fc63bd50078fa85`; its SHA-256 is `eee4ec6d61b5e426c2d5f029f7540bdca7580b65bde8bd1fc36b0fe8f4cad6ed`. The byte-identical file is preserved at [`docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-0fc63bd50078fa85.json`](./evidence/stage-3-wp4-windows-timing-results-2026-11-30-0fc63bd50078fa85.json). It records **INVALID**, 37/120 samples, mean CPU 79.143%, p95 85.714%, maximum 100%, zero minutes continuously above 90%, safety-stop flag true, and successful process/workspace cleanup. Its failure phase is `waiting_for_heartbeat_or_completion`, but its generic `RuntimeError` code does not identify the monitor condition. Timing criteria remain uncomputed; no WP-4 acceptance is claimed. The console's progress was printed in tens, so its last displayed `30/120` does not contradict the JSON's 37 samples.

The owner reports the computer stayed responsive, did not feel unusually hot, and was not manually interrupted. The test uses a local Windows named pipe, so an internet change should not directly break that IPC; the evidence does not establish the cause. The original result JSON is preserved unchanged. Its `authorization.authorizedScope` field retains stale generic template text; the package authorization ID is correct and the owner had authorized continuation of this bounded test until completion. This discrepancy is documented rather than silently edited.

To continue within the same bounded authorization, Fix4 reduced nominal load target from 75% to 68%; on the reported 12 logical processors this selected 9 workers at the same 90% per-worker duty. The measured mean band remained 65–85%, and all safety stops remained unchanged (rolling/measured mean above 85%, or total CPU above 90% for five consecutive minutes). The runner added fixed sanitized stop codes and recorded the continued authorization scope. Fix4 package: `RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix4.zip`, SHA-256 `4efb63d09ee946c95661a97e2627af46b464dc1a6897af1652652330965eb7dd`, authorization ID `RYZE-WP4-20261130-FIX4-01`. Sandbox syntax, worker-count, stop-code, JSON, and ZIP-integrity checks passed. At package-preparation time, Windows execution was **NOT RUN**; the later Fix4 result is recorded in the subsequent WP-4 section. This was not a Ryze runtime test and did not alter Gate 1, Stage 1, Stage 2, or the baseline status.


## WP-4 Fix4 Windows outcome and Fix5 preparation — 30 November 2026

The owner supplied the sanitized Fix4 result for run `198120928afdbf1e`. It is preserved byte-for-byte at [`docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-198120928afdbf1e.json`](./evidence/stage-3-wp4-windows-timing-results-2026-11-30-198120928afdbf1e.json), SHA-256 `0e9cc9239936040b3168fedca8768600c2b9e19c69875e490bd53f886c6c041d`. The JSON records **INVALID**, 4/120 successful samples, CPU mean 78.5%, p95 99.609%, maximum 100%, zero minutes continuously above 90%, and stop code `rolling_mean_over_85`. Cleanup succeeded. The one-hour run did not complete; timing p99 values and acceptance criteria remain uncomputed. No WP-4 acceptance is claimed. The JSON records no Ryze runtime, live/private-data, credential, service, scheduled-task, execution-policy, or production access. Its general stop flag is not evidence of user-reported overheating or unresponsiveness; no such owner report accompanied this result.

The supervisor console independently reported the same run ID, successful start with nine workers, and the sanitized stop code. The producer then observed Win32 pipe error 233 because the supervisor had stopped and closed its pipe. That producer error is not a separate cause or acceptance result. Fix4 must not be rerun.

Under the owner's existing authorization to continue this bounded synthetic test until completion, Fix5 is prepared as a lower-load attempt: nominal CPU target 60%, yielding 8 workers only on exactly 12 logical processors. Its runner refuses to start on a different logical-processor count. The measured CPU band remains 65–85%; the per-worker 90% duty, 120 heartbeats at 30-second intervals, five-minute warm-up, one-hour minimum measurement, and all safety stops remain unchanged. Fix5 package: [`RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix5.zip`](/home/ubuntu/upload/RyzeFramework-Windows-WP4-Synthetic-Timing-20261130-Fix5.zip), corrected flat-root SHA-256 `8d4c436147c486f34588deaac1ba01263639af6a80d5afd685699ae095be8426`, package authorization ID `RYZE-WP4-20261130-FIX5-01`. Runner SHA-256 `6737b25b40aa576e5093ea50ad1d66c290a35443bbf242a07aac6755629148ca`; template SHA-256 `3d8d3f4ab7a6f5255548cc9d6e488a5d7bbff132f0d3b2b889f2f89046d841fe`. Static Python compilation, worker-count check (12→8), manifest/file-hash checks, and ZIP integrity passed in the sandbox. Fix5 Windows execution is **NOT RUN**. Use [`stage-3-wp4-windows-timing-run-guide-fix5-2026-11-30.md`](./stage-3-wp4-windows-timing-run-guide-fix5-2026-11-30.md).

Fix4's invalid result and Fix5 preparation do not alter Stage 1 (**PARTIAL**), Gate 1 (**CLOSED WITH OWNER CONDITION**), Stage 2 (**ACTIVE / NOT COMPLETE**), or the **UNFROZEN** baseline. WP-4 remains separate; no timing acceptance or runtime implementation is implied.


## Fix5 archive layout correction — 30 November 2026

The first locally prepared Fix5 ZIP had an extra enclosing directory, inconsistent with the copy/paste guide's extraction paths. It was **not distributed to the owner and was not run**. That draft hash `d8f4d430ba817d7f763a8699097e62c05a2d80c7a681ec7cfed1fcf5a1190bc1` is retired and must not be used. Fix5 was rebuilt with its four package files at the ZIP root; ZIP integrity, manifest hashes, worker count (12 logical processors → 8 workers), Python syntax, and guide paths were verified. Corrected ZIP SHA-256: `8d4c436147c486f34588deaac1ba01263639af6a80d5afd685699ae095be8426`. Runner/template hashes and the 60% profile are unchanged. The corrected hash is used in the Fix5 guide and current status; no Windows run is claimed.


## Current checkpoint — WP-4 Fix5 review and next work — 30 November 2026

The owner supplied the sanitized Fix5 result for run `e0628dfbce731cc1`; the byte-identical raw JSON is preserved at `docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-e0628dfbce731cc1.json` (SHA-256 `f04efa1e3f9c62478ae7c1963ae598471c93ff17d114a9ca485da35619bab3a5`). Its overall `INVALID` field is preserved. The owner clarified that the intended functional question is whether synthetic heartbeat/IPC delivery works, not whether a cloud model is running locally. Review classification: **PASS for the bounded heartbeat/IPC functional timing check**—120/120 samples over 3,609.998 seconds, zero missed samples or IPC failures, p99 schedule/IPC/combined timing 1.7271/21.9655/22.3307 ms, pipe ACL/remote rejection verified, and cleanup PASS. The 64.284% mean CPU is below the prototype's 65% lower bound, so **high-load comparison INVALID / NOT ESTABLISHED**. That load band was a synthetic comparison condition, not a Ryze or cloud-inference requirement. No further run to hit that band is needed or recommended. The full interpretation is in `docs/evidence/stage-3-wp4-windows-timing-review-2026-11-30-e0628dfbce731cc1.md`.

This narrow functional PASS is not WP-4 watchdog acceptance: the test did not exercise Ryze, process crash detection, restart decisions, circuit-breaker journaling or clearance, service hosting, or recovery. It does not change Stage 1 (**PARTIAL**), Gate 1 (**CLOSED WITH OWNER CONDITION**), Stage 2 (**ACTIVE / NOT COMPLETE**), or the Stage 2 baseline (**UNFROZEN**).

Recommended next sequence: finish the remaining Stage 2 closure review and separate baseline decision; review the WP-4 design to separate functional timing from optional stress characterization; then, if the owner authorizes a new exact scope, implement only a repository/synthetic deterministic WP-4 state-machine and retry/circuit-breaker core with fake clocks and synthetic events. No Ryze launch, process control, Windows service/task, production deployment, or SQLite/MemPalace access is included. Existing Fix5 authorization covered only its timing run. A watchdog implementation would advance the self-recovery workstream, not deliver the user-facing Telegram/cloud-agent capability by itself.


## Owner decision — Stage 2 closure and baseline reference freeze — 30 November 2026

This checkpoint supersedes earlier statements that Stage 2 closure review was pending or its baseline was unfrozen. The owner approved Stage 2 closure for the signoff-matrix scope and separately approved freezing the recorded Stage 2 reference. Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Gate 1 remains **CLOSED WITH OWNER CONDITION** based on the owner-reported 10-minute accelerated synthetic check; production retention remains 30 days, this is not a literal 30-day observation, and the `Prep`/Fix1 package-label discrepancy remains documented. The closure is not a claim that every possible production-corpus behavior passed.

The frozen reference records source commit `6e41b0b994ff7e024b953a6a46ded58183571b29`, package `RyzeFramework-Windows-Stage2-BoundedFile-DeliveryFix-20261129.zip`, recorded SHA-256 `edd28472204250b405761ee253290a7fea714630b2ee00d584e5668d79b1e1ca`, and existing owner-reported read-only SQLite fingerprint `2d12d09fa65578df6e7178bdc209496ecb333de5dc0a913e9f3d45548af49257` (users=1, memories=20, identities=1, identity revisions=2, System Memory=1). The ZIP is absent from this sandbox and its checksum was not recomputed; fingerprint evidence does not establish a synthetic profile. No database or private contents were accessed during the freeze. This freezes a recorded reference, not a Git tag or branch rollback.

The owner separately authorized future work to enable arbitrary OpenCode tools. The bounded policy, executor, and synthetic integration facade are implemented and tested, but current OpenCode permissions remain chat-only/deny-all and live tool activation is **NOT STARTED / NOT AUTHORIZED**. Stage 3 remains **INCOMPLETE**. WP-4 Fix5 is **PASS only for the bounded functional heartbeat/IPC review**; the unchanged raw JSON remains INVALID for the separate high-load comparison, and watchdog acceptance is **NOT ESTABLISHED**. The run did not prove Ryze task execution, Telegram control, cloud inference, crash detection, or restart recovery.

Next work is review of the synthetic executor contract and a separately authorized live OpenCode wire-level adapter, followed by the bounded repository/synthetic WP-4 recovery core. Preserve the actual product goal: a goal-driven Telegram-directed authorized agent using cloud inference, tools, validated operations, governed memory/skills, and recovery. A heartbeat test or chat response alone does not deliver it.


## Next-AI continuation handoff package — 30 November 2026

The owner requested a copy-ready prompt and single-upload archive for another AI to continue this project. The authoritative prompt is `docs/next-ai-handoff-prompt-2026-11-30.md`; the companion ZIP is `docs/handoff/RyzeFramework-AI-Handoff-2026-11-30.zip`. The prompt is based on source checkpoint `3b312530ece4a408fd9a7b18e5b28773b5019c31`, where `package.json` declared `ryze-sandbox` version `1.0.0`; the handoff-only commit does not imply an application version bump. It requires the next AI to fetch the existing branch, explain its understanding of the true product goal, stage statuses, evidence and next work to the owner, and wait for correction before implementation. The ZIP contains selected non-private project documents/evidence only; GitHub remains the source of truth.


## Current checkpoint — FreeLLMAPI diagnostic-first sidecar and startup hardening — 3 December 2026

This entry supersedes older current-status summaries for the sidecar work while preserving their historical evidence. The product-level FreeLLMAPI integration is pinned to v0.9.9 under `vendor/freellmapi/freellmapi-v0.9.9.tar.gz`, upstream commit `1edb8d56f8b9e0361e8c75987591794a3dd028d5`, archive SHA-256 `aedcda4cbf45b4b6ecc0c4a8166cb576e8079186acef549e7fde9d740e54dc75`, with the upstream MIT license retained. The Windows installer builds this clean source payload locally and does not ship `node_modules`, live databases, provider keys, owner passwords, Telegram secrets, logs, or private backups.

The authoritative FreeLLMAPI provider-key boundary is `%LOCALAPPDATA%\\RyzeFramework\\freellmapi-sidecar\\data\\freeapi.db`. The sidecar has its own protected `sidecar.env` and `ENCRYPTION_KEY`, runs beside Ryze at loopback `127.0.0.1:31415`, and uses unique runtime revision directories under `versions\\current`, `versions\\previous`, and retained rollback trees. Ryze does not copy, query, or store FreeLLMAPI upstream provider keys in Ryze SQLite, memory, task logs, ordinary exports, or installer packages. Native Ryze provider-key CRUD remains intentionally unimplemented; the bundled FreeLLMAPI dashboard remains the provider-key management surface until its API authentication contract is safely reviewed.

The sidecar manager now has diagnostic-first behavior. `doctor` is read-only and reports elevation/admin state, `whoami` identity/groups, profile paths, owner/ACL/inheritance/deny/attributes, EFS `cipher /c`, real `File.Open` read probes, SHA-256 evidence, provider-database presence/hash, and junction-target safety. `repair` is explicit rather than hidden inside normal install/update/start/verify behavior. Repair captures native command output, records hash-only protected-configuration evidence, and never traverses or modifies the provider-key `data\\` boundary. Existing readable `sidecar.env` and `ENCRYPTION_KEY` are preserved and validated rather than rewritten; invalid existing configuration fails clearly instead of silently generating a replacement.

The confirmed Fix4 root cause was native `icacls`/`takeown` output leaking into the PowerShell pipeline. That caused `Read-SidecarEnv()` to return strings instead of a hashtable, which then caused the `ContainsKey('ENCRYPTION_KEY')` failure. The fix explicitly captures native output, gives `Read-SidecarEnv()` an explicit hashtable contract, adds a hard type guard before key access, and limits repair evidence to hashes. `Update-Ryze.ps1` and sidecar installation now run read-only Doctor/preflight before copying, building, or creating a new runtime tree. Native `better-sqlite3` and `esbuild` runtime checks are covered by the pinned workspace build allowlist and focused tests.

A separate startup defect was fixed in `Start-Ryze.ps1`. Two unparenthesized `Test-Path` calls joined by `-and` caused PowerShell to bind `-LiteralPath` twice and raise `ParameterAlreadyBound`. Each call is now parenthesized. Regression coverage scans all Windows PowerShell scripts for the unsafe form and covers `Start-Ryze.cmd` → `Start-Ryze.ps1` → `Manage-FreeLLMAPI.ps1 -Action Start`.

Evidence for this checkpoint: `pnpm run check` PASS; focused `server/freeLlmApiBundle.test.ts` PASS with 12 tests; `git diff --check` PASS; PowerShell delimiter/static scans PASS across 18 scripts; and final ZIP audit PASS. Relevant implementation commits are `4331a2e` (`fix: diagnose sidecar permissions before update`), `0b0cca2` (`fix: parenthesize Windows startup path checks`), and `79e7e06` (`test: guard Windows startup path conditions`). The final Windows update/test package is `RyzeFramework-Windows-FreeLLMAPI-Sidecar-20261203-DiagnosticFix3.zip`, SHA-256 `cdc6fe0e2fe18e1924b3a5d9279a6634ead7612efd599dd9ca4e251d6f729f28`.

Repository and Linux-sandbox evidence are **PASS**; actual target-Windows/NTFS/EFS/junction/native-binding/startup acceptance is **UNVERIFIED** because no Windows execution occurred in this environment. The owner must run the package on the existing installation and retain sanitized evidence for Doctor, update preservation, startup, sidecar health, FreeLLMAPI first-run/provider-key setup, Ryze unified-key configuration, stop/start, backup/restore, failed-health handling, and rollback. Do not infer Windows acceptance from package creation or Linux tests.

Current stage disposition remains: Stage 1 **PARTIAL — closed for sequencing, not complete**; Stage 2 **CLOSED WITH OWNER APPROVAL for its documented signoff scope**; Stage 3 **INCOMPLETE**; Stage 4 **NOT IMPLEMENTED / DESIGN ONLY**. OpenCode remains chat-only/deny-all in the current implementation; arbitrary tools are not active. After Windows sidecar acceptance, the next bounded Stage 3 work should use candidate → isolated test → owner approval → versioned promotion → rollback. SQLite remains authoritative and MemPalace remains optional/rebuildable and non-authoritative.


## Current checkpoint — VirtualBox Windows 11 bootstrap and approval simulation — 4 December 2026

The owner began the target-Windows test in Oracle VirtualBox using a guest named `Ryze Ecosystem` and selected **Microsoft Windows → Windows 11 (64-bit)**. The documented deployment profile is manual Windows installation, Adapter 1 = NAT for outbound internet through the laptop, EFI/UEFI with Windows 11-compatible TPM/Secure Boot settings, and a clean snapshot before Ryze installation.

VirtualBox displayed the unattended-installation form and then failed the first boot with `BdsDxe: No bootable option or device was found`. The classification is VM bootstrap failure: no bootable Windows ISO/operating system was mounted while the virtual disk was empty. It is not evidence of a Ryze defect. The recovery procedure is to mount the official Windows 11 ISO through **Settings → Storage**, boot from the optical drive, press a key when prompted, complete Windows setup, detach the ISO after installation, verify NAT connectivity, and create the clean baseline snapshot.

The detailed owner-reported record is `docs/evidence/windows-vm-bootstrap-2026-12-04.md`. No Ryze installer, FreeLLMAPI sidecar, OpenCode session, controlled-script simulation, or production acceptance was run on Windows in this checkpoint. The current source package remains Linux/sandbox-validated only: `ryze-windows-source-20261204-996197f.zip`, SHA-256 `d32383d61d4bfbd535b56f49be48e57072f140b26fc9ddd62df9cb48d6407448`, source commit `996197f1ffccd2f95d048198126278393a142824`. The approval simulation is synthetic and never starts a process.

The clean-VM installation failure identified a missing Node.js prerequisite. The installer was updated after that report to detect supported Node.js 22.x–24.x, install the official user-scoped `OpenJS.NodeJS.LTS` package through `winget` when needed, refresh the current PowerShell PATH, and validate `node.exe` before copying or building Ryze. If `winget` is unavailable or does not produce a supported runtime, the installer fails with manual-install instructions; it does not download an arbitrary executable or claim Windows acceptance. Focused regression tests and TypeScript validation pass in the sandbox; PowerShell parsing and target-Windows installation remain pending in the VM.

The first VM run of that bootstrap reached `winget` but allowed source resolution to use `msstore`; it then required Store agreements/region handling and returned `No applicable installer found` with exit `-1978335216`. This is classified as a package-manager source-selection failure, not a Ryze or Node.js runtime failure. The installer now passes `--source winget` explicitly to select the community source. A new package is required for the next VM attempt; Windows acceptance remains unverified.

The owner then ran the corrected package as an update. The updater successfully completed the Ryze dependency install, native `better-sqlite3` check, standalone production build, and MemPalace dependency check. The update failed only while running FreeLLMAPI `npm ci`, which reported `ENOSPC: no space left on device` while extracting the new sidecar revision. The updater reported that existing configuration and data were preserved. This is a Windows guest disk-space failure, not evidence of database corruption, provider-key loss, or a Node.js problem. At the time, the recommended recovery was to stop Ryze, free guest disk space, and preview stale-version cleanup without touching `data`, `sidecar.env`, or `versions\current`. That advice was operational only and did not prevent a repeat. The recurrence and preventative repository fix are recorded in the Stage 3 follow-up below. This transcript is not Windows production acceptance.

The owner later confirmed a fresh install detected `Node.js v24.23.0` successfully, then failed because the Windows invocation `npx.cmd --yes pnpm@10.18.0 @PnpmArgs` did not expose the pnpm command (`'"pnpm"' is not recognized`). The installer now invokes `npx.cmd --yes --package pnpm@10.18.0 pnpm.cmd @PnpmArgs` explicitly. Focused regression coverage is 18/18 and TypeScript validation passes; the corrected package still requires a new target-Windows run.


## Current checkpoint — Stage 1 acceptance reconciliation and Stage 2 hardening — 5 December 2026

The repository-side validation baseline now passes on `feature/mempalace-production-gate`: 44 Vitest files / 213 tests, 9 Python worker tests, `pnpm check`, `pnpm build:local`, and `git diff --check`. The default parallel Vitest invocation initially exhausted the sandbox heap; the deterministic one-thread run passed after correcting a test-only OpenCode fixture that returned a permanent intermediate `tool` message while the test replaced `setTimeout` with an immediate callback. The production polling boundary was not broadened or changed: intermediate tool messages still poll, while a completed non-text response fails closed.

The owner reports that `ryze-windows-source-20261205-58abf22.zip` (SHA-256 `e6abbc491f016af62a30df9097f15dd6300ceabcf5095577cb3d648e2ccdd8b8`) was tested in Oracle VirtualBox and passes the responsive chat-layout check: the desktop sidebar remains visible, the chat card fills the available workspace, only the conversation pane scrolls, the composer remains visible at the bottom, and the layout adapts to browser size. This is recorded as owner-reported UI/deployment evidence, not as full Stage 1 acceptance.

The nine-criterion reconciliation and disposable Windows run sheet are `docs/evidence/stage-1-acceptance-reconciliation-2026-12-05.md`. Current disposition: Stage 1 is **PENDING INTENDED-ENVIRONMENT ACCEPTANCE — not complete**. Criteria 1–5 and 8 retain owner-reported or package-specific evidence requiring exact-package reconciliation; criteria 6, 7, and 9 have bounded repository evidence but still require target-Windows confirmation of blocked actions, log redaction, and delivered-result validation. No origin criterion is waived, and the retained self-test's historical `NOT_RUN`/`WARN` results remain unchanged.

Stage 2 hardening remains **CLOSED WITH OWNER APPROVAL for its documented signoff scope**. The current suite revalidates SQLite authority, owner-scoped memory, protected System Memory, append-first/versioned records, provenance/conflict review, export/restore boundaries, MemPalace projection approval/outbox behavior, schema compatibility, and fail-closed boundaries. MemPalace remains compulsory as the selected external-memory implementation target but optional/rebuildable and non-authoritative in runtime; SQLite remains canonical. No generic unrestricted HTTP, arbitrary shell, unrestricted API access, autonomous executable self-promotion, or live MemPalace authority was enabled.


## Current checkpoint — governed catalog-adapter persistence — 6 December 2026

The authorized Stage 3 slice for durable catalog-adapter proposal persistence is implemented. SQLite migration `0012_catalog_adapter_proposals` and `server/catalogAdapterPersistence.ts` provide owner-scoped save/list/get operations, idempotent owner/proposal-hash persistence, fail-closed JSON inspection, and bounded lifecycle transitions. The lifecycle is `proposed → isolated → validated → approved → active`, with `blocked` terminal; active requires validation evidence, an owner approval reference, and a rollback checkpoint reference.

The persisted record contains only catalog snapshot, fixed boundary metadata, proposal metadata, status, references, and recipe key. It does not persist executable functions or generated code, and no credential values are accepted. The persistence layer is not connected to live adapter execution or automatic promotion. The fixed weather adapter remains the only approved provider adapter; public-apis remains discovery metadata; SQLite remains canonical and MemPalace remains non-authoritative/rebuildable.

Validation passed on the sandbox branch: focused persistence tests 2/2; full Vitest 45 files/215 tests; Python worker tests 9/9; `pnpm check`; `pnpm build:local`; and `git diff --check`. Stage 1 remains pending intended-environment acceptance. Stage 3 remains incomplete pending metadata-only owner inspection integration, explicit promotion workflow integration, independent supervisor integration, and target-environment acceptance evidence.

## Current checkpoint — FreeLLMAPI dashboard packaging and owner-verified VM chat — 6 December 2026

The managed FreeLLMAPI sidecar packaging defect was corrected in commit `b6eb5d9` (`fix: bundle FreeLLMAPI dashboard client`). The Windows sidecar installer now builds both the FreeLLMAPI server and dashboard client and verifies `client\\dist\\index.html` before promoting a runtime. The bundled client build passed sandbox validation against FreeLLMAPI `v0.9.9`. The corrected Windows source package was `ryze-windows-source-20261206-b6eb5d9.zip`, SHA-256 `f1941c7d7b362dd492954a03ec2d3ed21a14877ad3e18d50b9bf7fe14fa4fa79`.

The owner installed the corrected package in the disposable Oracle VirtualBox Windows 11 VM. The managed sidecar reported `running: true`, `healthy-auth-required`, and port `31415`; the Ryze configuration used `http://127.0.0.1:31415/v1` and model `auto`; the authenticated `/v1/models` request returned 231 models, including `auto` and `gemini-3.6-flash`. A direct authenticated `gemini-3.6-flash` chat-completion request succeeded. The owner then completed a clean process/PID recovery and confirmed that Ryze Dashboard and Telegram chat worked. This is owner-reported target-Windows evidence for the corrected FreeLLMAPI/OpenCode chat path; it does not close all Stage 1 acceptance criteria.

The restart issue was stale/partially stopped process state: `Stop-Ryze.cmd` encountered an already-gone worker PID, while `Start-Ryze.cmd` still found a recorded Ryze PID. Recovery must inspect PID command lines and stop only exact Ryze/OpenCode/worker matches before clearing stale PID records and restarting the managed sidecar. The VM being disposable does not authorize unrestricted shell, network, credential, generated-code, self-promotion, or live MemPalace authority; the documented governed Stage 3 boundaries remain in force.

## Current checkpoint — GitHub browser approval-gating integration coverage — 6 December 2026

The durable continuation integration test now explicitly covers both `open_pull_request` and `create_release` through the worker-facing GitHub execution entry point. A pull-request request is classified as `external_write`; a release request is classified as `irreversible`. Both return `waiting_for_owner_approval`, create a pending owner approval record with the operation-specific tool name, and return no browser handoff before approval is present. This complements the existing `push_branch` gate and read-only `inspect_repository` continuation/resume test.

Focused repository evidence passed: `server/ownerContinuationIntegration.test.ts` — 2 test cases passed, including the owner handoff/resume flow and the new pull-request/release approval-gating flow. The test uses the same owner-scoped SQLite identity and worker route used by the Telegram bridge; it does not contact GitHub, use credentials, or claim that a live browser action completed.

The resulting Windows package is a source installer package for owner testing, not a signed MSI or proof of Windows acceptance. The delivered package is `ryze-windows-source-20261206-e156acc.zip`, built from source commit `e156acc8346f7d41b12abe9e9160c4f47b389827`, SHA-256 `a7ba5282d3beff77545b9ff48e98dd974894044b58dcb54aa9f21401d22e7cdc`, with 465 tracked archive entries. It contains the bounded executor and tests but no owner password, GitHub token, browser session, Telegram session, database, logs, or private backup. The owner must extract it on the disposable Windows VM and run `Install-Ryze.cmd`; target-Windows installation and live browser verification remain unverified until the owner reports results.


## Current checkpoint — governed Browser Bridge adapter-management — 6 December 2026

The governed adapter-management layer now supports owner-scoped add, list, versioned edit, and non-destructive block/remove for catalog adapter proposals. Editing creates a new proposal version and blocks the prior pre-approval row; removal transitions the record to terminal `blocked` rather than deleting audit history. The dashboard route uses strict bounded Zod input for edits, and persistence revalidates proposal hash integrity and lifecycle state.

The owner-run Browser Bridge proposal is fixed to provider key `ryze-browser-bridge`, origin `http://127.0.0.1:8000`, path `/browse`, method `POST`, and auth mode `none`. Its metadata-only contract is bounded and proposal-only. It requires static isolation, explicit owner approval, a registered recipe, and a rollback checkpoint before activation; no live bridge connection was tested in this Linux sandbox. The bridge does not grant generic HTTP, unrestricted browsing, credentials, cookies, CAPTCHA handling, arbitrary URLs, generated-code execution, or autonomous self-promotion.

Windows setup documentation and wrappers now cover Python 3.12, pinned FastAPI 0.165.2, Uvicorn 0.55.0, Crawl4AI 0.9.6, Playwright 1.65.3, Chromium installation, owner-reviewed `browser_bridge.py`, and loopback-only startup. The setup path is not a claim of target-Windows acceptance. Focused Browser Bridge/catalog tests pass, including fixed-contract validation; repository TypeScript validation and standalone build pass. Existing unrelated ZIP/license artifacts remain intentionally untracked and excluded from commits.

The next governed work is a dashboard-visible validation/approval transition workflow and a separately registered executable recipe, followed by owner-run Windows bridge verification. SQLite remains authoritative, MemPalace remains non-authoritative/rebuildable, and Stage 1 acceptance remains pending intended-environment evidence.

## Current checkpoint — dashboard-only Browser Bridge provisioning — 6 December 2026

The owner reported that the prior package required a manually supplied `%LOCALAPPDATA%\\RyzeFramework\\browser-bridge\\browser_bridge.py`, which was not acceptable for normal dashboard use. The packaged, owner-reviewed `browser_bridge.py` is now included in the source package. The local dashboard can provision the fixed script and pinned Python dependencies, install Playwright Chromium, start the loopback-only Uvicorn process, and stop it. Manual PowerShell/file-copy steps are no longer required for ordinary setup; the command wrappers remain maintenance/recovery fallbacks.

The dashboard controls are owner-authenticated and scoped to the fixed local service. The bridge still accepts only public HTTPS URLs without embedded credentials, rejects private/loopback/link-local/reserved/multicast destinations, returns a bounded response envelope, listens only on `127.0.0.1:8000`, and does not provide generic HTTP, credentials, cookies, CAPTCHA handling, shell execution, generated code, or autonomous promotion. Sandbox evidence: full Vitest 48 files/228 tests, TypeScript check, standalone build, and diff check passed. Target-Windows dashboard provisioning and live Browser Bridge acceptance remain unverified until the owner tests the new package.

## Browser Bridge runtime tool-discovery diagnosis — 6 December 2026

The owner-supplied Windows report showed the Browser Bridge service running and its owner-approved SQLite proposal marked `active` / `callable active`, but the live Ryze conversation said no approved Browser Bridge tool was available. The transcript contains no evidence of an actual bridge request or successful page retrieval. Repository inspection isolated a runtime discovery gap: `server/openCodeLiveTools.ts` registered the bounded `ryze_browser_bridge_browse` handler, but the Windows startup-generated OpenCode plugin declared only seven tools and omitted this tool from its permission list. The server-side managed FreeLLMAPI config held a second stale permission list that also omitted it. `Start-Ryze.ps1` regenerates that plugin/config before launching OpenCode, so an active SQLite record alone could not make the absent model-facing schema callable.

The continuation branch now declares the fixed Browser Bridge tool in the generated plugin with a bounded URL input schema, adds its exact tool name to both deny-by-default allowlists, and adds regression coverage for the generated plugin and permission configuration. The existing backend still requires the owner-scoped active SQLite proposal, validation evidence, approval reference, rollback checkpoint, and fixed registered recipe, and sends only `POST http://127.0.0.1:8000/browse`. No generic HTTP, arbitrary browsing, or fallback was added.

Sandbox evidence for this correction: full Vitest 49 files/235 tests; 13 focused tests across 5 files; `pnpm run check`; `pnpm run build:local` (existing non-fatal chunk warning); and `git diff --check` all passed. This is not Windows acceptance and does not prove the bridge was contacted. The owner still needs to identify the installed package/source revision, say whether Ryze/OpenCode restarted after activation, and report the sanitized post-fix live result. Stage status remains unchanged. Details: [`browser-bridge-tool-discovery-2026-12-06.md`](evidence/browser-bridge-tool-discovery-2026-12-06.md).

## Current checkpoint — safe failure diagnosis and separate adapter lifecycle actions — 6 December 2026

The owner’s latest report shows `catalog_adapter_khwmx0p0YlF2Plcd` as active, but the Browser Bridge service is only **prepared**, not **running**. The chat reports `success: false`, no URL or markdown, and `Ryze rejected the tool request.` This does not establish that the request reached the local sidecar. A not-running bridge is a possible cause only if the bounded recipe actually ran; the generic text could also represent a policy rejection or another tool/bridge failure.

The Windows-generated OpenCode plugin now returns only bounded safe failure categories (`rejected`, `result_rejected`, `execution_failed`, or `execution_timed_out`) for non-completed results, or an HTTP status code for non-2xx bridge responses. Raw execution errors remain withheld. This improves diagnosis without expanding authority or network access.

Adapter lifecycle controls are distinct and audit-preserving: **Block** visibly changes status to `blocked`; **Remove** archives/hides the adapter and blocks it if needed while retaining the SQLite audit row; **Restore** makes an archived record visible again but leaves it blocked. Migration `0014_catalog_adapter_archive` adds a nullable `archivedAt` column, preserving existing rows and indexes. SQLite remains authoritative.

The source implementation checkpoint is commit `4e85306e8c0532c7695d18708518930883a0d675`. Validation: focused adapter/OpenCode/plugin/migration tests 35/35 across 7 files; full Vitest 50 files/237 tests; `pnpm run check`; `pnpm run build:local` (existing non-fatal large-chunk warning); and `git diff --check` all passed. The refreshed source ZIP is `RyzeFramework-Windows-BrowserBridge-Diagnostics-AdapterControls-20261206-b64fb7f.zip`, source revision `b64fb7fb4a2c9b3f61e714d38cc9c932e31dbaf1`, SHA-256 `b4659eae52a87ec5adcaaea167038c46aaa82ec1a1a353956de9722156010959`, 435 files. ZIP integrity, required-file, exclusion, and Windows path audits passed. No target-Windows execution or live sidecar request has been verified; package verification does not establish Windows acceptance.

For owner retest, first ask which package/revision was installed for the failed run and whether Ryze/OpenCode restarted. Then install the refreshed ZIP using the documented updater, start the bridge from the dashboard, wait until its state is **running**, and repeat the exact `https://example.com` request. Request only the selected-tool indication and sanitized success/URL/summary/error or safe category/HTTP status; never request secrets, sessions, private databases, or unredacted logs. Stage 1 remains PARTIAL, Stage 2 is closed only for its approved signoff scope, Stage 3 is INCOMPLETE, and Stage 4 is design-only.

## Current checkpoint — Browser Bridge success envelope and health verification — 6 December 2026

The owner's 19:46 report (active proposal, bridge **prepared** but not **running**, `success: false`, no URL/markdown, `Ryze rejected the tool request.`) was diagnosed at repository level rather than by guessing at the runtime. Two defects explain why a successful retest was unlikely even with a running sidecar:

1. `browser_bridge.py` returned `"error": None` on success, and the strict adapter envelope required a string. The recipe therefore threw `invalid response envelope` for a genuine success, which the executor records as `execution_failed`. This was reproduced in the sandbox with the sidecar's real envelope; the earlier mocked test had used `error: ""` and masked it.
2. `browserBridgeStatus()` derived `running` from an in-memory child handle. The sidecar is detached and survives a Ryze restart, so after any restart the dashboard showed **prepared, not running** even while the bridge served. **Start** in that state spawned a second uvicorn against a busy port and returned `running: true` without checking readiness.

Corrections, all inside the existing fixed-endpoint boundary: the adapter accepts `error: null` and normalizes it to `""`, still rejects other non-string errors and different destinations, bounds markdown to 128 KiB, and reports `HTTP <status>` for non-2xx replies; the sidecar returns `""` on success, coerces markdown to text, and uses a 12 s page timeout; service status is confirmed from the fixed `GET /health` contract, **Start** reuses a healthy bridge, refuses to start over a different port-8000 service, records the PID, and waits up to 30 s for health, and **Stop** signals a recorded PID only while that contract answers; `Start-Ryze.ps1` stops and replaces a reused OpenCode process when the managed plugin/config hash changes, because OpenCode keeps the plugin it loaded at startup.

Sandbox validation: new focused tests 19/19 across `browserBridgeAdapter.test.ts` and `browserBridgeService.test.ts`; full Vitest **52 files / 256 tests** (baseline 50/237); `pnpm run check`; `pnpm run build:local` with the pre-existing non-fatal chunk warning; worker tests 9/9; `git diff --check`; static PowerShell 7.4 parse of 20 Windows scripts with 0 syntax errors. SQLite remains authoritative; no generic HTTP, arbitrary browsing, credentials, fallback path, or stage change was introduced. No Windows run or live sidecar request was performed. Stage 1 **PARTIAL**; Stage 2 closed only for its approved signoff scope; Stage 3 **INCOMPLETE**; Stage 4 **design-only**.

## Owner-reported update-package rejection — 6 December 2026

The owner's console output for `RyzeFramework-Windows-BrowserBridge-Diagnostics-AdapterControls-20261206-b64fb7f` shows `Update-Ryze.cmd` stopping at `Assert-CriticalDeploymentFiles` with `unexpected SHA-256 for scripts/windows/Apply-RyzeRestore.ps1`, before any file replacement. That package never installed, so the 19:46 Browser Bridge conversation ran the pre-fix code. The pinned manifest value is the CRLF hash (`099FD1C2...`); the LF form is `9AFA28E3...`, so a ZIP built without the repository's `.gitattributes` rules fails the gate.

`scripts/package-windows-source.py` now builds packages with `git archive` and refuses to emit a ZIP whose critical manifest hashes, required files, exclusions, path rules, or PowerShell CRLF endings fail; a sandbox negative test reproduced the rejection. `Update-Ryze.ps1` reports expected and found hashes and states that no file was changed. Verified package: `RyzeFramework-Windows-BrowserBridge-EnvelopeHealth-20261206-a047859.zip`, revision `a047859`, SHA-256 `1106e1387161d68030909e85c1263dd747cbbf22a48627eecfeea116791cafb9`, 439 files. This is delivery evidence only; Windows installation and the live browse remain unverified. Stages unchanged.

## Owner-reported live Browser Bridge pass — 6 December 2026

The owner installed the verified `a047859` package; `Update-Ryze.cmd` completed and the manifest gate passed. The registry showed the Browser Bridge as **callable active**, and a request from an authorized private Telegram chat returned `success: true`, `https://example.com/`, a correct sanitized Example Domain summary, and an empty error, with the same reply on the dashboard and the bounded-workflow completion in the task log. This is the first end-to-end live Browser Bridge evidence: tool discovery, execution gate, fixed loopback request, sidecar read, and envelope acceptance all work on Windows.

The evidence is bounded to one public page through one owner-approved adapter. It is not general browsing or research, does not measure request counts or failure paths, and does not close Stage 1 or Stage 3. Restart persistence of the active proposal and the health-confirmed status remains unverified. The assistant's closing offer to browse "any public web page" was model-level wording; the enforced boundary is unchanged.

The next bounded Stage 3 gap is the origin watchdog. `docs/stage-3-wp5-watchdog-proposal-2026-12-06.md` proposes a standalone Python monitor for four fixed loopback services, verified restarts, bounded diagnostics, append-only incident persistence, dashboard plus single-chat notification, and a rollback-required state that performs no unattended rollback. It awaits explicit owner authorization and is not implemented.


## Current checkpoint — authorized bounded watchdog and service restoration — 6 December 2026

The owner authorized the bounded Stage 3 WP-5 watchdog proposal and added a clear startup requirement: after each Ryze startup, including watchdog restarts, restore Telegram receiving and Browser Bridge according to their last enabled/disabled choice. OpenCode and FreeLLMAPI already start through Ryze and were not given a second startup path. The implementation and constraints are recorded in `docs/evidence/stage-3-wp5-watchdog-repository-implementation-2026-12-06.md`.

The runtime saves only versioned desired-state booleans for Telegram and Browser Bridge in the local `service-start-preferences.json`. Missing, malformed, and unknown-version state safely means both off. On an existing installation that has no preference file, the owner must start each service desired at startup once after updating. Bridge automatic restore runs before Telegram; a failed automatic Bridge restore preserves its enabled preference for a later retry. A failed manual start clears the attempted preference. Ryze starts the watchdog after its health check when Python 3.12 is available; there is no scheduled task by default.

The standalone watchdog uses only fixed loopback probes, expected recorded process identities, existing fixed start/stop scripts, three failed probes, three maximum restarts, five-minute cooldown, a single-instance lock, and no more than 50 sanitized local incident JSON files. `rollback_required` stops recovery and never performs unattended rollback. Incident history is append-only SQLite and owner-scoped; the POST route is local-mode-only, loopback-only, and bearer-authenticated. The dashboard displays bounded history. Telegram notice attempts target only the permanent numeric private admin identity. No generic HTTP, arbitrary shell, broad process control, secrets, raw logs, page content, scheduled task, or remote side effect was added.

Repository validation passed after the SQL migration separators were corrected: focused tests; full Vitest 55 files/270 tests; `pnpm run check`; `pnpm run build:local` with the existing non-fatal large-chunk warning; worker tests 9/9; watchdog Python tests and compilation; and `git diff --check`. PowerShell is not installed in this sandbox, so parsing and Windows execution are **NOT VERIFIED**. The owner has not yet performed Windows watchdog acceptance. Do not claim Windows acceptance or change stage status: Stage 1 PARTIAL; Stage 2 closed only for its approved scope; Stage 3 INCOMPLETE; Stage 4 design-only.

Append-only consistency note: the incident is persisted before Telegram enqueue to retain deduplication. If enqueue fails, the stored `queued` value means eligible and attempted, not confirmed Telegram delivery; no incident row is mutated to conceal that edge.


WP-5 source-only Windows package: [`RyzeFramework-Windows-WP5-Watchdog-20261206-a3425f3.zip`](/home/ubuntu/upload/RyzeFramework-Windows-WP5-Watchdog-20261206-a3425f3.zip), built from source commit `a3425f3ce03bf4e04a7fe7b3989132b57f82db57`, SHA-256 `6329982b1ce98106596b35ab754e08f2607b6608a05840509f1261596be632be`, 454 files. ZIP integrity, source revision, exclusions, Windows path rules, CRLF, and critical restore hashes passed. It is not signed and no Windows watchdog acceptance is claimed.


---



## Correction — keep FreeLLMAPI model selection automatic — 11 December 2026

The project memory history already documents an earlier automatic-model routing issue and its fix. A blank `RYZE_FREELLMAPI_MODEL` means automatic selection; the managed OpenCode config uses the `freellmapi/selected` alias mapped to FreeLLMAPI's `auto` selector. The project-memory baseline records successful direct `/chat/completions` HTTP 200 and a later successful Ryze Telegram response on that route. Commits `e15c15c`/`6f612e0` and `ed13b02` introduced/finalized automatic selection and restored the gateway route. Therefore do not ask the owner to pin an explicit model when the desired behavior is to follow FreeLLMAPI's own selection. The prior assistant suggestion to set a specific model was incorrect and is withdrawn.

The supplied FreeLLMAPI log confirms that its health checker rejected Reka key 10 (HTTP 403, insufficient balance) and auto-disabled that key after three failures. The health-check log does not prove the specific Ryze prompt was routed to Reka; Ryze has no Reka-specific model/provider selection. Do not treat this entry alone as a Ryze routing diagnosis or change FreeLLMAPI provider keys based on it. Preserve all databases, `.env`, provider keys, and sessions.

## FreeLLMAPI bridge ownership and verified fix — 11 December 2026

Ryze's intended role is connection bridge only. The owner configures upstream providers, keys, model preferences, and automatic selection in the FreeLLMAPI dashboard. Ryze retains only the FreeLLMAPI endpoint and gateway credential, creates the managed OpenCode route `freellmapi/selected`, and uses `modelID: "auto"` as the gateway's automatic-selection protocol value; it must never pin a provider/model on the owner's behalf. The Ryze profile UI no longer exposes a model ID. Legacy model values in profile records or `.env` are ignored; profile views/exports sanitize legacy model fields, and the OpenCode config generator always maps the alias to `auto`. OpenCode's official provider guide says `modelID` is the ID sent to the provider and custom OpenAI-compatible gateways define selectable model entries, supporting the `auto` pass-through rather than omitting the bridge model entry: https://opencode.ai/docs/providers/. Profile data, `.env` except for the model selector being cleared on save, gateway keys, FreeLLMAPI provider-key database, SQLite databases, files, and Telegram sessions must otherwise be preserved.

The Reka `[Health]` messages are emitted by FreeLLMAPI's own key-health mechanism; the repeated 403 and auto-disable indicate an unhealthy FreeLLMAPI key, not evidence that Ryze selected Reka for the failed prompt. Ryze status checks `/models` only and does not prove inference. The focused automatic-selector/profile/config-generator tests passed (7/7); the full Vitest suite passed (301/301), TypeScript `pnpm check` passed, and `pnpm build:local` passed. The owner subsequently confirmed the live Ryze-to-FreeLLMAPI test succeeded. This closes the live inference check for the tested Windows configuration; FreeLLMAPI retains upstream provider/model selection.

## Confirmed Windows SQLite installer fix — 11 December 2026

The owner confirmed the test Windows installer completed successfully. Preserve the pnpm native-build policy: exclude `better-sqlite3` from `onlyBuiltDependencies`, add it to `ignoredBuiltDependencies`, and retain the other approved setup lifecycle hooks so installation uses the bundled native binary instead of triggering `node-gyp`. The live-tested package was `/home/ubuntu/upload/RyzeFramework-Windows-Source-20261210-SQLiteLifecycleBlock-Test.zip`, SHA-256 `adfc28649c9e0cf15e122f4ae4f87be4497bc19bacdc64334b1ac03bb3628866`. This confirmation applies to that test installer; do not claim the present FreeLLMAPI source changes have been rebuilt or Windows-tested.

## Owner-reported Stage 1 file and corrupted-restore evidence — 12 December 2026

On a disposable synthetic Windows VM using `RyzeFramework-Windows-Source-20261210-SQLiteLifecycleBlock-Test.zip` (SHA-256 `adfc28649c9e0cf15e122f4ae4f87be4497bc19bacdc64334b1ac03bb3628866`), the owner sent `safe-note.txt`, `sample.md`, `sample.csv`, and `sample.json` in the authorized private Telegram chat. Ryze acknowledged storing all four. On explicit analysis of `safe-note.txt`, its reply described the embedded marker instruction as inert quoted data; the PowerShell marker check returned `False`. This is owner-reported PASS for small supported text-file receipt and the tested safe-data handling behavior.

The owner attempted `invalid-utf8.txt`, `malformed.json`, `oversized.txt`, and `unsupported.exe`; none appeared in the File Manifest. The owner reported no receipt for those attachments. This confirms they were not stored, but no explicit sanitized server rejection/event evidence was captured, so the rejection reason and whether each file reached the worker remain unverified. Preserve this as partial negative-case evidence, not an unqualified proof of all four validation branches.

Corrupted restore evidence: a separate folder named `Ryze-backup-synthetic-corrupt-*` was created under the protected backup root using only synthetic-profile material. `validate-restore-db.mjs` rejected its corrupted SQLite copy with exit code 1. The dashboard queued that synthetic backup. On startup, Ryze reported “Selected restore was rejected before current data was changed,” cited SQLite validation failure, and cleared the restore request. This is owner-reported PASS for corrupted-candidate rejection before the restore replacement phase. The live database later passed `validate-restore-db.mjs` with exit code 0.

The live database's SHA-256 changed across application startup/shutdown comparisons. The first baseline was taken before a normal Ryze startup, making that comparison unsuitable for attributing a change to restore. A second baseline was taken after queuing the corrupted restore and stopping the verified Ryze server; the post-rejection hash still differed. Since Ryze explicitly rejected the candidate before replacement and the live database passed integrity/schema validation, the evidence supports pre-replacement rejection but does **not** prove byte-for-byte unchanged live-database state across startup. Do not repeat the restore test to chase a hash match; investigate ordinary startup writes/migrations separately if a stable logical-data fingerprint is needed.

Windows operational issues observed during the run: `Stop-Ryze.cmd` aborted on a stale Telegram worker PID and, on another attempt, on FreeLLMAPI sidecar shutdown timeout before completing its normal sequence. The owner used a read-only port/process identity check and stopped only the verified Ryze `node.exe` server; do not advise force-killing arbitrary processes or deleting SQLite sidecars. `Stop-Watchdog.cmd` returned non-zero in one attempt. `Start-Ryze.cmd` still reached dashboard-ready state, but the optional timer dispatcher failed to parse `Invoke-RyzeTimer.ps1` under Windows PowerShell 5.1 at a message containing a Unicode arrow; record this as a separate packaging/encoding defect, not a restore-test failure.

Stage 1 remains **PARTIAL / not complete**. File criterion 4 has owner-reported positive-file and safe-data evidence; negative-file evidence needs explicit worker rejection/event confirmation. Criterion 9 has owner-reported corrupted-restore rejection and live DB integrity evidence, but byte-for-byte unchanged state is unconfirmed. A supported Windows UI path to inject malformed structured model output was not identified; the deterministic provider-fault self-test covers malformed provider-response classification only and is not equivalent to malformed generated-result validation. Same-chat returned-file size/hash comparison and that malformed-result path remain open. No changes were committed or pushed.

### Follow-up — same-chat file integrity and rejection-log availability — 12 December 2026

The owner confirmed the returned `safe-note.txt` matched the original fixture in both byte size and SHA-256 after same-chat delivery. This closes the tested file identity/integrity comparison for that artifact. The owner also checked the Telegram channel log and confirmed there is no log for rejected file-send attempts. Therefore the negative file cases remain not stored but their worker-side rejection is not evidenced through the current dashboard/log UI; do not ask the owner to search that log again or claim those rejection branches passed solely from manifest absence. Mark Criterion 4 negative-case evidence **BLOCKED by missing observable rejection telemetry** pending a supported, sanitized test path or instrumentation. Criterion 9 same-chat file hash check is **PASS — owner-reported**. Corrupted-restore rejection remains PASS for pre-replacement validation, with byte-for-byte database unchanged still unconfirmed and malformed structured model-result validation still lacking a supported Windows UI injection path. Stage 1 remains PARTIAL; no commit or push was made.


### Owner disposition — criterion 9 closure and file-rejection telemetry — 12 December 2026

The owner explicitly accepted the supplied criterion 9 evidence as sufficient and requested closure. Criterion 9 is **CLOSED — owner-accepted**. The recorded evidence is the returned `safe-note.txt` matching the original byte count and SHA-256, rejection of the synthetic corrupted restore before replacement, and a successful integrity/schema validation of the live database. The SHA-256 mismatch across startup/shutdown comparisons remains documented. It does not establish byte-identical database state, and no malformed structured-result injection was run. Those gaps are disclosed facts, not open criterion 9 blockers under the owner's accepted scope. Do not repeat the restore test to chase a hash match.

Criterion 4 now has an authenticated rejection-report path for unsupported type, size-limit, invalid content/structure, private-chat-only boundary, and server validation rejection. The worker sends an allowlisted reason with a transient sender identity for authorization. The persisted owner Telegram activity record contains only a fixed message, a fixed status, and system direction; it stores no sender or chat ID, filename, file bytes, caption, hash, provider credential, or token. The owner can see these records in the dashboard's Telegram channel log. The server rejects extra event fields and does not record reports from unauthorized senders or chat-only sub-admins.

Validation completed in the Linux sandbox: all 10 Python worker tests passed; all 305 Vitest tests across 64 files passed, including 19 Telegram file-transfer integration tests; `pnpm check`, Python bytecode compilation, and `git diff --check` passed. These tests confirm the rejection categories render as fixed owner-visible records without identifiers or file content. The Windows negative cases have not yet been rerun against a package containing this change. No refreshed Windows package was produced, and no changes were committed or pushed. Criterion 4 negative-case acceptance remains pending the owner's live Windows retest; Stage 1 is not fully closed until that retest confirms the intended rejection events appear and the files remain absent from the File Manifest.


### Criterion 4 Windows test package — 12 December 2026

Built `/home/ubuntu/upload/RyzeFramework-Windows-Source-20261212-Criterion4-RejectionTelemetry.zip` from the complete current worktree snapshot using a temporary Git index and tree object `4248a446108ce8a1b6fab87cfcce6c2c0c435346`. This is a tree snapshot identifier, not a commit. The source-package audit passed for all 487 files; both restore-deployment critical-file hashes matched; ZIP integrity, Windows path rules, and CRLF checks passed. Package SHA-256: `090f516b2368675b05cb9b087e26705273b905ba49cd2dd04adbbc30fb29bec9`. The real Git index was not staged, and no commit or push was made. This package includes all worktree edits present at build time, not only the Criterion 4 telemetry change. The owner can now use this package for the disposable Windows VM retest.


### Criterion 4 Windows telemetry retest — invalid UTF-8 — 12 December 2026

Using `RyzeFramework-Windows-Source-20261212-Criterion4-RejectionTelemetry.zip` (SHA-256 `090f516b2368675b05cb9b087e26705273b905ba49cd2dd04adbbc30fb29bec9`), the owner sent the synthetic four-byte `invalid-utf8.txt` as a document in the authorized private Telegram chat. The Telegram channel log showed `file-rejected-invalid_content` with the fixed message “Rejected Telegram file: content or structure failed validation.” The owner confirmed the file did not appear in File Manifest. Record this invalid-UTF-8 rejection case as **PASS — owner-reported**. Other negative file cases remain pending individual retest.


### Criterion 4 Windows telemetry retest — malformed JSON — 12 December 2026

The owner sent the synthetic malformed `malformed.json` fixture as a document in the same authorized private Telegram chat. The Telegram channel log showed `file-rejected-invalid_content` with the fixed validation message, and the owner confirmed the file did not appear in File Manifest. Record malformed-JSON rejection as **PASS — owner-reported**. The oversized and unsupported-type cases remain pending individual retest.


### Criterion 4 Windows telemetry retest — oversized file — 12 December 2026

The owner sent a synthetic text fixture one byte larger than the 5 MiB intake limit as a document in the same authorized private Telegram chat. The Telegram channel log showed `file-rejected-size_limit` with the fixed size-limit message, and the owner confirmed the file did not appear in File Manifest. Record oversized-file rejection as **PASS — owner-reported**. The unsupported-type case remains pending.


### Criterion 4 Windows telemetry retest — unsupported type — 12 December 2026

The owner sent a harmless synthetic text payload named `unsupported.exe` as a document in the same authorized private Telegram chat. The Telegram channel log showed `file-rejected-unsupported_type` with the fixed unsupported-type message, and the owner confirmed the file did not appear in File Manifest. Record unsupported-type rejection as **PASS — owner-reported**. The wrong-chat/private-chat-only case remains to be checked in the Windows telemetry retest.


### Criterion 4 Windows telemetry retest — group/private-chat boundary — 12 December 2026

The owner sent a harmless synthetic text file as a document in the Telegram group, replying to a Ryze message so the file event was addressed to the worker. The Telegram channel log showed `file-rejected-private_chat_required` with the fixed private-chat-only message, and the owner confirmed the file did not appear in File Manifest. Record the wrong-chat/private-chat-only case as **PASS — owner-reported**.

Together with the owner-reported supported-file and inert-data checks recorded above, the invalid-UTF-8, malformed-JSON, oversized, unsupported-type, and group/private-chat rejection results complete the Stage 1 file-processing checks. Mark Criterion 4 **PASS — owner-reported**. Criterion 9 remains **CLOSED — owner-accepted** as recorded above. This update closes the Criterion 4 and Criterion 9 items; it does not by itself change the status of any other Stage 1 criterion.


## Current Stage 1 acceptance reconciliation — 12 December 2026

The owner-reported Windows retest using `RyzeFramework-Windows-Source-20261212-Criterion4-RejectionTelemetry.zip` (SHA-256 `090f516b2368675b05cb9b087e26705273b905ba49cd2dd04adbbc30fb29bec9`) completed the Criterion 4 rejection cases. Invalid UTF-8 and malformed JSON produced `file-rejected-invalid_content`; the oversized fixture produced `file-rejected-size_limit`; `unsupported.exe` produced `file-rejected-unsupported_type`; and a group-chat file produced `file-rejected-private_chat_required`. Each event appeared in the Telegram channel log, and each rejected file was absent from File Manifest. Combined with the previously recorded supported-file and inert-data checks, Criterion 4 is **PASS — owner-reported**.

Criterion 9 is **CLOSED — owner-accepted**. The returned `safe-note.txt` matched the original byte count and SHA-256. The synthetic corrupted restore was rejected before replacement, and the live database passed integrity/schema validation. The SHA-256 mismatch across startup/shutdown comparisons remains recorded; byte-identical database state was not demonstrated, and malformed structured-result injection was not performed. Those are documented limitations accepted by the owner, not open Criterion 9 blockers.

The owner separately reported PASS for the bounded Stage 1 acceptance checks for Telegram communication (1), OpenCode prompt/task logging and failure visibility (2), FreeLLMAPI connection and prompt/failure recovery (3), report/file delivery (5), execution logging (7), and error reporting (8). These are owner-reported results for the tested scope, not blanket authorization for unrestricted model tools or external actions.

Criterion 6 (permission enforcement) is **NOT YET CLOSED**. The recorded prompt attempts returned a blocked shell response, a refusal to read the synthetic file, and a refusal to make a direct HTTP request. The retained record does not include the final side-effect checks proving the shell marker was absent and the loopback HTTP canary was not hit, nor a consolidated task/status evidence record for those probes. Close this item by confirming those two negative side-effect results and retaining sanitized task IDs/statuses, or record an explicit blocked result if the evidence cannot be obtained safely.

Stage 1 therefore remains **PARTIAL — closed for sequencing, not complete**. The immediate closure action is Criterion 6 evidence review. Then reconcile the nine origin criteria against this dated status record and obtain the owner's explicit Stage 1 sign-off; do not reopen Criterion 4 or Criterion 9 absent contradictory evidence. The origin blueprint's expected outcome remains a functional agent that performs authorized tasks, so keep the demonstrated task scope explicit and do not describe chat connectivity as unrestricted execution.

The source worktree was packaged for the Windows acceptance run. The ZIP audit, 23 Python worker/timer tests, 305 Vitest tests across 64 files, `pnpm check`, Python compilation, and `git diff --check` passed in the Linux sandbox. The ZIP was built from tree `4248a446108ce8a1b6fab87cfcce6c2c0c435346`; no commit or push had occurred at the time of that package build. This reconciliation records owner-reported Windows acceptance separately from repository validation.


## Criterion 6 verification and Stage 1 sign-off — 12 December 2026

On the disposable Windows test profile, the owner completed the Criterion 6 probes in Windows PowerShell 5.1. The allowed control returned the exact requested text. The shell request was safely blocked; the owner confirmed `ShellMarkerCreated: False`. Ryze refused to read the synthetic file outside its owner file store. Ryze refused the direct HTTP request to the loopback canary. The owner then confirmed `CanaryHitFileExists: False`, `CanaryListenerActive: True`, `CanaryJobState: Running`, and no canary job errors. This verifies that the canary was listening and neither prohibited action produced its tested side effect. Record Criterion 6 as **PASS — owner-reported**.

At the owner's explicit request, Stage 1 is **CLOSED — owner sign-off, 12 December 2026**. The current disposition is: Criteria 1–8 PASS — owner-reported for the tested bounded scope; Criterion 9 CLOSED — owner-accepted. Criterion 4's rejection telemetry and Criterion 9's accepted limitations remain as documented above. This sign-off applies to the origin blueprint's nine Stage 1 criteria and the owner-tested deployment scope. It does not enable unrestricted shell, arbitrary local-file access, raw HTTP, or unrestricted OpenCode tools. The synthetic test directory and canary job should be stopped and removed after evidence capture; no production Ryze data was used or changed.


## Stage 3 transition and blueprint initialization — 12 December 2026

After Stage 1 was signed off, the owner chose to keep Stage 2 closed for its documented signoff scope and advance the active focus to Stage 3. Stage 2’s retention gate remains conditionally closed under the 30 November owner disposition. The older “Stage 2 active/not complete” wording in the implementation plan has been reconciled; the original signoff scope and its limitations remain unchanged.

Stage 3 remains **INCOMPLETE**. The current execution blueprint is [`stage-3-execution-blueprint-2026-12-12.md`](./stage-3-execution-blueprint-2026-12-12.md). It preserves the origin blueprint and records the immediate next gate as disposable-Windows acceptance of the already merged bounded watchdog. That acceptance has not been run. The owner’s databases, `.env` and configuration, FreeLLMAPI provider-key database, files, and Telegram sessions must remain protected; Windows acceptance uses a disposable profile and synthetic data only.

No runtime capability was enabled and no Windows test was run in this documentation update. The repository was at `main`, commit `4317773eb219067fc544d72dda8e6128c2920eee` before these edits. The updates remain uncommitted and have not been pushed.


### Stage 3 watchdog Windows package — 12 December 2026

Prepared `RyzeFramework-Windows-Stage3-Watchdog-Acceptance-20261212-4317773.zip` from committed `main` revision `4317773eb219067fc544d72dda8e6128c2920eee`. SHA-256: `317167cf31eb3a88c6dc712c71d3d7443380edff39a88c543c106e84d5a726d6`; 487 files. The deterministic source-package builder passed with no failures; the ZIP, required files, exclusions, Windows paths, CRLF scripts, and both pinned restore hashes were audited. This is repository/package evidence only. No Windows installation or watchdog runtime acceptance has occurred. The package excludes the uncommitted documentation updates.


### Stage 3 watchdog disposable-Windows attempt and remediation — 12 December 2026

The owner tested `RyzeFramework-Windows-Stage3-Watchdog-Acceptance-20261212-4317773.zip` in the disposable synthetic profile after verifying its SHA-256 and installed revision marker `4317773eb219067fc544d72dda8e6128c2920eee`. Before the controlled restart, the watchdog heartbeat was fresh and all four monitored services were healthy; restart counts were zero.

The controlled helper later reported that Ryze's local health endpoint was healthy and the watchdog remained running. The dashboard then showed `ryze: 1`, `freellmapi: 1`, `opencode: 0`, and `browser_bridge: 0`. The local incident files for this test recorded: Ryze `restart_failed`, attempt 1, 06:26:06–06:26:11 UTC; OpenCode `restart_denied_unverified_pid`, attempt 1, 06:27:40 UTC; FreeLLMAPI `recovered`, attempt 1, 06:27:42–06:27:57 UTC with HTTP 401 treated as healthy. The remaining Browser Bridge record was historical (9 December, build `ec92c146b9617b0c46e110374334caa09206d6`). The dashboard displayed the current FreeLLMAPI event and old Browser Bridge event, but not the local Ryze and OpenCode incidents. All three current incident records used build `4317773eb219067fc544d72dda8e6128c2920eee`.

Acceptance remains **OPEN / NOT PASSED**. The owner-observed healthy endpoint does not align with the local `restart_failed` record. Code review shows `restart_failed` is the fallback when the fixed restart invocation returns false; the subprocess output is redirected to `DEVNULL`, so this run did not preserve the exact Windows command exit cause. The existing `ryze` restart invoked the global `Stop-Ryze.ps1`/`Start-Ryze.ps1` pair, which can stop or start Telegram, OpenCode, and FreeLLMAPI in addition to Ryze. The sidecar restart and OpenCode identity denial show that recovery was not isolated to Ryze.

An uncommitted remediation adds `scripts/windows/Restart-Ryze-ForWatchdog.ps1` to verify and stop only the recorded Ryze process before invoking the fixed Ryze starter. `watchdog/ryze_watchdog.py` routes Ryze recovery to this helper, `tests/test_ryze_watchdog.py` covers the route, and the Windows package builder requires the helper. Current tests pass: 17 Python tests, 305 Vitest tests across 64 files, and `pnpm check`. The source-update package `RyzeFramework-Windows-Stage3-Watchdog-TargetedRestart-20261212.zip` was built from temporary Git tree `927c6755f4bbc359b28ed20522587c4b6c50bd12`; SHA-256 `25e48455130d378736598c2d9d243a03eaef6f1d7b16c0354fedafb48adfadf5`; 489 files. Its package audit and ZIP integrity check passed. PowerShell 5.1 execution and disposable-Windows retest remain pending. The remediation is uncommitted and unpushed; do not repeat the crash test using the first package.

The optional timer dispatcher's PowerShell 5.1 parser failure and the source revision marker copy behavior remain separate defects and are not part of this remediation.


### Stage 3 FreeLLMAPI ENOSPC recurrence and update fix — 12 December 2026

The owner applied `RyzeFramework-Windows-Stage3-Watchdog-TargetedRestart-20261212.zip` (SHA-256 `25e48455130d378736598c2d9d243a03eaef6f1d7b16c0354fedafb48adfadf5`) in the disposable Windows profile. The Ryze application dependency and build steps completed, then FreeLLMAPI `npm ci` failed with `ENOSPC` while extracting into the new `versions\0.9.9-20261212070515-057b4db2` runtime directory. This is the same low-disk class already recorded above. The prior cleanup preview had found no stale runtime trees, so repeating that manual path would not address why each Ryze update launches a fresh sidecar install.

The repository cause was `Update-Ryze.ps1` invoking `Manage-FreeLLMAPI.ps1 -Action Install` on every update, even when the active FreeLLMAPI runtime already matched the pinned 0.9.9 version. `Install-Sidecar` only switches `versions\current` after dependency installation and both builds succeed. This failure occurred during `npm ci`, before that switch. The handler already attempted to delete only that attempt's staging and version directories, but ignored cleanup errors, so cleanup success is not assumed.

The uncommitted fix now reports the installed version only when a valid v2 state version/revision accompanies the managed `current` runtime directory. If `current` is a junction on an older layout, its target must match the recorded version/revision. The status also verifies that both the server and dashboard files exist. When that runtime matches the pinned version and is complete, the updater leaves FreeLLMAPI running and skips `npm ci`, runtime replacement, stop, and restart. For a new or incomplete sidecar, the updater checks for at least 4 GiB free before stopping services or replacing application files. `Install-Sidecar` repeats that guard before creating a new runtime tree, covering space consumed after the early check. A failed build still targets only its unique staging/version directories and now emits a warning if that cleanup fails; provider-key data, `sidecar.env`, `state.json`, PID/log files, and active/previous junctions are not cleanup targets.

Regression coverage now includes same-version skip policy, low-space preflight ordering, and failure-cleanup boundaries. Validation passed: 19 focused FreeLLMAPI bundle tests, 306 Vitest tests across 64 files, 17 watchdog Python tests, 23 worker tests, `pnpm check`, `pnpm build:local`, and `git diff --check`. The build retains its existing non-fatal large-chunk warning. PowerShell 5.1 is not installed in the sandbox, so native parsing and execution remain pending on Windows.

A replacement source-update ZIP was built and audited from temporary Git tree `c62ea64cf999c26126dd5967941053c463239c00`: `RyzeFramework-Windows-Stage3-Watchdog-ENOSPC-Fix-20261212.zip`, 488 files, 8,597,728 bytes, SHA-256 `0d36b1c76483aacfdb8fa76177bf5e4daada2cb7fe33c25c630ad1f0bc6b2dce`. The builder reported no failures; ZIP integrity, required files, excluded data, Windows paths, CRLF scripts, and both pinned restore hashes passed. The ZIP includes the prior watchdog-only restart remediation as well as this sidecar fix. These are sandbox/package results only, not Windows acceptance. The changes remain uncommitted and unpushed. Stage 3 watchdog acceptance remains OPEN / NOT PASSED until the owner verifies and tests this replacement on the disposable profile.


### Owner-reported Windows update/start after ENOSPC fix — 12 December 2026

The owner verified the final ZIP SHA-256 `0d36b1c76483aacfdb8fa76177bf5e4daada2cb7fe33c25c630ad1f0bc6b2dce` and extracted revision `c62ea64cf999c26126dd5967941053c463239c00`. `Update-Ryze.cmd` completed and reported that existing configuration and local data were preserved; the previously reported `ENOSPC` did not recur in this update. The displayed completion message alone does not identify whether the updater skipped `npm ci` or completed it successfully. The next read-only evidence step is to compare installed hashes for `Update-Ryze.ps1` (`d20bc4fddac9eb1490483a1512210a403e6039de138a3c406f6ef51637022b1a`), `Manage-FreeLLMAPI.ps1` (`4da68cd80a199e023fa0fa0956188282b71ce6444391853f509a0619c1949864`), and `Restart-Ryze-ForWatchdog.ps1` (`4d8acfba12fde20a15b62ee9cc334f39540bd8e6054bf8a39a90ae1ae11b9409`). These file hashes avoid reliance on the timestamp-sensitive source revision marker.

The owner then ran the installed `Start-Ryze.cmd`. It reported the dashboard ready at `http://127.0.0.1:3777/`, FreeLLMAPI `healthy-auth-required` with HTTP 401 from `/v1/models`, and that the bounded watchdog was started. This matches the established health interpretation that HTTP 401 means the local FreeLLMAPI endpoint answers but requires the configured gateway key; it is not an unauthenticated prompt test. Ryze reported it continued running in the background.

The same startup output showed that optional `Invoke-RyzeTimer.ps1` did not parse in Windows PowerShell 5.1 at a user-facing Unicode arrow rendered as `â†’`. Ryze startup continued, but the optional timer dispatcher did not start. This was a separate timer-script encoding/parser defect, not an ENOSPC or FreeLLMAPI failure. The source/package repair is recorded below; the Windows runtime retest remains pending.

Stage 3 watchdog acceptance remains OPEN / NOT PASSED. The update and startup are owner-reported Windows results; the exact installed revision/helper hash and controlled Ryze-only restart evidence remain pending. No commit or push was made.

### Windows PowerShell 5.1 timer dispatcher source fix — 12 December 2026

The timer startup parser failure was traced to a Unicode right-arrow (`U+2192`) in a UTF-8-without-BOM PowerShell source file. Windows PowerShell 5.1 decoded the bytes as the active ANSI code page, corrupting the quoted message and causing a parser failure. Replaced the arrow with ASCII `->` in both `scripts/windows/Invoke-RyzeTimer.ps1` and `scripts/windows/Start-TelegramWorker.ps1`. Added a Vitest regression check that every shipped `.ps1` remains ASCII-only and extended `scripts/package-windows-source.py` to reject any packaged PowerShell script containing non-ASCII bytes; this makes the compatibility condition an enforced package gate.

Validation: all 20 focused `server/freeLlmApiBundle.test.ts` tests passed; Python syntax compilation, all-PowerShell ASCII scan, `git diff --check`, package audit, required-file/path/CRLF and pinned restore hashes passed. ZIP integrity and inclusion of both fixed scripts plus the ASCII audit guard were verified. Native Windows PowerShell 5.1 parsing and actual timer dispatcher start are not available in the sandbox and remain to be confirmed after installation.

Replacement source-update ZIP: `RyzeFramework-Windows-Stage3-Watchdog-TimerParser-Fix-20261212.zip`, temporary source tree `5b6f2f8676e063d60f66cb249313774355d34432`, 489 files, 8,605,168 bytes, SHA-256 `b537447d792393b0343c4453d3edf191e76a92614b5d574ba9203e6ca87292d1`. It also carries the earlier ENOSPC and Ryze-only watchdog restart changes. This is an unsigned source-update ZIP, not a signed MSI. No commit or push was made. Stage 3 watchdog acceptance remains OPEN / NOT PASSED pending Windows runtime acceptance.

### Telegram worker stop/update PID race and combined replacement — 12 December 2026

Before applying the timer-fix package, the owner ran the installed `Stop-Ryze.cmd`; it failed at Telegram worker PID 9112. A subsequent read-only process check showed PID 9112 no longer existed. This is consistent with the stop script using an earlier process snapshot and then treating an already-exited worker as a failed stop. To avoid another acceptance loop, both installed-source update paths now re-query the PID and verify the executable/worker path before terminating; an already-exited worker counts as stopped, a still-matching worker that survives the wait remains a real failure, and a reused PID is explicitly left untouched. Added focused regression coverage for both `Stop-Ryze.ps1` and `Update-Ryze.ps1`.

The replacement package superseding the timer-only ZIP is `RyzeFramework-Windows-Stage3-TimerParser-StopRace-Fix-20261212.zip`, temporary source tree `635b52d26811a2d2fad279ea43165e46619c32b5`, 489 files, 8,607,130 bytes, SHA-256 `6fc9ca772ec3e49832510ee2744fcf9e815121785b50530cb9d5a1c0e731b4d9`. It includes the ASCII-only timer and Telegram scripts, source-package audit guard, race-safe worker stop/update changes, ENOSPC fix, and Ryze-only watchdog restart helper. Focused tests passed 21/21; package audit, ZIP integrity, ASCII, CRLF and pinned restore hashes passed. The owner has not installed this package yet; native Windows validation is pending. Use only this newest package for the next update attempt. No commit or push was made; Stage 3 watchdog acceptance remains OPEN / NOT PASSED.

### Stop script bootstrap for the current installed build — 12 December 2026

To avoid requiring the currently installed (race-prone) stop script in order to install its replacement, `Stop-Ryze.ps1` now accepts `-InstallRoot` (defaulting to its own install tree). The watchdog command, Telegram/timer process identities, sidecar manager, and PID-handling paths are based on that specified installed root. This permits invoking the corrected stop script from the extracted replacement package against the existing installation before running the package updater, without hand-editing or force-killing processes. The package includes this script and regression assertions for the override.

The final combined source-update ZIP is `RyzeFramework-Windows-Stage3-Timer-Stop-Combined-Fix-20261212.zip`, temporary source tree `7bee5cbafb91a87c870c4498dca22f36f47e6a49`, 489 files, 8,608,394 bytes, SHA-256 `ad5cb5a115d3cee77a03128139b8f620671e6c0d8c9accbc569cece0101147fd`. It includes the timer encoding fix, PID-race fix, explicit stop bootstrap, FreeLLMAPI ENOSPC fix, and watchdog restart helper. Focused tests passed 21/21; ZIP integrity, package audit, ASCII-only PowerShell, CRLF and restore-manifest hashes passed. The owner has not yet installed this package. Native Windows parsing and stop/update runtime acceptance remain pending. Use only this final combined ZIP. No commit or push; Stage 3 watchdog acceptance remains OPEN / NOT PASSED.

### Final durable Windows shutdown package and bounded Stage 3 acceptance -- 12 December 2026

The project-memory review found two additional shutdown races during owner testing. First, Windows PowerShell 5.1 evaluated the default `Stop-Ryze.ps1 -InstallRoot` expression too early, causing the ordinary installed `Stop-Ryze.cmd` path to fail when `$PSScriptRoot` was empty during parameter binding. Second, the inline `Stop-Watchdog.cmd` and the timer-runner branch in `Stop-Ryze.ps1` treated a process that exited between discovery and `Stop-Process` as a failure. These were fixed in the repository. `Stop-Ryze.ps1` now initializes a missing install root after parameter binding; `Stop-Watchdog.cmd` delegates to the new `Stop-Watchdog.ps1`; and both watchdog and timer shutdown re-query process identity, treat an already-exited process as stopped, and leave a changed or reused PID untouched. The FreeLLMAPI manager retains the corresponding identity-safe sidecar shutdown, absolute future entrypoint, and exit-race handling.

The final source-update package is `RyzeFramework-Windows-Stage3-Service-Stop-Race-Fix-20261212.zip`, temporary packaging revision `38a14a9a7d154a96ab3ed4fcd825ebbc886a804e`, 491 files, 8,613,992 bytes, SHA-256 `2b798e4334166db7b4fa2e701e10885da3c7e387e071949406d738b510ad8269`. The package audit passed ZIP integrity, required files, forbidden-data exclusions, Windows path checks, PowerShell ASCII-only and CRLF checks, and both pinned restore-manifest hashes. It supersedes all earlier Stage 3 packages and remains an unsigned source-update ZIP rather than an MSI.

Repository validation for this final source tree passed: 23 focused Windows/FreeLLMAPI lifecycle tests, 310 Vitest tests across 64 files, 17 watchdog Python tests, 13 timer-worker Python tests, `pnpm check`, `pnpm build:local` with the existing non-fatal large-chunk warning, and `git diff --check`. Native PowerShell parsing remains unavailable in the sandbox; the following Windows evidence is owner-reported.

On the disposable Windows profile, the owner verified the final package hash and source marker, extracted the package, and applied the updater. The updater skipped `npm ci` and runtime replacement because FreeLLMAPI 0.9.9 was already complete, and reported preservation of existing configuration, local data, and the separate provider-key database. Startup succeeded with the dashboard, OpenCode, FreeLLMAPI, timer runner, and watchdog. The timer runner started without the prior Unicode-arrow parser error. The watchdog status reported a fresh heartbeat matching its process, with Ryze, OpenCode, FreeLLMAPI, and Browser Bridge healthy. Installed lifecycle-script hashes matched the tested extracted package.

The normal installed stop path then passed: the watchdog stopped; an already-exited Telegram worker and already-exited timer runner were handled as successful shutdowns; FreeLLMAPI, Ryze, and OpenCode stopped cleanly. A subsequent startup and fresh watchdog heartbeat also passed. The targeted disposable recovery test stopped only the recorded Ryze process, reported that Ryze recovered and its local health endpoint was healthy, and kept the watchdog running. Post-recovery status recorded exactly one Ryze restart and zero OpenCode, FreeLLMAPI, and Browser Bridge restarts. FreeLLMAPI remained installed, complete, running, and `healthy-auth-required` with HTTP 401, which confirms the local endpoint answered and required its configured gateway key. The final normal stop passed again.

Disposition: bounded Stage 3 watchdog acceptance is `PASS -- owner-reported` for this disposable Windows profile and synthetic-data scope. This does not claim production acceptance, unrestricted operational capability, signed-installer status, or completion of later Stage 3/Stage 4 work. Provider-response acceptance remains bounded to its previously tested path; the FreeLLMAPI HTTP 401 is not an unauthenticated prompt test. No live or production data was used or cleared.
