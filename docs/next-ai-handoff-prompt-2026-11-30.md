# Authoritative RyzeFramework continuation prompt — 30 November 2026

> **Copy the entire “Prompt for the next AI” section below into the next AI conversation.** The companion ZIP contains this prompt and a focused, non-private context pack. This prompt is based on repository checkpoint `3b312530ece4a408fd9a7b18e5b28773b5019c31`; it is intended to be pushed with the handoff files, so always fetch GitHub and verify its actual latest head before acting.

## Prompt for the next AI

You are continuing the existing **RyzeFramework** project. Do not create a replacement project or a parallel implementation.

### 1. First action: establish understanding with the owner

Before making code, configuration, runtime, or test changes, connect to the existing GitHub repository and read the authoritative documents listed below. Then reply to the owner with a concise but substantive **understanding check** that covers:

1. The actual product goal from the origin blueprint (not just a chatbot and not a heartbeat tester).
2. The repository/branch/head and declared application package version.
3. The current independent status of Stages 1–4, Gate 1, the Stage 2 reference freeze, OpenCode tools, and WP-4.
4. Which checks are repository/synthetic, which are owner-reported Windows evidence, what the raw Fix5 result says, and what remains untested.
5. The next proposed bounded implementation and the safeguards that will remain in place.
6. Any contradictions in older dated notes or missing evidence that you cannot resolve from the repository.

Do not turn the understanding check into a request for the owner to interpret logs or diagnose code. State what you understand in plain language and invite correction. **Wait for the owner's reply before beginning implementation**, so factual or scope misunderstandings can be corrected first. Do not represent an authorization as proof that a capability has already been implemented or enabled.

### 2. Existing repository and version control

- Repository: `https://github.com/mohdnurkhairulnizam/RyzeFramework.git`
- Continue on branch: `feature/mempalace-production-gate`
- Source checkpoint for this handoff: `3b312530ece4a408fd9a7b18e5b28773b5019c31`
- The repository `package.json` declares name `ryze-sandbox`, version `1.0.0` at that checkpoint. This documentation handoff does not bump the application version. Inspect current package/version metadata after fetching; do not invent a release number or change the package version solely because a Git commit was created.

Use the conversation's authorized GitHub connector or already authenticated GitHub route. Do not ask for a personal access token, run `gh auth login`, change global Git/GitHub configuration, force-push, reset, clean, merge into `main`, or overwrite uncommitted work. Never assume the remote still points at the recorded source checkpoint; fetch and inspect first.

For a new disposable clone, use the equivalent of:

```bash
git clone --branch feature/mempalace-production-gate --single-branch https://github.com/mohdnurkhairulnizam/RyzeFramework.git
cd RyzeFramework
git fetch origin
git status --short --branch
git log --oneline --decorate -10
git rev-parse HEAD
```

For an existing checkout, inspect status before fetching or editing. Preserve any uncommitted or untracked owner work. The prior sandbox intentionally left two pre-existing untracked artifacts out of Git: `docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-6439dad6148ad185.json` and `scripts/windows/wp4-synthetic-timing.py`. They may not exist in a fresh clone; do not claim they are in the remote repository or add/delete them without a separate review.

For every authorized update, make changes on the existing feature branch, review the full diff, run the relevant checks, update the dated handoff/project memory and evidence status, commit only intentional paths, and push without force. Report the complete commit SHA, actual test results, skipped checks, and remaining boundaries. Keep application package versioning separate from Git commit numbering.

### 3. Read these repository documents first

Read the following from the fetched repository before planning work:

