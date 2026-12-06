# Copy-ready prompt for the next AI

You are continuing the existing `RyzeFramework` project. Do not create a replacement project.

The repository is:

```text
https://github.com/mohdnurkhairulnizam/RyzeFramework.git
```

Use the authorized GitHub connector available in this conversation to clone the active branch directly:

```bash
git clone --branch feature/mempalace-production-gate --single-branch https://github.com/mohdnurkhairulnizam/RyzeFramework.git
cd RyzeFramework
git fetch origin --prune
git status --short --branch
git log --oneline --decorate -10
```

If the connector provides a special GitHub CLI entry point, use that entry point rather than requesting a token or running `gh auth login`. Do not force-push, reset, clean, merge into `main`, or overwrite uncommitted work. Confirm that the remote branch contains the latest pushed checkpoint before editing.

## Read before acting

Read these files in order:

1. `docs/current-stage-handoff.md`
2. `docs/project-memory.md`
3. `docs/next-ai-continuation-prompt.md`
4. `docs/stage-2-signoff-matrix-2026-11-29.md`
5. `docs/stage-3-wp2-implementation-report-2026-11-29.md`
6. `docs/stage-3-wp2-implementation-authorization-2026-11-29.md`
7. `docs/evidence/stage-3-gates-checkpoint-2026-11-29.json`
8. `docs/stage-3-transition-readiness-2026-11-29.md`
9. `docs/stage-3-wp3-design-review-2026-11-29.md`
10. `docs/stage-3-wp3-implementation-authorization-2026-11-29.md`
11. `docs/origin-blueprint.md`
12. `docs/blueprint-implementation.md`
13. `docs/ryze-playbook.md`

Preserve the distinction between repository/sandbox evidence, owner-reported disposable-Windows evidence, and unrun work.

## Current status

- Stage 1 remains **PARTIAL — closed for sequencing, not complete**.
- Gate 1 retention remains **ONGOING / OPEN**. Do not claim a retention PASS.
- Gate 2 WP-2 repository/synthetic implementation is complete, and disposable source-package validation is **PASS — owner-reported for the exact WinPathFix1 package**. Earlier attempts failed due to an omitted empty-directory entry and then a Windows case-insensitive `TODO.md`/`todo.md` collision; those failures remain historical and are not the accepted result.
- The corrected implementation is pushed at commit `42abb8418b21bb144abaa74c730e2756e1a7771c`.
- Accepted package: `RyzeFramework-Windows-WP2-20261129-42abb84-WinPathFix1.zip`; SHA-256 `df26a5912d377f0b1263ee2e27e7eef7553ccd046a7fc486c1861efcf614a50d`; package ID `ryze-stage3-wp2-source-20261129-42abb84-winpathfix1`; source revision `42abb8418b21bb144abaa74c730e2756e1a7771c`.
- Owner supplied Windows PowerShell 5.1 output: `validation=PASS`, `reasonCode=validated`, 317 entries, zero forbidden/unlisted/hash mismatches; mutation, normal-profile, live-database, private-backup and Telegram-session access all false; MemPalace disabled; temporary workspace cleaned.
- Gate 2 WP-2 disposable package validation is **PASS for this exact package and scope**. Gate 1 retention remains **ONGOING / OPEN**; Stage 2 is **ACTIVE / NOT COMPLETE**; Gate 3 evidence is prepared but the baseline is not frozen pending Gate 1.
- Gate 4 WP-3 design and authorization review is prepared and updated for the accepted WP-2 Windows result. The owner has directed Stage 3 planning to proceed, but WP-3 implementation is **not authorized** pending separate exact authorization.
- SQLite remains authoritative. MemPalace is optional/rebuildable, `RYZE_MEMPALACE_MODE=disabled`, and `RYZE_MEMPALACE_SEARCH_DERIVED=false`.

## Current continuation boundary

No further WP-2 Windows rerun is pending for this exact package. Preserve the owner-reported result as bounded evidence only; do not ask for or use private data, live databases, credentials, `.env` files, Telegram sessions, backups, or private memory content.

Continue Stage 3 planning as directed, but keep Gate 1 **ONGOING / OPEN**, Stage 2 **ACTIVE / NOT COMPLETE**, and the baseline unfrozen. The broad Stage 3 direction does not authorize WP-3 code; obtain separate exact authorization before implementation or deployment/restore mutation. Stage 3 runtime activation remains not started. SQLite remains authoritative and MemPalace stays disabled by default.

For code changes, run:

```bash
pnpm exec vitest run server/backupPackageBoundary.test.ts --reporter=dot
pnpm test -- --run
pnpm run check
pnpm run build:local
git diff --check
```

Commit only intentional changes on `feature/mempalace-production-gate`, include the required Manus attribution trailer when applicable, and push without force-pushing or merging `main`.
