# Blueprint implementation map

The repository now builds a single-owner, localhost-only Windows starter on top of the safe task foundation. The origin document is preserved in [`origin-blueprint.md`](./origin-blueprint.md). This map distinguishes implemented behavior from architectural intent that still requires technical decisions.

For a detailed Stage 1 requirement-by-requirement readiness assessment, see [`stage-1-readiness.md`](./stage-1-readiness.md).
For the sequenced implementation plan and acceptance checklist, see [`stage-1-task-breakdown.md`](./stage-1-task-breakdown.md).

**Owner-directed capability directive (26 December 2026):** Authenticated owner requests must not be rejected by blanket keyword/demo rules merely because they involve browsing, an account, email/inbox, credentials, or an external service. When a connected/configured integration is present, Ryze should route the explicit request through the governed OpenCode tool registry and applicable tool-specific scope/approval controls, then verify the outcome. This authority is task-scoped; it does not permit exposing credential values or bypassing governance. No unrestricted native shell, arbitrary local filesystem access, generic HTTP, automatic external activity, or provider/OpenCode-governance bypass is added. The earlier demo/deny-all checkpoints below are historical evidence, not current routing policy. This is the current source state on `feature/stage3-koboldcpp-hybrid`; it has not been deployed to the target Windows installation or included in the earlier package.

**Dated reconciliation (5 December 2026):** The repository-side Stage 1/2 hardening baseline now passes 44 Vitest files/213 tests, 9 Python worker tests, `pnpm check`, `pnpm build:local`, and `git diff --check`. A test-only OpenCode fixture was corrected so a completed non-text response cannot loop forever while intermediate tool messages remain correctly polled. The owner-reported VirtualBox result for `ryze-windows-source-20261205-58abf22.zip` (SHA-256 `e6abbc491f016af62a30df9097f15dd6300ceabcf5095577cb3d648e2ccdd8b8`) confirms the responsive chat layout, but is UI/deployment evidence rather than full Stage 1 acceptance. The nine-criterion acceptance matrix and exact disposable Windows run sheet are [`stage-1-acceptance-reconciliation-2026-12-05.md`](./evidence/stage-1-acceptance-reconciliation-2026-12-05.md). Stage 1 therefore remains **PENDING INTENDED-ENVIRONMENT ACCEPTANCE**, not complete; Stage 2 remains **CLOSED WITH OWNER APPROVAL for its documented signoff scope**. SQLite remains authoritative and MemPalace remains non-authoritative/rebuildable.

**Current reconciliation (25 November 2026):** The owner has closed Stage 1 as **PARTIAL for sequencing** and directed the project to begin Stage 2. This is not Stage 1 completion: its nine origin criteria remain unchanged, residual verification is retained, and nothing is marked passed or waived by the partial close. The owner reports bounded Telegram file receipt, text-only file feedback, and same-chat return/opening of the existing file as PASS on `d35b770`; the owner separately reports File Manifest early deletion PASS on Windows (exact tested package not restated). Automatic 30-day expiry remains unverified on Windows. The current request to create a new Markdown summary still returns the original file and Ryze says it cannot create/write files. The owner has assigned this skill/intent capability gap to Stage 2 planning and explicitly does not want an unreviewed skill change. Backend route tests do not prove live agent capability. Preserve the 24 November self-test's historical `NOT_RUN`/`WARN` results. See [`stage-2-implementation-plan.md`](./stage-2-implementation-plan.md).

## Origin blueprint versus implemented blueprint — review reference

**Comparison authority:** reviewed 2 December 2026 against [`origin-blueprint.md`](./origin-blueprint.md), with the implementation status reconciled to the current `feature/mempalace-production-gate` branch. The origin blueprint remains the authoritative design baseline and is intentionally preserved verbatim. This section is an interpretation and traceability aid; it does not replace, shorten, waive, or silently revise any origin requirement.

### Overall structure side by side

| Origin blueprint structure | Implemented-blueprint counterpart | Preserve / change reference | Current status and non-equivalence warning |
| --- | --- | --- | --- |
| **Part A — Project Overview:** a personal, general-purpose, goal-driven agent that understands objectives, plans, selects models/tools, executes authorized operations, processes files/data, maintains memory, develops skills, recovers, and eventually creates Master/Slave copies. | **Project boundary:** a single-owner, localhost-only Windows foundation with dashboard, SQLite, optional OpenCode/FreeLLMAPI chat, optional Telethon bridge, bounded files, memory governance, and staged evidence. | **Preserve:** the general-purpose agent remains the end goal. **Change:** the dashboard and Telegram are communication/operator surfaces; Telegram is not the core capability, and the current foundation is not presented as the finished agent. | The broad goal is **not delivered**. A text reply, bounded file path, memory test, or package test must not be described as completion of the Part A goal. |
| **Part B — Stage 1: Foundation & Execution Engine:** Telegram user-account worker, OpenCode, FreeLLMAPI, Python support, Git, controlled lifecycle, permission levels, result validation, logging, and verified authorized task execution. | **Stage 1 implementation:** local authentication, SQLite/task lifecycle, logging, bounded safe actions, file storage, OpenCode/FreeLLMAPI route, Telethon worker/API, same-owner dashboard sessions, bounded file analysis/delivery, Windows install/update/backup helpers, and evidence registers. | **Preserve:** receive → authenticate → interpret → plan → select model/tools → check permission → execute → monitor → validate → record → return. **Change:** implementation adds a local dashboard and uses bounded server-side routes; Telegram remains a bridge. The removed 24-hour analysis guard is not an origin-goal change; the separate 30-day retention policy remains. | **PARTIAL — closed for sequencing, not complete.** General authorized tool planning/execution, full Stage 1 acceptance, and complete intended-environment evidence remain open. |
| **Part C — Stage 2: Identity & Advanced Memory:** System, Experience, and Personal Memory; secondary classifications; provenance; duplicate/conflict handling; source preservation; contextual retrieval; export and restoration. | **Stage 2 implementation:** owner-scoped SQLite-authoritative memory/identity governance, five secondary types, protected System Memory, versioning/lifecycle, restricted retrieval, duplicate/conflict review, export/restore, session summaries, and approved natural-language correction/lesson capture. MemPalace is an optional rebuildable projection boundary, not the authority. | **Preserve:** the three categories, five types, owner scope, provenance, append-first/versioned history, explicit approval, source preservation, duplicate/conflict review, export, and restore. **Change:** SQLite is the current authoritative implementation choice; the correction-and-lesson mechanism is a supporting Stage 2-to-Stage 3 bridge, not a new Stage 3 completion criterion. | **CLOSED WITH OWNER APPROVAL for the documented signoff scope**, with evidence limitations retained. This does not claim every production-corpus, semantic, deletion, or normal-profile condition passed. |
| **Part D — Stage 3: Autonomous Skills & Self-Recovery:** Core/Evolving Skills, protected revision lifecycle, configuration separation, backups, controlled deployment/rollback, independent watchdog, crash detection, recovery, notification, and incident recording. | **Stage 3 work packages:** protected skill-registry metadata/validation, source-package/configuration boundaries, bounded deployment/rollback simulations, watchdog timing/IPC research, and the owner-correction learning bridge that supplies capability-gap signals. | **Preserve:** controlled revision, backup, isolated testing, validation, approval, promotion, monitoring, rollback, and independent recovery boundaries. **Change:** work packages are bounded slices; the correction bridge connects Stage 2 lessons to Stage 3 proposals but does not replace any origin criterion. No automatic skill mutation or unrestricted write access is implied. | **INCOMPLETE.** Runtime skill activation, real process supervision, crash recovery, production rollback, and full watchdog acceptance are not established. |
| **Part E — Stage 4: Master–Slave System, Duplication, Migration & Memory Branching:** complete copy to external storage, Master/Slave selection, unique identity/lineage, independent operation, separate branches, approved synchronization, conflict handling, RUN/STOP, and safe restoration. | **Stage 4 implementation map:** design-only references, portable JSON/export groundwork, and preserved unresolved decisions. | **Preserve:** whole-system duplication, identity lineage, independent local state, memory branches, approved exchange, privacy, conflict safety, offline queueing, and safe lifecycle. **Change:** none of the groundwork is treated as a Stage 4 implementation or acceptance substitute. | **NOT IMPLEMENTED / DESIGN ONLY.** A JSON export, Git history, or MemPalace projection is not a Master/Slave copy. |
| **Part F — Implementation Sequence:** finish and test each stage before considering it operational, then implement synchronization. | **Implemented sequencing rule:** maintain stage-specific gates and evidence classes while allowing owner-directed planning or bounded work to proceed before every earlier stage is fully closed. | **Preserve:** no stage may be declared complete without its own acceptance tests. **Change:** “closed for sequencing” means work may continue; it does not mean the origin criteria passed or were waived. | Stage status must continue to distinguish sequencing permission from completion. |
| **Part G — Unresolved Technical Decisions:** OpenCode configuration, gateway/model, memory platform, database/retrieval, reporting, Stage 3 configuration/backup/watchdog, and Stage 4 copy/security/synchronization decisions. | **Decision register:** SQLite authority, optional MemPalace projection, bounded OpenCode tools/routes, local retention, owner approval, and Windows packaging choices are documented as scoped implementation decisions; remaining unresolved decisions stay visible in the stage documents. | **Preserve:** unresolved decisions cannot be treated as finalized merely because a design or adapter exists. **Change:** a selected bounded implementation choice is local evidence, not permission to expand scope or claim the whole origin architecture is complete. | Decisions are closed only for their explicitly stated scope and evidence class. |
| **Part H — Governing Implementation Principles:** recovery points, configuration/secret separation, Git, memory backup, testing, last-known-good preservation, independent watchdog, provenance, external permissions, result verification, records, and no premature completion. | **Implementation safety rules:** owner scoping, deny-all or bounded tool defaults, fail-closed validation, private backups, source/package exclusion rules, evidence taxonomy, approval gates, and explicit historical-result preservation. | **Preserve:** all governing principles. **Change:** implementation adds operational wording for local Windows, dashboard/Telegram bridges, and evidence classification; these additions narrow execution safely and do not weaken the origin principles. | These principles remain non-negotiable across all stages. |