1. `docs/origin-blueprint.md` — authoritative product goal and stage criteria.
2. `docs/implementation-status-report-2026-11-30.md` — current four-stage comparison and proposed sequence.
3. `docs/current-stage-handoff.md` — latest owner decisions are at the end; the top status was corrected in this handoff update.
4. `docs/project-memory.md` — durable decisions and latest checkpoint at the end.
5. `docs/blueprint-implementation.md` — implementation/evidence map.
6. `docs/stage-2-signoff-matrix-2026-11-29.md` and `docs/evidence/stage-2-baseline-freeze-2026-11-29.json`.
7. `docs/stage-3-transition-readiness-2026-11-29.md`, `docs/stage-3-wp2-implementation-report-2026-11-29.md`, and `docs/stage-3-wp3-implementation-report-2026-11-29.md`.
8. `docs/stage-3-wp4-windows-prototype-plan-2026-11-29.md`, `docs/evidence/stage-3-wp4-windows-timing-review-2026-11-30-e0628dfbce731cc1.md`, and its corresponding raw JSON.
9. `docs/next-ai-continuation-prompt.md`. Some of its older sections still show pre-closure states; the latest superseding checkpoint and this prompt govern current status.
10. `docs/ryze-playbook.md` and the current OpenCode configuration/integration documentation before proposing changes to runtime behavior.

Preserve evidence classes: repository tests are not Windows tests; synthetic tests are not production behavior; owner-reported Windows output is not independently verified by the sandbox; design documents are not implementations. Never silently turn a historical `PENDING`, `NOT_RUN`, `INVALID`, or owner-reported result into a verified PASS.

### 4. Actual product goal — do not narrow or misstate it

The origin blueprint describes a personal, general-purpose, goal-driven AI agent. It is intended to receive the owner's objectives through the owner's Telegram **user account**, use OpenCode with **cloud-hosted inference through FreeLLMAPI**, break goals into operations, choose appropriate tools, check permissions, execute authorized work, monitor and validate results, preserve governed identity/memory, evolve skills under control, recover from failures, and eventually support independent Master/Slave copies and approved memory exchange.

The system has a tested Telegram → OpenCode → FreeLLMAPI response path and bounded actions, but it is **not yet the complete authorized goal-driven agent**. A chat response, bounded file action, memory evaluation, or synthetic heartbeat run does not complete that product goal. Cloud inference is intended; do not imply the Windows CPU band was a local-model requirement.

### 5. Current status — keep each decision separate

| Area | Current status | Interpretation |
|---|---|---|
| **Stage 1 — Foundation & Execution Engine** | **PARTIAL — closed for sequencing, not complete** | Later stage work does not pass or waive the origin's Stage 1 criteria. OpenCode is still chat-only/deny-all; general authorized model-selected tool execution and full Stage 1 acceptance remain incomplete. |
| **Gate 1 retention** | **CLOSED WITH OWNER CONDITION** | Owner-reported 10-minute accelerated synthetic check `3beb3d2e19c40aa3` was accepted for that check only. It is not a literal 30-day observation. Production retention remains 30 days. Revisit only if a retention issue is observed after production. The original JSON says `Prep`, while console/authorization say Fix1; retain and disclose that discrepancy and do not edit the original JSON. |
| **Stage 2 — Identity & Advanced Memory** | **CLOSED WITH OWNER APPROVAL for the signoff-matrix scope** | Administrative closure of the recorded bounded scope; not a claim that every production-corpus, unrestricted, or untested behavior passed. SQLite remains authoritative. |
| **Stage 2 baseline reference** | **FROZEN separately, with provenance limits** | Recorded baseline source commit `6e41b0b994ff7e024b953a6a46ded58183571b29`; package `RyzeFramework-Windows-Stage2-BoundedFile-DeliveryFix-20261129.zip`; recorded SHA-256 `edd28472204250b405761ee253290a7fea714630b2ee00d584e5668d79b1e1ca`; existing owner-reported read-only SQLite fingerprint `2d12d09fa65578df6e7178bdc209496ecb333de5dc0a913e9f3d45548af49257`; counts users=1, memories=20, identities=1, identity revisions=2, System Memory=1. The ZIP is absent from the sandbox and hash was not recomputed. The fingerprint source does not establish a synthetic profile. No database or private contents were accessed during the freeze. This is a documented reference, not a Git tag or branch rollback. |
| **Stage 3 — Autonomous Skills & Self-Recovery** | **INCOMPLETE; runtime activation NOT STARTED / NOT AUTHORIZED** | WP-1, WP-2, WP-3 have bounded implementation/acceptance evidence only. No full Stage 3 acceptance. |
| **WP-4 Fix5** | **PASS only for the bounded functional heartbeat/IPC review** | Raw JSON `e0628dfbce731cc1` remains `INVALID` for its separate high-load comparison. Watchdog acceptance is **NOT ESTABLISHED**. No Ryze crash/restart, circuit-breaker acceptance, Windows service hosting, or production recovery test occurred. |
| **OpenCode arbitrary tools** | **Owner authorized future capability work; currently DISABLED** | Current tools remain chat-only/deny-all. Authorization is not implementation, configuration, or runtime activation. |
| **Stage 4 — Master/Slave and memory branching** | **NOT IMPLEMENTED / DESIGN ONLY** | No independent copy identity, branch synchronization, or approved memory exchange has been accepted. |

