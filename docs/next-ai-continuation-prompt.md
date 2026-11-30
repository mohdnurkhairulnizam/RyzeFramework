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
- Stage 2: **ACTIVE / NOT COMPLETE**. The owner supplied a **PASS** for the 10-minute disposable-Windows accelerated synthetic retention run `3beb3d2e19c40aa3` (exit code 0). The production 30-day default remained unchanged, temporary data was cleaned, and the result is not a literal 30-day observation. The original JSON says package `Prep`; console and authorization identify Fix1. Preserve the JSON and consult `docs/evidence/stage-2-retention-windows-3beb3d2e19c40aa3-reconciliation.md`. On 30 November the owner directed conditional closure of the retention decision: revisit only if a retention issue is observed after production. Gate 1 retention is **CLOSED WITH OWNER CONDITION**; Stage 2 remains **ACTIVE / NOT COMPLETE** and the baseline is **UNFROZEN** pending the remaining Stage 2 closure review and separate baseline decision. The package-label discrepancy remains documented; this decision does not independently attest which archive ran. WP-2 Windows package validation remains **PASS — owner-reported** for the exact `WinPathFix1` ZIP, SHA-256 `df26a5912d377f0b1263ee2e27e7eef7553ccd046a7fc486c1861efcf614a50d`. WP-3 disposable synthetic acceptance remains **PASS — owner-reported** for its exact scope only.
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
2. Preserve the owner's conditional Gate 1 retention closure: revisit only if a retention issue is observed after production. Keep the label discrepancy documented and the original JSON unchanged. Gate 1 is closed with owner condition, but Stage 2 remains ACTIVE / NOT COMPLETE and the baseline unfrozen pending the remaining Stage 2 closure review and separate baseline decision.
3. WP-4 is separate from Stage 2. Attempts `6439dad6148ad185`, `0fc63bd50078fa85`, and Fix4 run `198120928afdbf1e` are **INVALID**; Fix2 was blocked before measurement. Fix4 ended after 4/120 samples with mean CPU 78.5%, p95 99.609%, maximum 100%, stop code `rolling_mean_over_85`, and successful cleanup; no timing acceptance metrics were produced. Its sanitized JSON is preserved unchanged at `docs/evidence/stage-3-wp4-windows-timing-results-2026-11-30-198120928afdbf1e.json`, SHA-256 `0e9cc9239936040b3168fedca8768600c2b9e19c69875e490bd53f886c6c041d`. The owner authorized continuing this bounded test until completion at `2026-11-30T14:01:05+08:00`. Fix5 is **AUTHORIZED / READY / NOT RUN** under that existing authorization; corrected flat-root package SHA-256 `8d4c436147c486f34588deaac1ba01263639af6a80d5afd685699ae095be8426`, ID `RYZE-WP4-20261130-FIX5-01`. It targets 60% nominal CPU (8 workers on exactly 12 logical processors), without changing the 65–85% measured band or safety limits. Use `docs/stage-3-wp4-windows-timing-run-guide-fix5-2026-11-30.md`; do not ask the owner to diagnose stops and do not rerun Fix4.
4. The owner’s broad Stage 3 direction is not general implementation or deployment/restore authorization. Keep Stage 3 runtime activation not started, live routers SQLite-only, and MemPalace disabled by default. Do not reuse prior approvals.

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