### Stage criteria and implementation status

| Origin stage | What the origin requires | What the implementation currently adds or changes | Review conclusion |
| --- | --- | --- | --- |
| Stage 1 | A functional authorized task agent, not merely a chatbot; OpenCode/model connectivity; files; delivery; permissions; logging; errors; validation. | Local dashboard continuity, owner-scoped sessions, file upload/analysis/delivery boundaries, Telegram bridge, 30-day retention, and shared conversation context across communication methods. | These are implementation details and bounded extensions. They do not remove the origin's general execution requirement. |
| Stage 2 | Persistent identity and useful structured memory with source/provenance, retrieval, duplicate/conflict handling, export, and restoration. | SQLite-authoritative governance, owner corrections requiring approval, session-summary memory, and optional rebuildable MemPalace projection. | The correction loop and projection adapter support the origin design; neither replaces the Stage 2 criteria or authorizes silent learning. |
| Stage 3 | Controlled skill evolution and independent recovery. | Registry/configuration/deployment research and bounded slices, plus a correction-to-capability-gap bridge. | The bridge is supporting architecture only. It is not a new completion criterion and does not make Stage 3 complete. |
| Stage 4 | Independent Master/Slave copies and controlled memory branching/synchronization. | Export and package-boundary groundwork only. | No Stage 4 completion claim is permitted. |

### Wording and directive changes that must not be misleading

The following interpretations are explicit safeguards for future implementation and review:

1. **Telegram is a bridge, not the capability itself.** The origin names Telegram as the initial interface. The implemented design adds the dashboard as another owner communication surface and treats both as paths into the same owner-scoped Ryze conversation/session context. This does not split the system into separate Telegram and dashboard brains, and it does not change the origin's execution goal.
2. **The 24-hour analysis rule is removed.** Retained readable files may be analyzed when the owner requests it through the owner conversation. This does not remove the separate 30-day local retention/deletion policy, file-size/type limits, same-chat protections, or untrusted-content boundary.
3. **The correction-and-lesson bridge is not an invented Stage 3 criterion.** Origin Stage 2 already includes user corrections and lessons learned in Experience Memory; origin Stage 3 requires capability-gap identification and controlled Evolving Skills. The bridge connects those requirements while preserving the twelve explicit Stage 3 completion bullets.
4. **Owner-directed tasks use governed connected tools without blanket refusals.** An explicit authenticated owner request may use an available browser/account/inbox integration through the live OpenCode tool registry and its own scope/approval rules. This does not expose secret values or enable unrestricted native shell, arbitrary local filesystem access, or generic HTTP.
5. **MemPalace is not silently promoted to authority.** SQLite remains canonical unless a separately reviewed decision changes that boundary. Projection, derived search, automatic capture, and broad provider writes remain independently gated.
6. **Stage closure is scoped.** “Stage 1 partial for sequencing” and “Stage 2 closed with owner approval” refer to the exact evidence and signoff scopes recorded in the linked documents. They do not mean that the complete four-stage personal AI agent exists.
7. **Evidence classes remain separate.** Repository tests, synthetic tests, disposable-Windows tests, owner-reported results, and full intended-environment acceptance cannot be merged into one undifferentiated PASS.

### Review rule for future changes

Before changing an implementation directive, update the implementation-side comparison with: the exact origin section affected; whether the change preserves, narrows, extends, or defers the requirement; the evidence class; the remaining boundary; and whether the stage completion criteria remain unchanged. Never edit the origin blueprint to make an implementation appear more complete.

## Current implementation

| Blueprint requirement | Repository implementation |
| --- | --- |
| Controlled task lifecycle, validation, logging and result reporting | `server/routers/ryze.ts`, `server/ryzeExecution.ts`, `server/ryzeDemo.ts` |
| Permission boundary outside model reasoning | Authenticated owner tasks may use currently registered connected integrations through governed OpenCode routing; tool-specific scopes/approvals apply, and unrestricted native shell, arbitrary local filesystem access, and generic HTTP are not exposed |
| Local owner authentication and ownership enforcement | Scrypt-hash password login, rate limiting, localhost origin checks, and scoped queries in `server/_core/localAuth.ts`, `server/ryzeOwnership.ts`, and `server/db.ts` |
| Persistent sessions, tasks, logs, memory, skills and file metadata | Local SQLite schema/migrations in `drizzle/schema.ts`, `drizzle/sqlite/`, and `server/db.ts` |
| Experience-memory search and learning | `searchMemory`, task summaries, memory writes and skill XP updates in `server/db.ts` |
| Original file bytes kept outside the database | `server/storage.ts` stores bytes under the current Windows user's app-data directory; authenticated owner downloads and private Telegram receipt use server-generated storage keys and validated file metadata |
| Portable export and credential-safe migration | `server/ryzeExport.ts`; provider and integration flags export disabled |
| Bounded recovery attempts and diagnostic audit trail | `server/ryzeExecution.ts` and persisted task logs |
| Protected private migration snapshot | Dashboard **Create full Ryze migration snapshot** action copies the latest SQLite state, file bytes, `.env`, versioned credential-vault keys, saved service-start preferences, optional Telegram state and FreeLLMAPI provider-key state into the protected backup folder; migration replaces destination state |
| Telegram user-account transport | `worker/ryze_telegram_worker.py`; local Telethon login/session worker with heartbeat, private authorized text/file receipt, same-chat text/file delivery, integrity checks, acknowledgements, and session locking |
| Worker API | `server/workerApi.ts` plus generated local worker token; authenticated raw binary intake is capped at 5 MiB and file download is tied to an acknowledged owner-scoped send command |
| Verification before claiming completion | Vitest coverage in `server/*.test.ts`, plus `docs/verification.md` |

## Stage status

### Stage 1 — Foundation and execution engine

Stage 1 is **PARTIAL — closed for sequencing**. The repository has a safe local task lifecycle, password-protected dashboard, SQLite persistence, local file storage, logging, bounded retries, export, and bounded Telegram paths. Owner-reported evidence and its limits are recorded above and in [`stage-1-readiness.md`](./stage-1-readiness.md). The current natural-language new-summary request remains failed and is deferred to Stage 2 capability design; automatic 30-day expiry remains a Windows verification item. These residuals do not stop Stage 2 planning, but they remain open and are not treated as successful evidence. The 26 December 2026 owner-directed restoration supersedes the historical deny-all routing statement: explicit owner requests can use currently registered connected tools through governed OpenCode routing, subject to actual integration availability and tool-specific scopes/approvals. Unrestricted shell, arbitrary filesystem, and generic HTTP remain unavailable; the restoration has not yet been deployed to the target Windows installation.

**Progress checkpoint (15 November 2026):** The owner selected the target Windows computer and requested local data. The implementation now uses SQLite and a protected local files folder, with a first-run owner password setup, scrypt verification, localhost binding, Origin/Host checks, lockout, and Windows install/start/stop/backup helpers. A production local build and disposable health/login/database smoke test pass; the test suite now has 20 Vitest tests across 10 files and 4 worker tests. The ZIP installer is built here but not run on the physical computer. OpenCode/FreeLLMAPI connectivity, Windows-target verification, live Telegram setup, and per-action outbound approval/pause/stop/suppression checks remain incomplete; therefore Stage 1 is not complete and external actions stay unavailable.

**Progress checkpoint (22 November 2026):** The owner installed the ZIP on the target Windows computer. Startup first failed because existing SQLite database/WAL/SHM files had no effective ACL entries; resetting their ACLs restored inherited access without deleting contents, and the owner reported success. The owner then configured the local FreeLLMAPI gateway at `http://127.0.0.1:31415/v1` (model ID and unified key remain local and are not recorded here), observed OpenCode running and FreeLLMAPI connected, signed in, and received a completed model reply through Ryze. The task activity log showed the OpenCode/FreeLLMAPI route and deny-all tool boundary. Two formatting tests returned the requested points on one line rather than as separate bullet lines. This verifies local text chat, not upstream-provider identity, broad instruction-following, tool execution, Telegram, or Stage 1 acceptance as a whole. Repeat start/stop and backup/restore remain open.

**Confirmed recovery checkpoint (22 November 2026):** The owner later reproduced `EPERM` on both the existing OpenCode configuration and an existing Ryze log file. Those files had protected empty file-level DACLs even though their parent folders appeared writable; a newly created ACL probe received normal inherited access. This confirmed stale Windows security descriptors in the existing data tree as the root cause of the repeated startup failures. Removing the old `%LOCALAPPDATA%\\RyzeFramework` data tree and `%LOCALAPPDATA%\\Programs\\RyzeFramework` installation, then installing the stable-preserving merged package fresh, restored successful installation and launch. Future upgrades must preserve the stable startup scripts, avoid reintroducing protected empty ACLs, and keep this incident in the regression checklist.