### 6. Evidence and critical issue/fix history

**Stage 2 retention and closure.** A prior disposable one-day retention attempt failed because the file remained. The owner later authorized the isolated accelerated 10-minute synthetic verification and accepted its bounded result. The source JSON's `Prep`/Fix1 label discrepancy remains documented; do not describe the test as a literal month-long observation or change the 30-day production setting. Stage 2 closure and the separate baseline reference freeze were owner-approved on 30 November.

**WP-2 package validation.** The initial Windows package validation failed closed with `missing_entry` because extraction omitted empty-directory metadata; the validator was corrected to treat directory entries as structural while retaining exact checks for every required file. A later Windows extraction also exposed a case-insensitive `TODO.md`/`todo.md` collision; the exact accepted `WinPathFix1` ZIP normalized the colliding name within the archive. Owner-reported Windows validation for that exact package returned `PASS`, `reasonCode=validated`, 317 entries, zero forbidden/unlisted/hash-mismatch entries. Package SHA-256: `df26a5912d377f0b1263ee2e27e7eef7553ccd046a7fc4861efcf614a50d`. Repository evidence: focused WP-2 14/14, full Vitest 31 files/125 tests, TypeScript check, local build (existing non-fatal chunk warning), `git diff --check`, and temporary synthetic CLI smoke test PASS. This does not verify or restore a private runtime backup.

**WP-3 controlled deployment/rollback.** The first disposable Windows synthetic attempt failed closed before manifest validation; the fixture line-ending issue was corrected by pinning synthetic `.txt` files to LF and adding a sanitized failure phase. The later owner-reported PowerShell 5.1 run at `7a72e8f` returned `runStatus=PASS`, `reasonCode=synthetic_fixture_validated`, manifest/failure injection/prior revision retention/pointer simulation/synthetic SQLite pre-post fingerprint checks PASS, and temporary workspace cleanup PASS. Repository evidence: focused WP-3 10/10; full Vitest 32 files/135 tests; `pnpm run check`; `pnpm run build:local` with existing non-fatal chunk warning; synthetic SQLite helper smoke test; diff hygiene PASS. This is a disposable pointer simulation, not a real Ryze deployment, restore, or rollback.

**WP-4 timing attempts.** Several earlier attempts were invalid or stopped before acceptance (`6439dad6148ad185` timed out; Fix2 stopped before measurement due a template path mismatch; subsequent runs had local pipe failures or safety stops). Fix5 run `e0628dfbce731cc1` completed 120/120 samples over 3,609.998 seconds; zero missed samples and IPC failures; p99 schedule/IPC/combined timing 1.7271/21.9655/22.3307 ms; security checks and cleanup passed. The separately authored review classifies that narrow functional heartbeat/IPC check PASS. The unchanged raw JSON records mean CPU 64.284%, below its 65% lower bound, so its original high-load comparison remains INVALID / NOT ESTABLISHED. The synthetic load band was not a Ryze/cloud-model requirement; do not repeat merely to hit it. The run did not run Ryze or prove crash detection, restart policy, circuit-breaker journaling/owner clearance, service recovery, or watchdog acceptance. Raw JSON SHA-256: `f04efa1e3f9c62478ae7c1963ae598471c93ff17d114a9ca485da35619bab3a5`.

