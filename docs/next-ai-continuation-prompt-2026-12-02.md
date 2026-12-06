# RyzeFramework continuation prompt for the next AI

You are continuing the existing RyzeFramework repository. Do not create a replacement project, parallel implementation, or new architecture unless the owner explicitly approves it.

## Repository and working state

- Repository: `https://github.com/mohdnurkhairulnizam/RyzeFramework.git`
- Working directory: `/home/ubuntu/RyzeFramework`
- Branch: `feature/mempalace-production-gate`
- Latest implementation commit before this handoff: `12acc63` — `feat: add owner-scoped FreeLLMAPI profiles`
- The branch is the active development branch. Preserve its history and do not force-push or rewrite it.
- Read these documents first:
  1. `START_HERE.md` if present in the repository or supplied project archive.
  2. `docs/origin-blueprint.md` — authoritative architectural and completion baseline. Do not edit it to make implementation look more complete.
  3. `docs/blueprint-implementation.md` — current implementation map and origin-versus-implementation comparison.
  4. `docs/ryze-playbook.md` — practical user manual and current feature boundaries.
  5. `docs/stage-2-implementation-plan.md` — memory/identity gates and the current FreeLLMAPI checkpoint.
  6. `docs/evidence/freellmapi-bundling-research-2026-12-02.md` — source-backed FreeLLMAPI bundling research.
  7. `TODO.md` and the relevant files under `docs/evidence/`.

Use the current branch as the source of truth. Before editing, run:

```bash
git status --short --branch
git log --oneline --decorate -12
pnpm run check
```

After changes, run at least:

```bash
pnpm run check
pnpm test
pnpm run build
git diff --check
```

Commit only authorized work. Every commit created by Manus must include:

```text
Co-authored-by: Manus <dev-agent@manus.ai>
```

Push only the requested branch to its configured remote. Never force-push.

## What Ryze is and is not

Ryze is an owner-scoped, localhost-oriented Windows assistant foundation with a React/Vite dashboard, Express/tRPC server, SQLite through better-sqlite3 and Drizzle migrations, optional OpenCode, optional FreeLLMAPI, and an optional Python Telethon worker.

Telegram and the dashboard are communication surfaces into the same owner-scoped Ryze task/session model. Telegram is not the core capability. Do not keep changing stable Telegram transport when the real issue is interpretation, planning, answer selection, file creation, artifact selection, or capability design.

OpenCode remains chat-only with deny-all tool permissions in the current implementation. Do not enable arbitrary shell execution, unrestricted file access, credentials, email, broadcasts, proactive external actions, or unrestricted self-modification as a shortcut.

## Current stage status

- **Stage 1:** PARTIAL — closed for sequencing, not complete. Origin Stage 1 general authorized task planning/execution and all intended-environment acceptance criteria remain open. Keep the residual evidence visible.
- **Stage 2:** CLOSED WITH OWNER APPROVAL for the documented memory/identity signoff scope. SQLite is authoritative for identity, permissions, tasks, provenance, approvals, versions, export/restore, and rollback. MemPalace is optional, rebuildable, and non-authoritative.
- **Current integration workstream:** FreeLLMAPI product-level dashboard/profile merge. This is an additive continuation around the Stage 2/Stage 3 boundary, not a new origin stage and not a Stage 2 completion rewrite.
- **Stage 3:** INCOMPLETE. The next long-term stage is controlled Core/Evolving Skills and independent recovery. It must use candidate → isolated test → owner approval → versioned promotion → rollback. No unrestricted live self-rewriting is allowed.
- **Stage 4:** NOT IMPLEMENTED / DESIGN ONLY. Do not treat JSON export, Git history, or MemPalace projection as a Master/Slave copy.

## What has already been implemented

The latest FreeLLMAPI merge added:

- `ryze_freellmapi_profiles` SQLite table with owner scope and unique owner/profile labels.
- Multiple gateway profiles in the Ryze dashboard.
- Add, select, and remove profile controls.
- Masked API-key display; profile listing does not return plaintext or encrypted secrets.
- Encrypted-at-rest gateway credentials in Ryze's profile table.
- HTTPS validation for hosted gateways and loopback-only HTTP support.
- Passphrase-protected encrypted export/import with wrong-passphrase and malformed-file rejection.
- Preservation of the existing protected `.env` and managed OpenCode configuration path.
- Ordinary Ryze portable exports remain credential-free.
- Focused encryption tests, full test suite, TypeScript check, production build, and diff check passing at the time of the checkpoint.

The FreeLLMAPI Windows runtime and sidecar lifecycle boundary are now bundled at the source-payload level: the pinned `v0.9.9` archive is verified and built by the Windows installer, and the sidecar manager handles install/verify/start/stop/health/restart/backup/restore/rollback. Native Ryze provider-key management API is still not exposed; FreeLLMAPI's own encrypted provider-key SQLite database remains the upstream provider-key authority and must remain separate from Ryze SQLite, Ryze memory, task logs, and ordinary exports.

## Immediate next implementation objective