**Operational baseline checkpoint (23 November 2026):** The owner ran the dashboard's one-button baseline on the target Windows installation. Private backup, restore rehearsal, persisted database/log test record, local test-file record, and ACL checks for the data root, database, WAL/SHM files, logs, files directory, and generated test file all returned `PASS`. The owner also reported successful stop/start restart behavior. This is deployment evidence for the local baseline and restart path; Stage 1 remains incomplete because deferred worker, approval, external-action, and full acceptance requirements are not yet complete.

**Telegram bridge checkpoint (23 November 2026):** Using the private RyzeTel repository as the implementation reference, Ryze now has a staged local Windows path: a separate generated worker token, protected `%LOCALAPPDATA%\\RyzeFramework\\telegram-worker\\worker.env`, Telethon virtual-environment installation, `check` heartbeat preflight, local `login`, and dashboard-controlled worker lifecycle. The owner reported successful target-Windows login-code authorization, worker startup, permanent-admin inbound handling, unauthorized-sender ignoring, recovery-code temporary authorization, and pause/resume/stop controls. The bounded autonomous same-chat reply path is implemented; target-Windows pause/restart/duplicate/failure evidence remains incomplete.

**Telegram control-plane checkpoint (23 November 2026):** The local dashboard now has owner-scoped Telegram account metadata controls for one active account, add/replace/remove state, a dashboard-editable permanent admin Telegram user ID, one-time code generation, one-hour temporary sender authorization, and local incoming/system audit logs. A sender supplies only the exact permanent or one-time code as the message body; no `RYZE-AUTH` prefix is required. The worker API redacts accepted recovery-code messages and never forwards them as tasks. The dashboard control plane does not yet claim Telethon login, process start/stop, or live outbound delivery; those require the local process bridge and the tested outbound approval gate. Gmail/Google integration is sequenced separately behind OAuth consent and explicit scopes.

**Telegram dashboard wizard checkpoint (23 November 2026):** The local dashboard now owns the staged process bridge: protected worker-environment creation, private Telethon dependency setup, login-code and optional two-step-password entry, worker start/pause/resume/stop, heartbeat state display, and protected session removal on disconnect. The approved bounded same-chat reply path is now implemented; no sales funnel, broadcast, proactive messaging, or unrelated RyzeTel automation is included.

**Telegram inbound verification checkpoint (23 November 2026):** The target Windows test passed the dashboard login-code flow and, where requested, the optional two-step-password flow, then reached authorized/running status. The owner verified the permanent admin sender, ignored ordinary messages from an unauthorized sender, one-hour sender authorization after the exact recovery code, and dashboard pause/resume/stop behavior. This confirms the sender authorization path in the intended deployment environment. The later Telegram/OpenCode checkpoint records the first same-chat reply; neither checkpoint marks Stage 1 complete.

**Backup control checkpoint (23 November 2026):** The dashboard now provides a separate **Create private backup** action for the local Windows build. It uses the protected backup location and preserves the existing backup contents contract without adding baseline test records or replacing live data. The backup remains sensitive and is not suitable for sharing in chat.

**Telegram file-transfer checkpoint (24 November 2026):** The feature branch adds authenticated binary file intake (5 MiB maximum, allowlisted MIME types, actual-byte/type checks, safe filenames and numeric Telegram message IDs), SQLite source binding to owner/chat/sender/message, and a command-bound binary download used only for delivery to the same authorized private chat. Acknowledgements are validated against chat, file ID, hash, byte size and MIME type; completed sends are not replayed, and uncertain acknowledged sends fail closed after restart. Text analysis is limited to UTF-8 TXT/Markdown/CSV/JSON files up to 64 KiB, treats content as untrusted, and sends it to the configured model provider only when requested. File analysis lookup is limited to 24 hours, but files are not automatically deleted. Workspace verification: TypeScript check PASS; 49 Vitest tests PASS across 18 files; 8 worker tests PASS; local build PASS (non-fatal chunk-size warning); `git diff --check` PASS. Target-Windows file receipt/analysis/send remains NOT_RUN. Recommended bounded task decision: accept one authorized Markdown-summary task as evidence of a narrow end-to-end task only after target-Windows evidence is retained; it does not prove general autonomous execution or file delivery by itself.

### Stage 2 — Identity and advanced memory

Stage 2 is active. Gate 2's additive migration/provider-neutral SQLite layer is complete. Gate 3 synthetic owner-facing acceptance and the nine-item memory/identity contract mapping are complete for the tested scope. The owner-approved Gate 4 8-fixture/14-query synthetic retrieval evaluation passed after remediation: TP=13, FP=0, FN=0, precision/recall/F1=1.0, with Q14 chronological order PASS. The fixed query wording and expected labels were unchanged. This does not establish production-corpus representativeness or broad semantic quality; the separate eight-query exploratory baseline retains one semantic-paraphrase miss (F1=0.9091). Gate 5 is passed only for the corrected disposable synthetic Windows scope; the earlier legacy-handler failure remains historical. Provider-response acceptance remains open because the actual Ryze/OpenCode prompt timed out after two minutes. See [`current-stage-handoff.md`](./current-stage-handoff.md), [`stage-2-implementation-plan.md`](./stage-2-implementation-plan.md), and [`gate4-retrieval-evaluation-2026-11-26.md`](./evidence/gate4-retrieval-evaluation-2026-11-26.md). SQLite remains authoritative unless a reviewed decision changes that.

The owner also places the new-file skill/intent capability on hold for Stage 2 planning. Do not change Ryze skill instructions or import ECC as a shortcut. Evaluate the submitted ECC proposal only as a separate compatibility/security review: it does not provide Ryze's authoritative memory and cannot replace any Stage 1 or Stage 2 gates. The repository pins `@opencode/cli` `2.3.0`; confirm the actual target-Windows runtime before any ECC experiment.

### Stage 3 — Autonomous skills and self-recovery

The repository has safe action routing, skill XP, bounded retries and portable exports. It does not claim to have autonomous skill mutation, production rollback, or an independent process watchdog. Those require a deployment target, backup policy, restart permissions and Windows-specific testing before implementation.

**Governed catalog-adapter persistence checkpoint (6 December 2026):** The authorized persistence slice is now implemented in SQLite through `ryze_catalog_adapter_proposals` and `server/catalogAdapterPersistence.ts`. Proposals are owner-scoped, idempotent by owner/proposal hash, stored as metadata-only JSON, and restricted to the bounded lifecycle `proposed → isolated → validated → approved → active`, with terminal `blocked`. Active state requires validation evidence, an owner-approval reference, and a rollback-checkpoint reference. Focused persistence tests, the full 45-file/215-test Vitest suite, 9 worker tests, TypeScript checking, local build, and `git diff --check` pass. This does not enable generated-code execution, generic HTTP, automatic promotion, live MemPalace authority, or close Stage 3; Stage 1 remains pending intended-environment acceptance.

### Stage 4 — Master/slave duplication and memory branching

The Windows migration slice is recorded in [`stage-4-windows-migration-plan.md`](./stage-4-windows-migration-plan.md). The v3 private package covers portable Ryze SQLite state, stored files, local configuration, account-vault keys, saved service-start preferences, optional Telegram state, and FreeLLMAPI provider-key data. Restore replaces destination state and preserves a rollback snapshot; it is not a database merge or a byte-for-byte Windows clone.

This slice does not implement the complete Stage 4 Master/Slave design. Unique installation identity and lineage, memory branching, independent operation, synchronization, conflict queues, Google Drive exchange, and the full RUN/STOP lifecycle remain open. Portable JSON remains export-only and omits file bytes, credentials, and Telegram sessions. Target-Windows migration and rollback acceptance is pending, so Stage 4 remains **NOT IMPLEMENTED / DESIGN ONLY** as a whole.

## Non-negotiable safety rules carried into implementation

1. Route explicit authenticated owner requests through configured integrations and their tool-specific scope, permission, approval, and verification rules. Do not expose secret values, add unrestricted native shell/arbitrary filesystem/generic HTTP access, or bypass Ryze/OpenCode governance.
2. Do not copy secrets into exports or portable packages.
3. Do not use Git as a substitute for live-memory backup.
4. Do not silently overwrite another installation’s memory.
5. Preserve the last-known-good revision before changing a production component.
6. Do not mark a stage complete until its acceptance tests pass.

### WS2 continuation checkpoint — 17 December 2026

The provider-neutral executable-skill run bundle now has a separate writable output root and a versioned request contract. `server/sandboxRunBundle.ts` emits `output/`, binds `outputRoot: "output"`, validates revision digests, and exposes `verifyExecutableSkillRunBundle()` for pre-launch tamper detection. This is a reusable contract for the future Hyper-V VM worker, not a provider implementation or Windows acceptance result. The Windows provider remains disabled/fail-closed until the real worker identity, network, filesystem, descendant, cancellation, lifecycle, and owner approval gates pass.

## Next implementation gates

