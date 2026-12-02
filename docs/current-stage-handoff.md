# RyzeFramework Current Stage Handoff

**Historical status date:** 28 November 2026 — MemPalace Windows replay checkpoint
**Working branch:** `feature/mempalace-production-gate`
**Base:** verified `stable-merge` baseline `e8e7660`
**Current status (30 November 2026; latest owner decisions below):** Stage 1 **PARTIAL — closed for sequencing, not complete**; Gate 1 **CLOSED WITH OWNER CONDITION**; Stage 2 **CLOSED WITH OWNER APPROVAL** for the signoff-matrix scope; the separate Stage 2 baseline reference is **FROZEN** with provenance limits. Stage 3 remains **INCOMPLETE** and runtime activation **NOT STARTED / NOT AUTHORIZED**; Stage 4 is **NOT IMPLEMENTED / DESIGN ONLY**. Fix5 run `e0628dfbce731cc1` **PASSES only the bounded synthetic heartbeat/IPC functional timing check**; its unchanged raw JSON remains `INVALID` for the separate high-load comparison, and WP-4 watchdog acceptance is **NOT ESTABLISHED**. OpenCode remains chat-only/deny-all; the owner authorized future arbitrary-tool capability work, but it is not implemented or enabled. See the latest owner decision at the end of this handoff and [`the full four-stage report`](implementation-status-report-2026-11-30.md).
**Historical checkpoint baseline (28 November):** Pushed checkpoint `1ef9d778741c5a77f5bd882c3dee5e0aaf17ddba` is present on `origin/feature/mempalace-production-gate`. It contains the reversible MemPalace adapter, durable projection outbox, pinned MCP bridge, synthetic replay harness, Windows disposable runner, and updated evidence/continuation documents. **Stage disposition:** At the owner's direction, Stage 1 is **PARTIAL — closed for sequencing, not complete**. Its nine origin criteria remain unwaived, and the retained self-test's historical results are unchanged. File Manifest early deletion remains owner-reported PASS; automatic 30-day expiry is intentionally parked for later Windows verification. Existing-file return is separately owner-reported PASS on `d35b770`. The latest summary-as-file request still resends `README.md`, and Ryze says it cannot create/write files. The owner has placed changes to the live agent skill/intent layer on hold and directed that this capability be handled as a bounded Stage 2 workstream. Backend tests are not live skill acceptance. Stage 2 is active; see [`stage-2-implementation-plan.md`](./stage-2-implementation-plan.md).

## Latest WP-4 Fix5 review — 30 November 2026

The owner supplied the sanitized result for Fix5 run `e0628dfbce731cc1`. It is preserved byte-for-byte at [`evidence/stage-3-wp4-windows-timing-results-2026-11-30-e0628dfbce731cc1.json`](./evidence/stage-3-wp4-windows-timing-results-2026-11-30-e0628dfbce731cc1.json), SHA-256 `f04efa1e3f9c62478ae7c1963ae598471c93ff17d114a9ca485da35619bab3a5`. The JSON's original overall status remains `INVALID` because its composite acceptance included a 65–85% mean CPU prerequisite; measured mean was 64.284%. The owner clarified that cloud model inference is not local and that the intended question is whether synthetic heartbeat/IPC timing works. For that functional scope, the run is **PASS**: 120/120 successful heartbeats over 3,609.998 seconds, zero missed samples or IPC failures; schedule, pipe, and combined p99 latencies were 1.7271 ms, 21.9655 ms, and 22.3307 ms; security and cleanup criteria passed. Thus the high-load comparison is **INVALID / NOT ESTABLISHED**, not a functional failure. No repeat to attain an artificial CPU band is recommended.

This does **not** establish WP-4 watchdog acceptance or change Stage 1, Gate 1, Stage 2, or baseline status. The test did not exercise Ryze, crash detection, restarts, restart-loop limits, circuit journal persistence/clearance, a Windows service/task host, or production recovery. A separate repository-only synthetic WP-4 core is the next Stage 3 work package to consider, but requires WP-4 design review and fresh exact implementation authorization. First complete the remaining Stage 2 closure review and separate baseline decision. The Fix5 run authorization covered the timing test only.

## Stage transition — preserve residual evidence and start Stage 2

Stage 1's open evidence stays visible but does not block beginning Stage 2. Do not declare Stage 1 operational or waive its original criteria. Keep the new-summary capability on hold for Stage 2 boundary design; do not modify Ryze's live skill/intent rules without review. The owner reports File Manifest early deletion PASS; verify automatic expiry separately on Windows. Cleanup covers active file bytes and metadata, not prior backups, task logs, or Telegram copies. Never include message bodies or secrets in diagnostics.

## Read first

1. [`origin-blueprint.md`](./origin-blueprint.md) — authoritative design baseline; original content is preserved, with dated status addenda appended.
2. [`blueprint-implementation.md`](./blueprint-implementation.md) — current implementation/status map.
3. [`stage-1-readiness.md`](./stage-1-readiness.md) — criterion-by-criterion evidence and remaining gates.
4. [`stage-1-task-breakdown.md`](./stage-1-task-breakdown.md) — engineering checklist.
5. [`ryze-playbook.md`](./ryze-playbook.md) — operator instructions and feature limits.
6. [`telegram-user-account-integration.md`](./telegram-user-account-integration.md) — worker/file-transfer contract.
7. [`stage-2-implementation-plan.md`](./stage-2-implementation-plan.md) — next-stage memory plan and ECC proposal assessment.
8. [`next-ai-continuation-prompt.md`](./next-ai-continuation-prompt.md) — exact clone, validation, Windows replay, and Git continuation instructions.

## Current implementation

- The local dashboard, Node/TypeScript server, SQLite persistence/migrations, local file storage, Windows install/update/backup/restore helpers, and chat-only OpenCode/FreeLLMAPI route remain in place.
- Telegram uses the owner-authorized Telethon user-account worker. The server accepts authorized private-chat instructions and restricts replies to the exact originating chat. Groups, broadcasts, proactive sends, shell execution, and general-purpose OpenCode tools remain disabled.
- Bounded Telegram file receipt and same-chat delivery are now implemented on this branch. Uploads use authenticated raw binary requests, at most 5 MiB, an explicit MIME allowlist, actual-byte validation, and server-generated storage keys. Source chat/sender/message IDs are persisted. File sends use an opaque owner-scoped file ID and an acknowledged worker command; they do not accept arbitrary paths or destinations.
- File analysis is chat-only and opt-in per request. TXT/Markdown/CSV/JSON files up to 64 KiB may be passed as untrusted document data to the configured model provider whenever the owner requests it, whether the request arrives through the dashboard or the Telegram communication bridge. OpenCode tools remain deny-all; file content is not written into the Ryze task log. The user is told that analysis sends the content to the configured provider.
- The same owner-scoped conversation/session model is used across the dashboard and Telegram bridge. Files remain governed by the separate 30-day local retention policy, with immediate deletion from the active local store through the File Manifest. Expired files become inaccessible at the cutoff; a startup and hourly sweep removes bytes and metadata. Prior backups, task logs, and copies already sent to Telegram are not erased by this file policy.
- A narrowly matched explicit request can create and queue a distinct model-produced Markdown artifact in the backend; however, the owner's current user-visible Telegram request still resends the source and Ryze claims it cannot create files. The exact request uses `make`, which the current generated-summary matcher does not recognize as a create intent; the latest-file resend matcher therefore wins. The later “can you create a new file?” question also receives a text-only refusal. Treat this as a skill/intent capability gap. Defer the natural-language summary-attachment benchmark until Ryze can recognize file creation as an allowed capability. Keep the ordinary existing-file resend path separate; owner reports that path works. The backend integration test does not establish that live skill behavior works.

## Verification and evidence

### Stage 2 Gate 2 implementation checkpoint — COMPLETE — 25 November 2026

- The owner approved the exact additive memory/identity migration and repository slice after reviewing the v1 contract.
- SQLite migration `0005_special_argent` preserves legacy memory IDs, content, tags, outcomes, timestamps, and `core`/`evolving` scope; it adds nullable classification/provenance/version fields without guessing category or type. Ambiguous rows remain searchable as `legacy_unclassified`.
- Separate owner-scoped Ryze identity/profile revisions and protected System Memory tables are implemented. Identity changes are append/versioned; System Memory has a dedicated repository boundary and is not writable through model output.
- Explicit safe-memory flows now classify owner preferences as Personal/Preference and task summaries as Experience/Episodic. Portable exports include identity, revisions, and System Memory metadata while continuing to exclude credentials, Telegram sessions, and file bytes.
- Focused preservation, identity-versioning, protected-memory, owner-isolation, and provider tests were added. The earlier 65-test result is historical; the latest repository validation recorded 74 Vitest tests across 23 files, 9 worker tests, local build, and `git diff --check`. The build retains the existing non-fatal large-chunk warning.
- Gate 2 is complete, including the provider-neutral `MemoryProvider` abstraction and SQLite fallback in commit `3876c2c`. This is not Stage 2 completion. Gate 3 synthetic owner-facing acceptance and its nine-item contract mapping are complete for the tested scope; Gate 4 is passed only for its approved synthetic evaluation; Gate 5 is passed only for the tested disposable synthetic scope. Provider-response acceptance and other Stage 2 residuals remain open.
- The attached advanced-memory proposal is recorded as a gated external-provider evaluation workstream. No Hindsight, MemPalace, ECC, automatic capture, cross-agent sharing, or live skill/intent changes were enabled.

### External memory-provider decision — MemPalace selected for implementation track — 28 November 2026

- **Gate 0 — PASS by architecture review.** SQLite remains the operational and authoritative store. Any MemPalace state must be a rebuildable projection behind the existing provider-neutral `MemoryProvider`; owner approval, provenance, restricted retrieval, rollback, export/restore, and fail-closed behavior remain Ryze responsibilities.
- **Gate 1 — PASS in sandbox.** The new `server/memoryProviderContract.test.ts` disposable in-memory harness passed three tests for owner isolation, restricted default exclusion/explicit inclusion, owner confirmation for duplicates/conflicts/restricted writes, and append-first source lineage. `pnpm run check` passed.
- **Decision.** The owner selected MemPalace as the only next implementation target and directed that comparative evaluation of Mem0, Hindsight, Graphiti, Memori, Letta, and Zep be skipped. This does not authorize installation, automatic hooks, production/private data transfer, or replacement of SQLite.
- **Next gate.** Implement a reversible MemPalace adapter using sanitized synthetic records only, with automatic capture and broad MCP/skill writes disabled. Require provider-unavailable fallback, restart, export/restore, Windows, owner-isolation, provenance, deletion/reconciliation, and resource evidence before enabling it.

### MemPalace adapter boundary — implemented, not enabled — 28 November 2026

- `server/memPalaceMemoryProvider.ts` adds an injectable, provider-neutral `MemPalaceBridge` boundary without installing MemPalace, Python, ChromaDB, or a runtime provider dependency.
- The adapter is SQLite-first: canonical store, retrieve, update, archive, delete, outcome, and reflection operations remain delegated to SQLite. Writes project only after the canonical operation succeeds; projection failures preserve SQLite state and are surfaced through diagnostic status counters.
- Derived MemPalace search is opt-in at construction and rehydrates candidates through SQLite, checking owner, category/type, version, lifecycle status, and canonical existence before returning anything. The default is canonical SQLite search, even when a bridge is supplied.
- Projection identity is deterministic (`ryze:<memory-id>:v<version>`) and preserves owner, category, type, source system, source reference, branch, sensitivity, version, and lineage metadata. No provider ID replaces a Ryze memory ID.
- The live router wiring remains unchanged and continues to use `sqliteMemoryProvider`; no environment setting enables MemPalace. Automatic capture, broad MCP/skill writes, cross-agent sharing, and production/private data transfer remain disabled.
- Adapter tests cover disabled derived search, owner-scoped/version-checked rehydration, projection identity, and fallback when the bridge is unavailable. Sandbox validation for this checkpoint: `pnpm run check` PASS; `pnpm test` PASS, 83 tests across 25 files; `git diff --check` PASS.
- This is an adapter implementation checkpoint only. It is not MemPalace compatibility, installation, target-Windows acceptance, resource validation, or Stage 2 completion. A durable outbox/replay mechanism and actual isolated bridge integration remain later gates before enabling projection in a runtime environment.

