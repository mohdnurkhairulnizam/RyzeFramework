# RyzeFramework continuation prompt for the next AI

You are continuing the existing RyzeFramework repository. Do not create a replacement project, parallel implementation, or new architecture unless the owner explicitly approves it. Preserve the origin blueprint and the documented stage separation.

## Repository and branch

- Repository: `https://github.com/mohdnurkhairulnizam/RyzeFramework.git`
- Working directory: `/home/ubuntu/RyzeFramework`
- Branch: `feature/mempalace-production-gate`
- Do not force-push, rewrite history, or work on another branch unless explicitly requested.
- Read first: `START_HERE.md` if present, `docs/origin-blueprint.md`, `docs/blueprint-implementation.md`, `docs/ryze-playbook.md`, `docs/project-memory.md`, the current stage reports, and the relevant files under `docs/evidence/`.

Before changing anything:

```bash
git status --short --branch
git fetch origin
git log --oneline --decorate -12
pnpm run check
```

Use the current branch and repository files as the source of truth. Do not repeat a previously diagnosed fix without checking `docs/project-memory.md` and the implementation history.

## Product goal and architectural boundary

Ryze is an owner-scoped, localhost-oriented Windows assistant foundation using TypeScript, React/Vite, Express/tRPC, SQLite through better-sqlite3 and Drizzle migrations, optional OpenCode, an optional Python Telethon worker, and a bundled FreeLLMAPI localhost sidecar.

The dashboard and Telegram are communication surfaces into the same owner-scoped task/session model. Telegram is not the core system capability. Do not keep debugging stable Telegram transport when the actual problem is interpretation, planning, answer selection, file creation, artifact selection, memory, permissions, or capability design.

Preserve the origin blueprint’s owner-scoped memory, provenance, duplicate/conflict review, versioning, approval, rollback, safety boundaries, correction-learning loop, and staged completion criteria. SQLite remains authoritative for Ryze identity, permissions, task records, provenance, approvals, versions, export/restore, and rollback. MemPalace is optional, rebuildable, and non-authoritative unless the owner separately approves a reviewed authority change.

OpenCode remains chat-only/deny-all in the current implementation. Do not enable arbitrary shell execution, unrestricted filesystem access, credential access, email, broadcasts, unrestricted browser/GitHub effects, or unrestricted self-rewriting as a shortcut. Browser and GitHub work, when approved, must remain allowlisted, scoped, audited, and rollback-safe.

## Stage status at this checkpoint

- **Stage 1: PARTIAL — closed for sequencing, not complete.** General authorized task planning/execution across the full intended lifecycle and intended-environment acceptance remain open.
- **Stage 2: CLOSED WITH OWNER APPROVAL for its documented signoff scope.** SQLite-authoritative memory/identity governance, protected memory boundaries, versioning/lifecycle, restricted retrieval, duplicate/conflict review, export/restore, session summaries, and approved natural-language correction/lesson capture are documented in scope. This does not make MemPalace authoritative.
- **Stage 3: INCOMPLETE.** Bounded correction/lesson and WP-1 slices exist, but the complete controlled Core/Evolving Skills lifecycle and independent recovery/watchdog acceptance are not complete.
- **Stage 4: NOT IMPLEMENTED / DESIGN ONLY.** Do not treat exports, Git history, or a MemPalace projection as a master/slave replacement for the origin design.
- **Current integration workstream:** FreeLLMAPI product-level merge and Windows sidecar hardening. This is additive integration, not a new origin stage and not a reason to promote any stage.

## Completed FreeLLMAPI sidecar work

The repository bundles a clean, pinned FreeLLMAPI v0.9.9 source payload:

- Upstream commit: `1edb8d56f8b9e0361e8c75987591794a3dd028d5`
- Source archive SHA-256: `aedcda4cbf45b4b6ecc0c4a8166cb576e8079186acef549e7fde9d740e54dc75`
- Payload: `vendor/freellmapi/freellmapi-v0.9.9.tar.gz`
- Runtime manifest: `vendor/freellmapi/runtime-manifest.json`

The adjacent sidecar uses `%LOCALAPPDATA%\RyzeFramework\freellmapi-sidecar`, listens on `127.0.0.1:31415`, and owns the authoritative encrypted provider-key database at `data\freeapi.db`. Its protected configuration is `sidecar.env`, including `ENCRYPTION_KEY`. Never copy FreeLLMAPI provider keys into Ryze SQLite, Ryze memory, task logs, ordinary exports, installer packages, or chat attachments.