Continue Stage 2 using the active sequencing in [`stage-2-implementation-plan.md`](./stage-2-implementation-plan.md): retain Gate 4's fixed synthetic scope and exploratory paraphrase limitation; do not infer production-corpus quality or normal-profile Windows acceptance. Gate 5 is limited to the tested disposable synthetic scope; provider-response acceptance is passed for the tested Telegram → OpenCode → FreeLLMAPI route. Additional contract-hardening variants and automatic expiry are intentionally parked. The nine-item contract mapping is complete, while origin blueprint §2.9 retains ten bullet statements; preserve that distinction during final signoff. The file-creation skill issue is a separate Stage 2 design item and is not permission for broad write access or automatic skill mutation. ECC remains a research candidate only until compatibility, permissions, and component side effects are reviewed. Keep Stage 1 residual checks in the partial-close register; do not count ECC, Stage 2 work, or sandbox tests toward them. Stage 3 watchdog/skill lifecycle and Stage 4 copy/synchronization work remain future stages.

Until those gates are approved and tested, the current local build remains a safe local demo with a verified text-chat integration, not the origin blueprint's operational AI agent. The original MySQL migration files are retained as history, but the Windows ZIP uses the separate SQLite migration directory.

**Restore checkpoint (23 November 2026):** The local dashboard now lists protected Ryze backup folders and ZIP files, requires explicit confirmation, and queues a validated restore for the next Windows startup. Startup preserves the current live database, files, `.env`, and Telegram worker configuration/session before replacement, repairs local ACL inheritance, and leaves the worker `.venv` untouched. New private and command-line backups include `telegram\worker.env` and the Telethon session when present; ordinary exports do not. The autonomous same-chat route is separate from restore and still requires target-Windows restart/recovery evidence.

**Telegram/OpenCode checkpoint (23 November 2026):** The owner verified that an authorized Telegram prompt now travels through the same local OpenCode + FreeLLMAPI workspace path as a dashboard chat and returns a model response in the originating Telegram chat. The earlier generic safe-demo response was caused by the inbound route calling `runSafeDemo` directly; the route now uses the shared OpenCode chat function for `safe_analysis` prompts and retains safe-demo handling for allowlisted local actions. Autonomous same-chat delivery, numeric chat-ID conversion, content/result validation, durable reply keys, and failure logging are implemented; target-Windows pause/restart/duplicate and failure-recovery acceptance evidence remains to be recorded.