### Durable projection outbox and pinned revision — implemented, Linux assessment passed, Windows gates pending — 28 November 2026

- SQLite migration `0006_mempalace_projection_outbox` adds a durable owner-scoped queue with deterministic projection keys, sanitized drawer payloads, retry attempts, bounded error text, applied timestamps, and `pending`/`in_flight`/`applied`/`failed` states. Interrupted `in_flight` work is recoverable; replay stops after the first provider failure and leaves work retryable.
- The selected upstream revision is MemPalace tag `v3.12.0`, resolved to commit `4df7b830ff1398332d4118884520a24f1aab9cc1`. It was installed only in disposable `/tmp/ryze-mempalace-runtime-20261128/venv` with Python 3.12.3; the installed package reported MemPalace 3.12.0 and ChromaDB 1.5.9. The assessment is recorded in [`evidence/mempalace-adapter-assessment-2026-11-28.md`](./evidence/mempalace-adapter-assessment-2026-11-28.md). No Ryze dependency, live router, or private/provider data transfer was enabled.
- Focused outbox validation passed 10 tests across the adapter/outbox files, including simulated restart recovery, deduplication, deletion reconciliation, provider failure/recovery, owner/version filtering, and canonical operation while the bridge is offline.
- Synthetic Ryze-only resource measurement for 1,000 small outbox records was approximately 339.33 ms enqueue, 906.84 ms replay, about 69.3 MB RSS delta, and about 5.9 MB heap delta. The real synthetic MemPalace CLI/MCP assessment also passed: CLI init/status/search/export succeeded; read-only MCP initialize/tools/list/status/search succeeded; steady-state MCP RSS was 262,272–265,368 KB (average 263,820 KB) over 50 samples after status/search calls. CLI init observed a child peak RSS delta of about 278,944 KB and elapsed about 9.4 seconds. These are Linux synthetic measurements, not Windows capacity claims.
- Existing disposable Windows export/restore evidence remains bounded and unchanged. The remaining `stdout maxBuffer exceeded` source was recursive `/T /C` ACL protection of the backup tree; it now discards `icacls` output while retaining the exit-code check, and returned ACL diagnostics remain bounded. The current bridge/replay package is documented in the later MemPalace checkpoint section with SHA-256 `147263CBD1D449FD2C215B7FBA5F9A41B282FAB5D89CBDC40C7A7EBEB57B62DC`. Its Windows replay runner was attempted and stopped before provider startup because Python 3.12 is missing; no Windows MemPalace PASS is claimed.
- Final local validation for this checkpoint: `pnpm run check` PASS; `pnpm test` PASS, 87 tests across 26 files; focused export/restore/schema/outbox tests PASS, 9 tests; `pnpm run build:local` PASS with the existing non-fatal large-chunk warning; migration journal audit PASS with 7 entries including `0006_mempalace_projection_outbox`; `git diff --check` PASS.

### MemPalace bridge and replay checkpoint — Linux PASS; Windows prerequisite-blocked — 28 November 2026

- The real pinned MemPalace Linux MCP replay smoke test passed using synthetic data: `provider_unavailable=PASS`, `projection_replay_after_restart=PASS`, `projection_search_rehydration=PASS`, `projection_deletion=PASS`, and `overall=PASS`. The test used the bridge in `server/mempalaceMcpBridge.ts` and `scripts/mempalace-replay-smoke.ts`; it did not use private or production data.
- The source-only Windows checkpoint package containing the bridge and runner was rebuilt and verified. Current package SHA-256: `147263CBD1D449FD2C215B7FBA5F9A41B282FAB5D89CBDC40C7A7EBEB57B62DC`. Package checks passed for required bridge/runner files, restore manifest hashes, and exclusion of `.env`, databases, `node_modules`, build output, Git metadata, and private runtime artifacts.
- The real Windows run reached the disposable runner but stopped before MemPalace installation because the selected Windows profile has no installed Python runtime: `py.exe -3.12` returned `No installed Python found!`. `winget`, Chocolatey, and Scoop were also unavailable. This is a Windows prerequisite block, not a MemPalace provider failure. No Windows MCP process started and no Windows MemPalace PASS is claimed.
- Next owner/agent action: install Python 3.12.x 64-bit with the Python launcher on the disposable synthetic Windows profile, verify `py -3.12 --version`, then rerun `scripts/windows/Run-MemPalace-Replay-Test.ps1`. Keep the test isolated from the installed Ryze app, live SQLite database, private data, secrets, Telegram sessions, and backups.

### Stage 2 Gate 3 first implementation slice — 25 November 2026

- Added protected owner-authenticated procedures for memory review/create/list/read/update/archive/delete, identity/profile and revision inspection/update, System Memory review/create, and bounded retrieval context.
- Duplicate review distinguishes exact duplicates, likely conflicts, and similar records. Exact duplicates are returned rather than silently duplicated; conflicts require explicit owner confirmation; updates remain append-first and source-linked.
- Retrieval is bounded to 12 entries, returns excerpts plus provenance/version metadata, excludes restricted records unless explicitly requested, and preserves owner scoping. Personal Memory is not shared across owners.
- The dashboard Memory vault UX is implemented in `client/src/components/MemoryGovernancePanel.tsx`. The owner-facing synthetic checks and the nine memory-contract mapping are now complete for the tested scope. Origin blueprint §2.9 has ten bullet statements; preserve that distinction during final signoff rather than rewriting the origin text.

### Workspace verification — independently run in this sandbox

- `pnpm run check` — PASS.
- `pnpm test` — PASS, 74 tests across 23 files, including Gate 3 governance tests for duplicate/conflict review, restricted retrieval, bounded excerpts, and owner isolation. Earlier 65-test results remain historical.
- `pnpm run worker:test` — PASS, 9 Python worker tests.
- `pnpm run build:local` — PASS; the existing large JavaScript chunk warning remains non-fatal.
- `git diff --check` — PASS.

These results verify the backend route and file-retention implementation only; they do not close the owner-reported Telegram skill/intent gap for natural-language creation of a new summary file.

These are sandbox checks. They do not establish behavior on the target Windows installation or a live Telegram account.

### Previously prepared Windows package — stale; do not distribute as the current version

- `/home/ubuntu/RyzeFramework-Windows-Source-2026-11-25.zip` was prepared from an earlier worktree based on `786f2c435a86a01c9e7af2416ce0e5543913bc66`; its checksum accompanies it.
- It predates commit `c58bdad` and the current documentation updates, so it is not the current source package. Regenerate and re-verify the ZIP and checksum before Windows distribution.
- The older ZIP excluded Git history, `node_modules`, build output, real environment files, SQLite/user data, Telegram sessions, logs, backups, and existing archives. It required internet access for Windows dependency installation.

### Owner-reported target-Windows evidence

The owner reports that the latest package update completed, the dashboard opened, and existing memory entries remained visible and intact (**PASS, owner-reported**). The owner also reports persistence and ACL verification **PASS** from `Run operational baseline`. Its report confirms a protected backup folder, task/file creation, and `icacls` checks; its “Restore rehearsal” is explicitly a temporary copy and **does not verify integrity or perform an actual restore**. The owner later confirmed a separate disposable Windows profile for the restore-safety exercise.

### Stage 2 restore hardening and target-Windows evidence — PASS for disposable synthetic scope; broader acceptance remains open — 27 November 2026

- The reviewed restore package contains the hardened handler and read-only validator. On the disposable Windows profile, the installed SHA-256 values matched `scripts/windows/restore-deployment-manifest.json`: `Apply-RyzeRestore.ps1` = `099FD1C22CD3C79EED080091D0E9CD3C59B2AE3EEF0B0993400066A5D94949AF`; `validate-restore-db.mjs` = `9970E340C722E8A097C4B991F3578E73DBE15A2BACD4964727266FCDA90D0155`. The corrected package checksum was `78E73C5F21987010F541A4B510B2FAEDB2DD0870FC49DB79D7C839B2E2AB6120`.
- Windows dashboard reopen/persistence passed for synthetic Personal and Project memory, classification/version retention, and portable JSON export. Export evidence confirmed memory and identity metadata were present while secrets/session data were excluded.
- Valid restore passed in the disposable synthetic scope: A, B, and C were retained from the selected backup; D, created afterward, was absent; SQLite integrity and Stage 2 schema validation passed; Ryze restarted successfully.
- Corrupted-copy rejection passed before mutation: A and B were preserved and the dashboard reopened. Automatic rollback passed with the injected post-replacement failure: the handler restored and integrity-validated the prior state; after reopening, A and D were retained and SQLite integrity passed.
- Restore semantics: selecting a backup queues it for the next startup. The tested flow explicitly stopped Ryze and then ran `Start-Ryze.cmd`; no automatic application restart was tested or claimed.
- These results are target-Windows owner-reported evidence for a disposable synthetic profile. They do not validate real-user backups, production data, or completion of every Stage 2 contract item. Keep backups, databases, configuration, logs, sessions, and secrets outside Git and reports.

### Target-Windows MemPalace checkpoint follow-up — owner-reported results — 28 November 2026

- After installing the corrected candidate package, **Settings → Local Windows baseline → Run operational baseline** returned **PASS**. The earlier `stdout maxBuffer exceeded` issue is therefore resolved in the tested package.
- Windows export and restore returned **PASS for all requested checks**, and restart/provider-unavailable behavior returned **PASS** for the tested SQLite-backed operation. This confirms continued operation without the optional provider; it does not prove that a live Windows MemPalace process was running because the current Ryze routers remain SQLite-backed.
- Installed `Apply-RyzeRestore.ps1` and `validate-restore-db.mjs` hashes returned **PASS** against the deployment manifest.
- The direct schema validator was subsequently run correctly and returned **PASS** for SQLite integrity and required Ryze Stage 2 schema checks. The earlier `SQLite format 3` syntax error remains recorded as a command-invocation error, not database corruption.
- The owner reports the complete Windows package/update acceptance matrix as **PASS**: Operational Baseline, schema validator, export and restore, restart/provider-unavailable SQLite behavior, and installed restore-file hashes. Real Windows MemPalace provider restart and projection replay remain **PENDING**. No Windows MemPalace MCP/bridge process was enabled in this checkpoint, so no provider projection behavior is claimed.

### Target-Windows Stage 2 Memory Vault verification — owner-reported PASS — 27 November 2026

The owner performed the focused disposable Windows verification requested by the Stage 2 review:

1. Memory Vault opened after restart — **PASS**.
2. Personal, Experience, and protected System Memory records displayed correctly — **PASS**.
3. Identity revisions remained visible — **PASS**.
4. Exact duplicate review did not silently create a second record — **PASS**.
5. Restricted records remained excluded by default — **PASS**.
6. Conflict review required explicit confirmation — **PASS**.
7. Exported and restored records retained category, type, version, provenance, and owner scope — **PASS**.

This closes the focused target-Windows memory-behavior check for the tested disposable synthetic scope. It does not establish production-data acceptance, remove the Stage 1 residual register, or declare Stage 2 complete.

### Provider-response acceptance — owner-reported PASS — 27 November 2026

The owner sent the exact Telegram prompt `Reply with exactly: Ryze gateway path test passed`. Ryze replied `Ryze gateway path test passed` almost immediately through the Telegram → OpenCode → FreeLLMAPI route. This resolves the previously open provider-response acceptance item for the tested path. It supersedes the earlier two-minute timeout as the current provider-response result, while retaining that timeout as historical diagnostic evidence. No unbounded wait loop was added.