`Manage-FreeLLMAPI.ps1` supports install, verify, start, stop, restart, health, status, doctor, repair, rollback, backup, and restore. Runtime revisions use unique staging/current/previous/rollback directories. Existing `sidecar.env` and `ENCRYPTION_KEY` are preserved; existing configuration is validated, not silently rewritten. Native Ryze CRUD for upstream provider keys is intentionally not exposed; use the FreeLLMAPI local dashboard until its management API/authentication contract is safely reviewed.

The updater is for an existing installation. `Update-Ryze.ps1` runs read-only Doctor/preflight before copying or building. Explicit `Repair` is the only ACL recovery action and must not traverse the provider-key data boundary. The package must not contain owner passwords, API keys, Telegram secrets, live databases, logs, private backups, or `node_modules`.

## Root causes already fixed

1. **Sidecar Fix4:** Native `icacls`/`takeown` output leaked into a PowerShell pipeline. `Read-SidecarEnv()` returned strings instead of a hashtable, which caused the `ContainsKey('ENCRYPTION_KEY')` failure. The fix captures native output explicitly, uses an explicit `[hashtable]` return type, rejects unexpected types, and records hash-only repair evidence.
2. **Startup failure:** `Start-Ryze.ps1` used two unparenthesized `Test-Path` calls joined by `-and`. PowerShell bound `-LiteralPath` twice and raised `ParameterAlreadyBound`. Each `Test-Path` call is now parenthesized. Static regression coverage rejects the unsafe pattern and covers `Start-Ryze.cmd` → `Start-Ryze.ps1` → `Manage-FreeLLMAPI.ps1 -Action Start`.

Do not reintroduce hidden ACL repair, automatic `sidecar.env` rewriting, data traversal, same-version destructive deletion, or unparenthesized PowerShell path conditions.

## Evidence and latest commits

Latest implementation commits before this documentation handoff:

- `4331a2e` — `fix: diagnose sidecar permissions before update`
- `0b0cca2` — `fix: parenthesize Windows startup path checks`
- `79e7e06` — `test: guard Windows startup path conditions`

Repository evidence at the checkpoint:

- 12 focused `server/freeLlmApiBundle.test.ts` tests pass.
- `pnpm run check` passes.
- `git diff --check` passes.
- PowerShell delimiter/static scans pass.
- ZIP exclusion/content audit passes.

Windows acceptance is **UNVERIFIED** because the implementation has only been executed in the Linux sandbox. The current Windows update/test package is:

- `/home/ubuntu/upload/RyzeFramework-Windows-FreeLLMAPI-Sidecar-20261203-DiagnosticFix3.zip`
- SHA-256: `cdc6fe0e2fe18e1924b3a5d9279a6634ead7612efd599dd9ca4e251d6f729f28`

Do not describe this package as proof of Windows acceptance.

## Immediate next work

First obtain target-Windows evidence using the package on the owner’s existing installation. Do not run a fresh install over live data. Record sanitized results for:

1. `Manage-FreeLLMAPI.cmd doctor` before update, including real read probe, ACL/elevation evidence, and configuration hash without secrets.
2. Existing-install update preservation with `Update-Ryze.cmd`.
3. `Manage-FreeLLMAPI.cmd verify`, `status`, and `health`.
4. `Start-Ryze.cmd` and `Stop-Ryze.cmd`, specifically confirming no duplicate `LiteralPath` error.
5. FreeLLMAPI first-run/dashboard provider-key setup, `/v1/models`, and Ryze unified gateway profile configuration.
6. Sidecar backup/restore and deliberately failed-health handling without deleting `data\freeapi.db`.
7. Disposable-version rollback and retained unique runtime revisions.
8. Explicit `repair` only if Doctor evidence justifies it; confirm it does not modify the provider-key database.

After that review the sidecar’s health, backup, restore, and rollback behavior against the origin safety criteria. Only then continue the next approved Stage 3 work package: a protected versioned skill-candidate lifecycle or isolated watchdog/recovery prototype. The lifecycle must be candidate → isolated test → owner approval → versioned promotion → rollback. Keep major evolving skills controlled; minor skills may be whitelisted only within documented scope.

## Required checks and commit/push rules

For documentation or implementation changes, run the narrow focused tests and then, as applicable:

```bash
pnpm run check
pnpm test
pnpm run build
git diff --check
```

Run the repository’s PowerShell delimiter/static checks and package audit when Windows scripts or packaging change. Separate repository PASS, Linux sandbox PASS, disposable Windows PASS, owner-reported evidence, and full intended-environment acceptance. Never combine them into one generic PASS.

Every Manus-authored commit must contain exactly one trailer:

```text
Co-authored-by: Manus <dev-agent@manus.ai>
```

Commit only the authorized work and push only `feature/mempalace-production-gate` to its configured origin. Never force-push. End every continuation with the exact commit hash, tests and scopes, package/hash if relevant, remaining non-claims, Windows evidence status, and whether Stage 1–4 status changed.