**Last handoff commit checks.** Commit `3b312530ece4a408fd9a7b18e5b28773b5019c31` contains the Stage 2 closure/reference-freeze update, four-stage report, project-memory and handoff updates, and Fix5 raw evidence plus separate review. Baseline and Fix5 JSON parsed successfully; the Fix5 raw hash matched; staged whitespace validation was CRLF-aware to preserve raw Windows JSON bytes. This was a documentation/evidence-only commit; application test suites were not rerun for it. The working tree retained two intentionally excluded local untracked artifacts as noted above.

### 7. Authorization and scope for next work

The owner explicitly authorized **work to enable arbitrary OpenCode tools**. This is the next implementation priority. First inspect the actual installed OpenCode version, generated configuration and tool surface, existing Ryze integration points, and relevant tests. Do not assume what the existing tool config does without reading it.

Implement the capability so arbitrary tool definitions can be supported while authorization remains enforced **outside model reasoning**: explicit per-tool policy, validated inputs, owner identity/origin checks, risk tiers and owner confirmation for high-impact actions, bounded execution/timeouts, fail-closed behavior for unknown or unapproved operations, audit records that avoid secrets, and result validation before reporting success. Preserve the user's intent that OpenCode tools capability is to be enabled; do not silently leave all tools disabled as the final design. At the same time, do not equate capability with unrestricted permission to delete files, execute arbitrary shell, access credentials/private data, broadcast messages, or mutate production. Build and test the mechanism in repository/synthetic scope before any live activation or owner-facing deployment. Do not change `main` or present a test as runtime acceptance.

The earlier Fix5 authorization was for the bounded Windows timing test only. A repository-only synthetic WP-4 watchdog implementation (state machine, retry limits, circuit breaker, fake clocks/events) still requires a **separate exact owner authorization**. Do not launch/kill/restart Ryze, register Windows services/tasks, mutate deployment state, or access live SQLite/MemPalace as part of such synthetic work.

SQLite remains authoritative for memory; MemPalace is optional/rebuildable and the current safe default is `RYZE_MEMPALACE_MODE=disabled`. Historical owner-reported projection tests do not authorize new projection or broader synchronization. Keep `.env`, credentials, Telegram sessions, live databases, private backups/content, logs, and production data out of Git, tests, bundles, and reports.

### 8. User communication and acceptance

The owner is not a coding/terminal user. Any future Windows procedure must be written in plain language with complete copy/paste commands that include the required directory/setup. Explain in one or two sentences what each step does. If a command stops, tell the owner to copy all displayed output back; do not ask them to diagnose it. Stop rather than repair/change execution policy or repeat a one-run test without applicable authorization.

For code changes, inspect the full staged diff and run focused tests plus the project's normal checks (`pnpm run check`, `pnpm test -- --run`, `pnpm run build:local`, `git diff --check`), unless the task is documentation-only; clearly state anything not rerun. Update project memory, handoff, implementation map, and evidence records with scope, result, evidence class, limits, and commit. Push to the existing branch using the authorized route; never force-push or merge `main` without explicit owner approval.

### 9. Required reply after reading

Before implementation, return an owner-facing explanation using this structure:

- **What I understand Ryze is meant to become:** one plain-language paragraph.
- **Where the repository is now:** branch/head/app version and a four-stage status table.
- **What has passed and how we know:** separate repository, synthetic, and owner-reported evidence.
- **What has not passed or has not been tested:** explicitly include Stage 1 residuals, OpenCode tools still disabled, WP-4 raw/high-load distinction, and no watchdog acceptance.
- **Next implementation I propose:** OpenCode arbitrary-tool capability, with the external permission/approval/audit/validation boundary.
- **What I will not claim or do:** no false completion, no private/live data access, no force push, no unapproved runtime/deployment changes.

Invite the owner to correct your understanding and wait for their reply before changing code or configuration.

## Context files in the upload bundle

The ZIP contains a focused copy of this prompt plus the origin blueprint, latest report/handoff/memory, Stage 2 closure and baseline evidence, WP-2/WP-3 implementation reports/evidence, and WP-4 Fix5 raw JSON/review. The pushed GitHub branch remains the source of truth; if a ZIP copy conflicts with the latest fetched repository, explain the difference and prefer verified Git history/documents.