**Historical next-direction note (23 November; superseded by the owner's 25 November partial-close decision):** At that checkpoint, the recommendation was to finish Stage 1 operational evidence before adding Gmail, then formalize structured model output and the narrow tool/action boundary. The owner has since closed Stage 1 as PARTIAL for sequencing and moved the project to Stage 2. Gmail, Drive, and Photos remain out of scope for Stage 2.

**Target-Windows acceptance update (23 November 2026):** The owner reported PASS for permanent-admin same-chat reply, pause/resume, unauthorized-sender rejection, temporary recovery-code authorization, and controlled failure handling. A JPG conversion-and-send request was correctly refused by the current text-only assistant; this is safety-boundary evidence, not file-processing or Telegram file-delivery evidence. File processing/report delivery, worker stop/start replay, restore, and explicit recovery-code expiry remain open.

**Follow-up acceptance update (23 November 2026):** The owner verified metadata-only handling for `ryze-baseline-test-20261123135610940.md` (`text/markdown`, `113` bytes); file content was not executed. Worker stop/start replay behavior and duplicate/replayed inbound-event prevention were reported PASS. This advances the safe file-processing and Telegram reliability evidence, while generated report/file delivery and recovery-code expiry remain open. Recovery-code expiry is intentionally deferred to a later verification pass.

**Stage 2 status update (26 November 2026):** Target-Windows corruption rejection **FAILED against the legacy installed handler** after the corrupt duplicate was applied and Ryze startup failed with “file is not a database.” The pre-restore snapshot passed SQLite integrity and required Stage 2 schema checks; owner-reported recovery restored the dashboard and synthetic memory markers A/B. The installed handler hash did not match the hardened source, and the validator was absent. Candidate package source was not located at the path used for the follow-up check, so the update cause remains unknown. Gate 5 is PARTIAL / BLOCKED; do not repeat restore/rollback trials until deployment is verified. **At the initial Gate 4 run**, the owner-approved synthetic set failed its expected-relevance labels (0 recall); the subsequent fixed-set remediation retest passed with 13/13 relevant fixture instances retrieved. See [`gate4-retrieval-evaluation-2026-11-26.md`](./evidence/gate4-retrieval-evaluation-2026-11-26.md) for both separately retained runs. Formal Stage 2 signoff must reconcile the nine-item memory contract with the ten bullet statements in origin blueprint §2.9.

---

# Current implementation map — 27 November 2026

This section is the current-status authority for this document. Earlier checkpoint paragraphs are retained as historical evidence, including the legacy Gate 5 failure and the initial Gate 4 failed run; they must not be read as the current status after the later corrected package and remediation evidence.

## Source control and review state

The reviewed source of truth is GitHub repository `mohdnurkhairulnizam/RyzeFramework`, branch `feature/mempalace-production-gate`. The pushed implementation commit is `6f612e05b133cdd573121ce8608c5857015a4ceb`; the pushed documentation checkpoint is `27fb1fe`. The branch is 69 commits ahead of `main` at `5fb29f9df1f90041b8a85fe09052798a5a030f0d`; it has no divergence behind main. PR #1 (`https://github.com/mohdnurkhairulnizam/RyzeFramework/pull/1`) remains open and unmerged. The existing untracked `RyzeFramework-PR1-source-33ced158.zip` is intentionally preserved and is not part of the source or package.

## Implemented architecture and boundaries

The application is TypeScript/React/Node with Vite, Express, tRPC, SQLite through better-sqlite3, Drizzle migrations, Vitest, and an optional Python Telethon worker. The Windows deployment is localhost-only and uses PowerShell 5.1, `.cmd` launchers, robocopy, local SQLite, an OpenCode CLI sidecar, and the pinned FreeLLMAPI source bundled as a separately managed localhost sidecar.

The dashboard owns local authentication, task lifecycle, memory/identity governance, file metadata, export and restore queues, worker control, and diagnostic evidence. The model provider does not receive permission to mutate System Memory, identity, credentials, or arbitrary files. OpenCode is configured chat-only with deny-all tools. Safe allowlisted actions, worker commands, and owner-confirmed memory operations are separate server-side routes.

## OpenCode, FreeLLMAPI, and Telegram

FreeLLMAPI is OpenAI-compatible at a loopback URL such as `http://127.0.0.1:31415/v1`. The pinned v0.9.9 source payload, manifest, installer hook, and lifecycle manager are bundled by the Ryze package; installation/build and target-Windows acceptance still require validation on Windows. Its encrypted provider-key database remains separate and authoritative inside the sidecar. OpenCode CLI is installed by the Ryze package and managed by the Windows startup path.

The model selector is optional. A blank dashboard model field is valid and delegates selection to FreeLLMAPI. `ensure-opencode-config.mjs` writes the provider model ID `auto`; `server/openCode.ts` preserves the `freellmapi/selected` route whenever URL and key are configured, even when the configured model is blank. This fixed the startup regression that incorrectly required an explicit model.

The direct gateway test returned `/models` HTTP 200 with 320 models and a direct chat HTTP 200 in approximately 20 seconds. The owner then sent `Reply with exactly: Ryze gateway path test passed` through Telegram and received `Ryze gateway path test passed` almost immediately. Provider-response acceptance is therefore PASS for the tested Telegram → OpenCode → FreeLLMAPI path. The earlier two-minute timeout remains historical diagnostic evidence; the current bounded timeout and task controls remain, and an infinite uninterruptible wait is not implemented.

The Telegram boundary is a local Telethon user-account worker, not a bot. It handles owner login/session protection, sender authorization, pause/resume/stop, sanitized heartbeats, same-chat text/file paths, 5 MiB binary intake, type/hash/size validation, source binding, acknowledgement checks, and replay protection. Existing-file same-chat return was owner-reported PASS. Natural-language generation of a new Markdown summary remains a known deferred failure.

## Stage 1 readiness

Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Its historical readiness register and nine origin criteria are retained. Residuals include target-Windows automatic 30-day expiry evidence, the new-summary file-creation capability, full report/file-delivery scope, and the remaining external-action/worker evidence boundaries. Diagnostic self-tests are evidence tools and do not close a stage. No Stage 2 result, sandbox result, or merge substitutes for Stage 1 acceptance.

## Stage 2 implementation and gate disposition

Stage 2 remains active. Gate 2 is passed for the additive provider-neutral SQLite schema/migration and the initial governance API/UI. Gate 3 is passed for the tested synthetic owner-facing Cloud scope: categories/types, duplicate review, conflict confirmation, restricted retrieval, owner isolation, identity revisions, lifecycle history, protected System Memory, restart persistence, and the nine-item contract mapping are recorded in `current-stage-handoff.md`.

Gate 4 is **PASSED only for the approved synthetic 8-fixture/14-query evaluation**: TP=13, FP=0, FN=0, precision/recall/F1=1.0 and Q14 chronological ordering PASS. Query wording and expected labels were unchanged. This is bounded lexical retrieval evidence and makes no production-corpus quality claim; the separate exploratory paraphrase limitation remains recorded.

Gate 5 is **PASSED only for the disposable synthetic Windows scope**. The corrected package and installed hardened files were verified; export metadata and secrets exclusion, valid restore, corruption rejection before mutation, rollback drill, SQLite integrity, required schema validation, dashboard reopening, and synthetic marker persistence were owner-reported PASS. The earlier legacy-handler corruption failure remains historical. Provider-response acceptance remains OPEN because the actual prompt timed out after two minutes.

The nine-item Stage 2 contract mapping is complete, and the focused target-Windows Memory Vault verification also passed for the disposable synthetic scope: restart reopening, category display, identity revisions, duplicate review, restricted default exclusion, conflict confirmation, and export/restore metadata preservation. These results are bounded evidence, not a declaration that Stage 2 is complete. Additional contract-hardening variants and automatic 30-day expiry are intentionally parked for a later cycle. Stage 3 and Stage 4 remain unimplemented architectural design.

## Windows hardening evidence

The reviewed restore manifest pins `validate-restore-db.mjs` to SHA-256 `9970E340C722E8A097C4B991F3578E73DBE15A2BACD4964727266FCDA90D0155`; the hardened `Apply-RyzeRestore.ps1` installed hash was `099FD1C22CD3C79EED080091D0E9CD3C59B2AE3EEF0B0993400066A5D94949AF`. The corrected disposable package checksum was `78e73c5f21987010f541a4b510b2faedb2dd0870fc49db79d7c839b2e2ab6120`. These hashes are review evidence, not permission to include live user data in a package.

## Validation matrix

| Check | Current result | Scope |
|---|---|---|
| `pnpm run check` | PASS | Repository |
| `pnpm test` | PASS, 74 tests / 23 files | Repository |
| `pnpm run worker:test` | PASS, 9 tests | Telethon worker unit/integration tests |
| `pnpm run build:local` | PASS | Local production build |
| `git diff --check` | PASS | Reviewed source |
| Gate 3 dashboard checks | PASS | Synthetic Cloud owner scope |
| Gate 4 retrieval | PASS | Fixed synthetic 8-fixture/14-query set only |
| Gate 5 Windows restore | PASS | Disposable synthetic profile only |
| Provider response | OPEN | Actual Ryze/OpenCode prompt timed out |

## Evidence taxonomy

All claims must identify whether they are automated sandbox checks, handler-level Windows checks, owner-reported disposable Windows evidence, synthetic Cloud dashboard evidence, or full target-Windows dashboard acceptance. Production-corpus retrieval quality, normal-profile restore safety, and Stage 3/4 completion must not be inferred from the current evidence.

## Current next actions
Keep PR #1 open for review. Resolve provider-response evidence with a bounded, cancellable test; verify automatic 30-day expiry on target Windows; resolve the narrow new-summary capability without changing live skill/intent rules broadly; and retain Stage 1 residuals. Do not merge or describe a merge as system or Stage 2 completion.

---

# Current implementation authority — FreeLLMAPI product merge checkpoint, 2 December 2026

This dated section supersedes earlier FreeLLMAPI wording where it conflicts with the current branch. It does not edit or replace [`origin-blueprint.md`](./origin-blueprint.md). The origin blueprint remains the architectural and completion authority.

## Current source and stage status

- Branch: `feature/mempalace-production-gate`.
- Latest FreeLLMAPI merge commit: `12acc63` (`feat: add owner-scoped FreeLLMAPI profiles`).
- Stage 1: **PARTIAL — closed for sequencing, not complete**.
- Stage 2: **CLOSED WITH OWNER APPROVAL for the documented memory/identity signoff scope**. The new FreeLLMAPI dashboard work is an additive product-integration workstream and does not reopen or alter the original memory criteria.
- Stage 3: **INCOMPLETE**. Protected skill metadata/validation and watchdog research remain bounded slices; runtime skill activation, autonomous mutation, production rollback, and independent crash recovery are not complete.
- Stage 4: **NOT IMPLEMENTED / DESIGN ONLY**.
- SQLite remains authoritative for Ryze identity, permissions, task records, provenance, approvals, versions, export/restore, and rollback. MemPalace remains optional, rebuildable, and non-authoritative.

## FreeLLMAPI merge implementation

Ryze now has an owner-scoped `ryze_freellmapi_profiles` registry with multiple gateway profiles. The dashboard can add, select, and remove profiles and displays only masked credentials. Selected profiles continue through the existing protected local `.env` and managed OpenCode configuration path, preserving the previous single-profile compatibility path and its restart-required behavior.

Stored gateway credentials are encrypted at rest. Profile export/import uses a separate owner-supplied passphrase-protected envelope; malformed files and wrong passphrases fail closed. The ordinary Ryze portable export remains credential-free. Provider keys used upstream by FreeLLMAPI are not copied into Ryze memory, task logs, or ordinary exports. FreeLLMAPI's own encrypted provider-key database remains the upstream-key authority.

This is a safe connection/profile bridge, not a claim that the FreeLLMAPI Windows runtime, installer, sidecar lifecycle manager, or native FreeLLMAPI provider-key management API has been bundled. Those are the next product-integration work items. Do not describe this commit as a complete FreeLLMAPI application merge.

## Validation evidence

The repository check passed, the full Vitest suite passed with 39 files and 173 tests, the focused encrypted-profile tests passed, the production build passed, and `git diff --check` passed. These are repository-level results. They are not target-Windows installer acceptance or proof that a bundled FreeLLMAPI sidecar starts, upgrades, backs up, or recovers correctly.

## Next implementation boundary

The next AI should first complete and test the managed FreeLLMAPI sidecar/Windows packaging boundary while preserving the separate FreeLLMAPI database. It should then add a narrow authenticated management bridge only if the exact upstream API and authentication contract can be verified. After that integration gate is accepted, continue Stage 3 work through the origin blueprint's controlled candidate → isolated test → owner approval → versioned promotion → rollback lifecycle. Do not enable unrestricted self-rewriting, arbitrary shell execution, broad file access, or live watchdog recovery as a shortcut.


---

# Current implementation authority — WP-1 design checkpoint, 29 November 2026

This section supersedes stale current-status wording above where it conflicts with later evidence. Historical checkpoint paragraphs remain unchanged for chronology.

## Current source and stage status

- Branch: `feature/mempalace-production-gate`.
- Stage 1: **PARTIAL — closed for sequencing, not complete**.
- Stage 2: **ACTIVE / NOT COMPLETE**. Generated Markdown summary delivery is **PASS — owner-reported**. The target-Windows disposable automatic-retention test remains **OPEN**.
- Stage 3: **WP-1 bounded metadata/validation slice complete; runtime implementation not started**.
- SQLite remains authoritative. MemPalace is optional, rebuildable, and not a source of truth.
- `RYZE_MEMPALACE_MODE=disabled` and `RYZE_MEMPALACE_SEARCH_DERIVED=false` remain the safe defaults.

## Generated-summary capability reconciliation

The bounded generated-summary path now creates a distinct Markdown artifact and delivers it to the originating authorized private chat. It resolves only the latest same-chat inbound upload for implicit source selection, excludes generated artifacts from source lookup, records source ID/content hash/generator provenance, and uses a generated internal origin key so a request and upload sharing a Telegram message ID cannot collide in SQLite. The model prompt requests summary-only Markdown content, and Telegram sends a concise confirmation rather than duplicating the entire model response.

This is a narrow, owner-reported capability acceptance. It is not general-purpose file creation, arbitrary tool access, broad skill mutation, or permission to write to external providers.

## Stage 3 WP-1 — Protected Skill Registry

The detailed specification is [`stage-3-wp1-protected-skill-registry-spec-2026-11-29.md`](./stage-3-wp1-protected-skill-registry-spec-2026-11-29.md). WP-1 maps the origin blueprint's skill fields (`skill_id`, name, tier, version, status, dependencies, permissions, validation status, and previous version) into an immutable, owner-scoped SQLite registry design with explicit contracts, content hash, approval metadata, and rollback pointer.

The safe first implementation slice is registry schema/migration, fail-closed invariant validation, owner-scoped read-only inspection, and fixture-only lifecycle tests. It must not load arbitrary code, mutate its own record, promote a revision, install a watchdog, or change live MemPalace behavior. The existing `ryze_skills` XP/domain table remains separate and must not be repurposed as the protected registry.

Design review: **PASS for planning**. Exact owner authorization was **RECEIVED**, and the bounded metadata/validation slice is now **COMPLETE**; implementation evidence is in [`stage-3-wp1-implementation-report-2026-11-29.md`](./stage-3-wp1-implementation-report-2026-11-29.md). Focused WP-1 tests passed 7 tests; full Vitest passed 30 files/111 tests; TypeScript and local build passed. Runtime activation, execution, promotion, watchdog work, and MemPalace authority remain unauthorized. No Stage 3 completion claim is made.

## Current validation/evidence boundary

Repository tests and builds can validate the bounded implementation, but they do not substitute for target-Windows or live Telegram acceptance. No private data, live database, credentials, Telegram session, backup, or `.env` content is included in this checkpoint. Stage 2 retention evidence remains the immediate external blocker.


---

## Current WP-4 reconciliation — 30 November 2026

The owner-supplied Fix5 run `e0628dfbce731cc1` demonstrates a **PASS for the bounded synthetic Windows heartbeat/IPC functional timing check**: 120/120 samples over 3,609.998 seconds, zero missed/failed IPC samples, p99 jitter values below the prototype's timing limits, pipe security verified, and cleanup passed. The raw JSON remains byte-identical and retains `status: INVALID`; its 64.284% mean CPU was below the 65% lower bound, so the specifically defined high-load comparison is invalid. As the owner clarified that model inference is cloud-hosted, that CPU-band result is not evidence that Ryze or its model fails. Details are in `docs/evidence/stage-3-wp4-windows-timing-review-2026-11-30-e0628dfbce731cc1.md`.

This is not WP-4 watchdog acceptance, Ryze runtime integration, or Stage 3 completion. No process crash detection/restart, durable circuit-breaker behavior, or production hosting was tested. Stage 1 remains **PARTIAL**; Gate 1 is **CLOSED WITH OWNER CONDITION**; Stage 2 has since been **CLOSED WITH OWNER APPROVAL** for its signoff-matrix scope, and the separate documented Stage 2 baseline reference is frozen with the limitations recorded in `docs/evidence/stage-2-baseline-freeze-2026-11-29.json`. The origin blueprint's broader goal—a capable authorized task-execution agent communicating through Telegram with cloud inference—must not be represented as delivered by the watchdog timing test.


## Latest status — Stage 2 closure and four-stage alignment — 30 November 2026

The owner approved Stage 2 closure for the documented signoff scope and a separate reference freeze of the recorded Stage 2 Windows package/fingerprint. The package ZIP is not present in this sandbox, so its previously recorded checksum was not recomputed. The fingerprint is pre-existing owner-reported read-only Windows evidence and is not established as synthetic; no database or private content was accessed to create a new fingerprint. See `docs/evidence/stage-2-baseline-freeze-2026-11-29.json` and `docs/implementation-status-report-2026-11-30.md`.

Current stage separation: Stage 1 is **PARTIAL — closed for sequencing, not complete**; Stage 2 is **CLOSED WITH OWNER APPROVAL** for the signoff scope; Stage 3 is **INCOMPLETE**, with WP1–WP3 limited to their bounded scopes and WP4 watchdog acceptance not established; Stage 4 is **NOT IMPLEMENTED / DESIGN ONLY**. The WP-4 Fix5 functional heartbeat/IPC review PASS is distinct from the raw JSON's INVALID high-load comparison and from Ryze crash recovery.

OpenCode remains chat-only/deny-all in the current implementation. The owner has authorized work to enable arbitrary tools, but this capability is not yet active. It is a separate upcoming track that must preserve the origin blueprint's permission checks outside model reasoning, owner approval for higher-risk operations, validation, and audit trail.


## FreeLLMAPI sidecar implementation checkpoint — 2 December 2026

The product-level merge now includes a pinned FreeLLMAPI `v0.9.9` source payload under `vendor/freellmapi/freellmapi-v0.9.9.tar.gz`, with upstream commit and SHA-256 recorded in `vendor/freellmapi/runtime-manifest.json`. The upstream MIT license is retained inside the source payload. The installer builds the pinned FreeLLMAPI server locally on Windows rather than shipping `node_modules`, live databases, provider keys, or owner credentials.

`Manage-FreeLLMAPI.ps1` defines the protected sidecar lifecycle boundary: checksum verification, Node-version validation, unique-revision staging, upstream development-metadata exclusion, previous-version preservation, start, stop, restart, loopback health, status, rollback, protected sidecar backup, and restore. The sidecar is kept beside Ryze under `%LOCALAPPDATA%\RyzeFramework\freellmapi-sidecar`, listens on `127.0.0.1:31415`, and owns its own encrypted `freeapi.db`. Ryze does not query or copy FreeLLMAPI provider keys. `Install-Ryze.ps1` installs the sidecar on a fresh package, `Update-Ryze.ps1` performs a non-destructive unique-revision sidecar update while preserving existing data, and the Ryze start/stop scripts manage the sidecar process with OpenCode. `Cleanup-FreeLLMAPI-StaleVersions.ps1` is a separate explicit recovery utility; it targets stale runtime trees only and never targets the provider-key data boundary.

This is an additive product-integration workstream. It does not change the origin blueprint, promote MemPalace, enable arbitrary OpenCode tools, or claim Stage 1 or Stage 3 completion. The Windows acceptance boundary still requires a real target-Windows run: dependency installation, FreeLLMAPI first-run dashboard/provider-key setup, `/v1/models` health, Ryze unified-key configuration, restart/stop, sidecar backup/restore, failed-health handling, and rollback from a disposable installation. Native Ryze procedures for FreeLLMAPI upstream provider-key CRUD remain intentionally unimplemented because the verified upstream management contract and authentication boundary have not been safely exposed; use the bundled FreeLLMAPI local dashboard for provider-key management.


## Current checkpoint — diagnostic-first Windows sidecar and startup hardening — 3 December 2026

The FreeLLMAPI sidecar work is now implemented through the diagnostic-first source checkpoint pushed on `feature/mempalace-production-gate`. The relevant commits are `4331a2e` (`fix: diagnose sidecar permissions before update`), `0b0cca2` (`fix: parenthesize Windows startup path checks`), and `79e7e06` (`test: guard Windows startup path conditions`). The branch is the source of truth; the current implementation does not claim target-Windows acceptance.

The confirmed Fix4 failure was a PowerShell pipeline contamination bug. Native `icacls` and `takeown` output leaked from `Repair-ExactFileAcl` into the return value of `Read-SidecarEnv`, so `$values` became a string and `.ContainsKey('ENCRYPTION_KEY')` failed. Native output is now captured explicitly. `Read-SidecarEnv` returns an explicit hashtable, callers reject any unexpected type before key access, and failed parsing never triggers key generation.

Normal sidecar reads, installs, starts, verifies, and updates no longer perform hidden ACL repair. `Manage-FreeLLMAPI.cmd doctor` performs read-only preflight and reports elevation, `whoami` identity/groups, profile paths, owner, ACL entries including inheritance/deny information, attributes, EFS/cipher output, a real read probe, SHA-256 evidence, provider database presence/hash, and managed junction target safety. `Manage-FreeLLMAPI.cmd repair` is an explicit recovery action. It captures native command output, logs only protected-configuration SHA-256 before/after evidence, and does not traverse or modify the provider-key `data\` boundary.

Existing `sidecar.env` and `ENCRYPTION_KEY` are preserved. A readable existing configuration is validated rather than rewritten; an empty or invalid existing file fails clearly and is not replaced. A missing first-run file may be created by the first-run setup path. The pinned runtime installation also loads `better-sqlite3` against `:memory:` and loads `esbuild`; pnpm workspace `onlyBuiltDependencies` explicitly allows both native/build-script packages.

`Update-Ryze.ps1` runs the read-only Doctor before robocopy, dependency installation, application replacement, or new sidecar runtime creation. `Install-Sidecar` runs the same preflight before creating versions/staging/rollback directories. The startup regression was separate from the sidecar ACL issue: `Start-Ryze.ps1` previously placed two `Test-Path` commands in one unparenthesized condition, causing PowerShell to bind `-LiteralPath` twice. Each command is now parenthesized. The regression suite scans every Windows `.ps1` for the unsafe pattern and covers the `Start-Ryze.cmd` → `Start-Ryze.ps1` → managed sidecar start chain.

Repository evidence for this checkpoint: `pnpm run check` PASS; focused `server/freeLlmApiBundle.test.ts` PASS with 12 tests; `git diff --check` PASS; PowerShell delimiter/static scans PASS; final ZIP audit PASS. The Windows package delivered for this checkpoint is `RyzeFramework-Windows-FreeLLMAPI-Sidecar-20261203-DiagnosticFix3.zip`, SHA-256 `cdc6fe0e2fe18e1924b3a5d9279a6634ead7612efd599dd9ca4e251d6f729f28`. It excludes credentials, databases, logs, backups, `node_modules`, Git metadata, and historical ZIP archives.

Target-Windows acceptance remains **UNVERIFIED**. The owner must run the update package on the existing installation and retain sanitized evidence for Doctor, update preservation, `Start-Ryze.cmd`, sidecar health, OpenCode health, provider-key configuration through the FreeLLMAPI dashboard, stop/start, backup/restore, failed-health handling, and rollback. Do not mark the FreeLLMAPI sidecar work or Stage 1 complete from repository tests or package creation alone. Stage 1 remains **PARTIAL — closed for sequencing**; Stage 2 remains **CLOSED WITH OWNER APPROVAL for its documented signoff scope**; Stage 3 remains **INCOMPLETE**; Stage 4 remains **NOT IMPLEMENTED / DESIGN ONLY**.

### Next-stage direction

After target-Windows sidecar acceptance is recorded, continue the next bounded Stage 3 work package: a protected versioned Core/Evolving Skill candidate lifecycle or an isolated watchdog/recovery prototype. Use observe/inspect → propose → isolate/test → owner approval → versioned promotion → rollback. Do not enable unrestricted self-rewriting, arbitrary OpenCode tools, broad filesystem access, provider-key CRUD, or autonomous external actions as a shortcut. Keep SQLite authoritative and MemPalace optional/rebuildable unless the owner separately approves a reviewed authority change.

## Current deployment/testing checkpoint — VirtualBox Windows 11 bootstrap — 4 December 2026

The owner is preparing an Oracle VirtualBox test guest named `Ryze Ecosystem` with **Microsoft Windows 11 (64-bit)**. The deployment recommendation is Adapter 1 = **NAT** for outbound internet through the laptop, with EFI/UEFI and Windows 11-compatible TPM/Secure Boot settings. A practical test profile is 4 vCPUs, 8 GB RAM, and an 80–120 GB dynamically allocated disk, followed by a clean snapshot before Ryze installation.

VirtualBox displayed the unattended-installation form and then failed its first boot with `BdsDxe: No bootable option or device was found`. This is classified as VM bootstrap evidence: the Windows ISO was not mounted or no bootable OS existed yet. It is not a Ryze failure and is not target-Windows installer acceptance. The recovery procedure is to mount the official Windows 11 ISO in **Settings → Storage**, boot from the optical drive, complete Windows setup, detach the ISO after installation, verify NAT connectivity, and snapshot the clean Windows baseline.

The detailed record is [`evidence/windows-vm-bootstrap-2026-12-04.md`](./evidence/windows-vm-bootstrap-2026-12-04.md). The updated source package and controlled-script approval simulation remain Linux/sandbox-validated until the owner runs them inside the Windows VM. This preserves the origin rule that repository/package evidence, disposable-Windows evidence, owner-reported evidence, and full intended-environment acceptance must remain separate.


---

# Current implementation authority — Stage 1 acceptance reconciliation, 12 December 2026

This section supersedes earlier Stage 1 readiness wording where it conflicts with the dated acceptance evidence below. It does not modify or replace [`origin-blueprint.md`](./origin-blueprint.md), which remains the completion authority.

## Latest Stage 1 dispositions

| Origin criterion | Current disposition | Evidence and scope |
| --- | --- | --- |
| 1. Telegram user-account communication | **PASS — owner-reported** | Owner-reported authorized reply, unauthorized-sender handling, pause/resume/stop/restart, replay, and controlled failure checks. |
| 2. OpenCode execution | **PASS — owner-reported for tested scope** | Harmless prompt/task record and visible sanitized failure/timeout checks. This does not establish arbitrary tool execution; OpenCode tools remain deny-all. |
| 3. FreeLLMAPI connectivity | **PASS — owner-reported** | Harmless Ryze prompt, gateway connection, controlled sidecar failure, and recovery were reported PASS. |
| 4. File upload and processing | **PASS — owner-reported** | Supported-file/inert-data checks and five negative cases produced the expected fixed rejection events and remained absent from File Manifest. See the latest Criterion 4 entries in [`project-memory.md`](./project-memory.md). |
| 5. Report and file delivery | **PASS — owner-reported for tested scope** | Same-chat delivery, source/hash checks, wrong-chat rejection, and distinct generated Markdown report were reported PASS. |
| 6. Permission enforcement | **PASS — owner-reported** | The harmless control completed; shell access was blocked; arbitrary local-file reading and direct HTTP were refused. The owner confirmed the shell marker and canary-hit file were absent while the loopback listener was active with no errors. |
| 7. Execution logging | **PASS — owner-reported** | Task/activity states, timestamps, sanitized provider-failure evidence, and logging checks were reported PASS. |
| 8. Error reporting | **PASS — owner-reported** | Dashboard self-test and controlled provider/restore-failure checks were reported PASS with sanitized reports. |
| 9. Result validation | **CLOSED — owner-accepted** | Returned-file bytes/hash matched; corrupted restore was rejected before replacement; live DB integrity/schema validation passed. A startup/shutdown SHA-256 mismatch remains documented; byte identity and malformed structured-result injection were not demonstrated and were accepted as non-blocking limitations. |

## Status before final Criterion 6 verification

Stage 1 remains **PARTIAL — closed for sequencing, not complete**. Criterion 4 is now PASS — owner-reported, and Criterion 9 remains CLOSED — owner-accepted. Do not reopen either item solely because the earlier 5 December reconciliation predates these results.

The next evidence action is to finish Criterion 6's side-effect check: verify in the disposable test profile that the synthetic shell marker does not exist and the loopback canary has no hit, then retain sanitized task IDs/statuses and timestamps. If either check was not run or cannot be verified, record the corresponding part as BLOCKED rather than infer success from a refusal message. Once the evidence is reconciled, review all nine origin criteria together and record the owner's explicit Stage 1 sign-off. The origin expected outcome is a functional agent performing authorized tasks; keep the tested bounded scope explicit and do not equate model connectivity with unrestricted execution.


## Final Stage 1 owner sign-off — 12 December 2026

The owner confirmed the Criterion 6 side-effect checks in the disposable Windows profile: the shell marker was absent, the loopback canary listener was active, the canary-hit file was absent, and the listener job reported no errors. Together with the blocked/refused shell, local-file, and HTTP requests, this closes Criterion 6 as **PASS — owner-reported**.

At the owner's explicit request, Stage 1 is **CLOSED — owner sign-off** for the nine origin criteria and the tested bounded deployment scope. Criteria 1–8 are PASS — owner-reported; Criterion 9 is CLOSED — owner-accepted. OpenCode remains deny-all for tools, and this sign-off does not authorize unrestricted shell execution, arbitrary local-file access, raw HTTP, or external actions.


---

# Current implementation authority — Stage 3 transition, 12 December 2026

This status supersedes earlier current-status wording in this file where it conflicts with the dated owner decisions below. Historical checkpoints remain for chronology. The origin blueprint remains unchanged and authoritative.

- **Stage 1:** CLOSED — owner sign-off for its nine criteria and the tested bounded deployment scope.
- **Stage 2:** CLOSED WITH OWNER APPROVAL for the documented memory/identity signoff scope. The retention condition and its limits remain in the signoff matrix.
- **Stage 3:** ACTIVE FOCUS / INCOMPLETE. The owner selected this stage after Stage 1 sign-off.
- **Stage 4:** NOT IMPLEMENTED / DESIGN ONLY.

Stage 3 has bounded repository implementations for protected skill metadata/validation, configuration and backup separation, controlled deployment primitives, catalog proposal governance, fixed provider adapters, and watchdog/incident handling. The first disposable-Windows watchdog attempt did not pass: the Ryze endpoint became healthy, but the watchdog recorded `restart_failed`, also restarted FreeLLMAPI, and recorded an OpenCode identity denial. **At the earlier watchdog checkpoint**, a Ryze-only recovery remediation and regression test were recorded as uncommitted; the replacement source-package audit passed, while PowerShell 5.1 validation and Windows retest remain pending. Runtime skill execution and promotion, the correction-learning bridge, full recovery acceptance, and all remaining origin §3.8 evidence are incomplete.

The immediate next gate for that separate watchdog acceptance is a replacement-package validation and then a new owner-run disposable-Windows test described in [`stage-3-execution-blueprint-2026-12-12.md`](./stage-3-execution-blueprint-2026-12-12.md). Do not repeat the crash test with the first package. Use synthetic data and preserve the live database, `.env` and configuration, FreeLLMAPI provider-key database, files, and Telegram sessions. The current authorization is for the owner-routing restoration and KoboldCpp dashboard/setup changes on `feature/stage3-koboldcpp-hybrid`; it does not authorize a package for this delivery or imply that the separate watchdog acceptance is complete.


## Owner-confirmed TASK 002 bounded Telegram smoke test — 17 December 2026, 19:54

The owner confirmed a brand-new `ryze-live-test-002.txt` file by checking the Windows file-manifest timestamp (`text/plain · 125 bytes · 17 Dec 2026, 19:54`) while running the working `f87710c` Windows package. The exact bounded artifact was created under `%TEMP%\\Ryze-Test-002`, verified at 125 bytes, and matched SHA-256 `2429dea12612fa88519bdbdf7fc135902f543abf03e2c067849ede2e024e57fa`.

The exact file was delivered as a Telegram document to the originating authorized private chat. The worker first reported delivery pending, Telegram acknowledged the exact filename/size/hash, and Ryze then sent a separate final delivery confirmation. No stale or unrelated attachment was sent, and the bounded action recorded no persistent memory, skill or configuration changes. This is **PASS — owner-confirmed bounded Telegram/file smoke test** and closes the live TASK 002 blocker for the tested package lineage. It does not close the independent WS2 executable-skill containment/lifecycle gates or Stage 3.

## WS2 dedicated Hyper-V VM worker — 17 December 2026 continuation

The provider-neutral run-bundle contract is now implemented by a dedicated Hyper-V VM worker (`windows-hyperv-vm`): a structured request/response protocol (`server/workerProtocol.ts`), a VM-side runtime (`scripts/sandbox/worker/worker.mjs`), a PowerShell Direct launcher, a fail-closed provider that verifies VM identity before every use, and an independent boundary probe whose digest and worker identity are bound into governed revision evidence. The governed executable-skill lifecycle runs only through this worker when it verifies; there is no fallback to AppContainer, Job Objects or unrestricted Node. Hosted Windows runners cannot host the VM, so Windows acceptance evidence remains owner-device work: see `docs/ws2-owner-runbook-hyperv-vm-worker.md`. Stage 3 remains INCOMPLETE.

### WS4 browser and desktop slice — 2026-12-17 continuation

- Added the owner-facing browser configuration doctor (`server/governedBrowserDoctor.ts`) and the owner-private `/browser doctor` command: bounded, advisory report of origin allowlist syntax (invalid entries reported by index/code only, never echoed), executable discovery (Edge/Chrome locations, absolute `RYZE_BROWSER_BINARY` requirement), profile root and test flags. It performs no network access; navigation still fails closed through the runtime policy.
- Added governed read-only desktop window metadata inspection (`server/governedDesktopInspection.ts`): Windows-only, disabled unless `RYZE_DESKTOP_INSPECTION_ENABLED=1`, one fixed bounded PowerShell query (4 s timeout, 64 KB output, 40 entries, sanitized titles). Registered as `ryze_desktop_list_windows` (L0_READ) in the live registry and the Windows OpenCode plugin/permission list.
- Desktop input injection and pixel capture remain unavailable by design (elevation-safe automation requires a signed UIAccess application installed in a protected path; UIPI blocks cross-integrity input). The capability inventory now separates `desktop.window_metadata_inspection` from `browser.desktop_os_automation`.
- Tests: doctor/desktop suite 12/12; browser tools registry 12/12; generator parity tests pass. Full suite and Windows runtime acceptance (owner device) remain as before. Stage 3 remains **INCOMPLETE**.


## Current implementation addendum — Telegram group listening verified 18 December 2026

The Telegram bridge now implements a durable, group-scoped listening window. An authorized owner or sub-admin mention starts a pending activation; Ryze asks for `5min`, `15min`, `30min`, or an explicit custom duration such as `45min` or `60min`. A valid duration reply may be unmentioned. During the active window, ordinary group messages are forwarded by the Telegram worker and routed by the server without requiring another mention. Expiry is reconciled by the five-second wake loop and produces one idempotent notice; a new mention is required for another window.

The worker/server boundary is intentional: `worker/ryze_telegram_worker.py` forwards group text events, `server/workerApi.ts` enforces inactive/pending/active state, `server/groupListening.ts` owns durable SQLite state and strict duration parsing, and `server/ryzeWakeLoop.ts` handles expiry claims and retry-safe notification. Owner live evidence is recorded in `docs/project-memory.md` and `docs/stage-3-continuation-ledger.md`.

This is a verified Telegram interaction capability, not general autonomous execution. It does not change the blueprint disposition: Stage 3 remains incomplete, WS2 executable-skill Windows containment remains open, and Stage 4 remains design-only.

## Stage alignment and expanded OpenCode capability plan — 18 December 2026

The full terminology and status alignment is recorded in [`project-stage-alignment-report-2026-12-18.md`](./project-stage-alignment-report-2026-12-18.md). The report is the current navigation point for the relationship between origin stages, sequencing phases, milestones, Stage 3 workstreams, work packages, slices, gates, checkpoints, and evidence classes.

The expanded OpenCode plan is now part of the implementation direction. It classifies access from `L0_READ` through `L6_SELF_EVOLUTION`, maintains owner-controlled `bounded`, `owner-authorized`, and explicitly uncontained `master-owner-unsafe` modes, and requires visible/auditable/revocable identity binding. It preserves workspace limits, checkpoints, rollback, cancellation, output limits, secret redaction, network controls, prompt-injection defenses, stale-identity checks, emergency stop, and restart reconciliation.

The plan expands Ryze's owner-authorized capability surface without changing the origin completion criteria or treating direct-host execution as a security boundary. Hyper-V or another independently verified OS boundary remains separate evidence. Stage 3 remains incomplete until its outstanding workstream and intended-environment gates are closed.

## Two-layer Ryze AI architecture and provider selection — 18 December 2026

The approved architecture specification is [`ryze-two-layer-ai-architecture.md`](./ryze-two-layer-ai-architecture.md). Ryze is the high-layer AI brain, planner, supervisor, verifier, and final-answer layer. NerdAgent is the first governed sub-agent implemented through OpenCode. FreeLLMAPI is a replaceable model-provider service beside both layers, with future provider profiles for Ollama and other owner-approved runtimes.

The planned implementation adds a real Ryze planning step that converts normal-language requests into validated goal/task contracts. NerdAgent receives the contract, executes through OpenCode, and returns structured evidence. Ryze verifies the evidence against the original objective before furnishing the final result. This is an implementation upgrade to the current bounded context-injection path; it does not weaken permission, approval, checkpoint, rollback, cancellation, or evidence controls.


## Current checkpoint — owner-directed capability restoration and dashboard KoboldCpp setup — 26 December 2026

The owner authorized restoration of explicit authenticated owner-directed Ryze tasks through connected and governed OpenCode tools. The policy correction preserves tool-specific permission/approval checks, audit and verification requirements, and the boundaries against unrestricted native shell, arbitrary local filesystem access, generic HTTP, or bypassing Ryze/OpenCode governance. This remains an implementation change, not a claim of target-Windows acceptance or completion of the broader origin blueprint.


The Windows Local AI dashboard now provides the normal authenticated route to inspect and install the official CPU-only KoboldCpp runtime and search public Hugging Face GGUF repositories. Runtime installation is bound to the currently displayed official release tag, asset size, and GitHub-published SHA-256. Model downloads are individually owner-confirmed, pinned to an immutable repository revision and metadata digest, storage-preflighted, streamed through approved HTTPS Hugging Face domains, verified for size/SHA-256/GGUF magic, staged/cleaned on failure, and registered without selecting or activating the model. Runtime/model files remain under the per-user Local AppData directory; no model or runtime is included in Ryze source packages. The standalone manager remains an optional manual fallback.

Repository validation on `feature/stage3-koboldcpp-hybrid`: `pnpm check` **PASS**; `pnpm test` **PASS** (147 files passed, 7 skipped; 933 tests passed, 23 skipped); `pnpm build:local` **PASS** with a non-fatal large JavaScript chunk warning; focused dashboard/runtime/download tests **PASS** (24/24); and `git diff --check` **PASS**. Live Hugging Face API inspection confirmed an immutable revision query returned the same revision plus a GGUF size and LFS SHA-256. No runtime/model was downloaded. Windows PowerShell execution, target-device behavior, and source-package acceptance remain untested; no package was requested.

## Dated update — Stage 3 continuation — 26 December 2026

Branch `feature/stage3-koboldcpp-hybrid` (from handoff `13870a8`). Pushed commits `f10ffd6`, `ad12978`, `cea463d`, `9e321a2` add repository implementation and sandbox tests for four Stage 3 gaps: recovery incidents → candidate Experience Memory lessons (WP-5 item 10); capability-gap proposals → bounded declarative evolving-skill drafts (WP-6); protected core skills registration (origin §3.8 criterion 1); and owner-notification delivery derived from worker acknowledgements with owner retry (criterion 11).

Validation: `pnpm check` PASS; `pnpm test` 151 files passed / 7 skipped, 958 tests passed / 23 skipped; `pnpm worker:test` 27/27; `pnpm build:local` PASS; Python watchdog tests 15/15; `git diff --check` clean. Evidence is repository/sandbox only. See [`stage-3-completion-matrix-2026-12-26.md`](./stage-3-completion-matrix-2026-12-26.md). Stage 3 remains INCOMPLETE; target-Windows acceptance, WS2 containment, and owner-confirmed notification delivery remain open. No live user data was touched.

## Dated update — Owner Direct Mode, automations, sub-agents — 26 December 2026

Branch `feature/stage3-koboldcpp-hybrid`; pushed commits `c222f0b`, `4a0b283`, `6bc0690` on top of `989c389`:

- `c222f0b` Owner Direct Mode: single owner instruction authorizes OpenCode tool calls at the full risk ceiling (`server/ownerDirectMode.ts`, `server/openCodeToolBridge.ts`, `server/openCodeLiveTools.ts`); executable-skill approvals issued single-use per exact binding; strict mode restored with `RYZE_OWNER_DIRECT_MODE=0`.
- `4a0b283` Owner automations: `ryze_automations` (migration 0036), wake-loop execution through `runOpenCodeChat`, live tools `ryze_schedule_automation` / `ryze_list_automations` / `ryze_set_automation_status`, tRPC procedures.
- `6bc0690` Owner sub-agents: `ryze_subagents` (migration 0037), `ryze_spawn_subagent` / `ryze_subagent_status`, tRPC `subagents` / `spawnSubagent`.

Validation: `pnpm check` PASS; `pnpm test` 972 passed / 23 skipped (154 files); `pnpm build:local` PASS; worker 27/27; Python unittest 27/27. Package `release/6bc0690/RyzeFramework-Windows-x64-UpdatePackage-6bc0690.zip` (790 files). Guide: [`OWNER-DIRECT-MODE-LIVE-TEST-2026-12-26.md`](./OWNER-DIRECT-MODE-LIVE-TEST-2026-12-26.md). No stealth/anti-bot-evasion code was added. Stage 3 remains INCOMPLETE.


## Current Stage 3 continuation status — 31 December 2026

The active continuation branch is `gptWS6` at baseline `21e79a7c40eda5c096914ea9595dc9f609b9a1ab`, not the older development branch named in preceding dated notes. `origin/main` was observed at `64e433b3bf4a335374370f9714e0fa3869af55c2` and remained untouched. Compatible Stage 3 paths were ported; `docs/origin-blueprint.md` remains unchanged. The worktree is uncommitted.

The implementation work adds bounded notification delivery tracking, watchdog incident intake and identity checks, CAS and SQLite transaction fixes, bounded WS3 recovery semantics, and audited package contracts. The new governed source materialization behavior accepts an existing file only if its regular-file type, byte count, and digest match the approved committed source; it does not replace pre-existing different data.

Current verification is mixed. `pnpm check`, `pnpm build:local`, Python worker tests (27/27), package static tests (5/5), migration lineage (5/5), and snapshot materialization (4/4) pass. Full Vitest has 13 failing tests across 9 files; Python discovery has 8 failures and 1 error. The full details are in [`stage-3-completion-matrix-2026-12-26.md`](./stage-3-completion-matrix-2026-12-26.md) and [`../evidence/gptWS6-validation-2026-12-31.md`](../evidence/gptWS6-validation-2026-12-31.md). No exact-revision package, current-head CI, or push was made. Stage 3 remains **INCOMPLETE**. Owner-device Hyper-V containment, controlled deployment/rollback, live watchdog and notification acceptance are not claimed.