### Cloud Gate 3 owner-facing acceptance — synthetic dashboard PASS; contract mapping recorded — 27 November 2026

- Dashboard checks passed for Personal/Preference, Experience/Project, exact duplicate review without silent duplication, protected System Memory review/add, identity revision with visible v1/v2 history, and Experience Episodic/Semantic/Procedural records.
- Lifecycle behavior passed: a Personal/Semantic record was owner-reviewed and saved, updated to version 2, and the UI confirmed that the previous revision remained archived.
- Restricted-memory behavior passed in the owner-authenticated dashboard/API session: default contextual retrieval returned zero entries with `excludedRestricted: 1`; explicit owner-controlled `includeRestricted: true` returned exactly the restricted owner-scoped record with provenance. A contradictory same-scope/category/type candidate surfaced `Review result: conflict` and `Possible conflict`; the owner-confirmation checkbox remained unselected, so the candidate was not silently saved.
- After stopping and restarting the isolated dashboard service, then re-authenticating the original synthetic owner, all six approved classified records remained visible, the lifecycle record remained at version 2 with its prior revision retained, identity remained at revision 2 with revision history, and the protected System Memory entry remained visible. This is synthetic Cloud evidence only; it does not claim target-Windows or production-corpus retrieval quality.

### Memory and identity contract — nine acceptance items mapped — 27 November 2026

| Contract item | Evidence and status | Boundary |
|---|---|---|
| 1. Stable, inspectable, separate, owner-change-controlled identity | **PASS, synthetic dashboard + automated tests.** Identity was edited through owner confirmation; revision 2 and the retained prior revision were visible before and after service restart. | Synthetic Cloud owner only; target-Windows identity UI is covered only indirectly by the Windows export/restore evidence. |
| 2. Distinct System, Experience, and Personal categories | **PASS, synthetic dashboard + schema/provider tests.** The dashboard showed Personal, four Experience records, and a separately displayed protected System Memory entry. | Synthetic records; not production-corpus coverage. |
| 3. Five secondary types stored/retrievable | **PASS, synthetic dashboard.** Preference, Project, Episodic, Semantic, and Procedural records were visible after restart. | Synthetic records. |
| 4. Owner-approved create, update/version, archive, retrieval across restart | **PASS for the tested synthetic path.** Create/review, lifecycle update to version 2, prior revision/archive visibility, retrieval, and restart persistence all passed. | The tested lifecycle is not a claim that every deletion/restore variant is complete. |
| 5. Relevant contextual search with owner isolation and restricted handling | **PASS for tested evidence.** Automated Gate 4 owner-isolation/relevance checks passed; the owner-authenticated restricted check excluded the record by default and returned it only with explicit inclusion. | Gate 4 remains limited to its approved synthetic fixtures; no production-corpus quality claim. |
| 6. Duplicate/conflict preservation without silent overwrite | **PASS for tested paths.** Exact duplicate review returned the existing record without increasing the count; the contradictory candidate was flagged as a conflict and blocked pending explicit confirmation. | The unsaved conflict candidate was intentionally not approved; no “latest wins” behavior is claimed beyond this observed path. |
| 7. System Memory and identity protected from direct model output | **PASS, automated governance tests + owner-facing protected review path.** System Memory uses a dedicated owner-reviewed control; identity changes require owner confirmation and preserve revisions. | No live provider/model mutation test is claimed. |
| 8. Legacy SQLite rows survive migration and remain searchable until classified | **PASS, automated migration/preservation tests.** Legacy IDs/content/tags/outcomes/timestamps/scope are preserved and ambiguous rows remain `legacy_unclassified` and searchable. | Sandbox/database-fixture evidence, not a production database migration. |
| 9. Windows export/restore with secrets excluded | **PASS for the disposable synthetic Windows scope.** Portable export contained memory/identity metadata and excluded secrets/session data; valid restore, corruption rejection, rollback, integrity, schema validation, and startup passed. | Keep Gate 5 limited to this disposable scope; the later provider-response and focused Memory Vault checks are also bounded owner-reported evidence, and Stage 2 remains active. |

This table reconciles the contract evidence but does **not** declare Stage 2 complete. Gate 4 remains approved only for its exact synthetic evaluation, Gate 5 remains limited to the tested disposable Windows scope, Stage 1 remains **PARTIAL — closed for sequencing, not complete**, and PR #1 remains open/unmerged.

### Blank FreeLLMAPI model startup defect — fixed and accepted on tested disposable Windows profile

- Root cause: runtime validation still rejected a blank `RYZE_FREELLMAPI_MODEL` when the FreeLLMAPI URL was configured, despite the dashboard/helper allowing automatic model selection.
- Source fix: blank/undefined model is now valid automatic selection; explicit `auto` and named model IDs remain valid. The Stage 1 diagnostic wording and tests were updated accordingly.
- Sandbox validation: `pnpm run check`, focused selector/hardening tests (7/7), full Vitest (74/74), worker tests (9/9), local build, and `git diff --check` pass. Corrected Windows package checksum, updater, installed critical hashes, dashboard reopen, existing-data persistence, blank-model acceptance, and restart all passed. The actual FreeLLMAPI prompt did not complete within two minutes and returned: `The model did not finish within two minutes. Check FreeLLMAPI status and retry.` Record this as a provider-response timeout, not a successful LLM response.

### Gate 4 result — approved synthetic evaluation PASSED after remediation

- The exact owner-approved 8-fixture/14-query set returned TP=13, FP=0, FN=0; precision/recall/F1=1.0. Q14 chronological order, restricted default exclusion/explicit inclusion, owner isolation, no-result behavior, and temp-database cleanup passed. The exact query text and expected labels were unchanged. Do not claim broad semantic retrieval quality or production-corpus representativeness.

Post-remediation sandbox validation: `pnpm run check` **PASS**; full `pnpm test` **74 tests across 23 files PASS**; `pnpm run worker:test` **9 PASS**; `pnpm run build:local` **PASS** with the existing non-fatal large-chunk warning; `git diff --check` **PASS**.

### Telegram file path

- Receipt, source binding, command-bound download, integrity checks, and acknowledgement validation pass automated workspace tests.
- **New-summary benchmark:** **DEFERRED** pending a Ryze skill/intent capability update. In the owner's 25 November conversation, `make a short Markdown summary of README.md and send the summary as a file` returned `[README.md]` again, and Ryze said it is text-only and cannot create/write files. The current matcher lacks the `make` creation verb, so the same message satisfies the existing-file matcher; the follow-up shows a broader capability/skill gap as well. Do not count the narrow backend integration test as an acceptance pass.
- **Early deletion:** owner reports File Manifest deletion **PASS on target Windows** on 25 November; exact package revision/checksum was not restated. Automatic 30-day expiry/sweep remains separately pending target-Windows verification.
- **Receipt/send chronology:** the owner first reported no detection, log, or receipt using the `99112b4` update ZIP (**FAIL**); the owner later reported file receipt with and without accompanying text (**PASS, owner-reported; tested package/version then unknown**). The owner confirms text-only ingress and file-reading feedback **PASS**, and confirms the existing file returned as a same-chat attachment, opened, and was correct (**owner-reported PASS on `d35b770`**). The separate request to create a new Markdown summary failed: Ryze re-sent the original README and said it could not create/save files (**owner-reported FAIL for new-file creation/delivery**). Do not count that as a generated-note attachment.
- **Root cause and fix:** text-only worker payloads included `fileId: null`; Zod's optional-but-not-nullable file ID schema returned `400 INVALID_INBOUND` before application logging, task creation, or reply queueing. Commit `d35b770` omits the key only when there is no file; captioned-file requests keep their real ID. Regression tests exercise both payload forms, the API's `null` rejection, current text-only acceptance, and existing file paths. No separate bridge was added and the file-transfer implementation was not changed.

## Recommended bounded task-execution decision

The owner has reported bounded README file feedback on target Windows using `d35b770`, and a correct existing-file return/opening as an attachment. The latest conversation reconfirms that a natural-language request to create and send a new Markdown summary still resends the original and produces a text-only refusal. This is **not** just a Windows-package acceptance step: defer the benchmark until the Ryze skill/intent capability that recognizes and performs new-file creation is addressed. Then test that the generated attachment differs from the source and separately retest the existing-file resend. Owner reports File Manifest early deletion PASS; verify automatic 30-day expiry separately.

## Next actions

1. Gate 4's approved fixed evaluation is passed within the synthetic fixture scope. Preserve the query proposal, historical baseline JSON, current JSON, and report as separate audit artifacts. Any future retrieval change must preserve the approved labels unless an owner-approved new proposal supersedes them, and must rerun both evaluations and the authorization controls.
2. Treat the remaining semantic-paraphrase miss in the separate eight-query exploratory baseline as an open retrieval-quality limitation, not a failed Gate 4 fixed-set label. Do not describe lexical token-overlap as general semantic retrieval or claim performance on a representative production corpus.
3. Keep Gate 5 limited to the tested disposable synthetic scope. The corrected package, updater/OpenCode deployment checks, dashboard persistence, blank-model startup, provider-response path, and focused target-Windows Memory Vault checks passed for the documented scope. Gate 3 owner follow-ups and the Stage 2 contract mapping are complete for the tested synthetic scope; Stage 2 remains active and is not complete.
4. Continue the remaining Stage 2 development plan in [`stage-2-implementation-plan.md`](./stage-2-implementation-plan.md), while holding the uncompleted contract-hardening and automatic-expiry checks for a later cycle. Do not infer normal-profile restore safety or production-corpus retrieval quality from the disposable synthetic Windows evidence or sandbox tests.
5. Keep ECC at audit/research level for now. It cannot substitute for memory design or any Stage 1/2 acceptance gate; any later experiment needs a pinned version, target-Windows compatibility check, isolated workspace, and Ryze deny-all permission boundary.
6. Preserve the Stage 1 residual register. The summary-file skill/intent issue is held for Stage 2 design; target-Windows automatic 30-day expiry remains a separate verification item. Early File Manifest deletion and existing-file return remain owner-reported PASS.
7. Preserve the 24 November self-test unchanged and distinguish its historical `NOT_RUN`/`WARN` statuses from later owner reports and sandbox checks. Stage 1 remains PARTIAL unless its nine criteria are later completed with evidence.

Do not mark Stage 1 operational from sandbox tests or architecture statements alone. Preserve the 24 November acceptance self-test unchanged and distinguish its results from later owner reports and workspace checks. Keep credentials, API keys, worker tokens, recovery codes, Telegram session files, and backup contents out of Git and support messages.

### Automatic Windows MemPalace dependency setup — implementation checkpoint — 28 November 2026

Added `scripts/windows/Install-MemPalaceRuntime.ps1`, shared by the replay runner and the installation/update flows. Normal `Install-Ryze.cmd` and `Update-Ryze.cmd` now check `py.exe -3.12`; if unavailable, they use user-scoped `winget` for `Python.Python.3.12` when available and otherwise fail with manual-install instructions. They create `%LOCALAPPDATA%\\RyzeFramework\\mempalace-runtime\\venv` and install the exact MemPalace source commit `4df7b830ff1398332d4118884520a24f1aab9cc1` (v3.12.0). The compatibility switch `/InstallMemPalaceRuntime` remains accepted, but is no longer required.

The optional runtime is isolated and rebuildable. It does not read or modify the live SQLite database, `.env`, Telegram session, private files, or normal routers. Removing `%LOCALAPPDATA%\\RyzeFramework\\mempalace-runtime` cleans it up. This change resolves the prior missing-Python setup path but does not claim Windows MemPalace replay acceptance; the actual Windows runner must still execute successfully and produce sanitized provider-unavailable, MCP restart/replay, search rehydration, and deletion results.

