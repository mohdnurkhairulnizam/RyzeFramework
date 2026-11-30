# Prompt for the Next AI — Continue RyzeFramework to Completion

You are continuing the existing `RyzeFramework` project owned by `mohdnurkhairulnizam`. Do not create a replacement project.

## Repository and branch

Repository:

```text
https://github.com/mohdnurkhairulnizam/RyzeFramework.git
```

The active implementation branch is `feature/mempalace-production-gate`. Clone it directly:

```bash
git clone --branch feature/mempalace-production-gate --single-branch https://github.com/mohdnurkhairulnizam/RyzeFramework.git
cd RyzeFramework
git fetch origin --prune
git status --short --branch
git log --oneline --decorate -10
```

The current pushed head is the continuation checkpoint recorded in `docs/current-stage-handoff.md` and `docs/project-memory.md`. Verify the remote head before acting; do not assume `main` contains this work. If an authorized GitHub connector or authenticated `gh` CLI is available, use it. Do not ask the owner for a token, run `gh auth login`, force-push, reset, clean, or overwrite uncommitted changes.

## Read first

Read these documents before planning or editing:

1. `docs/current-stage-handoff.md`
2. `docs/project-memory.md`
3. `docs/stage-2-implementation-plan.md`
4. `docs/memory-identity-contract.md`
5. `docs/blueprint-implementation.md`
6. `docs/origin-blueprint.md`
7. `docs/ryze-playbook.md`
8. `docs/mempalace-production-integration-gate.md`
9. `docs/evidence/mempalace-production-dry-run-manifest-2026-11-28.json`
10. `docs/evidence/mempalace-adapter-assessment-2026-11-28.md`
11. `docs/stage-3-wp1-protected-skill-registry-spec-2026-11-29.md`
12. `docs/stage-3-wp1-implementation-plan-2026-11-29.md`
13. `docs/stage-3-research-architectural-enhancement-2026-11-29.md`
14. This file

Preserve the distinction between independently run sandbox evidence, owner-reported disposable Windows evidence, and unrun work.

## Non-negotiable architecture and safety boundaries

- SQLite remains the operational and authoritative memory store.
- MemPalace is optional and rebuildable, behind the provider-neutral `MemoryProvider` boundary.
- Live Ryze routers remain SQLite-backed; MemPalace is not enabled in normal production behavior.
- Automatic memory formation, broad MCP/skill writes, cross-agent memory sharing, System Memory projection, and SQLite replacement remain disabled.
- Do not use private production data, live databases, secrets, Telegram sessions, real backups, or `.env` files for MemPalace testing.
- Preserve owner scoping, provenance, versioning, restricted retrieval, conflict confirmation, rollback, export/restore, and fail-closed behavior.
- Do not bulk-install ECC or modify live Ryze skill/intent rules as a shortcut.
- Do not install or adopt any researched Stage 3 repository as a parallel runtime; use the research report's adapter/study boundaries.
- Do not describe a branch push or merge as Stage 1 or Stage 2 completion.

## Current gate status at this checkpoint