Complete the remaining product-level FreeLLMAPI merge safely:

1. Inspect and document the exact pinned FreeLLMAPI runtime/version and MIT license handling.
2. Define a Windows sidecar layout beside Ryze without copying FreeLLMAPI's database into Ryze.
3. Implement a managed sidecar lifecycle boundary: install/verify/start/stop/health/restart, protected local paths, version pinning, logs, backup/restore handling, and rollback to the previous working sidecar version.
4. Preserve owner-entered credentials as first-run dashboard settings. Never ship API keys, owner passwords, Telegram secrets, or live databases in an installer.
5. Verify how the bundled sidecar authenticates its local dashboard management API before exposing any management proxy. Do not guess routes or authentication. If the contract cannot be safely verified, keep the Ryze profile bridge and provide a clearly labeled gateway handoff instead of pretending Ryze manages upstream keys.
6. If a management bridge is implemented, support only the narrow operations needed by the dashboard, redact secrets in all responses/logs, validate local/loopback targets, and preserve FreeLLMAPI's encrypted provider-key database authority.
7. Add installer/update tests using disposable directories. Prove first-run setup, existing-install update preservation, sidecar health failure, rollback, and no-secret packaging.
8. Update `docs/blueprint-implementation.md`, `docs/ryze-playbook.md`, `docs/stage-2-implementation-plan.md`, and the evidence files with actual results. Do not claim bundling until it is built and tested.

After the sidecar work is genuinely complete and accepted, continue the next Stage 3 work package. The likely next bounded package is a protected versioned skill-candidate lifecycle or an isolated watchdog prototype, not live autonomous mutation. Keep the origin Stage 3 completion bullets unchanged and map every implementation change to the origin requirement, evidence class, remaining boundary, and rollback path.

## Required safety and evidence rules

- SQLite remains the canonical Ryze store.
- MemPalace remains optional/rebuildable; do not enable it as authority.
- Do not copy upstream provider keys into Ryze memory, prompts, task logs, general exports, or installer packages.
- Do not return API keys from dashboard procedures; only masked metadata is allowed.
- Do not use general Ryze export for secret portability; use a separately encrypted export envelope with an owner-supplied passphrase.
- Never read, print, commit, or attach `.env`, owner password hashes, API keys, Telegram sessions, worker tokens, private backups, or live databases.
- Preserve existing stable behavior and make additive changes where possible.
- Keep rollback and last-known-good copies before changing installer or runtime behavior.
- Separate repository tests, synthetic tests, disposable Windows tests, owner-reported evidence, and full intended-environment acceptance. Never combine them into one generic PASS.
- Do not mark a stage complete because a route, adapter, benchmark, package build, or sandbox test exists.

## Expected handoff result

At the end of the next task, report:

1. The exact commit(s) and branch pushed.
2. What FreeLLMAPI sidecar/runtime behavior is actually implemented.
3. What remains unimplemented or only documented.
4. Tests run and their scopes.
5. Any Windows-only acceptance still required.
6. Whether Stage 1, Stage 2, Stage 3, or Stage 4 status changed. Do not silently promote a stage.


## Sidecar implementation checkpoint

The FreeLLMAPI product-level merge now includes a pinned `v0.9.9` source payload at `vendor/freellmapi/freellmapi-v0.9.9.tar.gz` and `vendor/freellmapi/runtime-manifest.json`. The recorded upstream commit is `1edb8d56f8b9e0361e8c75987591794a3dd028d5`, and the archive SHA-256 is `aedcda4cbf45b4b6ecc0c4a8166cb576e8079186acef549e7fde9d740e54dc75`. `scripts/windows/Manage-FreeLLMAPI.ps1` implements the managed sidecar boundary: verify, install, start, stop, restart, health, status, backup, restore, and rollback. `Install-Ryze.ps1` installs it on first run; `Update-Ryze.ps1` version-updates it; `Start-Ryze.ps1` and `Stop-Ryze.ps1` manage it beside OpenCode. `Install-FreeLLMAPI.cmd` and `Manage-FreeLLMAPI.cmd` are direct Windows entry points.

The sidecar uses a separate `%LOCALAPPDATA%\RyzeFramework\freellmapi-sidecar` data root, loopback `127.0.0.1:31415`, its own protected encryption key, and FreeLLMAPI's own encrypted provider-key SQLite database. Never copy that database into Ryze SQLite, memory, prompts, ordinary exports, or source packages beyond the pinned clean payload. Native Ryze provider-key CRUD remains intentionally unimplemented; the FreeLLMAPI local dashboard is the provider-key management surface until its API authentication contract is reviewed.

Before claiming this work complete, run the package on target Windows and retain separate evidence for dependency install/build, first-run provider-key setup, `/v1/models` health, Ryze unified-key configuration, stop/start, protected backup/restore, failed-health handling, update preservation, and previous-version rollback. Repository tests currently include `server/freeLlmApiBundle.test.ts`; Linux validation cannot substitute for Windows acceptance. Do not change Stage 1, Stage 2, Stage 3, or Stage 4 status based only on this package work.