The refreshed source-only package for this dependency checkpoint is `/home/ubuntu/RyzeFramework-Windows-MemPalace-Dependency-20261128.zip`, SHA-256 `9db83d36b5e48ecd0bbef1c140264257b22c092066c389979d00d96b79dfb114`. It contains 293 entries, includes the installer/update helper and replay runner, and excludes `.env*`, SQLite databases, logs, private runtime data, `node_modules`, `dist`, `.git`, and prior ZIP artifacts. This package has not yet produced Windows MemPalace replay acceptance.

The corrected automatic-dependency source-only package is `/home/ubuntu/RyzeFramework-Windows-MemPalace-AutoDependency-20261128.zip`, SHA-256 `ee28d29b4a1bf3695cb77acef768fb6f9f5e02915080ee37cabe6760565c6420`. It contains 293 entries, includes the automatic installer/update dependency flow, and passed required-file and forbidden-content checks. Windows MemPalace replay acceptance remains pending until the target Windows runner passes.

### Live SQLite check and MemPalace production gate design — 28 November 2026

A read-only checker was added at `scripts/windows/check-live-sqlite.mjs` with the PowerShell wrapper `scripts/windows/Check-Live-Sqlite.ps1`. It validates SQLite integrity, required Stage 2 tables/columns, row counts, and a stable memory-row SHA-256 fingerprint without writing to the database. The sandbox smoke test passed against a synthetic database; the actual target-Windows live database check has not been run from this Linux sandbox. On Windows, run it before and after a normal Ryze restart and compare `counts=` and `memory_sha256=`.

A sanitized disposable-copy harness was added at `scripts/sanitized-mempalace-copy.ts`. It accepts an explicit JSON array of redacted records, rejects secret-like fields/content, creates a separate disposable SQLite database, and optionally projects the sanitized records into a separately supplied disposable MemPalace palace. The harness smoke test passed with two synthetic records and `sanitized_input=PASS`, `disposable_sqlite_integrity=PASS`; no live database is opened.

The production integration design is documented in `docs/mempalace-production-integration-gate.md`. It requires pinned revision/namespace preflight, an owner-reviewed dry-run manifest, explicit record/version approval, isolated canary projection, durable outbox state, fail-closed behavior, rollback, deletion reconciliation, export/restore checks, resource limits, and a second approval before any controlled production projection. No live MemPalace projection is authorized by this checkpoint.

Owner-reported target-Windows live SQLite operational check: **PASS**. The before/after normal restart `counts=` and `memory_sha256=` values remained unchanged. This confirms read-only integrity/fingerprint persistence for the tested live database interval; it does not authorize MemPalace projection.

The sanitized-copy harness initially rejected the JSON because PowerShell 5.1 writes UTF-8 with a BOM. The parser now removes only a leading UTF-8 BOM before strict JSON parsing. A BOM-prefixed synthetic input smoke test passed with `sanitized_input=PASS` and `disposable_sqlite_integrity=PASS`.

Owner-reported target-Windows sanitized disposable-copy test: **PASS** after the PowerShell 5.1 UTF-8 BOM compatibility fix. The test used explicitly sanitized synthetic records and a disposable SQLite database; it does not establish live-database projection acceptance.

### MemPalace production-gate dry run — synthetic only — 28 November 2026

The fail-closed dry-run generator `scripts/mempalace-production-gate-dry-run.ts` was executed against two explicitly synthetic sanitized records. It reported `writes_performed=FALSE`, `live_database_opened=FALSE`, `provider_contacted=FALSE`, `owner_approval_required=TRUE`, and `record_count=2`. The exact owner-review manifest is [`evidence/mempalace-production-dry-run-manifest-2026-11-28.json`](./evidence/mempalace-production-dry-run-manifest-2026-11-28.json), with generated manifest SHA-256 `7bbf637a41614f943ea8d1d9b1284b1429ccce3d335eaa5930e94d068f710893`. It covers only `fixture-1` and `fixture-2`, both owner `991122`, version `1`, namespace `ryze-dry-run-sanitized`, branch `sanitized-test`, and two `upsert_projection` operations. No canary write is authorized until the owner approves these exact values.

### Approved disposable MemPalace canary — 28 November 2026

The owner approved the exact dry-run manifest (`7bbf637a41614f943ea8d1d9b1284b1429ccce3d335eaa5930e94d068f710893`) for two synthetic records: `fixture-1` and `fixture-2`, owner `991122`, version `1`, namespace `ryze-dry-run-sanitized`, branch `sanitized-test`. A fresh disposable palace and disposable SQLite copy were created; the canary reported `sanitized_input=PASS`, `disposable_sqlite_integrity=PASS`, and `mempalace_projection=PASS`. The canary directory was removed after the run. No live database, live router, production namespace, or private record was used. This is a disposable canary pass only; production projection remains gated.

### Approved disposable MemPalace canary restart/rehydration — 28 November 2026

Within a fresh disposable palace and the same exact two-record synthetic scope, two upserts completed, the MemPalace MCP process was closed, and a new bridge process was started against the same palace. Both records were found through owner-scoped searches (`owner-991122`) in their expected rooms. Drawer identity, content, owner, category, memory type, version, branch, and sanitized source reference rehydrated correctly. Evidence: `initial_upserts=2`, `mcp_restart=PASS`, `owner_scoped_search=PASS`, `metadata_rehydration=PASS`, `records_verified=2`. The temporary palace was removed afterward. No deletion operation, live database, or production namespace was used.

### Disposable provider-unavailable recovery — 28 November 2026

Using a fresh disposable SQLite database and palace with the exact two approved synthetic projection records, the durable outbox queued both records successfully. A deliberately unavailable MCP command caused one claimed item to become `failed` and left the second item `pending`; SQLite outbox retention remained intact. After starting the pinned MemPalace MCP process, the outbox replay applied both records, and owner-scoped searches recovered both records with the expected metadata. Evidence: `sqlite_outbox_queued=PASS`, `provider_unavailable=PASS`, `sqlite_authoritative_outbox_retention=PASS`, `provider_restart=PASS`, `outbox_replay=PASS`, `recovered_owner_scoped_search=PASS`, `recovered_records=2`. The disposable database and palace were deleted afterward. No live database or production namespace was used.

### Approved disposable deletion reconciliation — 28 November 2026

After explicit owner approval for deletion testing, a fresh disposable palace received the two approved synthetic projections. The `fixture-1` deletion was durably queued in the SQLite outbox, the provider was restarted, and the deletion replay applied successfully. `fixture-1` was absent from its owner-scoped search afterward, while unrelated `fixture-2` remained searchable with owner `991122` and its expected metadata. Evidence: `initial_projection=PASS`, `deletion_queued=PASS`, `provider_restart=PASS`, `deletion_replay=PASS`, `deleted_record_absent=PASS`, `unrelated_record_retained=PASS`, `deletion_reconciliation=PASS`. The disposable database and palace were deleted afterward. No live database or production namespace was used.

### Final MemPalace production-gate checkpoint — 28 November 2026

The approved synthetic MemPalace gate sequence is complete for disposable scope: dry-run manifest, two-record canary projection, MCP restart/metadata rehydration, provider-unavailable SQLite outbox retention and replay, and explicit deletion reconciliation all passed. The exact synthetic manifest SHA-256 is `7bbf637a41614f943ea8d1d9b1284b1429ccce3d335eaa5930e94d068f710893`; provider commit is `4df7b830ff1398332d4118884520a24f1aab9cc1`; records are `fixture-1` and `fixture-2`, owner metadata `991122`, branch `sanitized-test`, namespace `ryze-dry-run-sanitized`.

Target-Windows MemPalace replay is recorded as PASS only for the disposable synthetic scope previously executed by the owner: provider-unavailable behavior, restart/replay, search rehydration, and deletion. Linux synthetic and repository validation also pass. This does not establish live Windows production behavior, production-corpus quality, or authorization to project live data.

The branch head after the final evidence commit is `18260e47f4dc097fbb387c98837f5695ebcbe5b3` before this documentation update. The current documentation update must be treated as the new continuation head after push. `docs/next-ai-continuation-prompt.md` is the copy-paste handoff for the next AI and supersedes any older section that says the disposable Windows replay is still pending.

**Gate disposition:** Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Stage 2 remains **active and not complete**. MemPalace live/production projection remains **NOT APPROVED and NOT PERFORMED**. Any controlled production projection requires a new exact dry-run manifest and a second explicit owner approval covering the fixed records, versions, namespace, provider revision, batch, and lease.

### Branch naming reconciliation — 28 November 2026

The former `feature/telegram-file-transfer` branch name described an earlier workstream and has been replaced by `feature/mempalace-production-gate`, which matches the current MemPalace hardening and production-gate work. The new branch was pushed and the obsolete remote branch was deleted. `main` was not changed.

### Current evidence reconciliation — 28 November 2026

This addendum is the current status after the handoff sections above. Earlier entries that describe the Windows replay, synthetic canary, or provider checks as pending are retained as historical records and are superseded only where this dated addendum explicitly records newer evidence.

- **Current branch and commits:** `feature/mempalace-production-gate` is clean and pushed through commit `67ef65d4d1d7c0e3a3f25f5886835f7948743ccd`. Commit `a4de33d` added the second redacted synthetic dry-run manifest and its approval record; commit `67ef65d` recorded the disposable canary result.
- **Current dry-run manifest:** [`evidence/mempalace-production-dry-run-manifest-2026-11-28-r2.json`](./evidence/mempalace-production-dry-run-manifest-2026-11-28-r2.json) has SHA-256 `411bae7649f1cc1508373dd099c64a9f84689565b6b43b5d262dce29a90d6c56`, provider commit `4df7b830ff1398332d4118884520a24f1aab9cc1`, namespace `ryze-dry-run-sanitized-r2`, branch `sanitized-test-r2`, and exactly two synthetic operations for `fixture-3` and `fixture-4`, both owner metadata `991122`, version `1`.
- **Disposable canary:** [`evidence/mempalace-disposable-canary-result-2026-11-28-r2.json`](./evidence/mempalace-disposable-canary-result-2026-11-28-r2.json) records two initial upserts, MCP restart, owner-scoped search, and metadata rehydration as **PASS**. The disposable provider namespace was discarded. Deletion reconciliation was **NOT RUN** for this r2 canary; the earlier fixture-1/fixture-2 deletion result remains separately scoped to its original manifest and approval.
- **Safety boundary:** The r2 canary used only explicitly synthetic records. No live database, live router, private data, secrets, backups, Telegram sessions, `.env` files, or production namespace were opened or touched. SQLite remains authoritative and live Ryze routers remain SQLite-only. MemPalace remains an optional rebuildable projection.
- **Validation:** The repository checks after dependency installation passed: `pnpm run check`; `pnpm test -- --run` with 26 files and 87 tests; `pnpm run build:local` with the existing non-fatal chunk-size warning; and `git diff --check`.
- **Stage disposition:** Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Stage 2 remains **active and not complete**. The nine-item contract evidence and MemPalace disposable gates are bounded synthetic or owner-reported evidence; they do not establish production-corpus retrieval quality, normal-profile production projection safety, or Stage 2 completion.
- **Next gate:** Continue Stage 2 contract hardening, target-Windows disposable expiry verification, optional-provider health/status and fail-closed approval checks, and the separately bounded new-summary capability design. Do not authorize live projection from this evidence. Any future controlled production projection requires a new production-specific manifest and a second explicit owner approval covering the fixed record/version allowlist, namespace, provider revision, batch limit, resource envelope, lease, rollback/discard procedure, and approval expiry.

### Stage 2 contract-hardening evidence — synthetic/provider-isolated — 28 November 2026

Added a focused adapter test for derived-search rehydration. Against a synthetic canonical provider and injected bridge, current owner-scoped records are retained while owner-mismatched, stale-version, and archived canonical records are rejected. This closes an evidence gap for lifecycle/version filtering without changing the live router boundary. Focused validation passed 11 tests across `server/memPalaceMemoryProvider.test.ts` and `server/mempalaceProjectionOutbox.test.ts`; the detailed record is [`evidence/stage-2-contract-hardening-2026-11-28.json`](./evidence/stage-2-contract-hardening-2026-11-28.json).

