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
- Gate 2 WP-2 repository and synthetic implementation is complete. The first Windows run failed closed with `validation=FAIL`, `reasonCode=missing_entry`, `entryCount=316`, while forbidden, unlisted, and hash-mismatch counts were all zero. This was isolated to an empty directory metadata entry omitted by Windows ZIP extraction.
- The corrected implementation is pushed at commit `42abb8418b21bb144abaa74c730e2756e1a7771c`.
- Replacement package: `RyzeFramework-Windows-WP2-20261129-42abb84.zip`.
- Replacement package SHA-256: `e6d7f22037546d89719e4e58f61d262d0e3bff268ae55a24083f9fb481cceb72`.
- Linux re-extraction of the replacement package returned `validation=PASS`, `reasonCode=validated`, 317 manifest entries, zero forbidden entries, zero unlisted entries, and zero hash mismatches.
- Gate 2 remains **RETRY REQUIRED / NOT CLOSED** until the owner reruns the validator on target Windows and obtains `validation=PASS` and `reasonCode=validated`.
- Gate 3 evidence synchronization is prepared but the final Stage 2 baseline is not frozen.
- Gate 4 WP-3 design and authorization review is prepared. WP-3 implementation is **not authorized**.
- SQLite remains authoritative. MemPalace is optional/rebuildable, `RYZE_MEMPALACE_MODE=disabled`, and `RYZE_MEMPALACE_SEARCH_DERIVED=false`.

## Immediate task

Give the owner the replacement ZIP and checksum, then instruct the owner to rerun only the existing Windows validator against the explicitly extracted disposable source-package directory. Do not ask for or use private data, live databases, credentials, `.env` files, Telegram sessions, backups, or private memory content.

Do not mark Gate 2 PASS from Linux evidence. After the owner supplies a target-Windows PASS, update the WP-2 report, Stage 3 gate checkpoint JSON, handoff, and Stage 2 signoff matrix. Keep Gate 1 separate and ongoing. Do not begin WP-3 implementation without a new exact owner authorization.

For code changes, run:

```bash
pnpm exec vitest run server/backupPackageBoundary.test.ts --reporter=dot
pnpm test -- --run
pnpm run check
pnpm run build:local
git diff --check
```

Commit only intentional changes on `feature/mempalace-production-gate`, include the required Manus attribution trailer when applicable, and push without force-pushing or merging `main`.