- Stage 1: **PARTIAL — closed for sequencing, not complete**. Preserve its original criteria and historical self-test.
- Stage 2: **CLOSED WITH OWNER APPROVAL** for the signoff-matrix scope as of 30 November 2026. Gate 1 retention is separately **CLOSED WITH OWNER CONDITION**: run `3beb3d2e19c40aa3` was a PASS for a 10-minute accelerated synthetic check only, not a literal 30-day observation; production retention remains 30 days. The original JSON says package `Prep`, while console/authorization say Fix1; preserve the original JSON and consult `docs/evidence/stage-2-retention-windows-3beb3d2e19c40aa3-reconciliation.md`. The owner directed revisiting only if a post-production retention issue occurs. Stage 2 baseline reference is **FROZEN** in `docs/evidence/stage-2-baseline-freeze-2026-11-29.json`; it uses the already-recorded package/fingerprint identities with explicit limits: the ZIP is absent from this sandbox and its hash was not recomputed; the pre-existing owner-reported SQLite fingerprint is not established as synthetic, and no live/private data was accessed during the freeze. WP-2 Windows validation remains **PASS — owner-reported** for the exact WinPathFix1 ZIP, SHA-256 `df26a5912d377f0b1263ee2e27e7eef7553ccd046a7fc4861efcf614a50d`. WP-3 disposable synthetic acceptance remains **PASS — owner-reported** for its exact scope only.
- MemPalace Gate 0 architecture review: **PASS**.
- MemPalace Gate 1 provider-neutral contract harness: **PASS**.
- Linux pinned MemPalace MCP replay: **PASS**.
- Target-Windows synthetic MemPalace replay: **PASS for disposable synthetic scope only**, including provider-unavailable behavior, restart/replay, search rehydration, and deletion reconciliation. Do not generalize this to live or production data.
- Approved production-gate dry run: **PASS with no writes**. Manifest SHA-256: `7bbf637a41614f943ea8d1d9b1284b1429ccce3d335eaa5930e94d068f710893`.
- Approved disposable canary projection: **PASS** for exactly `fixture-1` and `fixture-2`, owner metadata `991122`, namespace `ryze-dry-run-sanitized`, branch `sanitized-test`.
- Disposable MCP restart/rehydration: **PASS**.
- Disposable provider-unavailable SQLite outbox retention and replay: **PASS**.
- Disposable deletion reconciliation: **PASS** after explicit approval; deleted `fixture-1`, retained `fixture-2`.
- Repository validation for WP-2 implementation commit `42abb8418b21bb144abaa74c730e2756e1a7771c`: focused WP-2 tests 14/14 PASS, full Vitest 31 files/125 tests PASS, `pnpm run check` PASS, `pnpm run build:local` PASS with the existing non-fatal chunk warning, and `git diff --check` PASS. These code checks were not rerun for the later documentation-only update.
- Live or production projection: **NOT APPROVED and NOT PERFORMED**.
- Stage 3 WP-1 Protected Skill Registry: **bounded metadata/validation slice authorized and implemented; runtime activation not authorized**. The specification, authorization, and implementation report are `docs/stage-3-wp1-protected-skill-registry-spec-2026-11-29.md`, `docs/stage-3-wp1-implementation-authorization-2026-11-29.md`, and `docs/stage-3-wp1-implementation-report-2026-11-29.md`. Do not activate autonomous mutation, dynamic code loading, automatic promotion, watchdogs, or unrestricted file creation.

## Current bounded next work

1. Continue Stage 3 planning/readiness as directed by the owner; WP-2 validation is accepted and does not need another retry absent contradictory evidence.
2. Preserve the owner's conditional Gate 1 retention closure and the separate Stage 2 closure/reference freeze: revisit retention only if a production issue is observed, keep the Prep/Fix1 discrepancy and original JSON unchanged, and do not describe the 10-minute check as a literal 30-day observation.
3. WP-4 is separate from Stage 2. Attempts `6439dad6148ad185`, `0fc63bd50078fa85`, and Fix4 run `198120928afdbf1e` are **INVALID**; Fix2 was blocked before measurement. Fix4 ended after 4/120 samples with mean CPU 78.5%, p95 99.609%, maximum 100%, stop code `rolling_mean_over_85`, and successful cleanup; no timing acceptance metrics were produced. Its sanitized JSON is preserved unchanged at `docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-198120928afdbf1e.json`, SHA-256 `0e9cc9239936040b3168fedca8768600c2b9e19c69875e490bd53f886c6c041d`. The owner authorized continuing this bounded test until completion at `2026-11-30T14:01:05+08:00`. Fix5 is **AUTHORIZED / READY / NOT RUN** under that existing authorization; corrected flat-root package SHA-256 `8d4c436147c486f34588deaac1ba01263639af6a80d5afd685699ae095be8426`, ID `RYZE-WP4-20261130-FIX5-01`. It targets 60% nominal CPU (8 workers on exactly 12 logical processors), without changing the 65–85% measured band or safety limits. Use `docs/stage-3-wp4-windows-timing-run-guide-fix5-2026-11-30.md`; do not ask the owner to diagnose stops and do not rerun Fix4.
4. The owner’s broad Stage 3 direction is not deployment/restore authorization. Keep Stage 3 runtime activation not started, live routers SQLite-only, and MemPalace disabled by default. Do not reuse prior approvals. The owner explicitly authorized work to enable arbitrary OpenCode tools; tools remain chat-only/deny-all until that separate capability work is implemented and tested.

## Validation and Git rules

For code changes, run focused tests plus:

```bash
pnpm run check
pnpm test -- --run
pnpm run build:local
git diff --check
```

Inspect the complete staged diff and confirm that `.env*`, databases, backups, logs, Telegram sessions, `node_modules`, `dist`, ZIP artifacts, and private data are not staged. Work on `feature/mempalace-production-gate`; never force-push. Do not merge into `main` without explicit review and approval. Push through the authorized GitHub connector/authenticated Git route and report the full commit hash, validation results, skipped checks, and remaining risks.

