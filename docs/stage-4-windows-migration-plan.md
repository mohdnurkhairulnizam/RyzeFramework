# Stage 4 plan: Windows machine migration

**Updated:** 20 December 2026
**Implementation branch:** `gptWS6`
**Status:** Full portable Ryze-state migration implementation added on `gptWS6`; target-Windows acceptance pending. This is not a full Windows-machine clone, and Stage 4 as a whole remains design-only.

## Purpose and boundary

This plan records a machine-to-machine migration slice for compatible local Windows Ryze installations. It lets an owner restore a private snapshot onto a separately installed Ryze instance. Restore replaces the destination state and keeps a rollback snapshot; it does not merge databases.

This slice does not deliver the full Stage 4 outcome in the origin blueprint. Unique installation identity and lineage, independent Master/Slave operation, memory branching, synchronization, conflict queues, Google Drive exchange, and the complete RUN/STOP lifecycle remain open. The migration code must not be used as evidence that Stage 4 is complete.

## What the private migration package carries

The v3 private package carries the Ryze SQLite database, stored file bytes, application `.env`, optional Telegram worker configuration and session files, FreeLLMAPI provider-key state when its database and encryption configuration are present, every allowlisted version of the account-credential vault key, and saved service-start preferences. The vault keys are required to decrypt credential records stored in SQLite. The dashboard backup uses SQLite's online backup API; the stopped-app ZIP workflow includes SQLite WAL/SHM files when present. The manifest explicitly records included components, including empty/absent components, so restore can replace destination state to match the source. The newest real migration snapshot is selected by default; operational-baseline rehearsal folders are not valid migration inputs.

FreeLLMAPI provider keys remain encrypted in their provider database. The package also carries the matching encryption configuration so the destination can decrypt that database. Restore rewrites the database path for the destination and protects the restored provider data with a Windows ACL. A v2 package with no sidecar state removes the destination sidecar data to match the source. A legacy v1 package leaves destination FreeLLMAPI state untouched because v1 cannot distinguish omission from intentional absence.

The Ryze SQLite database carries persistent canonical Ryze records, including memory, sessions, tasks, logs, settings, identity and revision data. The migration also carries its companion vault keys, so credentials can be decrypted on the destination. Restore is a database and portable-state replacement, not row-by-row import or merge. Optional rebuildable memory projections are not part of the canonical SQLite database and may need to be regenerated on the destination. Portable JSON remains a separate export-only format. It does not import SQLite and deliberately omits file bytes, credentials, and Telegram sessions.

## What it does not clone

The package is not a literal “100% clone” of the computer or every Ryze-adjacent runtime. It does not copy installed application files, runtimes, operating-system state, machine-bound permissions, browser profiles/cookies, external account sessions, or Windows DPAPI/credential-store material. Those states cannot be promised to work on a different Windows account or machine; destination dependencies are prepared locally and external/browser services may require sign-in or authorization again. The v3 package is intended to carry all portable Ryze-owned application data and secrets described above, not machine-bound state.

Private backup archives are not encrypted. The original backup folder and ZIP are restricted by Windows ACLs on the source computer, but a copied archive is not protected by those original ACLs. Transfer it only using an encrypted volume or storage medium that the owner trusts. Do not email it, upload it to ordinary shared storage, or send it through chat.

## Restore flow

1. Choose one source method. For a dashboard folder backup, create it while Ryze is running; the dashboard uses SQLite's online backup API and pauses/restarts FreeLLMAPI while copying its data. For a ZIP, run `Stop-Ryze.cmd` first, then run `Backup-Ryze.cmd` from the installation folder. The stopped-app ZIP includes SQLite WAL/SHM files when present.
2. Transfer the entire backup folder or ZIP using encrypted storage. Place it under the destination Windows account's `Documents\RyzeFramework-backups` folder.
3. Install Ryze on the destination and make a separate backup if its current data matters. Select the copied package in **Settings → Local Windows baseline → Restore an existing backup**.
4. Restart Ryze. Startup validates the selected SQLite database, preserves a protected pre-restore snapshot, replaces destination state, validates again, and repairs permissions. If replacement fails, the restore script attempts to reinstate and validate the rollback snapshot.
5. Verify dashboard access, memory, files, provider status and Telegram behavior. Reauthorize services that are machine- or browser-bound.

The restore boundary accepts only paths under the destination user's protected backup folder. It accepts a backup folder or ZIP and rejects unrelated paths and unsafe archive entries. The restore is compatible with local Windows deployments using the expected Ryze data layout. The dashboard takes a consistent SQLite online snapshot, but does not stop Ryze or Telegram; if a Telegram session is active during copying, the owner may need to sign in again on the destination.

## Implementation record

The `gptWS6` source changes add FreeLLMAPI data and key-encryption configuration, versioned Ryze credential-vault keys and saved service-start preferences to dashboard and ZIP backups; introduce the `ryze-private-backup-v3` manifest; preserve legacy behavior where possible; update restore and rollback replacement; rebase the FreeLLMAPI database path; secure restored data with ACLs; and exclude baseline rehearsal folders from migration selection. The restore script's pinned SHA-256 is updated in `scripts/windows/restore-deployment-manifest.json`.

No commit or push was made for this implementation. Existing unrelated untracked files and release folders were left untouched.

## Validation record

- `pnpm check`: passed.
- Focused `server/operationalBaseline.test.ts`: 2 tests passed.
- `pnpm test:modules`: 142 test files passed, 7 skipped; 865 tests passed, 23 skipped.
- `git diff --check`: passed.
- PowerShell scripts have CRLF line endings, and the restore-script SHA-256 pin matches the final script bytes.
- PowerShell 5.1 parsing and execution were not available in this sandbox. No target-Windows installation, cross-machine restore, ACL inspection, or failure/rollback acceptance was run.

## Target-Windows acceptance plan

Use disposable source and destination Windows accounts or VMs with synthetic data. Keep a separate safe copy of any live installation. Exercise both dashboard folder backup and ZIP backup, then restore each on the other machine. Verify the SQLite integrity and representative memory/task/identity records, file bytes and hashes, `.env` behavior, FreeLLMAPI key decryption and provider use, Telegram session behavior, and destination-local database paths.

Also test v1/v2 compatibility limits, v3 packages with vault-key files and service preferences present and absent, successful credential decryption after migration, exact replacement/removal semantics, baseline-folder rejection, corrupt SQLite rejection before replacement, archive path traversal rejection, rollback after a synthetic post-replacement failure, and ACLs on the rollback snapshot and restored secrets. Record sanitized results and hashes. Do not retire the source installation until the destination passes these checks.

Passing these checks would close only the Windows machine-migration slice. The wider Stage 4 gates listed above would remain open.