The evidence is provider-isolated and synthetic only. SQLite remains authoritative, live routers remain SQLite-only, and no live database, private/provider data, automatic capture, or production projection was used. Optional-provider health/status, approval-manifest enforcement, and target-Windows automatic-expiry verification remain open bounded work; Stage 1 remains **PARTIAL** and Stage 2 remains **active and not complete**.

### Stage 2 health/status and fail-closed approval safeguards — synthetic/provider-isolated — 28 November 2026

Added a read-only projection health contract reporting provider revision, namespace, canonical SQLite availability, outbox pending/in-flight/applied/failed counts, last successful replay, and bounded adapter diagnostics. Added executable exact-manifest approval validation that fails closed when approval is absent or expired, the manifest hash or fixed projection parameters change, or the default policy encounters restricted/System Memory operations. These safeguards are intentionally not wired into live routers or any production projection job.

Focused validation passed 15 tests across the adapter, outbox, and approval tests; the complete suite passed 27 files and 92 tests; `pnpm run check`, `pnpm run build:local`, and `git diff --check` passed. Detailed evidence is [`evidence/stage-2-health-approval-2026-11-28.json`](./evidence/stage-2-health-approval-2026-11-28.json). Target-Windows automatic-expiry verification remains open. SQLite remains authoritative, Stage 1 remains **PARTIAL**, and Stage 2 remains **active and not complete**.

### Stage 2 remaining sandbox hardening — 28 November 2026

Manifest approval validation now also requires valid SHA-256 tags/content hashes, an allowed provenance class, and unique memory-version operations. Synthetic retention coverage now proves expiry cleanup is idempotent and preserves a non-expired file. The bounded generated-summary capability design is recorded in [`stage-2-generated-summary-capability-design.md`](./stage-2-generated-summary-capability-design.md); it does not change live skill/intent behavior or enable arbitrary file writes. Evidence is [`evidence/stage-2-remaining-hardening-2026-11-28.json`](./evidence/stage-2-remaining-hardening-2026-11-28.json).

Focused validation passed 20 tests; the complete suite passed 27 files and 94 tests; `pnpm run check`, `pnpm run build:local`, and `git diff --check` passed. Sandbox expiry behavior is **PASS**, but target-Windows automatic 30-day expiry remains **PENDING** and cannot be claimed from this Linux sandbox. Live or production MemPalace projection remains unauthorized; Stage 1 remains **PARTIAL** and Stage 2 remains **active and not complete**.

### Stage 2 bounded generated-summary provenance — synthetic/provider-isolated — 28 November 2026

The server-side generated-summary path now creates a distinct Markdown artifact only from an owner-authorized, retention-valid source file already available through the bounded file pathway. The generated artifact is bound to the source file ID and SHA-256 content hash and records generator label `opencode-summary-v1`; the existing owner/task metadata and exact originating private-chat delivery boundary remain in force. SQLite migration `0007_generated_artifact_provenance` adds `sourceFileId`, `sourceContentHash`, and `generatorLabel`, with an idempotent legacy compatibility repair. The generated output is required to be non-empty, UTF-8, NUL-free, Markdown, and no larger than 64 KiB. No arbitrary destination, shell execution, broad file-writing capability, automatic capture, or live skill/intent change was enabled.

Focused validation passed 13 tests across the generated-summary, schema-compatibility, and retention tests. The generated-summary integration test verifies the exact synthetic source SHA-256, distinct artifact ID, generator label, bounded Markdown output, and same-chat delivery. The disposable schema test verifies all three new columns and idempotent compatibility repair. The complete Vitest suite passed 27 files and 95 tests; `pnpm run check`, `pnpm run build:local` (with the existing non-fatal chunk-size warning), and `git diff --check` passed. Detailed evidence is [`evidence/stage-2-generated-summary-provenance-2026-11-28.json`](./evidence/stage-2-generated-summary-provenance-2026-11-28.json).

This is backend contract-hardening evidence only. The owner-facing natural-language benchmark remains pending separate review and acceptance; the prior owner-reported failure is not retroactively changed. SQLite remains authoritative, live routers remain SQLite-only, MemPalace remains an optional rebuildable projection, target-Windows automatic 30-day expiry remains pending, and live or production MemPalace projection remains unauthorized. Stage 1 remains **PARTIAL — closed for sequencing, not complete** and Stage 2 remains **active and not complete**.

### Stage 2 optional MemPalace runtime wiring — fail-closed and disabled by default — 28 November 2026

The live router provider selection now goes through an explicit runtime selector. `RYZE_MEMPALACE_MODE` defaults to `disabled`; in that mode memory procedures remain SQLite-backed and MemPalace is not started. An explicit `projection-only` mode requires the pinned provider revision, fixed namespace and branch, MCP command/arguments, exact dry-run manifest, and unexpired owner approval. Startup falls back to SQLite and reports a bounded configuration error if any requirement fails.

When explicitly configured and approved, the optional provider still writes canonical data to SQLite first and uses the durable SQLite outbox for projection. Only the approved memory ID/version pairs may be projected. System Memory, restricted, archived, and superseded records are excluded; derived search is rehydrated through SQLite and filtered by the same allowlist. The protected `memoryProviderHealth` procedure exposes mode, provider status, namespace, canonical SQLite availability, and outbox health. Setting `RYZE_MEMPALACE_MODE=disabled` is the rollback switch.

Focused validation passed 21 tests; the complete suite passed 28 files and 97 tests; `pnpm run check`, `pnpm run build:local` (with the existing non-fatal chunk-size warning), and `git diff --check` passed. Detailed evidence is [`evidence/stage-2-optional-mempalace-runtime-wiring-2026-11-28.json`](./evidence/stage-2-optional-mempalace-runtime-wiring-2026-11-28.json).

This is safe runtime wiring, not live activation. No target-Windows check, production manifest, live/private data projection, production namespace activation, or MemPalace authority change was performed. Stage 1 remains **PARTIAL**, Stage 2 remains **active and not complete**, SQLite remains authoritative, and any real projection still requires the target-Windows evidence, exact production manifest, and fresh explicit approval.


### Target-Windows bounded production projection — owner-reported PASS — 28 November 2026

The owner executed the corrected manifest-driven one-shot projector on target Windows using the exact approved production manifest [`evidence/mempalace-production-dry-run-manifest-2026-11-28-production-r1.json`](./evidence/mempalace-production-dry-run-manifest-2026-11-28-production-r1.json), manifest SHA-256 `fd758180453aa0d8eef073d44cbc5ec8e28e81a6e0be18e51e8f22fe49527272`, provider revision `4df7b830ff1398332d4118884520a24f1aab9cc1`, namespace `ryze-production-main`, and branch `main`. The projector reported `status=completed`, `operationCount=8`, `validated=8`, `attempted=8`, `applied=8`, `failed=0`; durable outbox health reported `pending=0`, `inFlight=0`, `applied=8`, and `failed=0`.

Owner-reported MemPalace status showed exactly 8 drawers under `owner_1`: 7 in `personal-preference` and 1 in `experience-preference`. The post-projection read-only SQLite check returned `integrity=PASS`, counts `users=1`, `memories=20`, `identities=1`, `identityRevisions=2`, `systemMemory=1`, `memory_rows=20`, and the unchanged memory SHA-256 `2d12d09fa65578df6e7178bdc209496ecb333de5dc0a913e9f3d45548af49257`; `read_only=PASS`. The owner then confirmed the dashboard and Memory Vault remained available after restart. Projection mode was rolled back to `disabled`, with derived search remaining disabled. Detailed evidence is [`evidence/mempalace-production-projection-result-2026-11-28.json`](./evidence/mempalace-production-projection-result-2026-11-28.json).

This closes the exact eight-record bounded projection gate for the tested target-Windows installation. The final post-rollback read-only SQLite check also passed with `RYZE_MEMPALACE_MODE=disabled`: integrity PASS, unchanged counts, `memory_rows=20`, unchanged memory SHA-256 `2d12d09fa65578df6e7178bdc209496ecb333de5dc0a913e9f3d45548af49257`, and `read_only=PASS`. It does not make MemPalace authoritative, enable automatic capture, authorize broader projection, enable derived search, project System Memory or restricted records, complete Stage 1, or declare Stage 2 complete. The dashboard/Memory Vault restart result remains owner-reported.


### Stage 3A controlled production projection-only pilot — prepared, target activation pending — 28 November 2026

The owner directed progression to Stage 3A. The controlled pilot runbook is [`stage-3a-controlled-projection-pilot-2026-11-28.md`](./stage-3a-controlled-projection-pilot-2026-11-28.md). It fixes the exact eight-record production manifest, provider revision `4df7b830ff1398332d4118884520a24f1aab9cc1`, namespace `ryze-production-main`, branch `main`, and manifest SHA-256 `fd758180453aa0d8eef073d44cbc5ec8e28e81a6e0be18e51e8f22fe49527272`. Activation is approval-lease-bounded, uses `RYZE_MEMPALACE_MODE=projection-only`, keeps `RYZE_MEMPALACE_SEARCH_DERIVED=false`, and retains SQLite as the sole authority.

The runbook defines target-Windows health verification, dashboard/Memory Vault checks, one restart/recovery check, provider-unavailable behavior, outbox reconciliation, resource/allowlist boundaries, and rollback through `RYZE_MEMPALACE_MODE=disabled`. The current sandbox has prepared and documented the pilot only; it has not activated the target-Windows runtime and does not claim Stage 3A PASS until the owner reports the prescribed health, restart, and rollback evidence. Stage 1 remains **PARTIAL — closed for sequencing, not complete** and Stage 2 remains **active and not complete**. Stage 3A does not authorize automatic capture, broad synchronization, derived search, System Memory/restricted projection, or expansion beyond the exact eight-record manifest.

### Stage 3A controlled production projection-only pilot — PASS, owner-reported — 28 November 2026

The owner reports that the prescribed target-Windows Stage 3A test and verification process passed. Stage 3A is therefore recorded as **PASS, owner-reported** for the exact eight-record projection-only pilot. The accepted boundary remains: SQLite is authoritative; MemPalace is an optional rebuildable projection; derived search remains disabled; the provider revision, namespace, branch, manifest hash, and allowlist remain fixed; automatic capture, broad synchronization, System Memory projection, restricted-memory projection, and cross-agent sharing remain disabled. The documented rollback remains `RYZE_MEMPALACE_MODE=disabled`.

This closes the bounded Stage 3A pilot only. It does not declare Option C/full operational integration, does not authorize a new manifest or future records, does not complete Stage 2, and does not change Stage 1 from **PARTIAL — closed for sequencing, not complete**. The runbook and acceptance boundary are recorded in [`stage-3a-controlled-projection-pilot-2026-11-28.md`](./stage-3a-controlled-projection-pilot-2026-11-28.md). Any MemPalace Phase 4 expansion requires a separate reviewed operating policy and explicit approval.

### MemPalace Phase 4 ongoing-operation hardening — repository implemented under Stage 2 — 29 November 2026

The formal plan is [`mempalace-phase-4-ongoing-operation-plan-2026-11-29.md`](./mempalace-phase-4-ongoing-operation-plan-2026-11-29.md). Implemented controls now enforce the projection approval lease while the process remains running, stop projection/replay/derived search safely after lease expiry, cap replay work at 100 items per invocation, and expose bounded lease, manifest, approved-operation, replay-limit, and reconciliation metadata through provider health. SQLite remains authoritative; derived search, automatic capture, broad synchronization, System Memory projection, restricted-memory projection, and cross-agent sharing remain disabled.

Validation passed: focused MemPalace tests 20/20, full Vitest 29 files/102 tests, TypeScript check, local production build, and `git diff --check`. Evidence is [`evidence/mempalace-phase-4-hardening-2026-11-29.json`](./evidence/mempalace-phase-4-hardening-2026-11-29.json). This is repository implementation evidence; target-Windows lease-expiry/reconciliation evidence remains a separate operator check. The workstream remains under Stage 2 and does not mean the origin blueprint's Stage 3 has started or completed.