## Copy-paste instruction for the next AI

> Clone `https://github.com/mohdnurkhairulnizam/RyzeFramework.git` on branch `feature/mempalace-production-gate` using the authorized GitHub connector available in this conversation. Fetch the latest remote state, inspect `git status` before editing, and read `docs/current-stage-handoff.md`, `docs/project-memory.md`, `docs/stage-2-implementation-plan.md`, `docs/memory-identity-contract.md`, `docs/mempalace-production-integration-gate.md`, and this continuation prompt. Continue the project rather than creating a replacement. Keep SQLite authoritative and live routers SQLite-only. Treat MemPalace as an optional rebuildable projection. The disposable Linux and Windows synthetic MemPalace gates now pass, but live/production projection is not approved. Do not use private data, live databases, secrets, backups, Telegram sessions, automatic capture, broad MCP/skill writes, or cross-agent sharing. Propose the next exact gate and request fresh owner approval before any live projection. Preserve Stage 1 as PARTIAL and Stage 2 as active/not complete. Run the repository validation suite for code changes, commit only intentional changes on `feature/mempalace-production-gate`, and push without force-pushing or merging `main`.


## Latest status update — WP-4 Fix5 — 30 November 2026

This dated status supersedes earlier Fix5 statements in this prompt that say **AUTHORIZED / READY / NOT RUN**. Owner-supplied run `e0628dfbce731cc1` completed. The unchanged raw evidence is at `docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-e0628dfbce731cc1.json` (SHA-256 `f04efa1e3f9c62478ae7c1963ae598471c93ff17d114a9ca485da35619bab3a5`); it retains `status: INVALID` because mean CPU was 64.284%, below the original 65% high-load comparison band. The owner clarified that the objective was to verify synthetic heartbeat/IPC function and that model inference is cloud-hosted. The separate review records **PASS for the bounded functional timing check**: 120/120 samples in 3,609.998 seconds, no misses or IPC failures, all measured jitter thresholds passed, pipe restrictions verified, cleanup passed. The high-load comparison remains **INVALID / NOT ESTABLISHED**; the artificial band is not a Ryze/cloud-inference requirement, and no rerun to reach it is recommended. Do not edit the original JSON or describe this as watchdog acceptance.

Keep Stage 1 **PARTIAL**, Gate 1 **CLOSED WITH OWNER CONDITION**, Stage 2 **ACTIVE / NOT COMPLETE**, and the Stage 2 baseline **UNFROZEN**. WP-4 remains separate. The Fix5 authorization is complete and does not authorize additional tests or implementation. The next recommended sequence is: complete the remaining Stage 2 closure review and separate baseline decision; review/accept the WP-4 design distinction between functional timing and optional stress characterization; then obtain fresh exact authorization before any repository-only synthetic watchdog-core implementation. Such a core should test heartbeat validation, state transitions, bounded retries, and circuit-breaker logic with fake clocks, without launching Ryze or controlling real processes. Do not install a service/task or claim Stage 3 completion. A watchdog is recovery infrastructure, not the user-facing Telegram/cloud-agent capability itself.


## Superseding continuation checkpoint — 30 November 2026

The Stage 2 statuses in earlier sections of this document are historical and superseded by the owner decision in `docs/current-stage-handoff.md`, `docs/project-memory.md`, and `docs/implementation-status-report-2026-11-30.md`: Stage 2 is **CLOSED WITH OWNER APPROVAL** for the signoff-matrix scope, Gate 1 is **CLOSED WITH OWNER CONDITION**, and the separate baseline reference is **FROZEN** with its checksum/fingerprint provenance limits. Stage 1 remains **PARTIAL**; Stage 3 remains **INCOMPLETE**; Stage 4 remains **NOT IMPLEMENTED / DESIGN ONLY**. The 10-minute retention check is accelerated synthetic verification, not a literal 30-day observation; production retention remains 30 days.

The owner has authorized work to enable arbitrary OpenCode tools, but OpenCode remains chat-only/deny-all until the capability is implemented and tested. WP-4 Fix5 has a narrow functional heartbeat/IPC PASS review, while its unchanged raw JSON remains INVALID for the separate high-load comparison; no watchdog acceptance is established. The authoritative copy-ready prompt, including the mandatory owner-facing understanding check before further implementation, is [`next-ai-handoff-prompt-2026-11-30.md`](./next-ai-handoff-prompt-2026-11-30.md). It is based on pushed source checkpoint `3b312530ece4a408fd9a7b18e5b28773b5019c31`; clone/fetch and verify the actual remote head before acting.