### MemPalace Phase 4 target-Windows verification — PASS, owner-reported — 29 November 2026

The owner completed the sequential target-Windows Phase 4 operating procedure for the exact eight-operation manifest. Sanitized evidence is recorded in [`evidence/mempalace-phase-4-target-windows-2026-11-29.json`](./evidence/mempalace-phase-4-target-windows-2026-11-29.json). Pre-expiry health reported `mode=projection-only`, `enabled=true`, `searchable=false`, `leaseActive=true`, the pinned provider revision/namespace/manifest, `approvedOperationCount=8`, `maxReplayItems=1`, `canonicalSqliteAvailable=true`, healthy reconciliation, and zero failed outbox work. After lease expiry without restarting Ryze, health reported `enabled=false`, `searchable=false`, `leaseActive=false`, `canonicalSqliteAvailable=true`, healthy reconciliation, `pending=0`, `inFlight=0`, `applied=8`, and `failed=0`.

The dashboard, Memory Vault, and SQLite-backed operation remained available after expiry. The target-Windows read-only SQLite checks remained `integrity=PASS`, `read_only=PASS`, with unchanged counts (`users=1`, `memories=20`, `identities=1`, `identityRevisions=2`, `systemMemory=1`), `memory_rows=20`, and memory SHA-256 `2d12d09fa65578df6e7178bdc209496ecb333de5dc0a913e9f3d45548af49257`. A fresh exact approval restart test passed. Rollback to `RYZE_MEMPALACE_MODE=disabled`, temporary approval removal, and the final SQLite check all passed.

Classification: **MemPalace Phase 4 ongoing-operation hardening PASS, owner-reported**. This is not unrestricted/full MemPalace activation. SQLite remains authoritative; the accepted operating boundary remains projection-only, exact allowlist, expiring approval, derived search disabled, automatic capture disabled, broad synchronization disabled, and System Memory/restricted/cross-agent projection disabled. Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Stage 2 remains **active and not complete**. The origin blueprint's Stage 3 remains an unstarted architectural stage.

### Stage 2 completion roadmap after Phase 4 — 29 November 2026

"Full activation" is not a permitted state in the current Stage 2 design. A bounded ongoing projection-only window is technically possible with a new explicit approval for the unchanged exact manifest, but permanent or unrestricted provider authority is not implemented and must not be enabled. Any future activation must retain SQLite authority, a rebuildable projection, an expiring lease, exact manifest/version filtering, bounded replay, rollback to `disabled`, and derived search disabled unless a separate retrieval gate is approved.

Remaining Stage 2 closure work is:

1. Preserve and review the nine-item memory/identity contract against all ten origin-blueprint §2.9 statements, without silently collapsing the distinction.
2. Complete the owner-facing natural-language generated-summary capability benchmark, including distinct generated output, source binding, same-chat delivery, retention, and rollback; do not broaden file-writing or skill permissions.
3. Decide whether to open a separate derived-search acceptance gate; until then, canonical SQLite retrieval remains the operational path.
4. Define and review the policy for any bounded ongoing projection window, including renewal, monitoring, outbox reconciliation, resource envelope, and emergency rollback. A new approval is required; the exhausted pilot approval cannot be reused.
5. Retain the target-Windows automatic 30-day file-expiry check and other Stage 1 residuals in their existing partial-close register.
6. Produce a final Stage 2 signoff matrix distinguishing repository tests, synthetic dashboard evidence, disposable Windows evidence, and owner-reported operational evidence. Do not declare Stage 2 complete until each open boundary has explicit acceptance or an owner-approved deferral.

Only after those items are closed or explicitly deferred should the project prepare the origin blueprint Stage 3 plan for autonomous skills and self-recovery. Stage 3 must not be inferred from the project-specific Stage 3A MemPalace pilot label.

### Stage 2 local closure pass — 29 November 2026

The sandbox-closable portion of the remaining Stage 2 work was completed and recorded. Origin blueprint §2.9's ten criteria are explicitly reconciled to the nine-item contract in [`evidence/stage-2-contract-reconciliation-2026-11-29.md`](./evidence/stage-2-contract-reconciliation-2026-11-29.md); export and restoration are intentionally combined under contract item 9. The bounded generated-summary backend/provenance path remains covered by repository tests, while the owner-facing natural-language benchmark remains open because prior target behavior resent the source/refused creation. The separate derived-search gate is defined but not approved or enabled. The bounded ongoing-projection policy is documented in [`mempalace-bounded-ongoing-operation-policy-2026-11-29.md`](./mempalace-bounded-ongoing-operation-policy-2026-11-29.md), and the final evidence classification is in [`stage-2-signoff-matrix-2026-11-29.md`](./stage-2-signoff-matrix-2026-11-29.md).

Local closure classification: contract reconciliation **PASS**; generated-summary backend/provenance **PASS locally, owner-facing benchmark OPEN**; derived-search gate **defined, not enabled**; bounded projection policy **defined, activation not authorized**; Stage 1 automatic 30-day expiry **external OPEN**; signoff matrix **PASS locally, Stage 2 remains active/not complete**. No local result substitutes for target-Windows or owner-facing evidence.

### Stage 2 bounded generated-summary intent and retention-test preparation — 29 November 2026

The bounded generated-summary implementation now recognizes the exact owner-facing form `Make a short Markdown summary of README.md and send the summary as a file.` in addition to the previously supported create/generate wording. When the file ID is omitted, source resolution is restricted to the latest eligible inbound Telegram upload from the same authorized private chat; generated artifacts are excluded from that implicit lookup and Telegram message ID provides a deterministic tie-breaker. The output remains a distinct, non-empty Markdown artifact capped at 64 KiB, with source file ID, source SHA-256, and generator label provenance. Arbitrary paths, shell execution, unrestricted file types, broadcasts, cross-chat delivery, and automatic capture remain disabled.

The production file-retention policy remains 30 days. A bounded `RYZE_FILE_RETENTION_DAYS` override accepts only 1–30 days and is intended for the disposable Windows test at `1`; it must be removed or restored to `30` afterward. These changes are local implementation evidence only until the new Windows package is installed and the owner reports the retention and exact Telegram benchmark results. Stage 2 remains **active and not complete**.

### Owner-facing generated-summary benchmark — PASS, owner-reported — 29 November 2026

The owner reports that the exact request `Make a short Markdown summary of README.md and send the summary as a file.` completed successfully on target Windows using the reviewed bounded generated-summary delivery fix. The task completed, a new Markdown summary artifact was created, and the file was delivered to the originating authorized private chat. The preceding duplicate full-text/refusal behavior is treated as superseded by this corrected run; the bounded source, Markdown-only, provenance, same-chat, and no-arbitrary-write constraints remain in force.

This closes the owner-facing generated-summary benchmark as **PASS, owner-reported**. It does not close target-Windows automatic expiry: the disposable `RYZE_FILE_RETENTION_DAYS=1` test remains in progress until the 24-hour wait, restart sweep, current-file retention check, and final SQLite verification are supplied.

### Origin blueprint Stage 3 transition readiness — prepared, not started — 29 November 2026

The transition-readiness plan is [`stage-3-transition-readiness-2026-11-29.md`](./stage-3-transition-readiness-2026-11-29.md). It maps the origin blueprint's Autonomous Skills & Self-Recovery requirements to proposed work packages for a protected skill registry, configuration/backup separation, controlled deployment and rollback, and an independent watchdog. It is preparation only: origin Stage 3 has not started, and no watchdog, autonomous skill mutation, automatic rollback, or unrestricted file-writing behavior is enabled. Stage 2 remains active/not complete until the target-Windows retention gate is closed or explicitly owner-deferred.

The owner has now directed proceeding with the transition procedure. The separate design checkpoint is [`stage-3-design-checkpoint-2026-11-29.md`](./stage-3-design-checkpoint-2026-11-29.md); it records planning approval, reviews the origin blueprint criteria, and leaves WP-1 through WP-5 implementation approval pending individual review after Stage 2 closure. A provisional baseline record is [`evidence/stage-2-baseline-freeze-2026-11-29.json`](./evidence/stage-2-baseline-freeze-2026-11-29.json), containing the tested Windows package identity, SQLite fingerprint, counts, and active safety boundaries. It is not a final Stage 2 freeze until retention evidence is supplied.

---

## Current status addendum — 29 November 2026

This addendum is the current-status authority; earlier sections remain historical evidence and are not rewritten.

### Stage 2 disposition

Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Stage 2 remains **ACTIVE / NOT COMPLETE**. The exact generated-summary request, `Make a short Markdown summary of README.md and send the summary as a file.`, is now **PASS — owner-reported**: a distinct Markdown artifact was created and delivered to the originating authorized private chat. The owner explicitly deferred the target-Windows automatic-retention test; it remains open and is not treated as PASS. No Stage 2 closure is claimed.

The generated-summary fixes were bounded intent recognition, same-chat source resolution, exclusion of generated files from implicit source lookup, deterministic message-ID tie-breaking, source/content-hash/generator provenance, a generated internal origin key to avoid SQLite uniqueness collision, summary-only prompting, and concise delivery confirmation. Full details are in `docs/bug-fix-record-2026-11-29.md`.

### Stage 3 transition and WP-1

The Stage 3 transition procedure and separate design checkpoint are prepared. The owner authorized and the repository completed the bounded WP-1 metadata/validation slice; runtime activation remains unauthorized. The detailed design is `docs/stage-3-wp1-protected-skill-registry-spec-2026-11-29.md`; the implementation plan is `docs/stage-3-wp1-implementation-plan-2026-11-29.md`; and evidence is `docs/stage-3-wp1-implementation-report-2026-11-29.md`.

The safe future implementation slice is an owner-scoped, SQLite-authoritative registry schema/migration, fail-closed lifecycle and permission validation, read-only inspection, and fixture-only tests. It must not load arbitrary code, mutate its own record, promote a revision, install a watchdog, or change live MemPalace behavior. The existing `ryze_skills` XP/domain table remains separate and is not repurposed.

The requested eight-repository Stage 3 research is recorded in `docs/stage-3-research-architectural-enhancement-2026-11-29.md`. Its recommendation is no wholesale integration: adapt SkillOpt, promptfoo/Inspect evaluation patterns, and possibly WinSW as a process-host boundary; study the other orchestration runtimes without creating a parallel authority.

Implementation approval and bounded-slice completion are recorded. Stage 3 runtime work beyond metadata/validation is not started and remains separately gated.

### Safety boundaries

SQLite remains authoritative. MemPalace is optional, rebuildable, disabled by default, and not an authority for memory, skills, deployment, or recovery. Keep `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false`. Do not use private data, live databases, credentials, Telegram sessions, backups, or `.env` files. Do not enable automatic capture, broad provider writes, System Memory projection, restricted-memory projection, cross-agent sharing, derived search, autonomous skill mutation, watchdog installation, or unrestricted file creation.

### Exact next gate

The retention gate has now been explicitly owner-deferred, without being passed. WP-1 is complete for its authorized metadata/validation scope. The next exact gate is preparation and separate authorization of the next bounded Stage 3 work package; this checkpoint does not authorize Stage 3 runtime execution or production MemPalace projection.


## WP-1 implementation checkpoint — 29 November 2026

The owner explicitly authorized the exact bounded scope in `docs/stage-3-wp1-implementation-authorization-2026-11-29.md`. The first implementation slice added a separate SQLite-authoritative protected registry migration/table, immutable metadata contracts, fail-closed lifecycle and approval validators, owner-scoped read-only inspection, metadata-only API boundary labels, redacted export support, and fixture-only tests. The existing `ryze_skills` XP/domain table remains separate and unchanged.

Repository evidence is recorded in `docs/stage-3-wp1-implementation-report-2026-11-29.md`: focused WP-1 tests passed 7 tests, including nested forbidden-key rejection and recursive export redaction; full Vitest passed 30 files/111 tests; `pnpm run check` passed; `pnpm run build:local` passed with the existing non-fatal chunk warning; temporary SQLite migration compatibility passed; and `git diff --check` passed. The hardening and documentation update were pushed in commit `d1762bf`.

This checkpoint does not claim target-Windows acceptance, Stage 2 closure, Stage 3 completion, executable skill loading, promotion, watchdog work, MemPalace activation, derived search, provider writes, automatic capture, or production-data testing. Any activation, execution, deployment, watchdog, or MemPalace integration requires separate authorization.

### WP-1 completion and evidence matrix — 29 November 2026

WP-1 Protected Skill Registry is **COMPLETE for the exact authorized bounded metadata/validation scope**. Completion means the protected registry schema, immutable metadata model, fail-closed validators, owner-scoped read-only inspection, fixture-only tests, and recursive export redaction are implemented and locally verified. It does not mean origin-blueprint Stage 3 is complete or that any skill can execute.

| Evidence area | Result | Evidence | Boundary / interpretation |
|---|---|---|---|
| Separate registry storage | **PASS** | `ryze_skill_registry_revisions`; additive migration `0008_protected_skill_registry.sql`; temporary SQLite compatibility check | SQLite remains authoritative; existing `ryze_skills` was not repurposed |
| Immutable metadata and lifecycle rules | **PASS** | Fail-closed field, transition, approval, immutability, rollback, and evidence validators | Metadata validation only; no activation or execution |
| Owner-scoped inspection API | **PASS** | `ryze.skillRegistryInspection` and owner-scoped repository queries | Read-only; response is metadata-only, `executable=false`, `promotionEnabled=false` |
| Metadata/export boundary | **PASS after review fix** | Recursive forbidden-key detection, bounded contracts, recursive redaction; nested-secret regression coverage | Forbidden nested keys/payload-like values are rejected and removed; no executable content is exported |
| Fixture-only lifecycle tests | **PASS** | 7 focused tests in `server/skillRegistry.test.ts` | Fixtures reach `validated`; none are activated, executed, promoted, or connected to MemPalace |
| Repository validation | **PASS** | Full Vitest: 30 files/111 tests; `pnpm run check`; `pnpm run build:local`; `git diff --check` | Sandbox/repository evidence, not target-Windows or live Telegram acceptance |
| WP-1 source checkpoint | **PASS** | Commit `d1762bf` pushed to `origin/feature/mempalace-production-gate`; working tree clean | No force-push or merge; branch remains the active feature branch |
| Stage 2 status | **OPEN / ACTIVE** | Automatic-retention gate is owner-deferred | WP-1 does not close Stage 2 |
| Stage 3 runtime status | **NOT STARTED / UNAUTHORIZED** | No dynamic loading, execution, promotion, watchdog, or autonomous mutation | Requires a separate work-package authorization |
| MemPalace status | **UNCHANGED** | `RYZE_MEMPALACE_MODE=disabled`; `RYZE_MEMPALACE_SEARCH_DERIVED=false` | Optional rebuildable projection; no registry authority or runtime integration |

### Stage 3 WP-2 design-package review — 29 November 2026

The next Stage 3 package was reviewed as **WP-2 — Configuration and Backup Separation** against the origin blueprint, the Stage 3 transition plan, the disposable synthetic-profile guide, and the completed WP-1 boundary. The detailed review is [`stage-3-wp2-design-review-2026-11-29.md`](./stage-3-wp2-design-review-2026-11-29.md).

**Disposition:** **CONDITIONAL PASS for further design refinement; NOT READY for implementation authorization.** The package correctly covers configuration separation, backup verification, credential/private-data exclusion, and disposable-profile isolation at the design level. Before code changes, it needs an exact file/component scope, Windows path/ownership map, backup manifest/hash/format contract, forbidden-path/content rules, fail-closed verification behavior, synthetic and disposable-Windows acceptance matrix, and an explicit statement that restore mutation is deferred to WP-3.

The next exact action is to prepare a WP-2 implementation-authorization document. No WP-2 implementation, backup mutation, restore application, watchdog work, skill execution, production projection, or MemPalace authority change is authorized by this review. Stage 1 remains **PARTIAL**, Stage 2 remains **ACTIVE / NOT COMPLETE** with automatic retention **OWNER-DEFERRED / OPEN**, and origin Stage 3 runtime activation remains **NOT STARTED / UNAUTHORIZED**.

### Stage 3 WP-2 exact authorization package — 29 November 2026

The WP-2 gaps identified in the prior design review are now specified in [`stage-3-wp2-implementation-authorization-2026-11-29.md`](./stage-3-wp2-implementation-authorization-2026-11-29.md). The package defines the exact permitted repository files, Windows path/ownership map, separate source-package versus private-backup contracts, `ryze-source-package-v1` identity/version/hash rules, required forbidden paths/content, fail-closed validator behavior, the explicit WP-3 restore boundary, synthetic and disposable-Windows commands, sanitized evidence fields, and the complete evidence-class acceptance matrix.

The key separation is normative: a reviewed source/deployment package must exclude `.env`, credentials, databases, Telegram sessions, private files, logs, backups, archives, build/dependency artifacts, and other runtime material; the existing private runtime backup may contain sensitive owner data but remains outside Git, source packages, fixtures, and evidence. WP-2 is read-only validation and separation checking; it does not apply restore mutation.

**Current disposition:** authorization package prepared; owner approval pending. No WP-2 implementation, backup creation from a normal profile, restore application, skill execution, watchdog installation, production projection, or MemPalace authority change is authorized. Stage 1 remains **PARTIAL**, Stage 2 remains **ACTIVE / NOT COMPLETE** with automatic retention **OWNER-DEFERRED / OPEN**, and origin Stage 3 runtime activation remains **NOT STARTED / UNAUTHORIZED**.

### Stage 3 WP-2 implementation checkpoint — 29 November 2026 (before target-Windows acceptance)

The owner authorized the exact WP-2 scope in [`stage-3-wp2-implementation-authorization-2026-11-29.md`](./stage-3-wp2-implementation-authorization-2026-11-29.md). The repository/synthetic implementation is complete: the pure read-only source-package boundary validator, synthetic fail-closed tests, sanitized Node CLI, and disposable-Windows PowerShell wrapper were added within the authorized file scope. The implementation report is [`stage-3-wp2-implementation-report-2026-11-29.md`](./stage-3-wp2-implementation-report-2026-11-29.md), with sanitized evidence in [`evidence/stage-3-wp2-implementation-2026-11-29.json`](./evidence/stage-3-wp2-implementation-2026-11-29.json).

At this checkpoint, validation passed: focused WP-2 tests **12/12**, full Vitest **31 files/123 tests**, `pnpm run check`, `pnpm run build:local`, `git diff --check`, and a temporary CLI smoke package returning sanitized `validation=PASS`. The disposable-Windows inspection was still **PENDING** at that time because this sandbox did not access a target Windows profile; repository tests are not Windows acceptance. The later owner-reported result is recorded below.

The source/deployment package and private runtime backup remain separate. No normal profile, private backup, live database, `.env`, Telegram session, production provider, restore mutation, skill execution, watchdog, or MemPalace behavior was accessed or changed. Restore application and rollback mutation are explicitly deferred to WP-3.

**WP-2 classification at that checkpoint:** implementation **COMPLETE for the authorized repository/synthetic scope**; disposable-Windows acceptance pending. The later checkpoint below records acceptance for the exact case-collision-free package. The WP-3 Controlled Deployment and Rollback design/authorization package is now prepared; do not implement WP-3 without separate exact owner authorization. Stage 1 remains **PARTIAL**, Stage 2 remains **ACTIVE / NOT COMPLETE** with automatic retention **OWNER-DEFERRED / OPEN**, and origin Stage 3 runtime activation remains **NOT STARTED / UNAUTHORIZED**.


## Gate closure planning checkpoint — 29 November 2026 (historical snapshot before WP-2 Windows acceptance)

The owner directed four bounded actions: keep Gate 1 retention testing ongoing; proceed with Gate 2 WP-2 disposable-Windows acceptance; update and freeze the Stage 2/WP-2 evidence records; and prepare the WP-3 design/authorization review.

Gate 1 remains **ONGOING / OPEN**. The one-day disposable-Windows retention test has not produced final expiry, sweep, current-file, and post-test SQLite evidence in this sandbox. No PASS is claimed.

Gate 2 is **PENDING EXTERNAL EXECUTION**. WP-2 repository/synthetic implementation remains complete and the exact PowerShell command is documented in `stage-3-wp2-implementation-authorization-2026-11-29.md`; the target-Windows validator has not been run from this Linux sandbox. No Windows PASS is claimed.

Gate 3 evidence synchronization is prepared in `stage-2-signoff-matrix-2026-11-29.md`, `stage-3-transition-readiness-2026-11-29.md`, and `evidence/stage-3-gates-checkpoint-2026-11-29.json`. Final baseline freeze remains pending Gate 1 and Gate 2 evidence.

Gate 4 WP-3 design/authorization review is prepared in `stage-3-wp3-design-review-2026-11-29.md` and `stage-3-wp3-implementation-authorization-2026-11-29.md`. WP-3 implementation is **NOT AUTHORIZED**. Restore mutation, deployment mutation, skill execution/promotion, watchdog installation, MemPalace activation, derived search, and normal-profile changes remain excluded.

SQLite remains authoritative; `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false` remain the safe defaults. Stage 1 remains PARTIAL; Stage 2 remains ACTIVE / NOT COMPLETE; origin Stage 3 runtime activation remains NOT STARTED / UNAUTHORIZED.


### Current WP-2 Windows-portable package checkpoint — 29 November 2026

The initial owner-run package returned `validation=FAIL`, `reasonCode=missing_entry`, and `entryCount=316`, with zero forbidden entries, zero unlisted entries, and zero hash mismatches because Windows ZIP extraction omitted an empty directory metadata entry. An intermediate wrapper attempt pointed to the validator under an incorrect local repository-root path and produced no validator result. A later retry of the prior replacement package encountered a Windows case-insensitive collision between `TODO.md` and `todo.md`; its incomplete-extraction `missing_entry` result is historical and not accepted as validation evidence. Neither validation failure indicated forbidden content or a hash mismatch.

Commit `42abb8418b21bb144abaa74c730e2756e1a7771c` contains the validator correction and regression test. Focused WP-2 tests passed 14/14; full Vitest passed 31 files/125 tests; TypeScript, local build, and `git diff --check` passed. The accepted separate retry package is `RyzeFramework-Windows-WP2-20261129-42abb84-WinPathFix1.zip`, SHA-256 `df26a5912d377f0b1263ee2e27e7eef7553ccd046a7fc486c1861efcf614a50d`, package ID `ryze-stage3-wp2-source-20261129-42abb84-winpathfix1`, source revision `42abb8418b21bb144abaa74c730e2756e1a7771c`. Its archive-only filename normalization renamed `TODO.md` to `TODO-stage1-installer-progress.md`; repository files and the earlier ZIP were not changed.

The owner supplied Windows PowerShell 5.1 validator output for the extracted disposable package: `validation=PASS`, `reasonCode=validated`, `entryCount=317`, `forbiddenEntryCount=0`, `unlistedEntryCount=0`, and `hashMismatchCount=0`. `mutationAttempted`, `normalProfileAccessed`, `liveDatabaseAccessed`, `privateBackupAccessed`, and `telegramSessionAccessed` are all `false`; `mempalaceMode` is `disabled`; `temporaryWorkspaceCleaned` is `true`. This is owner-reported acceptance for the exact disposable source-package validation only, not sandbox-executed Windows evidence.

Gate 1 retention remains **ONGOING / OPEN**. Gate 2 WP-2 disposable source-package validation is **PASS — owner-reported for this exact package and scope**. Gate 3 evidence synchronization is prepared but the Stage 2 baseline remains unfrozen pending Gate 1. The WP-3 bounded repository/synthetic implementation has since received separate exact owner authorization and is recorded below; that does not authorize runtime activation. Stage 1 remains PARTIAL; Stage 2 remains ACTIVE / NOT COMPLETE; origin Stage 3 runtime activation remains NOT STARTED / UNAUTHORIZED. SQLite remains authoritative and MemPalace remains optional/rebuildable, disabled by default.

### Owner direction and exact WP-3 authorization — 29 November 2026

The owner directed “proceed stage 3,” authorizing planning under the existing Gate 1 owner-deferred/open exception. The owner later explicitly replied “Authorize exactly this scope” to the exact WP-3 boundary in [`stage-3-wp3-implementation-authorization-2026-11-29.md`](./stage-3-wp3-implementation-authorization-2026-11-29.md), authorizing only the bounded repository/synthetic validator, pure transition tests, dedicated fixtures, disposable-Windows wrapper, and sanitized evidence/docs listed there. The additive implementation is in progress and the sandbox code checks are recorded in [`stage-3-wp3-implementation-report-2026-11-29.md`](./stage-3-wp3-implementation-report-2026-11-29.md). The Windows runner has not been executed in this sandbox; no target-Windows PASS is claimed. This authorization does not close Gate 1 or Stage 2, freeze the baseline, authorize live/normal-profile deployment or restore mutation, or start Stage 3 runtime activation. SQLite remains authoritative and MemPalace remains disabled by default.


### WP-3 Windows synthetic attempt — failed closed; retry pending — 29 November 2026

The owner supplied a Windows PowerShell 5.1 run from a disposable checkout at commit `093f638`. Dependency installation completed, the focused WP-3 Vitest suite passed, and the synthetic SQLite pre-check passed. The runner then exited 1 with `runStatus=FAIL`, `reasonCode=runner_failed_closed`, `manifestValidation=NOT_RUN`, and `sqlitePrePostCheck=NOT_RUN`; failure injection, predecessor retention, and pointer simulation were not reached. The generated temp workspace was cleaned. This is **not a target-Windows PASS**. The failure occurred before candidate manifest validation was marked PASS; Windows line-ending conversion of the exact-hash `.txt` fixtures is the most likely cause, but the original runner did not emit a phase diagnostic.

A fixture-scoped `server/test-fixtures/wp3/.gitattributes` now pins synthetic `.txt` fixtures to LF, and the runner emits a sanitized `failurePhase` in future evidence. The latest checkpoint records the failed attempt and acceptance remains pending a retry from a fresh checkout at the correction commit. The user's one-time process-scoped execution-policy bypass was used for the failed attempt; do not assume permission for a later bypass. Do not commit or push generated evidence from the disposable Windows checkout.

Gate 1 retention remains **ONGOING / OPEN**; Stage 2 remains **ACTIVE / NOT COMPLETE** and its baseline remains unfrozen. WP-2 PASS remains limited to the exact owner-reported package scope. SQLite remains authoritative, MemPalace remains disabled by default, and Stage 3 runtime activation remains **NOT STARTED / NOT AUTHORIZED**.


### WP-3 disposable Windows synthetic validation — PASS, owner-reported — 29 November 2026

This status supersedes the immediately preceding WP-3 retry-pending note; the first failed-closed attempt remains historical. The owner reran the corrected source at commit `7a72e8f` in Windows PowerShell 5.1 with dependencies installed and the fixture `eol=lf` attributes confirmed. The separately authorized process-scoped policy override was used for this run only; no persistent execution-policy setting was changed. Console output reported `runStatus=PASS`, `reasonCode=synthetic_fixture_validated`, `failurePhase=complete`, focused Vitest PASS, manifest validation PASS, failure injection PASS, prior revision retained, `promotionRollback=PASS_POINTER_SIMULATION`, and `sqlitePrePostCheck=PASS_SYNTHETIC_UNCHANGED`. The synthetic SQLite pre/post fingerprints matched, and the generated temporary workspace was cleaned. Sanitized evidence is in [`evidence/stage-3-wp3-synthetic-checkpoint-2026-11-29.json`](./evidence/stage-3-wp3-synthetic-checkpoint-2026-11-29.json).

Classification: **WP-3 disposable-Windows synthetic acceptance PASS, owner-reported, exact test scope only.** The runner uses fixtures and a temp-only pointer simulation; this is not a real Ryze deployment, restore, runtime activation, or live SQLite check. No production/profile/private-data access or mutation occurred. Stage 3 runtime activation remains **NOT STARTED / NOT AUTHORIZED**. Gate 1 retention remains **ONGOING / OPEN**, Stage 2 remains **ACTIVE / NOT COMPLETE**, and the baseline remains unfrozen. WP-2 PASS remains limited to the exact owner-reported package scope; SQLite remains authoritative and MemPalace remains disabled by default.

## Historical checkpoint before WP-4 Fix5 and Stage 2 closure — 30 November 2026

The owner supplied the final console summary and sanitized JSON for the exact Fix1 Stage 2 run `3beb3d2e19c40aa3`. It completed with exit code 0 and an owner-reported `PASS` for a 10-minute accelerated synthetic check. It is not a literal 30-day observation. The production 30-day default remained unchanged; the test used disposable synthetic data, reported no normal-profile, `.env`, live database, private backup, Telegram session, or credential access, and reported temporary workspace cleanup.

The original JSON at [`evidence/stage-2-retention-windows-3beb3d2e19c40aa3.json`](./evidence/stage-2-retention-windows-3beb3d2e19c40aa3.json) is unchanged. It identifies the package as `Prep`, while the console and authorization identify Fix1. The discrepancy and bounded evidentiary limits are documented separately at [`evidence/stage-2-retention-windows-3beb3d2e19c40aa3-reconciliation.md`](./evidence/stage-2-retention-windows-3beb3d2e19c40aa3-reconciliation.md). The owner has directed conditional Gate 1 closure; the mismatch remains visible and is not independently resolved. Retain the earlier one-day failure as separate historical evidence.

Current disposition: Stage 1 **PARTIAL — closed for sequencing, not complete**; Gate 1 retention **CLOSED WITH OWNER CONDITION**; Stage 2 **ACTIVE / NOT COMPLETE**; Stage 2 baseline **UNFROZEN** pending remaining closure review. WP-4 is separate from Stage 2: prior attempt `6439dad6148ad185` remains INVALID, and Fix2 was blocked before measurement. Fix3 run `0fc63bd50078fa85` is **INVALID** after 37/120 verified samples and a safety stop; cleanup succeeded, but no valid Windows timing metrics or acceptance were produced. The owner reports the computer stayed responsive, did not feel unusually hot, and was not manually interrupted. The supplied result JSON's generic `authorizedScope` wording is stale; the original JSON remains unchanged. Fix4 is **AUTHORIZED / READY / NOT RUN** under the existing task-completion authorization, with ZIP SHA-256 `4efb63d09ee946c95661a97e2627af46b464dc1a6897af1652652330965eb7dd`, ID `RYZE-WP4-20261130-FIX4-01`, and a reduced 68% nominal load target (9 workers on the reported 12 logical processors); the measured 65–85% band and all safety stops remain unchanged. No WP-4 acceptance is claimed. SQLite remains authoritative and MemPalace remains disabled by default.


## Owner disposition — conditional retention Gate 1 closure — 30 November 2026

The owner directs that the retention follow-up be **CLOSED WITH CONDITION**: revisit it only if a retention problem is observed after production; otherwise keep this decision as a remark and do not repeat the test. Production retention remains 30 days. The supporting owner-reported result is the 10-minute accelerated synthetic PASS for run `3beb3d2e19c40aa3`; it is not a literal 30-day observation. The `Prep` versus Fix1 package-label discrepancy stays visible in the separate reconciliation note, and the source evidence JSON remains unchanged. This disposition does not independently attest which archive ran.

**Status at this historical checkpoint:** Stage 1 remained **PARTIAL**; Gate 1 retention was **CLOSED WITH OWNER CONDITION**; Stage 2 was **ACTIVE / NOT COMPLETE** and the baseline **UNFROZEN**. WP-4 run `6439dad6148ad185` was **INVALID**; Fix2 was blocked before measurement; Fix3 was **INVALID** after 37/120 samples and a safety stop; Fix4 was **AUTHORIZED / READY / NOT RUN**. The newer Fix5 result and owner-approved Stage 2 closure are recorded below.


## Current owner decisions — Stage 2 closure and baseline reference freeze — 30 November 2026

The owner approved **Stage 2 closure** for the scope represented in [`stage-2-signoff-matrix-2026-11-29.md`](./stage-2-signoff-matrix-2026-11-29.md). This administrative signoff does not claim that every possible production-corpus or unrestricted behavior passed. Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Gate 1 retention is separately **CLOSED WITH OWNER CONDITION**: the supporting owner-reported PASS is a 10-minute accelerated synthetic check, not a literal 30-day observation; production retention remains 30 days; the `Prep`/Fix1 label discrepancy remains documented; revisit only if a post-production retention issue appears.

The separate baseline reference is frozen in [`evidence/stage-2-baseline-freeze-2026-11-29.json`](./evidence/stage-2-baseline-freeze-2026-11-29.json): application commit `6e41b0b994ff7e024b953a6a46ded58183571b29`, recorded Windows package `RyzeFramework-Windows-Stage2-BoundedFile-DeliveryFix-20261129.zip`, recorded SHA-256 `edd28472204250b405761ee253290a7fea714630b2ee00d584e5668d79b1e1ca`, and existing owner-reported read-only SQLite memory fingerprint `2d12d09fa65578df6e7178bdc209496ecb333de5dc0a913e9f3d45548af49257` with counts users=1, memories=20, identities=1, identity revisions=2, System Memory=1. The package is not present in this sandbox and its hash was not recomputed. The fingerprint is pre-existing owner-reported Windows evidence; its source does not establish that the profile was synthetic. No database or private contents were accessed during this freeze. This is a documented reference freeze, not a new package, Git tag, or freeze of the current branch tip; later Stage 3 code remains on the branch and is not overwritten.

### Current project/status separation

- **Stage 1:** PARTIAL; no criteria waived or marked complete by later-stage work.
- **Gate 1 retention:** CLOSED WITH OWNER CONDITION; production default remains 30 days; accelerated test is not literal 30-day evidence.
- **Stage 2:** CLOSED WITH OWNER APPROVAL for the signoff-matrix scope; separate baseline reference frozen with the limitations above.
- **Stage 3:** INCOMPLETE; WP-1/2/3 are bounded implementations/acceptance scopes only. WP-4 Fix5 review records a functional heartbeat/IPC PASS, while the raw JSON remains INVALID for the separate high-load comparison. No Ryze watchdog acceptance or runtime activation is established.
- **Stage 4:** NOT IMPLEMENTED / DESIGN ONLY.
- **OpenCode tools:** currently chat-only/deny-all. The owner authorized future work to enable arbitrary tools; no setting or runtime behavior has yet been changed. This capability work is distinct from WP-4 timing.

The full comparison against the origin blueprint and the next implementation sequence are in [`implementation-status-report-2026-11-30.md`](./implementation-status-report-2026-11-30.md). The next authorized work is the OpenCode tool-capability review/implementation, followed by a separately scoped repository-only synthetic WP-4 watchdog core using fake clocks/events; neither should access live/private data or activate production behavior.

The owner-facing continuation instructions are in [`next-ai-handoff-prompt-2026-11-30.md`](./next-ai-handoff-prompt-2026-11-30.md). A single-upload context archive is [`handoff/RyzeFramework-AI-Handoff-2026-11-30.zip`](./handoff/RyzeFramework-AI-Handoff-2026-11-30.zip). The next AI must fetch the current GitHub branch and give the owner an understanding summary before implementation.
